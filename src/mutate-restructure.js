// The checks and helpers story split and story merge share.
import { scenePath } from "./finding-ids.js";
import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter, replaceFrontmatter } from "./frontmatter.js";
import { assertWritable, lstatIfExists, readTextFile, recordChanges, writeFile } from "./files.js";
import {
  breaksParagraph,
  chapterProse,
  characterCount,
  isSceneBreakLine,
  maskMarkup,
  proseStart,
  wordCount
} from "./markdown.js";
import { EXEMPTIONS_FILE } from "./exemptions.js";
import { refusedError, usageError } from "./exit-codes.js";
import { scanProject, readMarkdown, canonicalChapterId, existingStyleData, requireKebabId, relative, STYLE_SHEET_FILE } from "./scan.js";
import { linearChapterChronology } from "./chronology.js";
import { commitMoves, writeReferencePlan } from "./mutate-writes.js";
import {
  adoptedReferenceWarnings,
  followMovedExemptions,
  followMovedFilters,
  followMovedSamples,
  entityReferenceContext,
  numberedBodyRenamer,
  planReferenceRewrites,
  samplesChapter,
  REGISTRY_FILES
} from "./mutate-references.js";
import { queryFiltersNaming } from "./list.js";
import { assertSceneNumbers, renumberChapter, reorderProgressions } from "./mutate-move.js";

// story split and story merge restructure chapters with the machinery move
// uses: the chapters after the change are renumbered together, scene
// records follow their text with moveScene, and references to a merged
// chapter are rewritten as move rewrites them. Every check runs before the
// first write. A split or merge is several steps, so one stopped part way
// is not finished where it stopped: its undo log stays (see withUndo), and a
// rerun puts back what it changed and starts again.
const RESTRUCTURE_HINT = "Some files were already changed: fix the problem and run the same command again, which puts them back and starts over, or run story doctor --fix to put them back";

// Runs the writes of a split or merge. When a step fails after earlier ones
// wrote, the error says so in place of any rerun hint the step gave, unless
// the error is marked `resumable` (a merge that put its last step back),
// whose hint says what a rerun does with the change. The checks before it
// leave little that can fail (a full disk, a file saved meanwhile), so it is
// exported for tests.
export function restructureWrites(root, write) {
  const { result: error, changes } = recordChanges(root, () => {
    try {
      write();
      return null;
    } catch (caught) {
      return caught;
    }
  });
  if (error !== null) {
    if (changes.length > 0 && !error.resumable) {
      error.hint = RESTRUCTURE_HINT;
    }
    throw error;
  }
}

export function existingChapter(project, value, missing) {
  const id = String(value ?? "").trim();
  if (!id) {
    throw usageError(missing);
  }
  requireKebabId(id, "chapter id");
  const chapter = project.chapters.find((entry) => entry.id === id);
  if (!chapter) {
    throw usageError(`chapter ${id} does not exist`);
  }
  return chapter;
}

// A chapter's `choices` entries as written, malformed ones included: only
// a missing field or an empty list means no choices, and any other value
// that is not a list (null, "", a word) is one malformed entry.
function choiceEntries(chapter) {
  return chapter.choices === undefined ? [] : Array.isArray(chapter.choices) ? chapter.choices : [chapter.choices];
}

// Every choice entry in the book, malformed ones included, each with its
// chapter, its index, and its `to` and `text` when they are text, else
// null: a renumbering rewrites the `to` of a list entry that names a
// renumbered chapter, whether or not the rest of the entry is valid.
export function bookChoices(project) {
  return project.chapters.flatMap((chapter) => choiceEntries(chapter).map((entry, index) => ({
    chapter,
    index,
    to: Array.isArray(chapter.choices) && typeof entry?.to === "string" ? entry.to : null,
    text: typeof entry?.text === "string" ? entry.text : null
  })));
}

// A choice as a refusal names it: its file and index.
function choiceLabel(project, chapter, index) {
  return `${relative(project, chapter.file)} choices[${index}]`;
}

// The items a refusal lists, the first few of them when there are many, so
// a book with thousands of choices still gets a message one can read.
const LISTED_ITEMS = 10;

export function listedItems(items) {
  return items.length <= LISTED_ITEMS ? items.join(", ") : `${items.slice(0, LISTED_ITEMS).join(", ")}, and ${items.length - LISTED_ITEMS} more`;
}

// Frontmatter text in a message, with control characters shown as U+FFFD
// so none reaches the terminal.
function shownText(text) {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "\ufffd");
}

// In a branching book a chapter's place comes from the choices that lead to
// it, and its own choices end it. A split or merge there is safe only when
// it changes where no choice leads and what text a choice ends: the
// chapters it splits or joins have no choices, and no choice leads to
// `folded`, the chapter a merge folds into the one before, since a reader
// who took it would land at the start of that one instead. A malformed
// choice counts in both, since the renumbering rewrites its `to` all the
// same. The renumbering rewrites every other `to`, as move does. Returns
// the book's choices: none in a linear book.
export function refuseUnsafeBranching(project, command, chapters, folded = null) {
  const choices = bookChoices(project);
  if (choices.length === 0) {
    return choices;
  }
  const own = choices.filter((choice) => chapters.includes(choice.chapter))
    .map((choice) => `${choiceLabel(project, choice.chapter, choice.index)}${choice.to === null ? "" : ` (to ${shownText(choice.to)})`}`);
  if (own.length > 0) {
    throw refusedError(`story ${command} works on a branching book only when ${command === "split" ? "the chapter it splits has" : "the chapters it merges have"} no choices, since a chapter's choices end it and a ${command} would change the passage they end: ${listedItems(own)}. Restructure the book by hand with story add chapter, story move, and story remove`);
  }
  const leading = choices.filter((choice) => choice.to === folded?.id).map((choice) => choiceLabel(project, choice.chapter, choice.index));
  if (leading.length > 0) {
    const [it, leads] = leading.length === 1 ? ["it", "leads"] : ["them", "lead"];
    throw refusedError(`story merge works on a branching book only when no choice leads to the chapter it folds into the one before, since a reader who took it would land at the start of ${chapters[0].id} instead: ${listedItems(leading)} ${leads} to ${folded.id}. Point ${it} at another chapter first, or restructure the book by hand with story add chapter, story move, and story remove`);
  }
  return choices;
}

// The choices whose `to` the renumbering of `run` by `step` rewrites, as
// { file, index, text, from, to }: each in its chapter's file after the
// renumbering, for the split or merge to list. `text` is null for a choice
// with none.
export function retargetedChoices(project, choices, run, step) {
  const renumbered = new Map(run.map((entry) => [entry.id, canonicalChapterId(entry.number + step)]));
  return choices.filter((choice) => renumbered.has(choice.to)).map((choice) => ({
    file: renumbered.has(choice.chapter.id) ? `chapters/${renumbered.get(choice.chapter.id)}.md` : relative(project, choice.chapter.file),
    index: choice.index,
    text: choice.text,
    from: choice.to,
    to: renumbered.get(choice.to)
  }));
}

// The chapters numbered `number`, `number + 1`, and so on up to the first
// gap: the run a split or merge renumbers by one. A gap stops it, so the
// rest of the book keeps its numbers.
export function followingRun(project, number) {
  const run = [];
  const byNumber = new Map();
  for (const chapter of project.chapters) {
    if (!byNumber.has(chapter.number)) byNumber.set(chapter.number, []);
    byNumber.get(chapter.number).push(chapter);
  }
  while (byNumber.has(number + run.length)) {
    const chapters = byNumber.get(number + run.length);
    if (chapters.length > 1) {
      throw refusedError(`${chapters.map((chapter) => relative(project, chapter.file)).join(" and ")} share chapter number ${chapters[0].number}: give each its own number first (story validate reports it)`);
    }
    run.push(chapters[0]);
  }
  return run;
}

function shiftOrder(run, step) {
  return step > 0 ? [...run].reverse() : run;
}

function shiftedSceneId(chapter, scene) {
  return `${chapter}-scene-${String(scene.scene).padStart(2, "0")}`;
}

// Plan references against the original ids. Commit in vacancy order so
// each guarded move has a free destination and the usual undo record.
export function shiftChapters(root, run, step, warnings, action, tracking) {
  if (!run.length) return;
  const project = scanProject(root);
  const ordered = shiftOrder(run, step);
  const ids = new Map(ordered.map(({ id, number }) => [id, canonicalChapterId(number + step)]));
  const groups = new Map(ordered.map(({ id }) => [id, []]));
  for (const scene of project.scenes) {
    groups.get(scene.chapter)?.push(scene);
    // A stationary scene can have a filename that looks like a shifted one.
    if (tracking && !groups.has(scene.chapter) && !tracking.moved.has(scenePath(scene.id))) {
      tracking.moved.set(scenePath(scene.id), scene.id);
    }
  }
  const overrides = new Map();
  const originals = new Map();
  const moves = [];
  const batches = [];
  for (const chapter of ordered) {
    const newId = ids.get(chapter.id);
    const markdown = readMarkdown(chapter.file, root);
    originals.set(chapter.file, markdown.rawMarkdown);
    overrides.set(chapter.file, renumberChapter(markdown, chapter, chapter.number + step));
    const batch = [];
    const add = (kind, entry, target) => {
      const context = entityReferenceContext(root, kind, entry.id);
      moves.push({ context, newId: target });
      tracking?.moved.set(kind === "scene" ? scenePath(entry.id) : entry.id, target);
      batch.push({ oldFile: entry.file, newFile: path.join(path.dirname(entry.file), `${target}.md`) });
    };
    add("chapter", chapter, newId);
    for (const scene of groups.get(chapter.id)) {
      add("scene", scene, shiftedSceneId(newId, scene));
    }
    batches.push(batch);
    // All references to an occupied destination follow its previous owner.
    if (!ids.has(newId)) {
      warnings.push(...adoptedReferenceWarnings(root, "chapter", newId, chapter.file, action));
    }
  }
  const plan = planReferenceRewrites(root, moves[0].context, overrides, (value) => ids.get(value) ?? value,
    numberedBodyRenamer(root, moves, ids));
  for (const [file, text] of originals) plan.originals.set(file, text);
  followMovedFilters(root, plan, moves);
  followMovedExemptions(root, plan, "chapter", ids);
  followMovedSamples(root, plan, ids);
  const state = path.join(root, "continuity", "state.md");
  if (plan.originals.has(state)) {
    const current = parseFrontmatter(plan.originals.get(state), state).data["current-chapter"];
    if (run.some((chapter) => chapter.number === current)) setCurrentChapter(root, current, current + step, plan);
  }
  const chapters = project.chapters.map((chapter) => ids.has(chapter.id)
    ? { ...chapter, id: ids.get(chapter.id), number: chapter.number + step } : chapter);
  const scenes = project.scenes.map((scene) => ({ ...scene, chapter: ids.get(scene.chapter) ?? scene.chapter }));
  reorderProgressions(project, plan, linearChapterChronology({ ...project, chapters, scenes }));

  // Only stationary files are written in place. Each move checks the
  // original bytes from this same plan before removing its source.
  const pending = batches.map((batch) => {
    const files = new Map();
    files.originals = plan.originals;
    for (const { oldFile } of batch) {
      if (plan.has(oldFile)) files.set(oldFile, plan.get(oldFile));
      plan.delete(oldFile);
    }
    return { files, batch };
  });
  assertWritable(root, [...plan.keys()]);
  writeReferencePlan(root, plan);
  for (const { files, batch } of pending) commitMoves(root, files, batch);
}

// The files a run of chapters and their scenes occupies.
export function chapterRunFiles(project, run) {
  const ids = new Set(run.map((chapter) => chapter.id));
  return [...run.map((chapter) => chapter.file), ...project.scenes.filter((scene) => ids.has(scene.chapter)).map((scene) => scene.file)];
}

// The length frontmatter for a chapter body: word-count, and character-count
// in a book counted in characters.
export function chapterLengthFields(body, unit) {
  const prose = chapterProse(body);
  return { "word-count": wordCount(prose), ...(unit.name === "characters" ? { "character-count": characterCount(prose) } : {}) };
}

// A file's own line ending for text the command generates.
export function withLineEndings(text, sample) {
  return sample.includes("\r\n") ? text.replace(/\r?\n/g, "\r\n") : text;
}

// The paragraphs of a chapter's prose: runs of lines that are not blank once
// comments and code fences are masked, so a scene break or a marker inside
// either never counts, and each scene-break line on its own, as builds read
// one even with text right above or below it (see breaksParagraph). Each
// has its offsets in the body, its first line's index in the body, its
// masked lines, and whether it is a scene break.
export function proseParagraphs(body) {
  const masked = maskMarkup(body);
  const start = proseStart(body, masked);
  const paragraphs = [];
  let offset = 0;
  let line = 0;
  let current = null;
  for (const text of masked.split("\n")) {
    const lineStart = offset;
    offset += text.length + 1;
    if (lineStart >= start && text.trim() !== "" && breaksParagraph(text)) {
      if (current) {
        paragraphs.push(current);
      }
      paragraphs.push({ start: lineStart, line, lines: [{ text, line }], end: lineStart + text.length });
      current = null;
    } else if (lineStart >= start && text.trim() !== "") {
      current ??= { start: lineStart, line, lines: [] };
      current.lines.push({ text, line });
      current.end = lineStart + text.length;
    } else if (current) {
      paragraphs.push(current);
      current = null;
    }
    line += 1;
  }
  if (current) {
    paragraphs.push(current);
  }
  for (const paragraph of paragraphs) {
    paragraph.sceneBreak = isSceneBreakLine(paragraph.lines.map((entry) => entry.text).join("\n"));
  }
  return paragraphs;
}

// Every file a rename of these chapter or scene ids rewrites: the reference
// fields, links, and bare ids move rewrites.
function rewrittenFiles(root, kind, ids) {
  if (ids.length === 0) return [];
  // Chapter and scene reference keys are unambiguous: no other kind
  // shares them. Probe the full set in one read of each file. Body links
  // still need the exact entity path, but any change puts the file in the
  // writable set. The probes are discarded before the actual moves.
  const contexts = ids.map((id) => entityReferenceContext(root, kind, id));
  const probes = new Map(ids.map((id) => [id, `${id}-restructure-probe`]));
  const plan = planReferenceRewrites(root, contexts[0], new Map(), (value) => probes.get(value) ?? value,
    numberedBodyRenamer(root, contexts.map((context) => ({ context, newId: probes.get(context.id) })), probes));
  // Saved filters live outside ordinary reference fields. Check story.md
  // before moving any chapter or scene.
  const files = [...plan.keys()];
  const story = path.join(root, "story.md");
  if (!plan.has(story)) {
    const data = parseFrontmatter(readTextFile(story), story).data;
    // Split and merge both keep the first chapter ID.
    const moving = kind === "chapter" ? contexts.slice(1) : contexts;
    if (moving.some((context) =>
      [data.queries, data.checks].some((items) => queryFiltersNaming(items, context).length > 0))) {
      files.push(story);
    }
  }
  // So do style-sheet.md samples.
  if (kind === "chapter") {
    const samples = existingStyleData(root)?.samples;
    if (contexts.slice(1).some(({ id }) => samplesChapter(root, samples, id))) {
      files.push(path.join(root, STYLE_SHEET_FILE));
    }
  }
  return files;
}

// Check the whole sequence before either command writes. Merge removes
// its second chapter first. Split creates its new half after the shifts.
export function assertRestructurable(project, { chapters, scenes, changed, created, run, removed, newId }) {
  const root = project.root;
  const involved = new Set(chapters);
  const step = removed ? -1 : 1;
  const ids = new Set(chapters);
  for (const chapter of run) ids.add(canonicalChapterId(chapter.number + step));
  if (newId) ids.add(newId);
  const groups = new Map(chapters.map((id) => [id, []]));
  assertSceneNumbers(root, project.scenes.filter((scene) => involved.has(scene.chapter)));
  for (const scene of project.scenes) {
    groups.get(scene.chapter)?.push(scene);
    const named = /^(.+)-scene-\d+$/.exec(scene.id)?.[1];
    const expected = shiftedSceneId(scene.chapter, scene);
    if (named !== undefined && (ids.has(scene.chapter) || ids.has(named)) && scene.id !== expected) {
      throw refusedError(`${relative(project, scene.file)} is scene ${scene.scene} of ${scene.chapter} by its frontmatter but not by its file name, so renumbering could collide with it: rename it to scenes/${expected}.md, or fix its chapter and scene fields, first`);
    }
  }
  const vacated = new Set();
  const vacate = (chapter) => {
    vacated.add(chapter.file);
    for (const scene of groups.get(chapter.id)) vacated.add(scene.file);
  };
  const check = (file) => {
    if (vacated.has(file) || !lstatIfExists(file)) return;
    const reason = path.dirname(file) === path.join(root, "chapters") && !involved.has(path.basename(file, ".md"))
      ? " and is not a chapter this command renumbers: fix it first (story validate reports it)" : "; nothing was changed";
    throw refusedError(`${relative(project, file)} already exists${reason}`);
  };
  if (removed) vacate(removed);
  for (const chapter of shiftOrder(run, step)) {
    const id = canonicalChapterId(chapter.number + step);
    if (id === chapter.id) throw usageError(`${id} is already chapter ${chapter.number + step}`);
    check(path.join(root, "chapters", `${id}.md`));
    for (const scene of groups.get(chapter.id)) check(path.join(root, "scenes", `${shiftedSceneId(id, scene)}.md`));
    vacate(chapter);
  }
  if (!removed) created.forEach(check);
  const fixed = [path.join("continuity", "state.md"), EXEMPTIONS_FILE, ...REGISTRY_FILES].map((file) => path.join(root, file));
  assertWritable(root, [...changed, ...rewrittenFiles(root, "chapter", chapters), ...rewrittenFiles(root, "scene", scenes), ...fixed], created);
}

// Sets continuity/state.md current-chapter to `to` when it holds `from`.
export function setCurrentChapter(root, from, to, plan = null) {
  const statePath = path.join(root, "continuity", "state.md");
  if (!fs.existsSync(statePath)) {
    return;
  }
  const text = plan?.get(statePath) ?? plan?.originals?.get(statePath) ?? readTextFile(statePath);
  const data = parseFrontmatter(text, statePath).data;
  if (data["current-chapter"] !== from) {
    return;
  }
  const next = replaceFrontmatter(text, { ...data, "current-chapter": to });
  if (plan) {
    if (!plan.has(statePath)) {
      plan.originals.set(statePath, text);
    }
    plan.set(statePath, next);
  } else {
    writeFile(statePath, next, { root, unchangedFrom: text });
  }
}
