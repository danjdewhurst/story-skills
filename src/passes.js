import { err } from "./findings.js";
import { editDistance } from "./edit-distance.js";
import { usageError } from "./exit-codes.js";

// Named revision passes kept in story.md `revision-passes`. A revision works
// best as separate passes, each looking for one kind of problem, from the
// largest (structure) to the smallest (proof). The ladder is a default; any
// kebab-case pass name is allowed.

export const PROSE_CONTINUITY = "prose-continuity";
export const PASS_STATUSES = new Set(["pending", "in-progress", "done"]);

export const DEFAULT_PASSES = [
  { pass: "structure", focus: "Order of events, act turns, scenes that do not change anything", checks: ["story timeline", "story pacing", "story diagram arcs"] },
  { pass: "character", focus: "Wants, arcs, motivation, and who knows what when", checks: ["story voices", "story knowledge <id> --at <chapter>", "story diagram relationships"] },
  { pass: "theme", focus: "Premise, counter-premise, motifs, and the lie/truth arc", checks: ["story report"] },
  { pass: "continuity", focus: "Deaths, props, travel, promises, clues, and backlinks", checks: ["story continuity", "story clues", "story links"] },
  { pass: "pacing", focus: "Scene outcomes, sequels, chapter hooks, and chapter lengths", checks: ["story pacing"] },
  { pass: "line", focus: "Sentence-level clarity, rhythm, and distinct voices", checks: ["story prose", "story voices"] },
  { pass: "copyedit", focus: "Spelling, usage, and consistency against the style sheet", checks: ["story prose"] },
  { pass: "proof", focus: "Typos and layout in the built book", checks: ["story build --format print", "story build --format html"] }
];

// Check commands that take the project only as --path: their first argument
// is something else (a diagram kind, a character id).
const PATH_FLAG_CHECKS = new Set(["diagram", "knowledge"]);

// A pass's check commands, pointed at the project `where` (a shell word) so
// each one can be run as printed from the folder `story next` ran in.
export function passChecks(entry, where = ".") {
  return entry.checks.map((check) => {
    if (where === ".") {
      return check;
    }
    const [story, name, ...rest] = check.split(" ");
    if (PATH_FLAG_CHECKS.has(name)) {
      return `${check} --path ${where}`;
    }
    return [story, name, where, ...rest].join(" ");
  });
}

const DEFAULTS = new Map(DEFAULT_PASSES.map((entry) => [entry.pass, entry]));

export function readPasses(storyData) {
  const raw = storyData["revision-passes"];
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry) && typeof entry.pass === "string")
    .map((entry) => ({ pass: entry.pass, status: typeof entry.status === "string" ? entry.status : "pending" }));
}

export function validatePasses(data, label, errors) {
  const raw = data["revision-passes"];
  if (raw === undefined) {
    return;
  }
  if (!Array.isArray(raw)) {
    errors.push(err("field-not-list", `${label} frontmatter field revision-passes must be a list`, label));
    return;
  }
  const seen = new Set();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(err("field-invalid-items", `${label} frontmatter field revision-passes must contain objects`, label));
      continue;
    }
    if (typeof entry.pass !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.pass)) {
      errors.push(err("id-not-kebab", `${label} revision pass ${entry.pass ?? "(missing)"} must be a kebab-case name`, label));
      continue;
    }
    if (seen.has(entry.pass)) {
      errors.push(err("duplicate-pass", `${label} lists revision pass ${entry.pass} more than once`, label));
    }
    seen.add(entry.pass);
    const hash = entry["reviewed-hash"];
    if (label !== "story.md" && hash !== undefined && (typeof hash !== "string" || !/^[a-f0-9]{12}$/.test(hash))) {
      errors.push(err("unsupported-value", `${label} revision pass ${entry.pass} needs a 12-digit hexadecimal reviewed-hash`, label));
    }
    if (entry.status !== undefined && !PASS_STATUSES.has(entry.status)) {
      errors.push(err("unsupported-value", `${label} revision pass ${entry.pass} has unsupported status ${entry.status}`, label));
    }
  }
}

// Returns the new pass list for one change: --init adds the missing default
// passes after any existing ones; --start and --done set one pass's status,
// adding it if it is new.
export function updatePasses(passes, change) {
  const next = passes.map((entry) => ({ ...entry }));
  if (change.init) {
    for (const entry of DEFAULT_PASSES) {
      if (!next.some((existing) => existing.pass === entry.pass)) {
        next.push({ pass: entry.pass, status: "pending" });
      }
    }
  }
  for (const [name, status] of [[change.start, "in-progress"], [change.done, "done"]]) {
    if (name === undefined) {
      continue;
    }
    if (typeof name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
      throw usageError(`Revision pass names must be kebab-case, got ${name}`);
    }
    const existing = next.find((entry) => entry.pass === name);
    if (existing) {
      existing.status = status;
    } else {
      next.push({ pass: name, status });
    }
  }
  return next;
}

// Whether a frontmatter value is as good as not set: a merge fills it in.
export function isBlankValue(value) {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

// The revision passes of two merged chapters, the first chapter's before the
// second's, with one entry for each pass, as far on as the less advanced of
// the two. The merged text is new, so a pass done in both keeps a
// reviewed-hash of the text as it was, which shows it as stale. A done pass
// with no such hash could not show that, so it is reopened. A field only the
// second has, or the first left blank, such as a note, is kept. Returns { passes,
// reopened, conflicts }: `reopened` holds the entries that are no longer done,
// and `conflicts` names the fields the two set differently, where the first
// chapter's value stays.
export function mergeChapterPasses(passes) {
  // An unsupported status sorts first, so it stays for validate to report.
  const rank = (entry) => [...PASS_STATUSES].indexOf(entry.status ?? "pending");
  const named = new Map();
  for (const entry of passes) {
    if (typeof entry?.pass === "string") {
      named.set(entry.pass, (named.get(entry.pass) ?? []).concat(entry));
    }
  }
  const reopened = [];
  const conflicts = [];
  const merged = passes.flatMap((first) => {
    const same = named.get(first?.pass);
    if (same === undefined) {
      return [first];
    }
    if (same[0] !== first) {
      return [];
    }
    const entry = { ...first };
    for (const [key, value] of same.slice(1).flatMap((other) => Object.entries(other))) {
      if (key === "status" || key === "reviewed-hash") {
        continue;
      }
      if (!Object.hasOwn(entry, key) || isBlankValue(entry[key])) {
        // Defined, not assigned, so a field named __proto__ is kept too.
        Object.defineProperty(entry, key, { value, writable: true, enumerable: true, configurable: true });
      } else if (!isBlankValue(value) && JSON.stringify(entry[key]) !== JSON.stringify(value)) {
        conflicts.push(`${key} ${JSON.stringify(value)} of revision pass ${first.pass}`);
      }
    }
    const status = same.reduce((low, other) => (rank(other) < rank(low) ? other : low)).status ?? "pending";
    const hash = same.find((other) => other["reviewed-hash"])?.["reviewed-hash"];
    if (!same.some((other) => other.status === "done")) {
      return [status === (entry.status ?? "pending") ? entry : { ...entry, status }];
    }
    if (status === "done" && hash !== undefined) {
      return [{ ...entry, "reviewed-hash": hash }];
    }
    const { "reviewed-hash": dropped, ...kept } = entry;
    const next = { ...kept, status: status === "done" ? "pending" : status };
    reopened.push(next);
    return [next];
  });
  return { passes: merged, reopened, conflicts };
}

// Notes for passes that --start or --done created: a name outside the
// default ladder may be a typo, so name the closest default pass.
export function addedPassNotes(before, after, chapter = false) {
  const known = new Set(before.map((entry) => entry.pass));
  if (chapter) known.add(PROSE_CONTINUITY);
  const candidates = chapter ? [...DEFAULT_PASSES, { pass: PROSE_CONTINUITY }] : DEFAULT_PASSES;
  return after
    .filter((entry) => !known.has(entry.pass) && !DEFAULTS.has(entry.pass))
    .map((entry) => {
      const closest = candidates.find((candidate) => editDistance(candidate.pass, entry.pass) <= 2);
      return `Added custom pass ${entry.pass}, which is not in the default ladder${closest ? `; did you mean ${closest.pass}?` : ""}`;
    });
}

export function nextPass(passes) {
  return passes.find((entry) => entry.status === "in-progress") ?? passes.find((entry) => entry.status !== "done") ?? null;
}

// `command` is how the user runs passes on this project, such as
// `story passes` or `story passes drafts/book`.
export function formatPasses(passes, command = "story passes") {
  const lines = [];
  if (passes.length === 0) {
    lines.push(`Revision passes: none recorded. Run ${command} --init to add the default ladder:`, "");
    for (const entry of DEFAULT_PASSES) {
      lines.push(`- ${entry.pass}: ${entry.focus} (${entry.checks.join(", ")})`);
    }
    return `${lines.join("\n")}\n`;
  }
  const done = passes.filter((entry) => entry.status === "done").length;
  lines.push(`Revision passes: ${done} of ${passes.length} done`, "");
  for (const entry of passes) {
    const mark = entry.status === "stale" ? "[!]" : entry.status === "done" ? "[x]" : entry.status === "in-progress" ? "[~]" : "[ ]";
    const known = DEFAULTS.get(entry.pass);
    const detail = known ? ` - ${known.focus} (${known.checks.join(", ")})` : "";
    lines.push(`${mark} ${entry.pass}${entry.status === "stale" ? " (stale)" : ""}${detail}`);
  }
  const upcoming = nextPass(passes);
  lines.push("", upcoming === null ? "All passes done." : `Next: ${upcoming.pass}${upcoming.status === "in-progress" ? " (in progress)" : ""}; mark it with ${command} --done ${upcoming.pass}`);
  return `${lines.join("\n")}\n`;
}
