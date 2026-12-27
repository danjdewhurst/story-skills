// Entity references the mutation commands rewrite: reference fields and
// links, bare chapter and scene ids, exemption entries, and backlinks.
import fs from "node:fs";
import path from "node:path";
import { idText } from "./continuity.js";
import { FRONTMATTER_PATTERN, parseFrontmatter, replaceFrontmatter } from "./frontmatter.js";
import {
  assertSafeProjectPath,
  fileIdentity,
  lstatIfExists,
  projectPath,
  readTextFile,
  writeFile
} from "./files.js";
import { escapeRegExp } from "./markdown.js";
import { warn } from "./findings.js";
import { EXEMPTIONS_FILE, exemptionFile } from "./exemptions.js";
import { queryFiltersNaming, retargetFilter } from "./list.js";
import { projectError, usageError } from "./exit-codes.js";
import { samplePath } from "./validate-files.js";
import {
  REGISTRY_FILES,
  mapOutsideLinks,
  idTokenPattern,
  entityConfig,
  REFERENCE_FIELD_KINDS,
  isKebabId,
  LINK_DEFINITION_PATTERN,
  inlineLinkTargets,
  registryHint,
  markdownFiles,
  MAX_SCAN_FILE_BYTES,
  MAX_SCAN_FILES,
  readMarkdown,
  ENTITY_SCAN_DIRS,
  SOURCE_ROOT_FILES,
  STYLE_SHEET_FILE,
  existingStyleData,
  asArray
} from "./scan.js";

// Kinds that share a reference field with `kind` (owner and controlled-by
// name a character or a faction; mentions a character or an artifact).
function kindsSharingFields(kind) {
  const shared = new Map();
  for (const [field, kinds] of Object.entries(REFERENCE_FIELD_KINDS)) {
    if (!kinds.includes(kind)) {
      continue;
    }
    for (const other of kinds) {
      if (other !== kind) {
        shared.set(other, (shared.get(other) ?? []).concat(field));
      }
    }
  }
  return shared;
}

// An id already used by a kind that shares a reference field would make
// those references ambiguous, and rename and remove skip ambiguous
// references, so a later rename or its undo would leave them on the other
// entity, with only a warning.
export function assertUnambiguousId(root, kind, id) {
  for (const [other, fields] of kindsSharingFields(kind)) {
    if (fs.existsSync(path.join(root, entityConfig(other).dir, `${id}.md`))) {
      throw usageError(`${id} is already a ${other} id, and ${fields.join(" and ")} references could not tell the ${kind} from the ${other}. Choose another name, or pass --id`);
    }
  }
}

// A field that can name another kind too (mentions, owner, controlled-by)
// is left alone by rename and remove when an entity of that kind has the
// same id, since the reference could mean either. Lists each file that holds
// such references, with the fields they are in, so the writer can check
// which entity each one meant; `newId` is the rename's new id, or null for a
// remove. Values match as rename and remove match them, so an unquoted
// `owner: 1984` counts.
export function ambiguousReferenceWarnings(root, kind, id, excludedFile, newId = null) {
  const warnings = [];
  const probe = `${id}-ambiguous-probe`;
  for (const [other, fields] of kindsSharingFields(kind)) {
    if (!fs.existsSync(path.join(root, entityConfig(other).dir, `${id}.md`))) {
      continue;
    }
    const found = new Map();
    for (const field of fields) {
      const context = { ...entityReferenceContext(root, kind, id), isReferenceKey: (key) => key === field };
      const plan = planReferenceRewrites(root, context, new Map([[excludedFile, null]]), (value) => (idText(value) === id ? probe : value), (body) => body);
      for (const file of plan.keys()) {
        const shown = projectPath(root, file);
        found.set(shown, (found.get(shown) ?? []).concat(field));
      }
    }
    if (found.size === 0) {
      continue;
    }
    const files = [...found.keys()].sort();
    const listed = files.map((file) => `${file} (${found.get(file).join(", ")})`).join(", ");
    const action = newId === null ? `remove left them alone, so they now name the ${other}: delete any that meant the ${kind}` : `rename left them alone, so they now name the ${other}: change any that meant the ${kind} to ${newId}`;
    warnings.push(warn("ambiguous-references", `references to ${id} in ${listed} could mean the ${kind} or ${other} ${id}, and ${action}`, files.length === 1 ? files[0] : null));
  }
  return warnings;
}

// The exemption keys that name ids and paths as text: a pattern quotes
// finding text, file is a path, and chapter is a chapter id.
export const EXEMPTION_TEXT_KEYS = ["pattern", "file", "chapter"];

// The mapping entries of the exemptions log, with their indexes.
export function exemptionEntries(root) {
  const filePath = path.join(root, EXEMPTIONS_FILE);
  try {
    const entries = readMarkdown(filePath, root).data.exemptions;
    return Array.isArray(entries)
      ? entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry && typeof entry === "object" && !Array.isArray(entry))
      : [];
  } catch {
    return [];
  }
}

// A path in a finding identifies the kind even when a bare id is ambiguous.
// Match the whole path first so an id like "clues" cannot rename a folder.
const SEPARATOR = String.raw`[/\\]`;
const ENTITY_DIR = [...new Set(ENTITY_SCAN_DIRS.flatMap((dir) => [dir, path.posix.basename(dir)]))].map((dir) => escapeRegExp(dir).replaceAll("/", SEPARATOR)).join("|");
const ENTITY_PATH = String.raw`(${ENTITY_DIR})${SEPARATOR}([^/\\\s]+?)(?:\.md|(?:\.m?)?$)`;

export function followExemptionEntry(entry, kind, oldId, newId) {
  const renamed = { ...entry };
  const dir = entityConfig(kind).dir.replace(/\\/g, "/");
  const scene = new RegExp(`^${escapeRegExp(oldId)}-scene-\\d+$`);
  const followPath = (file, folder, id) => {
    const directory = folder.replaceAll("\\", "/");
    if (((directory === dir || directory === path.posix.basename(dir)) && id === oldId) || (kind === "chapter" && directory === "scenes" && scene.test(id))) {
      const start = folder.length + 1;
      return file.slice(0, start) + newId + file.slice(start + oldId.length);
    }
    return file;
  };
  if (typeof entry.pattern === "string") {
    const token = idTokenPattern(`${escapeRegExp(oldId)}(?:-scene-\\d+)?`);
    const mentions = new RegExp(`${ENTITY_PATH}|${token.source}`, "gu");
    renamed.pattern = entry.pattern.replace(mentions, (match, folder, id) => {
      if (folder === undefined) {
        return newId + match.slice(oldId.length);
      }
      return followPath(match, folder, id);
    });
  }
  const file = typeof entry.file === "string" ? exemptionFile(entry.file) : null;
  if (file?.endsWith(".md")) {
    const followed = followPath(file, path.posix.dirname(file), path.posix.basename(file, ".md"));
    if (followed !== file) {
      renamed.file = followed;
    }
  }
  if (kind === "chapter" && entry.chapter === oldId) {
    renamed.chapter = newId;
  }
  const sceneChapter = (id) => /^(.+)-scene-\d+$/.exec(id)?.[1];
  if (kind === "scene" && renamed.file !== entry.file && entry.chapter === sceneChapter(oldId) && sceneChapter(newId) !== undefined) {
    renamed.chapter = sceneChapter(newId);
  }
  return renamed;
}

// Exemption patterns quote finding text, which names ids and file paths
// (`chapters/chapter-01.md has POV ann`), and file and chapter keys name
// them outright. When rename or move changes an id, the entries naming it
// follow, so a dismissal stays with its finding instead of resurfacing, or
// later dismissing whatever takes the old id.
export function followExemptionPatterns(root, plan, kind, oldId, newId) {
  followMovedExemptions(root, plan, kind, new Map([[oldId, newId]]));
}

export function followMovedExemptions(root, plan, kind, ids) {
  const filePath = path.join(root, EXEMPTIONS_FILE);
  if (!plan.has(filePath) && !lstatIfExists(filePath)) {
    return;
  }
  const text = plan.get(filePath) ?? plan.originals?.get(filePath) ?? readTextFile(filePath);
  // The plan already parsed it: a broken exemptions file stops the command.
  const data = parseFrontmatter(text, filePath).data;
  if (!Array.isArray(data.exemptions)) {
    return;
  }
  let changed = false;
  const exemptions = data.exemptions.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return entry;
    }
    let renamed = entry;
    for (const [oldId, newId] of ids) {
      renamed = followExemptionEntry(renamed, kind, oldId, newId);
    }
    // The ordinary reference pass already mapped chapter once. Only
    // patterns and paths still need to follow a chapter shift.
    if (kind === "chapter" && Object.hasOwn(entry, "chapter")) renamed.chapter = entry.chapter;
    changed ||= EXEMPTION_TEXT_KEYS.some((key) => renamed[key] !== entry[key]);
    return renamed;
  });
  if (changed) {
    if (!plan.has(filePath)) {
      plan.originals?.set(filePath, text);
    }
    plan.set(filePath, replaceFrontmatter(text, { ...data, exemptions }));
  }
}

// A chapter move changes its scenes' ids too. Apply all changes to the
// same parsed story.md, preserving the rest of each filter as written.
export function followQueryFilters(root, plan, kind, oldId, newId, sceneMoves = []) {
  const moves = [{ context: entityReferenceContext(root, kind, oldId), newId }, ...sceneMoves];
  followMovedFilters(root, plan, moves);
}

export function followMovedFilters(root, plan, moves) {
  const filePath = path.join(root, "story.md");
  const text = plan.get(filePath) ?? plan.originals?.get(filePath) ?? readTextFile(filePath);
  // The plan already parsed it: a broken story.md stops the command.
  const data = parseFrontmatter(text, filePath).data;
  let changed = false;
  for (const items of [data.queries, data.checks]) {
    for (const move of moves) {
      for (const { item, positions } of queryFiltersNaming(items, move.context)) {
        for (const position of positions) {
          item.where[position] = retargetFilter(item.where[position], move.newId);
        }
        changed = true;
      }
    }
  }
  if (!changed) {
    return;
  }
  if (!plan.has(filePath)) {
    plan.originals?.set(filePath, text);
  }
  plan.set(filePath, replaceFrontmatter(text, data));
}

// Whether a style sheet's `samples` list the chapter file `id` on its own,
// however the entry spells it (see samplePath). An absolute path is an error
// that validate reports, so it names none.
export function samplesChapter(root, samples, id) {
  return Array.isArray(samples) && samples.some((entry) => namesChapterFile(root, entry, id));
}

function namesChapterFile(root, entry, id) {
  return typeof entry === "string" && !path.isAbsolute(entry.trim())
    && samplePath(path.resolve(root, entry.trim())) === samplePath(path.join(root, "chapters", `${id}.md`));
}

// A style sheet can list an approved chapter as a prose sample. When move,
// split, or merge changes the chapter's id, the entry follows its text, so
// story prose never takes whichever chapter has the old number for the
// writer's own. An entry whose new file is listed already goes.
export function followSamples(root, plan, oldId, newId) {
  followMovedSamples(root, plan, new Map([[oldId, newId]]));
}

export function followMovedSamples(root, plan, ids) {
  const filePath = path.join(root, STYLE_SHEET_FILE);
  if (!lstatIfExists(filePath)) {
    return;
  }
  const text = plan.get(filePath) ?? plan.originals?.get(filePath) ?? readTextFile(filePath);
  // The plan already parsed it: a broken style sheet stops the command.
  const data = parseFrontmatter(text, filePath).data;
  if (!Array.isArray(data.samples)) return;
  const targets = new Map();
  for (const [id, newId] of ids) {
    targets.set(samplePath(path.join(root, "chapters", `${id}.md`)), newId);
  }
  const keys = data.samples.map((entry) => typeof entry === "string" && !path.isAbsolute(entry.trim())
    ? samplePath(path.resolve(root, entry.trim())) : null);
  const listed = new Set(keys.filter((key) => !targets.has(key)));
  const samples = [];
  let changed = false;
  for (const [index, entry] of data.samples.entries()) {
    const newId = targets.get(keys[index]);
    if (!newId) {
      samples.push(entry);
      continue;
    }
    changed = true;
    const name = `chapters/${newId}.md`;
    const key = samplePath(path.join(root, name));
    if (!listed.has(key)) samples.push(name);
    listed.add(key);
  }
  if (!changed) return;
  if (!plan.has(filePath)) {
    plan.originals.set(filePath, text);
  }
  plan.set(filePath, replaceFrontmatter(text, { ...data, samples }));
}

// The files besides `excludedFile` (when not null) that already reference
// `id` (a scheduled chapter, a planned character, a link left by remove): an
// entity given that id takes them over. `rename` finds bare ids, and
// `narrow` can leave some references out (withoutChoices).
export function adoptedReferenceFiles(root, kind, id, excludedFile, rename = renameIdText, narrow = (context) => context) {
  const context = narrow(entityReferenceContext(root, kind, id));
  const probe = `${id}-adopted-probe`;
  const numbered = kind === "chapter" || kind === "scene";
  const plan = planReferenceRewrites(root, context, new Map(excludedFile === null ? [] : [[excludedFile, null]]), idRenamer(id, probe), (body, file) => {
    const relinked = renameLinkTargets(root, file, body, context, probe);
    return numbered ? renameIdTokens(root, file, relinked, id, probe, rename) : relinked;
  });
  const files = new Set([...plan.keys()].map((file) => projectPath(root, file)));
  if (kind === "chapter" && samplesChapter(root, existingStyleData(root)?.samples, id)) {
    files.add(STYLE_SHEET_FILE);
  }
  return [...files].sort();
}

// Before a rename or move gives an entity `id`, warns about the references
// it takes over. `action` names the command: rename, move, or split or merge,
// which move chapters and scenes as move does. Only a warning, since an
// interrupted run that is rerun leaves the same references.
export function adoptedReferenceWarnings(root, kind, id, excludedFile, action) {
  const files = adoptedReferenceFiles(root, kind, id, excludedFile);
  if (files.length === 0) {
    return [];
  }
  return [warn("adopted-references", `${id} was already referenced before this ${action}, and those references now point at the ${action === "rename" ? "renamed" : "moved"} ${kind}: ${files.join(", ")}. Check them`)];
}

// links lets an abandoned promise, clue, or question keep the chapter-NN it
// was planned for, so a new chapter with that id adopts the cut thread. move
// and rename report every adopted reference; add chapter and split's new
// chapter report these (split refuses any other reference to the id).
export function abandonedThreadFiles(project, chapterId) {
  return [...project.promises, ...project.clues, ...project.questions]
    .filter((entry) => entry.status === "abandoned" && [entry.planted, entry.payoff, entry.introduced].includes(chapterId))
    .map((entry) => projectPath(project.root, entry.file))
    .sort();
}

export function abandonedThreadWarnings(project, chapterId) {
  const files = abandonedThreadFiles(project, chapterId);
  if (files.length === 0) {
    return [];
  }
  return [warn("adopted-references", `${chapterId} was already named by abandoned threads, and those references now point at the new chapter: ${files.join(", ")}. Clear them if the cut threads do not belong there`)];
}

export function idRenamer(oldId, newId) {
  return (value) => (value === oldId ? newId : value);
}

// Bare chapter and scene ids in plot/timeline.md and arc bodies, which links
// checks, and in the plot/_index.md theme tracking table follow the move. `chapter-03` never matches inside `chapter-03-scene-01`
// unless the whole scene id is the one moving, and scene ids of a moved chapter
// (`chapter-03-scene-02`) follow it too.
// The registries whose bodies hold bare ids that people write.
export const ID_TOKEN_REGISTRIES = new Set(["plot/timeline.md", "plot/_index.md"]);

function hasIdTokens(root, file) {
  const relativePath = projectPath(root, file);
  return ID_TOKEN_REGISTRIES.has(relativePath) || path.posix.dirname(relativePath) === "plot/arcs";
}

export function renameIdTokens(root, file, body, oldId, newId, rename = renameIdText) {
  if (!hasIdTokens(root, file)) {
    return body;
  }
  // Link destinations were already handled by renameLinkTargets, and a URL
  // or a path into another book is not this book's id.
  return mapOutsideLinks(body, (text) => rename(text, oldId, newId));
}

// Replaces whole-token chapter id `oldId` in text, but not the scene ids
// that start with it.
export function renameChapterIdText(text, oldId, newId) {
  return text.replace(idTokenPattern(escapeRegExp(oldId)), newId);
}

// Replaces whole-token `oldId` in text, and the scene ids of a chapter id.
function renameIdText(text, oldId, newId) {
  return text.replace(idTokenPattern(`${escapeRegExp(oldId)}(-scene-\\d+)?`), `${newId}$1`);
}

// Nested mapping lists whose entries are identified by one reference key.
// Removing the entity named by that key drops the whole entry; removing an
// entity named by any other key only clears that field.
const ENTRY_IDENTITY_FIELDS = {
  relationships: "character",
  "character-state": "character",
  "knowledge-state": "character",
  "object-state": "artifact",
  // A progression takes effect from a chapter; see transformReferences.
  progressions: "from",
  routes: "to",
  distances: "to",
  choices: "to"
};

// The kind a nested `to` names, by the list it sits in: a location's route
// or distance leads to a location, a chapter's choice to a chapter.
const NESTED_TO_KINDS = { routes: "location", distances: "location", choices: "chapter" };

// A directory walk can return "Scenes" on a case-insensitive volume. On a
// case-sensitive one that spelling can be a separate folder of notes.
function isSceneFile(root, file) {
  if (!file || path.basename(file) === "_index.md") {
    return false;
  }
  const folder = path.dirname(file);
  const scenes = path.join(root, "scenes");
  if (folder === scenes) {
    return true;
  }
  if (folder.toLowerCase() !== scenes.toLowerCase()) {
    return false;
  }
  const actual = fileIdentity(folder);
  return actual !== null && actual === fileIdentity(scenes);
}

// The editor and project edits must agree about which values are ids.
// A custom target field is ordinary text outside a scene's state changes.
export function referenceFieldKinds(key, listKey, root, file) {
  if (key === "pov" && root && file === path.join(root, "story.md")) {
    return undefined;
  }
  if (key === "to") {
    return Object.hasOwn(NESTED_TO_KINDS, listKey) ? [NESTED_TO_KINDS[listKey]] : undefined;
  }
  if (key === "target") {
    return listKey === "state-changes" && isSceneFile(root, file) ? ["artifact"] : undefined;
  }
  return Object.hasOwn(REFERENCE_FIELD_KINDS, key) ? REFERENCE_FIELD_KINDS[key] : undefined;
}

// Describes the entity being renamed or removed. A frontmatter key counts as
// a reference to it only when the key can point at its kind. A key that may
// point at several kinds (owner, controlled-by, mentions) is left alone when
// another of those kinds has an entity with the same id, because the
// reference is then ambiguous (see ambiguousReferenceWarnings).
export function entityReferenceContext(root, kind, id) {
  const otherExists = new Map();
  const existsAs = (other) => {
    if (!otherExists.has(other)) {
      otherExists.set(other, fs.existsSync(path.join(root, entityConfig(other).dir, `${id}.md`)));
    }
    return otherExists.get(other);
  };
  return {
    id,
    kind,
    entityFile: path.resolve(root, entityConfig(kind).dir, `${id}.md`),
    isReferenceKey: (key, listKey, file) => {
      const kinds = referenceFieldKinds(key, listKey, root, file) ?? [];
      return kinds.includes(kind) && !kinds.some((other) => other !== kind && existsAs(other));
    }
  };
}

// Resolves a markdown link target in `file` to an absolute path, or null for
// external links and bare anchors.
export function resolveLinkTarget(root, file, target) {
  const text = String(target).trim();
  const destination = /^<([^>]*)>/.exec(text)?.[1] ?? text.split(/\s+/, 1)[0];
  const cleaned = destination.split("#")[0].split("?")[0];
  // A URL with a scheme, or a protocol-relative one, is not a project file.
  if (cleaned === "" || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(cleaned)) {
    return null;
  }
  let decoded = cleaned;
  try {
    decoded = decodeURIComponent(cleaned);
  } catch {
    decoded = cleaned;
  }
  return decoded.startsWith("/")
    ? path.resolve(root, `.${decoded}`)
    : path.resolve(path.dirname(file), decoded);
}

// Where the file name is in a link target that names `id`'s file, as
// [start, end], or null. The name may be percent-encoded, as
// resolveLinkTarget reads it.
function targetFileName(target, id) {
  const destination = /^\s*(?:<[^>]*|\S*)/.exec(target)[0];
  const filePart = /^[^#?]*/.exec(destination)[0];
  const start = /^(?:.*(?:\/|%2F)|\s*<?)/is.exec(filePart)[0].length;
  let name = filePart.slice(start);
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not percent-encoded, only a name with a % in it.
  }
  return name === `${id}.md` ? [start, filePart.length] : null;
}

// `body` with each link to the entity's file pointing at `newId`, and the
// text of an inline link too where it is the bare id.
export function renameLinkTargets(root, file, body, context, newId) {
  return rewriteLinkTargets(body, (target) => resolveLinkTarget(root, file, target) === context.entityFile
    ? { id: context.id, newId } : null);
}

// Resolve each original target once, even when several files shift together.
export function rewriteLinkTargets(body, lookup, renameTokens) {
  const shiftedLabels = new Set();
  const nameIn = (target) => {
    const move = lookup(target);
    const name = move && targetFileName(target, move.id);
    return name ? { ...move, name } : null;
  };
  let result = "";
  let position = 0;
  const replace = (start, end, text) => {
    result += body.slice(position, start) + text;
    position = end;
  };
  for (const [start, end] of inlineLinkTargets(body)) {
    const move = nameIn(body.slice(start, end));
    if (move) {
      const { id, newId, name } = move;
      const open = start - 2;
      const text = open - id.length;
      if (text > position && body[text - 1] === "[" && body.startsWith(id, text)) {
        // Record the output offset so the registry pass cannot shift this label twice.
        shiftedLabels.add(result.length + text - position);
        replace(text, open, newId);
      }
      replace(start + name[0], start + name[1], `${newId}.md`);
    }
  }
  result += body.slice(position);
  if (renameTokens) {
    result = mapOutsideLinks(result, (text, offset) => renameTokens(text, offset, shiftedLabels));
  }
  return result.replace(LINK_DEFINITION_PATTERN, (match, open, label, target) => {
    const move = nameIn(target);
    if (!move) return match;
    const { name, newId } = move;
    const start = match.length - target.length;
    return `${match.slice(0, start + name[0])}${newId}.md${match.slice(start + name[1])}`;
  });
}

// Chapter shifts and their writable-file probes use the same lookup.
// A bare scene id follows its chapter even without a scene record. A link
// follows only a file that actually moves.
export function numberedBodyRenamer(root, moves, ids) {
  const destinations = new Map(moves.map(({ context, newId }) => [context.entityFile, { id: context.id, newId }]));
  const token = idTokenPattern("[a-z0-9]+(?:-[a-z0-9]+)*");
  const rename = (text, offset, shiftedLabels) => text.replace(token, (id, index) => {
    if (shiftedLabels.has(offset + index)) return id;
    if (ids.has(id)) return ids.get(id);
    const scene = /^(.+)(-scene-\d+)$/.exec(id);
    return scene && ids.has(scene[1]) ? ids.get(scene[1]) + scene[2] : id;
  });
  return (body, file) => {
    const lookup = (target) => destinations.get(resolveLinkTarget(root, file, target));
    return rewriteLinkTargets(body, lookup, hasIdTokens(root, file) ? rename : null);
  };
}

export function replaceEntityReferences(root, kind, oldId, newId, overrides) {
  const context = entityReferenceContext(root, kind, oldId);
  return planReferenceRewrites(root, context, overrides,
    (value) => (idText(value) === oldId ? newId : value),
    (body, file) => renameLinkTargets(root, file, body, context, newId));
}

// `narrow` can leave some references out, as in adoptedReferenceFiles.
export function removeEntityReferences(root, kind, id, overrides, narrow = (context) => context) {
  const context = narrow(entityReferenceContext(root, kind, id));
  return planReferenceRewrites(root, context, overrides, (value) => (idText(value) === id ? null : value), (body) => body);
}

// Reads and rewrites every markdown file in memory before anything is written,
// so an unparsable file aborts the command with the project untouched. Returns
// a Map of file path to new contents; `overrides` supplies in-memory contents
// for files that are about to change (or null for files about to be deleted).
export function planReferenceRewrites(root, context, overrides, transform, transformBody) {
  const plan = new Map();
  // The text each rewrite was planned from, so a file saved meanwhile is not
  // overwritten.
  plan.originals = new Map();
  const storyFile = path.join(root, "story.md");
  let otherFiles = 0;
  for (const file of markdownFiles(root, { maxFiles: Infinity })) {
    const override = overrides?.has(file) ? overrides.get(file) : undefined;
    if (override === null) {
      continue;
    }
    const sourceFile = isProjectSourceFile(root, file);
    let text = override;
    if (text === undefined) {
      assertSafeProjectPath(file, root);
      // Notes outside the project model past the scan limits (an oversized
      // clipping, a huge research dump) are skipped, as validate ignores them.
      if (!sourceFile) {
        otherFiles += 1;
        if (otherFiles > MAX_SCAN_FILES || fs.lstatSync(file).size > MAX_SCAN_FILE_BYTES) {
          continue;
        }
      }
      text = readTextFile(file);
      plan.originals.set(file, text);
    }
    const match = FRONTMATTER_PATTERN.exec(text);
    if (!match && sourceFile) {
      const label = projectPath(root, file);
      throw projectError(`${label} is missing YAML frontmatter${registryHint(label)}; nothing was changed`);
    }
    let header = "";
    let body = text;
    if (match) {
      header = match[0];
      body = text.slice(match[0].length);
      // story.md pov is a narrative mode (first, third-limited), not an id.
      if (file !== storyFile) {
        let data = null;
        try {
          data = parseFrontmatter(text, file).data;
        } catch (error) {
          // A note outside the project model may use YAML the CLI does not
          // parse; only its body links are rewritten.
          if (sourceFile) {
            const label = projectPath(root, file);
            throw projectError(`${label}: ${error.message}${registryHint(label)}; nothing was changed`);
          }
        }
        if (data !== null) {
          let nextData = transformReferences(data, transform, context, file);
          if (context.kind === "chapter") {
            nextData = reconcileChapterStatuses(data, nextData);
          }
          if (JSON.stringify(nextData) !== JSON.stringify(data)) {
            header = replaceFrontmatter(header, nextData);
          }
        }
      }
    }
    const next = `${header}${transformBody(body, file)}`;
    if (next !== text || override !== undefined) {
      plan.set(file, next);
    }
  }
  return plan;
}

// Entity files and registries always carry frontmatter, so one without it is
// broken and must not be skipped. Other markdown (a README, drafts) may be
// plain.
// Only entity files, registries, and the fixed project files count: notes
// a skill keeps beside them (continuity/motifs.md, continuity/theme-audit.md)
// may be plain markdown.
const FRONTMATTER_FILES = new Set([
  "plot/timeline.md",
  "continuity/state.md",
  "continuity/exemptions.md"
]);

export { REFERENCE_FIELD_KINDS, REGISTRY_FILES };

function isProjectSourceFile(root, file) {
  const relativePath = projectPath(root, file);
  return SOURCE_ROOT_FILES.has(relativePath)
    || FRONTMATTER_FILES.has(relativePath)
    || REGISTRY_FILES.has(relativePath)
    || ENTITY_SCAN_DIRS.includes(path.posix.dirname(relativePath));
}

// Clearing a removed chapter from a promise, clue, or question also walks
// back a status that claimed the cleared chapter had happened.
function reconcileChapterStatuses(before, after) {
  const next = { ...after };
  if (before.planted && !next.planted && (next.status === "planted" || next.status === "paid-off")) {
    next.status = "planned";
  }
  if (before.payoff && !next.payoff && next.status === "paid-off") {
    next.status = "planted";
  }
  if (before.resolved && !next.resolved && (next.status === "answered" || next.status === "resolved")) {
    next.status = "open";
  }
  return next;
}

function transformReferences(data, transform, context, file, identityKey = null, listKey = null) {
  const next = {};
  // A `__proto__:` key is kept as an own property, as the parser keeps it.
  const set = (key, value) => Object.defineProperty(next, key, { value, enumerable: true, configurable: true, writable: true });
  // A route's or distance's `to` names a location and a choice's `to` a chapter; `to`
  // anywhere else is left alone. A progression's `from` names a chapter, and
  // its `value` is a reference when the field it changes is one (a
  // character's arc, a location's controlled-by).
  const progression = identityKey === "from";
  const isReference = (key) => (progression && key === "value" ? typeof data.field === "string" && context.isReferenceKey(data.field) : context.isReferenceKey(key, listKey, file))
    || (key === "from" && progression && context.kind === "chapter");
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      const items = [];
      const childIdentity = Object.hasOwn(ENTRY_IDENTITY_FIELDS, key) ? ENTRY_IDENTITY_FIELDS[key] : null;
      for (const item of value) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const mapped = transformReferences(item, transform, context, file, childIdentity, key);
          if (mapped !== null) {
            items.push(mapped);
          }
        } else if (isReference(key)) {
          const mapped = transform(item);
          if (mapped !== null) {
            items.push(mapped);
          }
        } else {
          items.push(item);
        }
      }
      // A merge can turn two different chapter references into one. Keep
      // the first position and leave unrelated duplicates and objects alone.
      if (context.mergeInto && isReference(key) && value.includes(context.id) && value.includes(context.mergeInto)) {
        const first = items.indexOf(context.mergeInto);
        set(key, items.filter((item, index) => item !== context.mergeInto || index === first));
      } else {
        set(key, items);
      }
      continue;
    }

    if (isReference(key)) {
      const mapped = transform(value);
      if (mapped === null) {
        // A removed id that identifies a nested entry (a relationship's
        // character, a state entry's character or artifact) drops the whole
        // entry; any other reference field is cleared in place, a
        // progression's value included, so the change stays on record.
        if (identityKey !== null && key === identityKey) {
          return null;
        }
        set(key, "");
        continue;
      }
      set(key, mapped);
      continue;
    }

    set(key, value);
  }
  return next;
}

export function applyEntityBacklinks(root, kind, id, data) {
  if (kind === "location") {
    for (const characterId of asArray(data["notable-characters"])) {
      if (isKebabId(characterId)) {
        addFrontmatterListValue(root, `characters/${characterId}.md`, "locations", id);
      }
    }
  }

  if (kind === "scene" && isKebabId(data.chapter)) {
    // The chapter lists everyone and everywhere its scenes use; continuity
    // warns when it does not. Unknown ids stay on the scene only, where
    // links reports them once.
    const chapterFile = `chapters/${data.chapter}.md`;
    const exists = (dir, id) => fs.existsSync(path.join(root, dir, `${id}.md`));
    if (isKebabId(data.location) && exists("worldbuilding/locations", data.location)) {
      addFrontmatterListValue(root, chapterFile, "locations", data.location);
    }
    const chapterPath = path.join(root, chapterFile);
    const mentions = fs.existsSync(chapterPath) ? asArray(readMarkdown(chapterPath, root).data.mentions) : [];
    for (const characterId of asArray(data.characters)) {
      if (isKebabId(characterId) && exists("characters", characterId) && !mentions.includes(characterId)) {
        addFrontmatterListValue(root, chapterFile, "characters", characterId);
      }
    }
  }

  if (kind === "character") {
    for (const locationId of asArray(data.locations)) {
      if (isKebabId(locationId)) {
        addFrontmatterListValue(root, path.join("worldbuilding", "locations", `${locationId}.md`), "notable-characters", id);
      }
    }
  }
}

function addFrontmatterListValue(root, relativePath, field, value) {
  const filePath = path.join(root, relativePath);
  if (!fs.existsSync(filePath) || !value) {
    return;
  }

  assertSafeProjectPath(filePath, root);
  const markdown = readMarkdown(filePath, root);
  const list = asArray(markdown.data[field]);
  if (!list.includes(value)) {
    writeFile(filePath, replaceFrontmatter(markdown.rawMarkdown, {
      ...markdown.data,
      [field]: list.concat(value)
    }), { root, unchangedFrom: markdown.rawMarkdown });
  }
}
