// story check --since: only the findings the project did not have at a git
// ref. The project as it was then is written to a scratch folder and checked
// there, with the story.md settings and exemptions it had. The repository
// and its working tree are only read.
import fs from "node:fs";
import path from "node:path";
import { pairChapters } from "./compare.js";
import { findingOverrides, readCliConfig } from "./config.js";
import { projectError, usageError, withFlags } from "./exit-codes.js";
import { MAX_READ_BYTES, isPathInside } from "./files.js";
import { withoutLineNumbers } from "./finding-locations.js";
import { outputText, withoutReferenceHint } from "./findings.js";
import { blobSizes, catBlobs, filesAtRef, gitAtRef, hasStoryAtRef, repositoryOf } from "./git.js";
import { plural } from "./plural.js";
import { IMAGE_EXTENSIONS, withProjectVersion } from "./preview.js";
import { checkProject } from "./report.js";
import { IMAGE_SIGNATURE_BYTES, SKIPPED_SCAN_DIRECTORIES, readMarkdown, scanProject } from "./scan.js";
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
  const now = comparableChapters(project);
  const then = withFlags("since", () => withProjectVersion(project.root, versionWriter(project.root, wanted), (oldRoot) => {
    const old = scanProject(oldRoot);
    const { findings } = checkProject(old, { overrides: settingsAt(oldRoot) });
    // Plain values, since withProjectVersion maps the paths in them: the
    // identities are read here, while a finding still has its source line.
    const listed = (severity, findingOf = (finding) => finding) => Object.values(findings).flatMap((check) => check[severity].map(findingOf)).map(identified);
    return {
      errors: listed("errors"),
      warnings: listed("warnings"),
      dismissed: listed("dismissed", (entry) => entry.finding),
      moved: [...movedChapters(comparableChapters(old), now)]
    };
  }));
  let since;
  const result = checkProject(project, {
    overrides,
    strict,
    select(current) {
      const compared = newFindings(current, { ...then, moved: new Map(then.moved) });
      since = { ref: wanted, earlier: compared.earlier, cleared: compared.cleared };
      return compared.findings;
    }
  });
  return { ...result, since };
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

// Writes a book as it was at `ref`. A linked book has a version there only
// when it is in the project's own repository: the same ref names something
// else in another one.
function versionWriter(projectRoot, ref) {
  let repository;
  return (book, target) => {
    if (book === projectRoot) {
      const { git } = gitAtRef(book, ref, FLAG);
      if (!hasStoryAtRef(git, ref)) {
        throw projectError(`No story project (story.md) at git ref ${ref}, so there are no earlier findings to compare with. Run story check without --since`);
      }
      repository = repositoryOf(book);
      writeFilesAtRef(book, git, ref, target);
      return true;
    }
    if (repository === null || repositoryOf(book) !== repository) {
      return false;
    }
    let git;
    let written = false;
    try {
      ({ git } = gitAtRef(book, ref, FLAG));
      written = hasStoryAtRef(git, ref);
    } catch {
      // The book's folder did not exist then.
    }
    if (written) {
      writeFilesAtRef(book, git, ref, target);
    }
    return written;
  };
}

// Blob contents are read in batches of at most this many bytes.
const BATCH_BYTES = 32 * 1024 * 1024;

// Writes what a check reads of the files at `ref`: markdown whole, the first
// bytes of an image, and only the size of any other file or of one over the
// read limit. Folders a scan skips are left out.
function writeFilesAtRef(book, git, ref, target) {
  fs.mkdirSync(target, { recursive: true });
  const { files, symlinks } = filesAtRef(git, ref);
  const place = (entry) => placeOf(target, entry.name);
  const kept = files.filter((entry) => place(entry) !== null);
  const sizes = blobSizes(book, kept.map((entry) => entry.hash), ref, FLAG);
  let batch = [];
  let bytes = 0;
  const flush = () => {
    const contents = batch.length === 0 ? [] : catBlobs(book, batch.map(({ entry }) => entry.hash), ref, FLAG);
    batch.forEach(({ entry, size }, index) => {
      const markdown = entry.name.endsWith(".md");
      fs.writeFileSync(place(entry), markdown ? contents[index] : contents[index].subarray(0, IMAGE_SIGNATURE_BYTES));
      fs.truncateSync(place(entry), size);
    });
    batch = [];
    bytes = 0;
  };
  kept.forEach((entry, index) => {
    const size = sizes[index];
    fs.mkdirSync(path.dirname(place(entry)), { recursive: true });
    const read = entry.name.endsWith(".md") ? size <= MAX_READ_BYTES : IMAGE_EXTENSIONS.test(entry.name) && size <= BATCH_BYTES;
    if (!read) {
      fs.writeFileSync(place(entry), "");
      fs.truncateSync(place(entry), size);
      return;
    }
    if (bytes + size > BATCH_BYTES) {
      flush();
    }
    batch.push({ entry, size });
    bytes += size;
  });
  flush();
  // Last, so no file is written through one.
  const links = symlinks.filter((entry) => place(entry) !== null);
  for (const entry of links) {
    fs.mkdirSync(path.dirname(place(entry)), { recursive: true });
  }
  const texts = links.length === 0 ? [] : catBlobs(book, links.map((entry) => entry.hash), ref, FLAG);
  links.forEach((entry, index) => {
    try {
      fs.symlinkSync(texts[index].toString("utf8"), place(entry));
    } catch {
      // Windows may not let this user make a symlink. A check ignores the
      // file a symlink names, so at most its warning looks new.
    }
  });
}

// Where a file named by git goes under `target`, or null for one in a folder
// a scan skips or, on Windows, one whose name could lead out of `target`.
function placeOf(target, name) {
  const parts = name.split("/");
  if (parts.slice(0, -1).some((part) => part.startsWith(".") || SKIPPED_SCAN_DIRECTORIES.has(part))) {
    return null;
  }
  const file = path.join(target, ...parts);
  const portable = path.sep === "/" || !/[\\:]/.test(name);
  return portable && isPathInside(target, file) ? file : null;
}

function comparableChapters(project) {
  return project.chapters.map((chapter) => comparableChapter(chapter.id, readMarkdown(chapter.file, project.root)));
}

// The chapters whose id changed, as a map from the old id to the current
// one, or to null for a chapter that is gone. Chapters pair as story compare
// pairs them. A planned chapter has no prose to pair by, so it pairs with
// the only planned chapter of the same title before it pairs by id.
function movedChapters(previous, current) {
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
  const moved = new Map(previous.map((old) => [old.id, null]));
  for (const [old, now] of pairs) {
    if (old.id === now.id) {
      moved.delete(old.id);
    } else {
      moved.set(old.id, now.id);
    }
  }
  return moved;
}

const CHAPTER_ID = /(?<![\p{L}\p{N}-])chapter-\d+(?![\p{L}\p{N}])/gu;

// Text from the old version with the chapter ids, and the scene ids that
// start with them, that those chapters have now.
function withCurrentIds(text, moved) {
  return text.replace(CHAPTER_ID, (id) => {
    const now = moved.get(id);
    return now === undefined ? id : now ?? `(gone) ${id}`;
  });
}

const NUMBERS = /(?<![\p{L}\p{N}-])\d+(?![\p{L}\p{N}-])/gu;

// What makes two findings the same one, from the most exact to the least.
// A line number moves with the text above it. A count in a message, such as
// "planted in chapter-01, 3 chapters ago" or the index of a list entry,
// changes as the book grows, so within a file it does not make a finding
// new either. Findings pair one to one, so a second copy of an earlier
// finding is new.
const IDENTITIES = [
  (finding) => withoutReferenceHint(finding),
  (finding) => withoutLineNumbers(finding),
  (finding) => (finding.file === null ? null : withoutLineNumbers(finding).replace(NUMBERS, "#"))
];

function identified(finding) {
  return { code: finding.code, file: finding.file ?? "", texts: IDENTITIES.map((identity) => identity(finding)) };
}

// Pairs findings with those of the old version, both as identified() gives
// them, and returns what is left of each. An earlier one is looked for under
// the chapter ids its chapters have now.
function unmatched(current, earlier, moved) {
  let left = current;
  let pool = earlier;
  for (let index = 0; index < IDENTITIES.length; index += 1) {
    const keyOf = ({ code, file, texts }, ids) => (texts[index] === null ? null : [code, withCurrentIds(file, ids), withCurrentIds(texts[index], ids)].join("\n"));
    const waiting = new Map();
    for (const entry of pool) {
      const key = keyOf(entry, moved);
      if (waiting.has(key)) {
        waiting.get(key).push(entry);
      } else {
        waiting.set(key, [entry]);
      }
    }
    const matched = new Set();
    left = left.filter((entry) => {
      const key = keyOf(entry, NOT_MOVED);
      const match = key === null ? undefined : waiting.get(key)?.pop();
      return match === undefined || !matched.add(match);
    });
    pool = pool.filter((entry) => !matched.has(entry));
  }
  return { current: left, earlier: pool };
}

const NOT_MOVED = new Map();

// The current findings the old version's check did not report, by check. The
// level does not matter: a warning that story.md now makes an error was
// there before. A finding that was dismissed then and is reported now is
// new, and a dismissed one is listed only when it is new.
function newFindings(current, then) {
  const checks = Object.values(current);
  const entries = (findings) => findings.map((finding) => ({ ...identified(finding), finding }));
  const errors = checks.flatMap((check) => check.errors);
  const warnings = checks.flatMap((check) => check.warnings);
  const reported = unmatched(entries([...errors, ...warnings]), [...then.errors, ...then.warnings], then.moved);
  const dismissed = unmatched(entries(checks.flatMap((check) => check.dismissed.map((entry) => entry.finding))), [...reported.earlier, ...then.dismissed], then.moved);
  const fresh = new Set([...reported.current, ...dismissed.current].map((entry) => entry.finding));
  const gone = new Set(reported.earlier);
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
