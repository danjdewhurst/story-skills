import fs from "node:fs";
import path from "node:path";
import { usageError } from "./exit-codes.js";
import { contentHash, isPathInside, portablePath, projectPath, readTextFile } from "./files.js";
import { findingMessage, findingRange, withoutLineNumbers } from "./finding-locations.js";
import { outputText } from "./findings.js";

// GitHub Actions annotations and GitLab Code Quality reports use the same
// file and line as the editor. The text report still goes to stderr.

export const CHECK_FORMATS = ["text", "github", "gitlab"];

// The step summary lists this many findings; the rest are in the job log.
export const SUMMARY_ROW_LIMIT = 200;

export function checkFormat(value) {
  const format = value === undefined ? "text" : String(value);
  if (!CHECK_FORMATS.includes(format)) {
    throw usageError(`Unknown check format: ${value} (use ${CHECK_FORMATS.join(" or ")})`, "format");
  }
  return format;
}

// Project text in a workflow command. outputText first turns every control
// character, line break included, into a \u escape, so the text cannot end
// the command or start one of its own; then the runner's own escapes apply:
// `%`, CR, and LF in the message, and `:` and `,` too in a property value.
function escapeData(text) {
  return outputText(text).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function escapeProperty(text) {
  return escapeData(text).replace(/:/g, "%3A").replace(/,/g, "%2C");
}

// A step summary cell's text is cut to this many characters before it is
// escaped, so an escape is never cut in two, and findings that quote long
// frontmatter values cannot push the summary past the size GitHub accepts
// for one step.
export const SUMMARY_CELL_LIMIT = 500;

// Text as a code span: GitHub reads no markdown, HTML, or bare web address
// inside one. The fence is one backtick longer than any run of backticks in
// the text, and a space pads each side, which the code span drops again.
function codeSpan(text) {
  if (text === "") {
    return "";
  }
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), ([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence} ${text} ${fence}`;
}

// Text in a markdown table cell, as code spans, so a finding that quotes
// project text cannot add a link, an image, a tag, or emphasis. Control
// characters are escaped. A `|` would end the cell even inside a code span,
// so the text is split at each one, and the pipes go between the spans as
// `\|`: a backslash from the text stays inside its span and never comes just
// before one of them, so it cannot unescape a pipe and add a column.
function codeCell(text) {
  const characters = Array.from(String(text));
  const cut = characters.length > SUMMARY_CELL_LIMIT ? `${characters.slice(0, SUMMARY_CELL_LIMIT).join("")}…` : characters.join("");
  return outputText(cut).split("|").map(codeSpan).join("\\|");
}

// A path that resolves symlinks where it can, so a workspace reached through
// a symlink and a project under it give a relative path inside it.
function realPath(filePath) {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

// Locate each finding within the CI workspace, with a portable path and
// the 1-based first and last lines the language server would underline.
// An unreadable file has no line. A finding with no file or a file outside
// the workspace has neither.
function locate(projectRoot, workspace, findings) {
  const texts = new Map();
  const textOf = (file) => {
    if (!texts.has(file)) {
      let text = null;
      try {
        text = readTextFile(file);
      } catch {
        // A missing or unreadable file still gets its annotation, unplaced.
      }
      texts.set(file, text);
    }
    return texts.get(file);
  };
  return findings.map(({ level, finding }) => {
    if (typeof finding.file !== "string" || finding.file === "") {
      return { level, finding, file: null, line: null, endLine: null };
    }
    const absolute = path.resolve(projectRoot, finding.file);
    const relative = path.relative(workspace, absolute);
    if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return { level, finding, file: null, line: null, endLine: null };
    }
    const file = portablePath(relative);
    const text = textOf(absolute);
    if (text === null) {
      return { level, finding, file, line: null, endLine: null };
    }
    const range = findingRange(text, finding);
    return { level, finding, file, line: range.start.line + 1, endLine: range.end.line + 1 };
  });
}

function levelled(result) {
  return [
    ...result.errors.map((finding) => ({ level: "error", finding })),
    ...result.warnings.map((finding) => ({ level: "warning", finding }))
  ];
}

// The message without the file label it opens with, as the language server
// shows it, when the annotation sits on a line of that file. An annotation
// with no line keeps the label, since GitHub then shows it apart from the
// file.
function annotationMessage(finding, line) {
  return line === null ? finding.message : findingMessage(finding);
}

// One workflow command per error and warning. Dismissed findings get none:
// an exemption has accepted them.
export function githubAnnotations(located) {
  return located.map(({ level, finding, file, line, endLine }) => {
    const properties = [];
    if (file !== null) {
      properties.push(`file=${escapeProperty(file)}`);
    }
    if (line !== null) {
      properties.push(`line=${line}`, `endLine=${endLine}`);
    }
    properties.push(`title=${escapeProperty(finding.code)}`);
    return `::${level} ${properties.join(",")}::${escapeData(annotationMessage(finding, line))}\n`;
  }).join("");
}

export function githubSummary(located, result, heading) {
  const dismissed = result.dismissed ?? [];
  const lines = [
    `## ${heading}`,
    "",
    `${result.errors.length} errors, ${result.warnings.length} warnings, ${dismissed.length} dismissed`,
    ""
  ];
  if (located.length > 0) {
    lines.push("| Level | File | Line | Finding | Code |", "|---|---|---|---|---|");
    for (const { level, finding, file, line } of located.slice(0, SUMMARY_ROW_LIMIT)) {
      lines.push(`| ${level} | ${file === null ? "" : codeCell(file)} | ${line ?? ""} | ${codeCell(annotationMessage(finding, line))} | ${codeCell(finding.code)} |`);
    }
    if (located.length > SUMMARY_ROW_LIMIT) {
      lines.push("", `${located.length - SUMMARY_ROW_LIMIT} more findings are in the job log.`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

// Prints the annotations to stdout and, when `env` names a step summary
// file, appends the summary table to it. A summary that cannot be written
// is a note on stderr; it never changes the exit code, which the findings
// set. The annotations go to `io.workflowStdout`, the stdout that runCli
// leaves unescaped, since its usual stdout escapes the `::` that starts a
// workflow command: every value in them is escaped here instead.
export function reportGithub(io, projectRoot, result, { env = process.env, cwd = process.cwd(), heading = "Story checks" } = {}) {
  const workspace = realPath(typeof env.GITHUB_WORKSPACE === "string" && env.GITHUB_WORKSPACE !== "" ? env.GITHUB_WORKSPACE : cwd);
  const located = locate(realPath(projectRoot), workspace, levelled(result));
  (io.workflowStdout ?? io.stdout).write(githubAnnotations(located));
  const summary = env.GITHUB_STEP_SUMMARY;
  if (typeof summary === "string" && summary !== "") {
    try {
      fs.appendFileSync(summary, githubSummary(located, result, heading), "utf8");
    } catch (error) {
      io.stderr.write(`note: could not write the step summary: ${outputText(error.message)}\n`);
    }
  }
}

// GitLab requires a repository path and a positive line for every entry.
// Put project-wide findings and unreadable files on the book's story.md,
// keeping the original label in the description. A local check launched
// from outside the book's tree can still use paths from the book itself.
export function reportGitlab(io, projectRoot, result, { env = process.env, cwd = process.cwd() } = {}) {
  const root = realPath(projectRoot);
  const base = realPath(env.CI_PROJECT_DIR || cwd);
  const workspace = isPathInside(base, root) ? base : root;
  const story = projectPath(workspace, path.join(root, "story.md"));
  // GitLab groups entries with the same fingerprint. Ignore severity and
  // line numbers, even those in the message, but keep repeated occurrences
  // distinct within a file and distinguish the same file in two books.
  const counts = new Map();
  const fingerprint = (finding) => {
    const key = JSON.stringify([story, finding.file, finding.code, withoutLineNumbers(finding)]);
    const index = counts.get(key) ?? 0;
    counts.set(key, index + 1);
    return contentHash(`story-skills:${index}:${key}`);
  };
  const report = locate(root, workspace, levelled(result)).map(({ level, finding, file, line }) => ({
    description: outputText(annotationMessage(finding, line)),
    check_name: finding.code,
    fingerprint: fingerprint(finding),
    severity: level === "error" ? "major" : "minor",
    location: { path: line === null ? story : file, lines: { begin: line ?? 1 } }
  }));
  io.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
