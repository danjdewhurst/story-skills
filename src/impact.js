// story impact: what a proposed change would break. The change runs on a
// scratch copy of the project (previewChanges, the copy --dry-run uses), with
// story check run on that copy before and after it, and only the findings
// the change adds or clears are reported. The project itself is only read:
// its lock is not taken, and the change, its undo log, and its reindex are
// all written in the copy.
import { readTextFile, writeFile } from "./files.js";
import { scenePath, unmatched, withChapterNumbers } from "./finding-ids.js";
import { withoutLineNumbers } from "./finding-locations.js";
import { warn, withoutReferenceHint } from "./findings.js";
import { parseFrontmatter, replaceFrontmatter } from "./frontmatter.js";
import { usageError } from "./exit-codes.js";
import { escapeRegExp, footnoteLabel } from "./markdown.js";
import { chapterChronology } from "./chronology.js";
import { idText } from "./continuity.js";
import { sortProgressions } from "./progressions.js";
import { reindexProject } from "./mutate-maintenance.js";
import { existingChapter } from "./mutate-restructure.js";
import { previewChanges } from "./preview.js";
import { projectCheck } from "./report.js";
import { assertProjectParses, entityConfig, relative, requireKebabId, scanProject } from "./scan.js";

// Runs `change(copyRoot)` on a copy of the project at `root`, between two
// runs of story check on that copy, and returns what changed: the change's
// own result and warnings, the files it changed (relative to the project),
// each finding the change added, cleared, or carried over, by severity and
// with its check, and the counts before and after. Both checks read the same
// copy, so a finding the copy alone would raise is in both and cancels out.
// Each check reads the story.md severity and exemptions of the copy as it is
// then (`overridesAt`), so an exemption the change rewrites (move follows a
// renumbered chapter there) applies after it as in the real run. `strict`
// makes an added warning fail the run as an added error does, as check
// --strict fails on warnings.
export function projectImpact(root, change, { overridesAt, strict = false }) {
  const tracking = { moved: new Map(), footnotes: new Map() };
  const { result, changes } = previewChanges(root, (copyRoot) => {
    const before = projectCheck(copyRoot, { overrides: overridesAt(copyRoot) });
    const outcome = change(copyRoot, tracking);
    const after = projectCheck(copyRoot, { overrides: overridesAt(copyRoot) });
    return { outcome, before, after };
  });
  const { outcome, before, after } = result;
  const added = { errors: [], warnings: [] };
  const cleared = { errors: [], warnings: [] };
  const carried = { errors: [], warnings: [] };
  const identify = impactIdentifier(outcome, tracking);
  for (const severity of ["errors", "warnings"]) {
    // Match under the actual destinations first. A split can put a new
    // chapter in the very file whose old finding moved to the next one.
    const was = taggedFindings(before, severity).map((finding) => identify(finding, true));
    const now = taggedFindings(after, severity).map((finding) => identify(finding, false));
    const carry = (old, current) => {
      if (findingKey(old.finding) !== findingKey(current.finding)) {
        carried[severity].push(current.finding);
      }
    };
    let remaining = unmatched(now, was, tracking.moved, carry);
    // Either half can contain a finding from the split chapter. Try the
    // second only after the first has claimed its unchanged findings.
    if (outcome.newId && outcome.renumbered !== undefined) {
      const second = new Map(tracking.moved).set(outcome.id, outcome.newId);
      remaining = unmatched(remaining.current, remaining.earlier, second, carry);
    }
    added[severity] = remaining.current.map((entry) => entry.finding);
    cleared[severity] = remaining.earlier.map((entry) => entry.finding);
  }
  return {
    root: before.root,
    ok: added.errors.length === 0 && (!strict || added.warnings.length === 0),
    strict,
    outcome,
    changes,
    added,
    cleared,
    carried,
    before: counts(before),
    after: counts(after)
  };
}

// A check result's findings of one severity, each with the check that
// reported it, as story check --json names it.
function taggedFindings(result, severity) {
  // A simulated edit can move fields or create them only on the scratch
  // copy. Do not direct the writer to those lines in the live manuscript.
  return Object.entries(result.findings).flatMap(([check, found]) => found[severity].map(({ locations, todoLine, ...finding }) => ({ ...finding, check })));
}

function findingKey(finding) {
  return [finding.check, finding.code, finding.file ?? "", finding.chapter ?? "", withoutReferenceHint(finding)].join("\n");
}

// Apply each move once, only to the old findings. Split and merge record
// the chapters and individual scenes they moved during the simulation.
function impactIdentifier(outcome, { moved, footnotes }) {
  const chapters = outcome.renumbered !== undefined || (outcome.kind === "chapter" && outcome.moved);
  let rename;
  let renameDir;
  if (outcome.mergedId) {
    moved.set(outcome.mergedId, outcome.id);
  }
  if (outcome.oldId && outcome.oldId !== outcome.id) {
    if (outcome.moved && outcome.kind === "scene") {
      moved.set(scenePath(outcome.oldId), outcome.id);
    } else if (outcome.moved && /^chapter-\d+$/.test(outcome.oldId)) {
      moved.set(outcome.oldId, outcome.id);
    } else {
      renameDir = entityConfig(outcome.kind).dir;
      rename = new RegExp(`(?<![\\p{L}\\p{N}-])${escapeRegExp(outcome.oldId)}(?![\\p{L}\\p{N}-])`, "gu");
    }
  }
  return (finding, earlier) => {
    let file = finding.file ?? "";
    const message = withoutLineNumbers(finding);
    let text = chapters ? withChapterNumbers(finding.code, message) : message;
    if (earlier && footnotes.size && file === `chapters/${outcome.mergedId}.md` && (finding.code === "missing-footnote" || finding.code === "unused-footnote")) {
      text = text.replace(/\[\^([^\[\]\s]+)\]/g, (marker, label) => {
        const renamed = footnotes.get(footnoteLabel(label));
        return renamed ? `[^${renamed}]` : marker;
      });
    }
    if (earlier && rename) {
      if (file === `${renameDir}/${outcome.oldId}.md`) {
        file = `${renameDir}/${outcome.id}.md`;
      }
      // The file and death chapter can have the same id as the character.
      if (finding.code === "posthumous-appearance" && outcome.kind === "character") {
        text = text.replace(` lists ${outcome.oldId}, who died in `, ` lists ${outcome.id}, who died in `);
      } else {
        text = text.replace(rename, outcome.id);
      }
    }
    // The quoted prose may be a given name or another short form. There
    // is only one such warning per character and chapter.
    if (outcome.prose && finding.code === "named-not-listed") {
      text = text.replace(/ \(".*"\) but does not list/s, " but does not list");
    }
    // A state finding's chapter can follow the scene named in its message
    // even while its file stays continuity/state.md.
    const code = [finding.check, finding.code].join("\n");
    return { finding, code, file, texts: rename ? [text, message] : [text], tally: 1 };
  };
}

function counts(result) {
  return { errors: result.errors.length, warnings: result.warnings.length, dismissed: result.dismissed.length };
}

// The frontmatter that records a death in `chapter`, as
// character-management records one: died-in and status deceased; for a
// character already dead and revived before that chapter, a status
// progression to deceased from it, which continuity reads as a second death,
// with died-in and revived-in kept. A death at or before a revival moves the
// first death, and the revival still sets the status. A death in an outline
// chapter is planned, so the status stays until the chapter is drafted.
function deathFields(project, data, chapter) {
  const died = idText(data["died-in"]);
  const revived = idText(data["revived-in"]);
  const status = chapter.status === "outline" ? {} : { status: "deceased" };
  if (revived === "") {
    return { "died-in": chapter.id, ...status };
  }
  const chronology = chapterChronology(project);
  if (died === "" || !chronology.after(chapter.id, revived)) {
    return { "died-in": chapter.id };
  }
  const list = Array.isArray(data.progressions) ? [...data.progressions] : [];
  const index = list.findIndex((entry) => entry?.field === "status" && idText(entry.from) === chapter.id);
  if (index !== -1) {
    list[index] = { ...list[index], value: "deceased" };
    return { progressions: list, ...status };
  }
  list.push({ from: chapter.id, field: "status", value: "deceased" });
  return { progressions: sortProgressions(list, chronology.linear ?? chronology), ...status };
}

// story impact die: the character dies in a chapter. Sets the character's
// died-in to the chapter (a second death after a revival: see deathFields)
// and status to deceased, as continuity asks of a
// written death (death-status-mismatch), and reindexes, so the registry's
// status column follows. Only story impact runs it, on its copy, so it keeps
// no undo log. A death in an outline chapter is planned: the status stays as
// it is until the chapter is drafted, and continuity checks no cast against
// the death until then, so that is said (planned-death).
export function markDeath(root, options) {
  const project = scanProject(root);
  assertProjectParses(project, "test a death");
  const id = String(options.id ?? "").trim();
  if (!id) {
    throw usageError("impact die requires a character id and a chapter id: story impact die <character-id> <chapter-id>");
  }
  requireKebabId(id, "character id");
  const character = project.characters.find((entry) => entry.id === id);
  if (!character) {
    throw usageError(`character ${id} does not exist`);
  }
  const chapter = existingChapter(project, options.chapter, "impact die requires a chapter id: story impact die <character-id> <chapter-id>");
  const text = readTextFile(character.file);
  const { data } = parseFrontmatter(text, character.file);
  // A planned death keeps the status the drafted chapters give the
  // character, as character-management records one.
  const next = { ...data, ...deathFields(project, data, chapter) };
  const changed = [];
  if (JSON.stringify(next) !== JSON.stringify(data)) {
    writeFile(character.file, replaceFrontmatter(text, next), { root: project.root });
    changed.push(character.file, ...reindexProject(project.root).changed);
  }
  const warnings = chapter.status === "outline"
    ? [warn("planned-death", `${relative(project, chapter.file)} is an outline chapter, so continuity treats a death there as planned and checks no later cast against it until the chapter is drafted`, relative(project, chapter.file))]
    : [];
  return { kind: "character", id, chapter: chapter.id, file: character.file, changed, warnings };
}
