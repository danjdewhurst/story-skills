// Footnotes as chapters are joined and divided: labels belong to one
// chapter, so a merge or a collection keeps each chapter's notes apart, and
// a split keeps each note with its marker.
import { footnoteLabel, locateFootnotes, maskMarkup } from "./markdown.js";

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
export function separateFootnotes(texts, start) {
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
        renamed.set(key, freeLabel(roles.label));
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
  const halves = [half(first), half(second, 0)];
  const moved = new Set();
  for (const [home, { definitions }] of halves.entries()) {
    for (const definition of definitions) {
      const key = footnoteLabel(definition.label);
      if (moved.has(key)) {
        continue;
      }
      moved.add(key);
      const from = halves[home];
      const to = halves[1 - home];
      const text = from.lines.slice(definition.start, definition.end).join("\n");
      if (!to.used.has(key)) {
        continue;
      }
      if (maskMarkup(text) !== from.masked.slice(definition.start, definition.end).join("\n")) {
        return { halves: [first, second], lost: definition.label };
      }
      to.gained.set(key, definition.label);
      const other = to.firstDefinitions.get(key);
      if (other === undefined) {
        to.added.push(text);
      } else {
        to.above.set(other.start, text);
      }
      if (!from.used.has(key)) {
        for (let line = definition.start; line < definition.end; line += 1) {
          from.removed.add(line);
        }
      }
    }
  }
  const texts = halves.map(halfText);
  for (const [index, { gained, start }] of halves.entries()) {
    const defined = new Set(locateFootnotes(texts[index], start).definitions.map((entry) => footnoteLabel(entry.label)));
    for (const [key, label] of gained) {
      if (!defined.has(key)) {
        return { halves: [first, second], lost: label };
      }
    }
  }
  return { halves: texts, lost: null };
}

function half(text, start) {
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

function halfText({ lines, definitions, removed, above, added }) {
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
  const text = kept.join("\n");
  return added.length === 0 ? text : `${text.trimEnd()}${endsInNote ? "\n" : "\n\n"}${added.join("\n")}\n`;
}
