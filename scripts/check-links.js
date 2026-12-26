#!/usr/bin/env node
/**
 * Check relative links and #anchors in the repository's markdown.
 *
 * Covers the .md files at the repository root, every .md file under
 * .github/, docs/, skills/, and templates/, and README.md files under
 * examples/ and evals/. A link to a file or folder must exist inside the
 * repository, since GitHub cannot serve a path above it; a #fragment on a
 * link to a markdown file (or on a bare #fragment link) must match a heading
 * slug or an explicit <a id/name> anchor there. A pull request or issue
 * template is shown on the pull request or issue page, where a relative link
 * resolves against that page, so its links must be full URLs. A link to a
 * file on this repository's main branch on GitHub (/blob/main/ or
 * /tree/main/) is checked like a link from the repository root: docs that
 * ship in the npm package link that way to files the package leaves out.
 * GitHub serves such a link only with that exact case, no empty path segment,
 * and no symlink on the way, so each of those fails too.
 * Fenced code, inline code, HTML comments, other links with a scheme (https:,
 * mailto:), and template placeholders such as {name-kebab}.md are skipped.
 * Run from anywhere; exits non-zero on failure.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "./is-main.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const MARKDOWN_DIRS = [".github", "docs", "skills", "templates"];
const README_DIRS = ["examples", "evals"];
// Where GitHub reads pull request and issue templates from.
const PAGE_TEMPLATE = /^(?:(?:\.github|docs)\/)?(?:pull_request_template\.md|pull_request_template\/[^/]+\.md)$|^\.github\/issue_template\/[^/]+\.md$/i;

function entries(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// The .md files directly in `dir`. Only regular files, so CLAUDE.md, a
// symlink to AGENTS.md, is checked once.
function shallow(dir, out) {
  if (!fs.existsSync(dir)) {
    return out;
  }
  for (const entry of entries(dir)) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function walk(dir, accept, out) {
  if (!fs.existsSync(dir)) {
    return out;
  }
  for (const entry of entries(dir)) {
    // Directory symlinks are not followed: plugins/story-skills points back
    // at the repository root.
    if (entry.name === "node_modules" || entry.name.startsWith(".")) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, accept, out);
    } else if (entry.isFile() && accept(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

export function markdownFiles(root = ROOT) {
  const files = shallow(root, []);
  for (const dir of MARKDOWN_DIRS) {
    walk(path.join(root, dir), (name) => name.endsWith(".md"), files);
  }
  for (const dir of README_DIRS) {
    walk(path.join(root, dir), (name) => name === "README.md", files);
  }
  return files;
}

function blank(text) {
  return text.replace(/[^\n]+/g, (run) => " ".repeat(run.length));
}

// Drops block-quote markers, so fences and headings inside a quote are seen.
function unquote(line) {
  return line.replace(/^(?: {0,3}> ?)+/, "");
}

// Replaces YAML frontmatter and fenced code blocks (quoted ones too) with
// spaces, keeping every newline so offsets map to the same line numbers as
// the source. A leading --- is frontmatter only when a closing --- or ...
// follows; otherwise it is a thematic break.
function maskFences(text) {
  const lines = text.split("\n");
  let fence = null;
  let frontmatter = lines[0]?.trimEnd() === "---" && lines.some((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
  for (let i = 0; i < lines.length; i += 1) {
    const line = unquote(lines[i]);
    if (frontmatter) {
      if (i > 0 && /^(---|\.\.\.)\s*$/.test(line)) {
        frontmatter = false;
      }
      lines[i] = blank(lines[i]);
      continue;
    }
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) {
        fence = null;
      }
      lines[i] = blank(lines[i]);
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"))) {
      fence = open[1];
      lines[i] = blank(lines[i]);
    }
  }
  return lines.join("\n");
}

// Blanks HTML comments, and code spans too when `code` is set, pairing them
// as CommonMark does. A backtick run opens a code span only when a run of
// the same length closes it in the same paragraph: before a blank line or a
// line that opens a comment, which starts a block of its own. A run with no
// partner is text, so a lone backtick never reaches into a later paragraph
// and unmasks a comment there. A `<!--` inside a code span opens nothing; any
// other runs to the next `-->`, and one that never closes is left as it is.
function maskInline(text, code) {
  const token = /`+|<!--/g;
  const paragraphEnd = /\n(?:[ \t]*\n| {0,3}<!--)/g;
  const runs = /`+/g;
  let limit = 0;
  let masked = "";
  let done = 0;
  let match;
  while ((match = token.exec(text)) !== null) {
    if (match[0] === "<!--") {
      const close = text.indexOf("-->", token.lastIndex);
      if (close !== -1) {
        masked += text.slice(done, match.index) + blank(text.slice(match.index, close + 3));
        done = close + 3;
        token.lastIndex = done;
      }
      continue;
    }
    if (token.lastIndex > limit) {
      paragraphEnd.lastIndex = token.lastIndex;
      limit = paragraphEnd.exec(text)?.index ?? text.length;
    }
    runs.lastIndex = token.lastIndex;
    let closing = runs.exec(text);
    while (closing !== null && closing.index < limit && closing[0].length !== match[0].length) {
      closing = runs.exec(text);
    }
    if (closing !== null && closing.index < limit) {
      const end = closing.index + closing[0].length;
      if (code) {
        masked += text.slice(done, match.index) + blank(text.slice(match.index, end));
        done = end;
      }
      token.lastIndex = end;
    }
  }
  return masked + text.slice(done);
}

// Frontmatter, fenced code, and HTML comments blanked (see maskFences and
// maskInline).
export function maskBlocks(text) {
  return maskInline(maskFences(text), false);
}

// maskBlocks, then inline code spans too.
export function maskCode(text) {
  return maskInline(maskFences(text), true);
}

// GitHub's heading anchors: lowercase, drop everything but letters, marks,
// numbers, connector punctuation (_), spaces, and hyphens, then turn each
// space into a hyphen. A repeated slug gets -1, -2, ... in document order.
export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

// Reduces heading markdown to the text GitHub renders, which is what it slugs.
export function headingText(raw) {
  // Strip HTML tags until none are left, so a tag split by another tag
  // (<<b>a>) cannot survive one pass.
  let text = raw;
  for (let previous = null; previous !== text;) {
    previous = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/`/g, "")
    .replace(/(^|[^\p{L}\p{N}])(_{1,3})(?=\S)(.+?)(?<=\S)\2(?![\p{L}\p{N}])/gu, "$1$3")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .trim();
}

export function anchorsFor(text) {
  // Headings keep their code spans: GitHub slugs the code text.
  const lines = maskBlocks(text).split("\n");
  const seen = new Map();
  const anchors = new Set();
  const add = (heading) => {
    const base = slugify(headingText(heading));
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  };
  // The paragraph a setext underline would turn into a heading, or null
  // inside a list item or table, where an underline is a thematic break.
  let paragraph = [];
  for (const line of lines.map(unquote)) {
    const atx = /^ {0,3}#{1,6}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (line.trim() === "") {
      paragraph = [];
    } else if (atx) {
      add(atx[1] ?? "");
      paragraph = [];
    } else if (/^ {0,3}(=+|-+)[ \t]*$/.test(line)) {
      if (paragraph?.length) {
        add(paragraph.join(" "));
      }
      paragraph = [];
    } else if (/^ {0,3}([*_])[ \t]*(\1[ \t]*){2,}$/.test(line)) {
      paragraph = [];
    } else if (/^ {0,3}([-*+](\s|$)|\d+[.)](\s|$)|\|)/.test(line)) {
      paragraph = null;
    } else if (paragraph) {
      paragraph.push(line.trim());
    }
  }
  for (const match of maskCode(text).matchAll(/<a\s[^>]*?\b(?:id|name)\s*=\s*(?:["']([^"']+)["']|([^\s"'=<>`]+))/gi)) {
    anchors.add(match[1] ?? match[2]);
  }
  return anchors;
}

// Returns every link destination with its 1-based line: inline links and
// images (with or without a title), reference definitions, and HTML href/src.
export function extractLinks(text) {
  const masked = maskCode(text);
  const links = [];
  // Each pass (inline, reference, HTML) visits links in source order.
  // Count each newline at most once per pass, even on a long changelog.
  let cursor = 0;
  let line = 1;
  const push = (raw, index) => {
    if (index < cursor) {
      cursor = 0;
      line = 1;
    }
    while (cursor < index) {
      if (masked.charCodeAt(cursor++) === 10) line += 1;
    }
    let target = raw.trim();
    if (target.startsWith("<") && target.endsWith(">")) {
      target = target.slice(1, -1);
    }
    links.push({ target, line });
  };
  const inline = /!?\[(?:[^[\]\\]|\\.|\[(?:[^[\]\\]|\\.)*\])*\]\(\s*(<[^<>\n]*>|(?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/g;
  for (const match of masked.matchAll(inline)) {
    push(match[1], match.index);
  }
  for (const match of masked.matchAll(/^ {0,3}\[(?:[^[\]\\]|\\.)+\]:[ \t]*(<[^<>\n]*>|\S+)/gm)) {
    push(match[1], match.index);
  }
  for (const tag of masked.matchAll(/<(?:a|img|source)\s[^>]*>/gi)) {
    for (const match of tag[0].matchAll(/\s(href|src|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
      const value = match[2] ?? match[3] ?? match[4];
      // srcset lists candidates as "path 2x, path 640w".
      const targets = match[1].toLowerCase() === "srcset" ? value.split(",").map((candidate) => candidate.trim().split(/\s+/)[0]) : [value];
      for (const target of targets) {
        push(target, tag.index);
      }
    }
  }
  return links;
}

// A file or folder on a branch of this repository on GitHub. GitHub matches
// the host, owner, and repository name in any case, but not the rest.
const REPO_URL = /^https:\/\/github\.com\/danjdewhurst\/story-skills\/(blob|tree)\/([^/?#]+)/i;

// A file in this repository on GitHub's raw host, as the README's images are,
// since the package leaves assets/ out.
const RAW_URL = /^https:\/\/raw\.githubusercontent\.com\/danjdewhurst\/story-skills\/([^/?#]+)/i;

// What a link to this repository's main branch on GitHub names: { path } with
// the root-relative path (/docs/cli.md#check), or { problem } when GitHub
// would not serve it. Null for any other link, another branch or tag included,
// except a raw URL, which must name main: a pull request's branch is deleted
// when it merges, and the images it served go with it.
export function repoPath(target) {
  const raw = RAW_URL.exec(target);
  const match = raw ?? REPO_URL.exec(target);
  if (raw && raw[1] !== "main") {
    return { problem: "is not on main; a raw URL breaks when its branch is deleted, so name main" };
  }
  if (!raw && (!match || match[2].toLowerCase() !== "main")) {
    return null;
  }
  if (!raw && (!/^(?:blob|tree)$/.test(match[1]) || match[2] !== "main")) {
    return { problem: `names ${match[1]}/${match[2]}, but GitHub paths are case-sensitive; write blob/main or tree/main` };
  }
  const rest = target.slice(match[0].length).replace(/^\//, "");
  if (/^\/|\/\//.test(rest.replace(/[?#].*$/, ""))) {
    return { problem: "has an empty path segment (//), which GitHub does not serve" };
  }
  return { path: `/${rest}` };
}

// Links that are not local paths, or are templates rather than real paths.
export function isSkipped(target) {
  return target === ""
    || /^[a-z][a-z0-9+.-]*:/i.test(target)
    || target.startsWith("//")
    || /[{}]|\$\{|<|>/.test(target);
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// True when `target` is above `root` or on another drive. A name that only
// starts with two dots (..notes.md) is inside.
function isOutside(root, target) {
  const fromRoot = path.relative(root, target);
  return fromRoot === ".." || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot);
}

// Links often refer to the same page hundreds of times. Keep path
// resolutions local to this check so a subsequent run sees changed links.
function realPath(file, paths) {
  if (!paths.has(file)) {
    paths.set(file, fs.existsSync(file) ? fs.realpathSync(file) : null);
  }
  return paths.get(file);
}

// O_NOFOLLOW covers only the final component. Check the opened file,
// then read that descriptor even if a directory changes again.
export function readMarkdown(file, root) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
  const fd = fs.openSync(file, flags);
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    // Linux exposes the actual opened path. Elsewhere re-resolve the path
    // and require the same device and inode as the descriptor.
    const actual = process.platform === "linux" && fs.existsSync("/proc/self/fd")
      ? fs.readlinkSync(`/proc/self/fd/${fd}`)
      : fs.realpathSync(file);
    if (!opened.isFile() || isOutside(root, actual)) throw new Error(`Refusing to read ${file} outside the repository or as a non-file`);
    const named = fs.statSync(actual, { bigint: true });
    if (named.dev !== opened.dev || named.ino !== opened.ino) throw new Error(`File changed while checking links: ${file}`);
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

export function checkFile(file, root = ROOT, cache = new Map(), paths = new Map()) {
  const failures = [];
  const realRoot = realPath(root, paths);
  const relative = path.relative(root, file).split(path.sep).join("/");
  const source = fs.realpathSync(file);
  if (isOutside(realRoot, source)) return [`${relative} points outside the repository through a symlink`];
  const text = readMarkdown(source, realRoot);
  const pageTemplate = PAGE_TEMPLATE.test(relative);
  for (const { target: link, line } of extractLinks(text)) {
    const fromUrl = repoPath(link);
    if (fromUrl && fromUrl.problem) {
      failures.push(`${relative}:${line}: ${link} ${fromUrl.problem}`);
      continue;
    }
    const target = fromUrl ? fromUrl.path : link;
    if (isSkipped(target)) {
      continue;
    }
    if (pageTemplate && fromUrl === null && !target.startsWith("#")) {
      failures.push(`${relative}:${line}: ${link} is relative, but this template is shown on the pull request or issue page; use a full https:// URL`);
      continue;
    }
    const hashAt = target.indexOf("#");
    const filePart = decode(hashAt === -1 ? target : target.slice(0, hashAt)).replace(/\?.*$/, "");
    const fragment = hashAt === -1 ? null : decode(target.slice(hashAt + 1));
    const resolved = filePart === ""
      ? file
      : filePart.startsWith("/")
        ? path.join(root, filePart)
        : path.resolve(path.dirname(file), filePart);
    // A target above the root may exist on this disk, but GitHub cannot serve
    // it, and a symlink on the way (docs/up -> ../..) can lead there too.
    // plugins/story-skills -> .. resolves to the root itself, which is inside.
    if (isOutside(path.resolve(root), resolved)) {
      failures.push(`${relative}:${line}: ${link} points outside the repository`);
      continue;
    }
    if (relative.startsWith("skills/") && fromUrl === null && isOutside(path.resolve(root, "skills"), resolved)) {
      failures.push(`${relative}:${line}: ${link} leaves the installed skills directory. Use a full repository URL`);
      continue;
    }
    // A path cached for a plain link is not permission to read the file
    // later. Resolve it anew before the first read of its headings.
    const headings = fragment && resolved.endsWith(".md") && !/^L\d+(-L\d+)?$/.test(fragment);
    if (headings && !cache.has(resolved)) paths.delete(resolved);
    const realTarget = realPath(resolved, paths);
    if (realTarget === null) {
      failures.push(`${relative}:${line}: ${link} points at a missing file`);
      continue;
    }
    if (isOutside(realRoot, realTarget)) {
      failures.push(`${relative}:${line}: ${link} points outside the repository through a symlink`);
      continue;
    }
    // GitHub shows a symlink in a /blob/ URL as the link itself, and a path
    // through a symlinked folder (plugins/story-skills/...) as missing.
    if (fromUrl && path.relative(realRoot, realTarget) !== path.relative(path.resolve(root), resolved)) {
      failures.push(`${relative}:${line}: ${link} goes through a symlink, which a GitHub URL does not follow; link the real path`);
      continue;
    }
    if (!headings) continue;
    if (!cache.has(resolved)) {
      if (!fs.statSync(realTarget).isFile()) continue;
      cache.set(resolved, anchorsFor(readMarkdown(realTarget, realRoot)));
    }
    const anchors = cache.get(resolved);
    if (!anchors.has(fragment.toLowerCase()) && !anchors.has(fragment)) {
      failures.push(`${relative}:${line}: ${link} has no heading or anchor #${fragment} in ${path.relative(root, resolved).split(path.sep).join("/")}`);
    }
  }
  return failures;
}

export function checkLinks(root = ROOT) {
  const cache = new Map();
  const paths = new Map();
  const files = markdownFiles(root);
  const failures = files.flatMap((file) => checkFile(file, root, cache, paths));
  return { files, failures };
}

function main() {
  const { files, failures } = checkLinks();
  if (failures.length > 0) {
    console.error(`Broken links:\n${failures.join("\n")}`);
    process.exit(1);
  }
  console.log(`Links are valid in ${files.length} markdown files.`);
}

if (isMain(import.meta.url)) {
  main();
}
