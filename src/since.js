// story check --since: only the findings the project did not have at a git
// ref. The project as it was then is written to a scratch folder and checked
// there, with the story.md settings and exemptions it had. The repository
// and its working tree are only read.
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { pairChapters } from "./compare.js";
import { findingOverrides, readCliConfig } from "./config.js";
import { projectError, usageError, withFlags } from "./exit-codes.js";
import { MAX_READ_BYTES, fileIdentity, isPathInside, lstatIfExists, nearestExistingAncestor, readFilePrefix } from "./files.js";
import { scenePath, unmatched, withChapterNumbers, withCurrentIds } from "./finding-ids.js";
import { withoutLineNumbers } from "./finding-locations.js";
import { outputText, withoutReferenceHint } from "./findings.js";
import { blobSizes, catBlobs, filesAtRef, gitAtRef, hasStoryAtRef, repositoryOf } from "./git.js";
import { resolveLinkTarget, rewriteLinkTargets } from "./mutate-references.js";
import { plural } from "./plural.js";
import { IMAGE_EXTENSIONS, isFolder, lookUp, stylesheetOf, whereAllowed, withProjectVersion } from "./preview.js";
import { checkProject } from "./report.js";
import { IMAGE_SIGNATURE_BYTES, SKIPPED_SCAN_DIRECTORIES, readMarkdown, scanProject } from "./scan.js";
import { MAX_COVER_BYTES } from "./scan-cover.js";
import { comparableChapter } from "./story.js";

const FLAG = "check --since";

// projectCheck, reporting only the findings new since `ref`. The result also
// has `since`: the ref, how many of the current findings the project had
// already (`earlier`), and how many it had then and has no longer
// (`cleared`). `checks` still summarizes each check over the whole project.
export function projectCheckSince(root, ref, { overrides, strict = false }) {
  const wanted = String(ref).trim();
  if (wanted === "") {
    throw usageError(`${FLAG} needs a git branch, tag, or commit`, "since");
  }
  const project = scanProject(root);
  const then = withFlags("since", () => {
    const { base, version } = versionAt(project.root, wanted);
    return withProjectVersion(base, version, (oldRoot) => findingsAt(oldRoot, wanted, project));
  });
  let since;
  const result = checkProject(project, {
    overrides,
    strict,
    select(current) {
      const compared = newFindings(current, { ...then, moved: new Map(then.moved) }, project.root);
      since = { ref: wanted, earlier: compared.earlier, cleared: compared.cleared };
      return compared.findings;
    }
  });
  return { ...result, since };
}

// What the check of the old version found. Plain values, since
// withProjectVersion maps the paths in them: the identities are read here,
// while a finding still has its source line and its file is there.
function findingsAt(oldRoot, ref, project) {
  try {
    const old = scanProject(oldRoot);
    const { findings } = checkProject(old, { overrides: settingsAt(oldRoot) });
    const { moved, retained } = movedIds(old, project);
    const identify = identifier(oldRoot, retained);
    const listed = (severity, findingOf = (finding) => finding) => Object.values(findings).flatMap((check) => check[severity].map(findingOf)).map(identify);
    return {
      errors: listed("errors"),
      warnings: listed("warnings"),
      dismissed: listed("dismissed", (entry) => entry.finding),
      moved: [...moved]
    };
  } catch (error) {
    error.message = `At git ref ${ref}: ${error.message}`;
    throw error;
  }
}

// The line the text report adds under its counts.
export function sinceNote({ ref, earlier, cleared }) {
  const total = ({ errors, warnings }) => errors + warnings;
  return `New since git ref ${outputText(ref)}: ${plural(total(earlier), "earlier finding")} not shown, ${total(cleared)} cleared\n`;
}

// The settings the project had. A cli-defaults or severity entry that was
// wrong then must not stop a check of the project now.
function settingsAt(root) {
  const config = readCliConfig(root);
  return findingOverrides(config.errors.length === 0 ? config : { severity: {}, exemptions: config.exemptions });
}

// Limits on the version written to the scratch folder.
const MAX_VERSION_FILES = 20000;
const MAX_VERSION_BYTES = 256 * 1024 * 1024;
// Blob contents are read in batches of about this many bytes.
const BATCH_BYTES = 32 * 1024 * 1024;
const MAX_SYMLINK_BYTES = 4096;
const MAX_SYMLINK_HOPS = 40;

// The version of the project's whole repository at `ref`, for
// withProjectVersion, and the project folder to give it as `base`. The whole
// repository, since a check also reads what the project links to: other
// books, a collection's stories, style samples and link targets. What was
// not there at the ref is missing in the version too. The project's
// folders that a scan skips are left out, but for the images in them, which
// a chapter or the cover may name.
function versionAt(projectRoot, ref) {
  const { git, prefix, commit } = gitAtRef(projectRoot, ref, FLAG);
  if (!hasStoryAtRef(git, commit)) {
    throw projectError(`No story project (story.md) at git ref ${ref}, so there are no earlier findings to compare with. Run story check without --since`);
  }
  const folders = prefix.split("/").filter((part) => part !== "");
  const topOf = (folder) => path.resolve(folder, ...folders.map(() => ".."));
  const realRoot = fs.realpathSync(projectRoot);
  const realTop = topOf(realRoot);
  // A project reached through a symlink into the repository is not below the
  // top folder as typed, so its real path is used.
  const typed = fs.realpathSync(topOf(projectRoot)) === realTop && path.join(topOf(projectRoot), ...folders) === projectRoot;
  const base = typed ? projectRoot : realRoot;
  const top = typed ? topOf(projectRoot) : realTop;
  const repository = repositoryOf(projectRoot);

  const inProject = (parts) => folders.every((folder, index) => parts[index] === folder);
  // Whether a folder of the project on the path is one a scan skips.
  const skipped = (parts) => parts.slice(folders.length, -1).some((part) => part.startsWith(".") || SKIPPED_SCAN_DIRECTORIES.has(part));
  // A Windows path cannot hold these characters in a name.
  const portable = (name) => path.sep === "/" || !/[\\:]/.test(name);
  const listed = (entries) => entries
    .filter(({ name }) => portable(name))
    .map((entry) => ({ ...entry, parts: entry.name.split("/") }))
    .map((entry) => ({ ...entry, file: path.join(top, ...entry.parts) }));

  const tree = filesAtRef(git, commit, ref, FLAG);
  // Outside the project only markdown is read (but see writeName).
  const files = listed(tree.files)
    .filter(({ name, parts }) => (inProject(parts) ? !skipped(parts) || IMAGE_EXTENSIONS.test(name) : name.endsWith(".md")));
  // One in a skipped folder may still lead to a linked book.
  const symlinks = listed(tree.symlinks);
  const read = (entries) => catBlobs(projectRoot, entries.map((entry) => entry.hash), ref, FLAG);
  const sizesOf = (entries) => (entries.length === 0 ? [] : blobSizes(projectRoot, entries.map((entry) => entry.hash), ref, FLAG));

  // The path relative to the top folder, or null outside the repository.
  const nameOf = (file) => [top, realTop].filter((folder) => isPathInside(folder, file)).map((folder) => path.relative(folder, file))[0] ?? null;
  const repositories = new Map();
  const inRepository = (file) => {
    const { ancestor } = nearestExistingAncestor(file, lookUp);
    const folder = lstatIfExists(ancestor).isDirectory() ? ancestor : path.dirname(ancestor);
    if (!repositories.has(folder)) {
      repositories.set(folder, repositoryOf(folder));
    }
    return repositories.get(folder) === repository;
  };

  const symlinkSizes = sizesOf(symlinks);
  const small = symlinks.filter((entry, index) => symlinkSizes[index] <= MAX_SYMLINK_BYTES);
  const texts = small.length === 0 ? [] : read(small);
  const home = (file) => {
    const name = nameOf(file);
    return name === null ? null : path.join(top, name);
  };

  const symlinkTexts = new Map(small.map(({ file }, index) => [file, texts[index].toString("utf8")]));
  // Where `text` leads from the folder `from`, one part at a time as the
  // system reads it, through the symlinks the version has, or null through
  // more than it follows.
  const follow = (from, text) => {
    const split = (value) => value.split(path.sep === "/" ? "/" : /[\\/]/);
    const start = (folder, value) => (path.isAbsolute(value) ? path.parse(value).root : folder);
    const partsOf = (value) => split(path.isAbsolute(value) ? value.slice(path.parse(value).root.length) : value);
    let at = start(from, text);
    const waiting = partsOf(text);
    let hops = 0;
    while (waiting.length > 0) {
      const next = path.join(at, waiting.shift());
      const link = symlinkTexts.get(home(next) ?? next);
      if (link !== undefined && next !== at) {
        hops += 1;
        if (hops > MAX_SYMLINK_HOPS) {
          return null;
        }
        at = start(path.dirname(next), link);
        waiting.unshift(...partsOf(link));
      } else {
        at = next;
      }
    }
    return at;
  };
  const links = [...symlinkTexts].map(([link, text]) => ({ link, target: follow(path.dirname(link), text) ?? link }));

  return {
    base,
    version: {
      writeFiles(copyOf) {
        const root = copyOf(base);
        const resolveCss = (css) => {
          const target = follow(base, path.relative(root, path.dirname(css)));
          return target && isPathInside(base, target) ? copyOf(path.join(target, path.basename(css))) : null;
        };
        writeFiles(files.map((entry) => ({ ...entry, copy: copyOf(entry.file) })), { read, sizesOf, root, resolveCss });
      },
      writeSymlinks(copyOf, isInside) {
        // Every folder first, and then no folder or symlink through one that
        // leads out of the scratch folder, as a linked book's may.
        const placed = links.map(({ link, target }) => ({ copy: copyOf(link), target: copyOf(target) }))
          .filter(({ copy }) => isInside(path.dirname(copy)));
        for (const { copy } of placed) {
          whereAllowed(() => fs.mkdirSync(path.dirname(copy), { recursive: true }));
        }
        for (const { copy, target } of placed) {
          if (isInside(path.dirname(copy))) {
            whereAllowed(() => fs.symlinkSync(target, copy, isFolder(target) ? "dir" : "file"));
          }
        }
      },
      writeName(file, copy) {
        const name = nameOf(file)?.split(path.sep).join("/");
        const entry = tree.files.find((candidate) => candidate.name === name || candidate.name.startsWith(`${name}/`));
        if (entry !== undefined && lookUp(copy) === null) {
          whereAllowed(() => {
            fs.mkdirSync(entry.name === name ? path.dirname(copy) : copy, { recursive: true });
            if (entry.name === name) {
              fs.writeFileSync(copy, "");
            }
          });
        }
      },
      follow: (file) => follow(path.dirname(file), file) ?? file,
      holds: (file) => nameOf(file) !== null && inRepository(file),
      home
    }
  };
}

// Writes what a check reads of each file to its `copy`: markdown and the configured CSS whole, the
// first bytes of an image, and only the size of any other file or of one
// over the read limit.
function writeFiles(files, { read, sizesOf, root, resolveCss }) {
  const sizes = sizesOf(files);
  const bytes = files.reduce((total, entry, index) => total + (entry.name.endsWith(".md") && sizes[index] <= MAX_READ_BYTES ? sizes[index] : 0), 0);
  if (files.length > MAX_VERSION_FILES || bytes > MAX_VERSION_BYTES) {
    throw projectError(`${FLAG} reads the markdown of the whole repository, and this one is over the limit of ${MAX_VERSION_FILES} files or ${MAX_VERSION_BYTES / 1024 / 1024} MB. Run story check without --since`);
  }
  let batch = [];
  let waiting = 0;
  const flush = () => {
    const contents = batch.length === 0 ? [] : read(batch.map(({ entry }) => entry));
    batch.forEach(({ entry, size }, index) => {
      if (entry.name.endsWith(".md")) {
        whereAllowed(() => fs.writeFileSync(entry.copy, contents[index]));
      } else {
        writeSized(entry.copy, imageHead(entry, contents[index]), size);
      }
    });
    batch = [];
    waiting = 0;
  };
  files.forEach((entry, index) => {
    const size = sizes[index];
    whereAllowed(() => fs.mkdirSync(path.dirname(entry.copy), { recursive: true }));
    if (size > (entry.name.endsWith(".md") ? MAX_READ_BYTES : IMAGE_EXTENSIONS.test(entry.name) ? MAX_COVER_BYTES : -1)) {
      writeSized(entry.copy, "", size);
      return;
    }
    if (waiting + size > BATCH_BYTES) {
      flush();
    }
    batch.push({ entry, size });
    waiting += size;
  });
  flush();
  // Resolve the setting from the old story.md. Only read a blob already
  // listed in the tree, before any symlinks are installed.
  const configured = stylesheetOf(root);
  const css = configured && resolveCss(configured);
  if (css && lookUp(css)?.isFile()) {
    const identity = fileIdentity(css);
    const lower = css.toLowerCase();
    const index = files.findIndex(({ copy }) => copy === css || (copy.toLowerCase() === lower && fileIdentity(copy) === identity));
    if (index >= 0 && sizes[index] <= MAX_READ_BYTES) {
      whereAllowed(() => fs.writeFileSync(css, read([files[index]])[0]));
    }
  }
}

// A file of `size` bytes that starts with `head`. No check needs a size past
// the largest limit, so a huge file does not take its space where the file
// system has no sparse files.
function writeSized(file, head, size) {
  whereAllowed(() => {
    fs.writeFileSync(file, head);
    fs.truncateSync(file, Math.min(size, MAX_COVER_BYTES + 1));
  });
}

const LFS_POINTER = "version https://git-lfs.github.com/spec/";
const SIGNATURES = {
  ".gif": Buffer.from("GIF89a"),
  ".jpeg": Buffer.from([0xff, 0xd8, 0xff]),
  ".jpg": Buffer.from([0xff, 0xd8, 0xff]),
  ".png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  ".webp": Buffer.from("RIFF\0\0\0\0WEBP")
};

// The first bytes a check reads of an image. Git holds only a pointer for an
// image in Git LFS. It stands for a sound image, unless the working tree
// holds pointers too, as a checkout without LFS does.
function imageHead(entry, content) {
  const isPointer = (bytes) => Buffer.from(bytes).toString("latin1").startsWith(LFS_POINTER);
  if (!isPointer(content.subarray(0, LFS_POINTER.length))) {
    return content.subarray(0, IMAGE_SIGNATURE_BYTES);
  }
  let current = "";
  try {
    current = lookUp(entry.file)?.isFile() ? readFilePrefix(entry.file, LFS_POINTER.length) : "";
  } catch {
    // The check of the project now reports a file it cannot read.
  }
  return isPointer(current) ? content.subarray(0, IMAGE_SIGNATURE_BYTES) : SIGNATURES[path.extname(entry.name).toLowerCase()];
}

function comparableChapters(project) {
  return project.chapters.map((chapter) => comparableChapter(chapter.id, readMarkdown(chapter.file, project.root), chapter.verse));
}

// The chapters whose id changed, as a map from the old id to the current
// one, or to null for a chapter that is gone. Chapters pair as story compare
// pairs them. A planned chapter has no prose to pair by, so it pairs with
// the only planned chapter of the same title before it pairs by id.
function movedChapters(previous, current, root) {
  const planned = (chapter) => chapter.paragraphs.length === 0;
  const titles = (chapters) => {
    const byTitle = new Map();
    for (const chapter of chapters.filter(planned)) {
      byTitle.set(chapter.title, byTitle.has(chapter.title) ? null : chapter);
    }
    return byTitle;
  };
  const currentTitles = titles(current);
  const sameTitle = [...titles(previous)]
    .map(([title, old]) => [old, currentTitles.get(title)])
    .filter(([old, now]) => old && now);
  const usedOld = new Set(sameTitle.map(([old]) => old));
  const usedNow = new Set(sameTitle.map(([, now]) => now));
  const pairs = [
    ...sameTitle,
    ...pairChapters(previous.filter((old) => !usedOld.has(old)), current.filter((now) => !usedNow.has(now)))
  ];
  const retained = new Set();
  const byId = new Map(current.map((chapter) => [chapter.id, chapter]));
  const moved = new Map(previous.map((old) => [old.id, null]));
  for (const [old, now] of pairs) {
    if (old.id === now.id) {
      moved.delete(old.id);
    } else {
      moved.set(old.id, now.id);
    }
  }
  // A split can shift later chapters and rewrite links in either half.
  // Compare only after all the old and new chapter ids have been paired.
  const chapterDir = path.join(root, "chapters");
  for (const [old, now] of pairs) {
    if (old.id === now.id) continue;
    const file = path.join(chapterDir, `${old.id}.md`);
    const sameParagraph = (before, after) => before === after || rewriteLinkTargets(before, (target) => {
      const resolved = resolveLinkTarget(root, file, target);
      if (!resolved || path.dirname(resolved) !== chapterDir) return null;
      const id = path.basename(resolved, ".md");
      const newId = moved.get(id);
      return newId && id !== old.id ? { id, newId } : null;
    }) === after;
    // The longer second half can win the prose match after a split.
    // Only the narrative must reconstruct the chapter in order. Definitions
    // follow their markers into either or both halves after a split.
    const first = byId.get(old.id);
    if (first?.proseCount && now.proseCount && first.proseCount + now.proseCount === old.proseCount &&
        first.paragraphs.slice(0, first.proseCount).every((paragraph, index) => sameParagraph(old.paragraphs[index], paragraph)) &&
        now.paragraphs.slice(0, now.proseCount).every((paragraph, index) => sameParagraph(old.paragraphs[first.proseCount + index], paragraph))) {
      retained.add(old.id);
    }
  }
  return { moved, retained };
}

// The ids that changed, as movedChapters gives them, with the scenes whose
// new id does not follow from their chapter's. A scene pairs with the only
// scene of the same title.
function movedIds(old, project) {
  const { moved, retained } = movedChapters(comparableChapters(old), comparableChapters(project), old.root);
  // A chapter whose file no longer parses is still there.
  for (const [id, now] of moved) {
    if (now === null && project.fileErrors.some((error) => error.file === `chapters/${id}.md`)) {
      moved.delete(id);
    }
  }
  const titles = (scenes) => {
    const byTitle = new Map();
    for (const { id, title } of scenes) {
      byTitle.set(String(title), byTitle.has(String(title)) ? null : id);
    }
    return byTitle;
  };
  const current = titles(project.scenes);
  const scenes = [...titles(old.scenes)]
    .map(([title, id]) => [id, current.get(title)])
    .filter(([id, now]) => id && now && withCurrentIds(scenePath(id), moved) !== scenePath(now))
    .map(([id, now]) => [scenePath(id), now]);
  return { moved: new Map([...moved, ...scenes]), retained };
}

const COUNTS = {
  "form-length-range": [/^Manuscript length \d+/, "Manuscript length"],
  "stale-word-count": [/ (?:has no (\S+) \(contains|declares \d+ (\S+?)s? but contains) \d+\)?$/, (match, field, noun) => ` count is stale: ${field ?? noun}`]
};
const CHAPTERS_AGO = /, \d+ chapters ago, and has no /;
const OVERSIZED = /: \d+ bytes exceeds the /;

// One finding stands for every marker or break in the file, so it is the
// same one only while there are no more of them.
const TALLIES = {
  "todo-markers": / has (\d+) \[TODO marker.*$/,
  "matter-todo-markers": / has (\d+) \[TODO marker.*$/,
  "ambiguous-scene-break": / has (a|\d+) --- scene break.*$/
};

// How many lines a finding names that stands for every use in the file, such
// as one of a missing image. withoutLineNumbers says which do.
function listedLines(finding) {
  if (withoutLineNumbers(finding) === withoutReferenceHint(finding)) {
    return 0;
  }
  const [, list, more = "0"] = /\(lines? ([\d, ]*\d)(?:, and (\d+) more)?\)(?!.*\(lines? \d)/.exec(finding.message) ?? [];
  return list === undefined ? 0 : list.split(",").length + Number(more);
}

const LIST_ENTRY = /(?<![\p{L}\p{N}_-])([a-z][a-z-]*)\[(\d+)\]/gu;

// What makes two findings the same one: each text in turn, from the most
// exact to the least. A line number moves with the text above it, a count
// changes as the book grows, and an entry of a list, such as
// knowledge-state[2], is known by what it holds, and then by its index and
// the character or artifact it is about, or else the value of its first
// key by name.
// Findings pair one to one, so a second copy of an earlier finding is new.
// `root` is the project the findings are about.
function identifier(root, retained) {
  const files = new Map();
  const dataOf = (file) => {
    if (!files.has(file)) {
      let data = {};
      try {
        ({ data } = readMarkdown(path.resolve(root, file), root));
      } catch {
        // An entry of a file that cannot be read keeps its index.
      }
      files.set(file, data);
    }
    return files.get(file);
  };
  const withEntries = (text, file, nameOf) => (file === null ? text : text.replace(LIST_ENTRY, (place, field, index) => {
    const list = dataOf(file)[field];
    return Array.isArray(list) && list[index] !== undefined ? nameOf(field, list[index], place) : place;
  }));
  // The order a file writes an entry's keys in says nothing about it.
  const sorted = (entry) => Object.entries(Object(entry)).sort(([left], [right]) => (left < right ? -1 : 1));
  const byContent = (field, entry) => `${field} ${JSON.stringify([entry === Object(entry) ? sorted(entry) : entry])}`;
  const byIndex = (field, entry, place) => `${place} ${JSON.stringify(entry?.character ?? entry?.artifact ?? sorted(entry)[0]?.[1] ?? entry)}`;
  const loosened = (finding) => {
    const text = withoutLineNumbers(finding).replace(CHAPTERS_AGO, ", and has no ").replace(OVERSIZED, " exceeds the ");
    return withChapterNumbers(finding.code, text).replace(...(COUNTS[finding.code] ?? ["", ""])).replace(TALLIES[finding.code] ?? "", "");
  };
  return (finding) => {
    const file = finding.file ?? null;
    const tally = TALLIES[finding.code]?.exec(finding.message)?.[1];
    const loose = loosened(finding);
    return {
      code: finding.code,
      requireMappedReferences: finding.code === "posthumous-appearance" && !retained?.has(/who died in (chapter-\d+);/.exec(finding.message)?.[1]),
      file: file ?? "",
      tally: tally === undefined ? listedLines(finding) : Number(tally) || 1,
      texts: [
        withEntries(withoutReferenceHint(finding), file, byContent),
        withEntries(loose, file, byContent),
        withEntries(loose, file, byIndex)
      ]
    };
  };
}

// The current findings the old version's check did not report, by check. The
// level does not matter: a warning that story.md now makes an error was
// there before. A finding that was dismissed then and is reported now is
// new, and a dismissed one is listed only when it is new.
function newFindings(current, then, root) {
  const identify = identifier(root);
  const checks = Object.values(current);
  const entries = (findings) => findings.map((finding) => ({ ...identify(finding), finding }));
  const errors = checks.flatMap((check) => check.errors);
  const warnings = checks.flatMap((check) => check.warnings);
  const reported = unmatched(entries([...errors, ...warnings]), [...then.errors, ...then.warnings], then.moved);
  const dismissed = unmatched(entries(checks.flatMap((check) => check.dismissed.map((entry) => entry.finding))), [...reported.earlier, ...then.dismissed], then.moved);
  const fresh = new Set([...reported.current, ...dismissed.current].map((entry) => entry.finding));
  const gone = new Set(dismissed.earlier);
  const isNew = (finding) => fresh.has(finding);
  return {
    findings: Object.fromEntries(Object.entries(current).map(([name, check]) => [name, {
      ...check,
      errors: check.errors.filter(isNew),
      warnings: check.warnings.filter(isNew),
      dismissed: check.dismissed.filter((entry) => isNew(entry.finding))
    }])),
    earlier: {
      errors: errors.filter((finding) => !isNew(finding)).length,
      warnings: warnings.filter((finding) => !isNew(finding)).length
    },
    cleared: {
      errors: then.errors.filter((entry) => gone.has(entry)).length,
      warnings: then.warnings.filter((entry) => gone.has(entry)).length
    }
  };
}
