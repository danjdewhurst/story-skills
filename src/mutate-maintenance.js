// story reindex, wordcount, and migrate, and fixProject, the safe repairs
// doctor --fix applies.
import fs from "node:fs";
import path from "node:path";
import { registryBuilders, registryContent } from "./registry-content.js";
import { FRONTMATTER_OPENING_PATTERN, parseFrontmatter, replaceFrontmatter } from "./frontmatter.js";
import { planChanges, projectPath, readTextFile, recordChanges, writeFile } from "./files.js";
import { chapterProse, characterCount, wordCount } from "./markdown.js";
import { EXIT_CODES, projectError } from "./exit-codes.js";
import { projectActions } from "./report.js";
import { undoInterruptedChange } from "./undo.js";
import {
  existingStoryData,
  REGISTRY_FILES,
  STORY_SCHEMA_VERSION,
  PROJECT_DIRECTORIES,
  MATTER_DIR,
  RESEARCH_DIR,
  deriveStoryId,
  scanProject,
  assertProjectParses,
  newerSchemaVersion,
  newerSchemaMessage,
  timeline,
  sceneIndex,
  continuityState,
  questionIndex,
  promiseIndex,
  clueIndex,
  glossaryIndex,
  requireStoryFile,
  readMarkdown,
  safeRead
} from "./scan.js";
import { ensureDirectory, ensureFile, assertWritable, writeChanged } from "./mutate-writes.js";

export function reindexProject(root) {
  const project = scanProject(root);
  assertProjectParses(project, "reindex");
  const changed = [];
  const at = (...parts) => path.join(project.root, ...parts);
  const existingPlot = readRegistrySource(at("plot", "_index.md"), project.root);
  let plotStructure = "three-act";
  if (fs.existsSync(at("plot", "_index.md"))) {
    plotStructure = parseFrontmatter(existingPlot, "plot/_index.md").data.structure ?? "three-act";
  }

  for (const [file, build] of registryBuilders(project, plotStructure)) {
    const dir = path.dirname(file);
    if ((dir === MATTER_DIR || dir === RESEARCH_DIR) && !fs.existsSync(at(dir))) continue;
    const filePath = at(file);
    const raw = fs.existsSync(filePath) ? safeRead(filePath, project.root) : null;
    const contents = registryContent((raw ?? "").replace(/\r\n/g, "\n"), build);
    writeChanged(filePath, raw?.includes("\r\n") ? contents.replace(/\n/g, "\r\n") : contents, raw, changed, project.root);
  }
  refreshStoryField(at("plot", "timeline.md"), project.storyId, changed, project.root);
  refreshStoryField(at("continuity", "state.md"), project.storyId, changed, project.root);

  return { changed };
}

function readRegistrySource(filePath, root) {
  return safeRead(filePath, root).replace(/\r\n/g, "\n");
}

function refreshStoryField(filePath, storyId, changed, root) {
  if (!fs.existsSync(filePath)) {
    return;
  }
  let raw;
  try {
    raw = readTextFile(filePath);
  } catch {
    return;
  }
  let parsed;
  try {
    parsed = parseFrontmatter(raw, filePath);
  } catch {
    return;
  }
  if (parsed.data.story === storyId) {
    return;
  }
  writeChanged(filePath, replaceFrontmatter(raw, {
    ...parsed.data,
    story: storyId
  }), raw, changed, root);
}

export function computeWordCounts(root, options = {}) {
  const project = scanProject(root);
  assertProjectParses(project, "count words");
  const characters = project.unit.name === "characters";
  const chapters = [];
  // A chapter whose recorded count is out of date is rewritten by --write.
  const needsCount = (chapter) => chapter.declaredWordCount !== chapter.wordCount || chapter.declaredCount !== chapter.count;
  // Every chapter --write rewrites is checked first, and so is each registry
  // the reindex after them rewrites (a planned run writes nothing), so a
  // read-only file stops the command before any chapter changes.
  if (options.write) {
    assertWritable(project.root, project.chapters.filter(needsCount).map((chapter) => chapter.file), [], { logged: false });
    planChanges(project.root, () => reindexProject(project.root));
  }

  for (const chapter of project.chapters) {
    chapters.push({
      number: chapter.number,
      title: chapter.title,
      file: projectPath(project.root, chapter.file),
      wordCount: chapter.wordCount,
      ...(characters ? { characterCount: chapter.count } : {}),
      // A verse chapter also counts its lines (see verseLineCount).
      ...(chapter.verse ? { lineCount: chapter.lineCount } : {})
    });

    // A project counted in characters records character-count beside
    // word-count.
    if (options.write && needsCount(chapter)) {
      const markdown = readMarkdown(chapter.file, project.root);
      const prose = chapterProse(markdown.body);
      // An editor saving the chapter meanwhile keeps its save.
      writeFile(chapter.file, replaceFrontmatter(markdown.rawMarkdown, {
        ...markdown.data,
        "word-count": wordCount(prose),
        ...(characters ? { "character-count": characterCount(prose) } : {})
      }), { root: project.root, unchangedFrom: markdown.rawMarkdown });
    }
  }

  if (options.write) {
    reindexProject(project.root);
  }

  // `total` is in the count unit: a book counted in characters says so with
  // `unit`, and its chapters carry characterCount. A book with verse
  // chapters adds `lines`, their lines in all.
  const verse = chapters.filter((chapter) => chapter.lineCount !== undefined);
  return {
    ...(characters ? { unit: "characters" } : {}),
    chapters,
    total: chapters.reduce((sum, chapter) => sum + (characters ? chapter.characterCount : chapter.wordCount), 0),
    ...(verse.length > 0 ? { lines: verse.reduce((sum, chapter) => sum + chapter.lineCount, 0) } : {})
  };
}

export function migrateProject(root) {
  const projectRoot = path.resolve(root);
  const storyPath = requireStoryFile(projectRoot);
  // Scan first, so an unparseable story.md is reported by name like any other
  // file that stops migrate.
  assertProjectParses(scanProject(projectRoot), "migrate");
  const story = readMarkdown(storyPath, projectRoot);
  const newerVersion = newerSchemaVersion(story.data["schema-version"]);
  if (newerVersion !== null) {
    throw projectError(newerSchemaMessage(newerVersion));
  }
  const storyId = deriveStoryId(story.data.title, projectRoot);
  const upgrading = story.data["schema-version"] !== STORY_SCHEMA_VERSION;
  const changed = [];

  // Entity folders start empty and git does not keep empty folders, so a
  // clone of a current project lacks some. validate does not require them
  // and add makes the one it writes into, so only an upgrade restores them.
  for (const directory of upgrading ? PROJECT_DIRECTORIES : []) {
    ensureDirectory(path.join(projectRoot, directory), changed, projectRoot);
  }

  ensureFile(path.join(projectRoot, "plot", "timeline.md"), timeline(storyId), changed, projectRoot);
  ensureFile(path.join(projectRoot, "scenes", "_index.md"), sceneIndex(storyId, []), changed, projectRoot);
  ensureFile(path.join(projectRoot, "continuity", "state.md"), continuityState(storyId), changed, projectRoot);
  ensureFile(path.join(projectRoot, "continuity", "questions", "_index.md"), questionIndex(storyId, []), changed, projectRoot);
  ensureFile(path.join(projectRoot, "continuity", "promises", "_index.md"), promiseIndex(storyId, []), changed, projectRoot);
  ensureFile(path.join(projectRoot, "continuity", "clues", "_index.md"), clueIndex(storyId, []), changed, projectRoot);
  ensureFile(path.join(projectRoot, "glossary", "_index.md"), glossaryIndex(storyId, []), changed, projectRoot);

  if (upgrading) {
    writeFile(storyPath, replaceFrontmatter(story.rawMarkdown, {
      ...story.data,
      "schema-version": STORY_SCHEMA_VERSION
    }), { root: projectRoot, unchangedFrom: story.rawMarkdown });
    changed.push(storyPath);
  }

  const reindexed = reindexProject(projectRoot);
  return { root: projectRoot, changed: changed.concat(reindexed.changed) };
}

// The repairs `story doctor --fix` applies, in order. Each runs only when
// the diagnosis raised one of its codes (a warning story.md severity turned
// off is not raised), rewrites only registries and frontmatter the CLI
// maintains, never prose, and changes nothing when run again. migrate only
// adds missing folders and starter files and sets schema-version, so it is
// safe; it and wordcount --write both reindex when they finish, so reindex
// runs on its own only when neither did.
const DOCTOR_REPAIRS = [
  { command: "migrate", codes: ["schema-version-mismatch", "missing-required-path", "missing-field"],
    matches: (finding, root) => finding.code !== "missing-field" || (finding.file === "story.md" && existingStoryData(root)?.["schema-version"] === undefined),
    run: (root) => migrateProject(root) },
  { command: "wordcount --write", codes: ["stale-word-count"], run: (root) => computeWordCounts(root, { write: true }) },
  { command: "reindex", codes: ["stale-registry", "story-id-mismatch", "missing-field", "unreadable-file"],
    matches: reindexFinding,
    run: (root) => reindexProject(root) }
];

// Never infer a safe overwrite from an arbitrary read or YAML error.
function reindexFinding({ code, file }, root) {
  if (code !== "missing-field" && code !== "unreadable-file") return true;
  if (!REGISTRY_FILES.has(file) || !file.endsWith("/_index.md")) return false;
  if (code === "missing-field") return true;
  if (file === "plot/_index.md") return false; // reindex must read its structure
  try {
    // A registry with no header keeps its body as Markdown. Leave an
    // unclosed header or invalid YAML for the writer to repair.
    return !FRONTMATTER_OPENING_PATTERN.test(safeRead(path.join(root, file), root));
  } catch {
    return false;
  }
}

// story doctor --fix: diagnoses the project, applies the safe repairs the
// findings call for, and diagnoses it again, all under the project lock
// runCli holds, so the report is what remains for the writer to do.
// Returns that second diagnosis (see projectActions) with `repairs`, one {
// command, codes, changes } per repair run, and `stopped`, the message of
// the error that stopped a repair (a file that does not parse), after
// which none of the later ones is tried; null when every due repair ran.
// A change a split, merge, move, rename, or remove left part way is put
// back first (command `undo`), needing no file to parse, and the other
// repairs are chosen from the project it puts back.
export function fixProject(root, options = {}) {
  let before = projectActions(root, options);
  const repairs = [];
  let stopped = null;
  if (before.validation.errors.some(({ code }) => code === "interrupted-change")) {
    stopped = runRepair(root, { command: "undo", codes: ["interrupted-change"], run: undoInterruptedChange }, repairs);
    before = projectActions(root, options);
  }
  const raised = [...before.validation.errors, ...before.validation.warnings];
  const due = DOCTOR_REPAIRS
    .map((repair) => {
      const codes = repair.codes.filter((code) => raised.some((finding) =>
        finding.code === code && (!repair.matches || repair.matches(finding, root))));
      return { ...repair, codes };
    })
    .filter((repair) => repair.codes.length > 0);
  try {
    if (stopped === null && due.length > 0) {
      assertRepairable(root);
    }
  } catch (error) {
    stopped = projectErrorMessage(error);
  }
  for (const repair of stopped === null ? due : []) {
    if (repair.command === "reindex" && repairs.some((entry) => entry.command !== "undo")) {
      continue;
    }
    stopped = runRepair(root, repair, repairs);
    if (stopped !== null) {
      break;
    }
  }
  const after = repairs.length > 0 ? projectActions(root, options) : before;
  return { ...after, repairs, stopped };
}

// Runs one repair, adding it to `repairs` with its changes, which are kept
// even when it stops part way, so the report lists every file written.
// Returns the message of the project error that stopped it, or null. Any
// other error (a refused write) is rethrown with `repairs` on it, so
// doctor --fix can still list the repairs made before it (see runDoctorFix).
function runRepair(root, repair, repairs) {
  const { result: error, changes } = recordChanges(root, () => {
    try {
      repair.run(root);
      return null;
    } catch (caught) {
      return caught;
    }
  });
  if (error === null || changes.length > 0) {
    repairs.push({ command: repair.command, codes: repair.codes, changes });
  }
  if (error !== null && typeof error === "object" && error.exitCode !== EXIT_CODES.project) {
    error.repairs = repairs;
  }
  return error === null ? null : projectErrorMessage(error);
}

// Every repair reindexes. Check all existing headers before any repair
// writes, including when an unrelated finding triggered the repair.
function assertRepairable(root) {
  const project = scanProject(root);
  assertProjectParses(project, "fix");
  for (const label of REGISTRY_FILES) {
    if (!label.endsWith("/_index.md")) continue;
    const file = path.join(project.root, label);
    if (!fs.existsSync(file)) continue;
    const source = readRegistrySource(file, project.root);
    if (label !== "plot/_index.md" && !FRONTMATTER_OPENING_PATTERN.test(source)) continue;
    try {
      const { data } = parseFrontmatter(source, label);
      if (label === "plot/_index.md" && (typeof data.structure !== "string" || !data.structure.trim())) {
        throw projectError("Set the plot structure before rebuilding the registry.");
      }
    } catch (error) {
      const message = String(error?.message);
      throw projectError(`Cannot fix: fix this file first (story validate reports it):\n- ${message.startsWith(label) ? message : `${label}: ${message}`}`);
    }
  }
}

// A project error (a file that does not parse) stops the repairs and is
// reported; any other error (a refused write, a lock) stops the command.
function projectErrorMessage(error) {
  if (error?.exitCode !== EXIT_CODES.project) {
    throw error;
  }
  return error.message;
}
