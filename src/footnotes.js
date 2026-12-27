// Footnotes as chapters are joined and divided: labels belong to one
// chapter, so a merge or a collection keeps each chapter's notes apart, and
// a split keeps each note with its marker.
import { Buffer } from "node:buffer";
import { footnoteLabel, locateFootnotes, maskComments, maskMarkup, sourceIndent } from "./markdown.js";

// A numeric label this short stays an exact integer when it is counted on.
const NUMERIC_LABEL = /^\d{1,9}$/;

// The longest label a marker or definition is read with (FOOTNOTE_MARKER).
const MAX_LABEL = 999;

// `texts` (LF line ends) with the footnote labels of each later text that
// clash with an earlier one renamed, markers and definitions alike, so the
// joined text keeps every note with its own marker. A number becomes the
// next number no text uses, and any other label gets a -2, -3, and so on.
// Markers with no definition in their own text keep the label of a note no
// marker uses in its own: joining the texts puts the note back. `start` is
// where the prose starts in each text; left out, each is a chapter body and
// it is found.
export function separateFootnotes(texts, start, onRename) {
  const located = texts.map((text) => (text.includes("[^") ? locateFootnotes(text, start) : { definitions: [], markers: [] }));
  const taken = new Set(located.flatMap(({ definitions, markers }) => [...definitions, ...markers].map((entry) => footnoteLabel(entry.label))));
  let number = [...taken].reduce((highest, label) => (NUMERIC_LABEL.test(label) ? Math.max(highest, Number(label)) : highest), 0);
  const suffixes = new Map();
  const nextLabel = (label) => {
    if (NUMERIC_LABEL.test(label)) {
      number += 1;
      return String(number);
    }
    const suffix = (suffixes.get(footnoteLabel(label)) ?? 1) + 1;
    suffixes.set(footnoteLabel(label), suffix);
    const end = `-${suffix}`;
    // Cut between letters, never inside one that takes two code units.
    return `${label.slice(0, MAX_LABEL - end.length).replace(/[\uD800-\uDBFF]$/, "")}${end}`;
  };
  const freeLabel = (label) => {
    let free = nextLabel(label);
    while (taken.has(footnoteLabel(free))) {
      free = nextLabel(label);
    }
    taken.add(footnoteLabel(free));
    return free;
  };
  const joined = new Map();
  return texts.map((text, index) => {
    const { definitions, markers } = located[index];
    const own = new Map();
    for (const [entries, role] of [[definitions, "defined"], [markers, "used"]]) {
      for (const entry of entries) {
        const key = footnoteLabel(entry.label);
        own.set(key, { label: entry.label, defined: false, used: false, ...own.get(key), [role]: true });
      }
    }
    const renamed = new Map();
    for (const [key, roles] of own) {
      const before = joined.get(key);
      if (before !== undefined && clashes(before, roles)) {
        const label = freeLabel(roles.label);
        renamed.set(key, label);
        onRename?.(key, label);
      } else {
        joined.set(key, {
          defined: roles.defined || before?.defined === true,
          bound: (roles.defined && roles.used) || before?.bound === true
        });
      }
    }
    let result = "";
    let position = 0;
    for (const { label, labelStart } of [...definitions, ...markers].sort((left, right) => left.labelStart - right.labelStart)) {
      const next = renamed.get(footnoteLabel(label));
      if (next !== undefined) {
        result += text.slice(position, labelStart) + next;
        position = labelStart + label.length;
      }
    }
    return result + text.slice(position);
  });
}

// Whether a label means one thing in the texts `before` and another in the
// next one: both define it, or one has a note bound to its own markers.
function clashes(before, { defined, used }) {
  return (before.defined && defined) || before.bound || (defined && used);
}

// The two halves of a chapter body, `first` with its heading and `second`
// prose alone (both with LF line ends), with each footnote definition in
// the half that holds its marker, or in both when both do. Builds use the
// first definition of a label, so only that one moves, and it goes above
// any other definition of the label. A note no marker uses stays where it
// is. Returns { halves, lost }, where `lost` is the label of a marker that
// would lose its note, or null: a comment runs out of the note, or the half
// it moves to ends in a comment or HTML block that never closes.
export function divideFootnotes(first, second) {
  if (!first.includes("[^") || !second.includes("[^")) {
    return { halves: [first, second], lost: null };
  }
  const parts = [part(first), part(second, 0)];
  const { texts, lost } = distribute(parts);
  return { halves: lost === null ? texts : [first, second], lost };
}

// Imported chapters can each have their own numbering. Unlike a split of
// one chapter, only a unique definition can supply another chapter's note.
export function importFootnotes(chapters, maxCopyBytes, plainSource = null) {
  const candidates = chapters.filter(({ prose }) => prose.includes("[^"));
  if (candidates.length < 2) return [];
  const parts = candidates.map(({ prose }) => part(prose, 0));
  // Plain-text normalization removes indents but keeps line numbers. Read
  // definitions as imported and check the original lines for indentation.
  const continuations = new Set();
  if (plainSource) {
    const { definitions } = locateFootnotes(plainSource.normalized, 0);
    findContinuations(continuations, definitions, plainSource.normalized, plainSource.original.split("\n"));
  }
  for (const [index, { definitions, lines }] of parts.entries()) {
    findContinuations(continuations, definitions, candidates[index].prose, lines);
  }
  const warnings = [];
  const { texts, lost, reason } = distribute(parts, { maxCopyBytes, continuations, warnings });
  if (lost !== null) {
    warnings.push({ label: lost, reason: reason ?? "surrounding markup could hide or split the note" });
    return warnings;
  }
  for (const [index, text] of texts.entries()) {
    candidates[index].prose = text;
  }
  return warnings;
}

// A blank line ends the chapter parser's note, but an indented paragraph
// after it can still belong to the same Pandoc note.
function findContinuations(continuations, definitions, text, lines) {
  if (!definitions.length) return;
  // A fence starts a block of its own. Only skip comments, blank lines and
  // empty quote markers. A separately indented definition starts a new note.
  const visible = maskComments(text).split("\n");
  const quote = /^(?: {0,3}>[ \t]?)*/;
  for (const [index, { label, end }] of definitions.entries()) {
    const limit = definitions[index + 1]?.start ?? lines.length;
    let next = end;
    while (next < limit && visible[next].replace(quote, "").trim() === "") next += 1;
    if (next > end && next < limit && sourceIndent(lines[next].replace(quote, "")) >= 4) {
      continuations.add(footnoteLabel(label));
    }
  }
}

function distribute(parts, { maxCopyBytes, continuations, warnings } = {}) {
  const importing = continuations !== undefined;
  let copiedBytes = 0;
  const readers = new Map();
  const defined = new Map();
  const repeated = new Set();
  for (const section of parts) {
    for (const key of section.used) {
      if (!readers.has(key)) readers.set(key, []);
      readers.get(key).push(section);
    }
    for (const { label } of section.definitions) {
      const key = footnoteLabel(label);
      if (defined.has(key)) repeated.add(key);
      else defined.set(key, label);
    }
  }
  // Report all ambiguous labels even if a later safety check stops the move.
  if (importing) {
    for (const [key, label] of defined) {
      if (!repeated.has(key)) continue;
      if (readers.get(key)?.some((part) => !part.firstDefinitions.has(key))) {
        warnings.push({ label, reason: "more than one definition matches" });
      }
      defined.delete(key);
    }
  }
  for (const from of parts) {
    for (const definition of from.definitions) {
      const key = footnoteLabel(definition.label);
      // Only the first definition of each label is a candidate.
      if (!defined.delete(key)) continue;
      const targets = (readers.get(key) ?? []).filter((to) => to !== from);
      if (!targets.length) continue;
      if (importing && definition.end < from.lines.length && continuations.has(key)) {
        return { lost: definition.label, reason: "an indented paragraph may continue the note" };
      }
      const text = from.lines.slice(definition.start, definition.end).join("\n");
      if (importing) {
        // Moving a definition costs no extra copy. Check the whole file
        // before partText materializes any expanded chapter.
        const copies = targets.length - (from.used.has(key) ? 0 : 1);
        copiedBytes += copies * Buffer.byteLength(text);
        if (copiedBytes > maxCopyBytes) {
          return { lost: definition.label, reason: `copying shared notes would exceed the ${maxCopyBytes} byte limit` };
        }
      }
      if (maskMarkup(text) !== from.masked.slice(definition.start, definition.end).join("\n")) {
        return { lost: definition.label };
      }
      for (const to of targets) {
        to.gained.set(key, definition.label);
        const other = to.firstDefinitions.get(key);
        if (other === undefined) {
          to.added.push(text);
        } else {
          to.above.set(other.start, text);
        }
      }
      if (!from.used.has(key)) {
        for (let line = definition.start; line < definition.end; line += 1) {
          from.removed.add(line);
        }
      }
    }
  }
  const texts = parts.map((section) => partText(section, importing));
  for (const [index, { gained, start }] of parts.entries()) {
    if (!gained.size) continue;
    const defined = new Set(locateFootnotes(texts[index], start).definitions.map((entry) => footnoteLabel(entry.label)));
    for (const [key, label] of gained) {
      if (!defined.has(key)) return { lost: label };
    }
  }
  return { texts, lost: null };
}

function part(text, start) {
  const { definitions, markers, masked } = locateFootnotes(text, start);
  return {
    start,
    lines: text.split("\n"),
    masked: masked.split("\n"),
    definitions,
    // The definition builds use is the first of its label.
    firstDefinitions: new Map([...definitions].reverse().map((entry) => [footnoteLabel(entry.label), entry])),
    used: new Set(markers.map((marker) => footnoteLabel(marker.label))),
    removed: new Set(),
    gained: new Map(),
    above: new Map(),
    added: []
  };
}

function partText({ lines, definitions, removed, above, added }, importing) {
  if (!removed.size && !added.length && !above.size) return lines.join("\n");
  const starts = new Set(definitions.map((definition) => definition.start));
  const noteLines = new Set(definitions.flatMap(({ start, end }) => Array.from({ length: end - start }, (_, index) => start + index)));
  const kept = [];
  let gap = false;
  let endsInNote = false;
  for (const [index, line] of lines.entries()) {
    if (removed.has(index)) {
      gap = true;
      continue;
    }
    if (gap) {
      gap = false;
      const afterBlank = kept.length === 0 || kept.at(-1).trim() === "";
      if (afterBlank && line.trim() === "") {
        continue;
      }
      // Without the note, the lines around it would join: a paragraph and
      // a --- under it would be a heading.
      if (!afterBlank && line.trim() !== "" && !starts.has(index)) {
        kept.push("");
      }
    }
    if (above.has(index)) {
      kept.push(above.get(index));
    }
    kept.push(line);
    if (line.trim() !== "") {
      endsInNote = noteLines.has(index);
    }
  }
  if (importing) {
    while (kept.at(-1) === "") kept.pop();
    if (added.length && !endsInNote) kept.push("");
    return kept.concat(added).join("\n");
  }
  const text = kept.join("\n");
  return added.length === 0 ? text : `${text.trimEnd()}${endsInNote ? "\n" : "\n\n"}${added.join("\n")}\n`;
}
