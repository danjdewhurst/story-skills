import { escaped, FOOTNOTE_DEFINITION, inlineBlocks, isHeadingLine, isSceneBreakLine, softBreak, splitWords, withoutFencedCode } from "./markdown.js";
import { openingWords } from "./html.js";
import { formatPercent } from "./progress.js";

// Compares two versions of a manuscript chapter by chapter. Chapters match by
// id (chapter-NN), except that a chapter whose paragraphs match another id's
// better, as after `story move` renumbers chapters, is paired with that one
// and reported as moved. "Unchanged" is the share of the current chapter's
// paragraphs that appear verbatim in the earlier version; a chapter is
// "unchanged" only when its paragraphs are the same and in the same order.

// A chapter under another id is the same chapter moved when at least this
// share of its paragraphs match.
const MOVED_SHARE = 0.5;

export function compareChapters(previous, current, diff = false) {
  const pairs = pairChapters(previous, current);
  const pairedOld = new Set(pairs.map(([old]) => old));
  const pairedNew = new Set(pairs.map(([, now]) => now));

  const chapters = [
    ...pairs.map(([old, now]) => {
      const entry = {
        id: now.id,
        title: now.title,
        status: sameParagraphs(old.paragraphs, now.paragraphs) ? "unchanged" : "changed",
        before: old.words,
        after: now.words,
        unchanged: unchangedShare(old.paragraphs, now.paragraphs)
      };
      return old.id === now.id ? entry : { ...entry, movedFrom: old.id };
    }),
    ...current.filter((now) => !pairedNew.has(now)).map((now) => ({ id: now.id, title: now.title, status: "added", before: 0, after: now.words, unchanged: 0 })),
    ...previous.filter((old) => !pairedOld.has(old)).map((old) => ({ id: old.id, title: old.title, status: "removed", before: old.words, after: 0, unchanged: 0 }))
  ].sort((left, right) => left.id.localeCompare(right.id, "en", { numeric: true }) || (left.status === "removed") - (right.status === "removed"));

  if (diff) {
    const old = new Map(previous.map((chapter) => [chapter.id, chapter]));
    const now = new Map(current.map((chapter) => [chapter.id, chapter]));
    for (const chapter of chapters) {
      const before = chapter.status === "added" ? undefined : old.get(chapter.movedFrom ?? chapter.id);
      const after = chapter.status === "removed" ? undefined : now.get(chapter.id);
      chapter.edits = chapterEdits(before, after);
    }
  }
  const total = (list) => list.reduce((sum, chapter) => sum + chapter.words, 0);
  return {
    chapters,
    beforeChapters: previous.length,
    afterChapters: current.length,
    beforeWords: total(previous),
    afterWords: total(current)
  };
}

// Compare the two sections independently so a deleted note can never
// appear as a replacement for a new paragraph, or vice versa.
function chapterEdits(before, after) {
  const left = before?.paragraphs ?? [];
  const right = after?.paragraphs ?? [];
  const a = before?.proseCount ?? left.length;
  const b = after?.proseCount ?? right.length;
  if (a === left.length && b === right.length) return paragraphEdits(left, right);
  return paragraphEdits(left.slice(0, a), right.slice(0, b))
    .concat(paragraphEdits(left.slice(a), right.slice(b), a, b));
}

// Hunt–Szymanski: visit matching positions in descending order so a
// paragraph can extend the common subsequence only once. Bound work on
// very repetitive chapters by considering nearby copies for common lines.
export function paragraphEdits(before, after, beforeOffset = 0, afterOffset = 0) {
  let first = 0;
  while (first < before.length && before[first] === after[first]) first++;
  let end = before.length;
  let last = after.length;
  while (end > first && last > first && before[end - 1] === after[last - 1]) {
    end--;
    last--;
  }
  const positions = new Map();
  for (let i = first; i < end; i++) {
    const text = before[i];
    if (!positions.has(text)) positions.set(text, []);
    positions.get(text).push(i);
  }
  const tails = [];
  for (let j = first; j < last; j++) {
    const indexes = nearest(positions.get(after[j]) ?? [], j);
    for (let k = indexes.length - 1; k >= 0; k--) {
      const i = indexes[k];
      let lo = 0;
      let hi = tails.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (tails[mid].i < i) lo = mid + 1;
        else hi = mid;
      }
      if (tails[lo]?.i !== i) tails[lo] = { i, j, previous: tails[lo - 1] };
    }
  }
  const anchors = [{ i: end, j: last }];
  for (let pair = tails.at(-1); pair; pair = pair.previous) anchors.push(pair);
  const edits = [];
  let i = first;
  let j = first;
  for (const stop of anchors.reverse()) {
    while (i < stop.i || j < stop.j) {
      const from = i < stop.i ? { paragraph: beforeOffset + i + 1, text: before[i++] } : null;
      const to = j < stop.j ? { paragraph: afterOffset + j + 1, text: after[j++] } : null;
      edits.push({ from, to });
    }
    i++;
    j++;
  }
  return edits;
}

// Use the build's block boundaries, retaining the Markdown in the diff.
// Quoted continuations need no second marker when joined to the first line.
export function proseParagraphs(prose, verse = false) {
  const source = withoutFencedCode(String(prose));
  const marker = /^(?:[ \t]*>[ \t]?)+/;
  const paragraphs = [];
  for (const [start, end] of inlineBlocks(source, false)) {
    const block = source.slice(start, end);
    const quoted = marker.test(block);
    const lines = block.split(/\r?\n/).map((line, index, all) => {
      const text = quoted ? line.replace(marker, "") : line;
      const drop = verse && index + 1 < all.length && escaped(text, text.length);
      return (drop ? text.slice(0, -1) : text).replace(/\s+/g, " ").trim();
    });
    const paragraph = lines.map((line, index) => {
      if (index === 0) return line;
      if (verse) return "\n" + line;
      const previous = lines[index - 1];
      const space = isHeadingLine(previous) || isHeadingLine(line) ? " " : softBreak(previous, line);
      return space + line;
    }).join("");
    if (paragraph && !isSceneBreakLine(paragraph)) paragraphs.push(quoted ? "> " + paragraph : paragraph);
  }
  return paragraphs;
}

// Pairs old chapters with current ones. The closest content matches go first,
// same id winning a tie; a pair under different ids needs MOVED_SHARE of the
// larger chapter's paragraphs to match. Chapters left over pair by id.
export function pairChapters(previous, current) {
  const candidates = [];
  for (const old of previous) {
    for (const now of current) {
      const sameId = old.id === now.id;
      const score = old.paragraphs.length === 0 || now.paragraphs.length === 0
        ? 0
        : keptParagraphs(old.paragraphs, now.paragraphs) / Math.max(old.paragraphs.length, now.paragraphs.length);
      if (score >= MOVED_SHARE) {
        candidates.push({ old, now, score, sameId });
      }
    }
  }
  candidates.sort((left, right) => right.score - left.score || right.sameId - left.sameId);
  const pairs = [];
  const usedOld = new Set();
  const usedNew = new Set();
  const take = (old, now) => {
    pairs.push([old, now]);
    usedOld.add(old);
    usedNew.add(now);
  };
  for (const { old, now } of candidates) {
    if (!usedOld.has(old) && !usedNew.has(now)) {
      take(old, now);
    }
  }
  const byId = new Map(previous.filter((old) => !usedOld.has(old)).map((old) => [old.id, old]));
  for (const now of current) {
    const old = byId.get(now.id);
    if (!usedNew.has(now) && old) {
      take(old, now);
    }
  }
  return pairs;
}

function sameParagraphs(left, right) {
  return left.length === right.length && left.every((paragraph, index) => paragraph === right[index]);
}

function unchangedShare(oldParagraphs, newParagraphs) {
  if (newParagraphs.length === 0) {
    return oldParagraphs.length === 0 ? 1 : 0;
  }
  return keptParagraphs(oldParagraphs, newParagraphs) / newParagraphs.length;
}

// How many current paragraphs appear verbatim in the old list, each old
// paragraph used once.
function keptParagraphs(oldParagraphs, newParagraphs) {
  const remaining = new Map();
  for (const paragraph of oldParagraphs) {
    remaining.set(paragraph, (remaining.get(paragraph) ?? 0) + 1);
  }
  let kept = 0;
  for (const paragraph of newParagraphs) {
    const count = remaining.get(paragraph) ?? 0;
    if (count > 0) {
      kept += 1;
      remaining.set(paragraph, count - 1);
    }
  }
  return kept;
}

function formatEdit(sign, { paragraph, text }) {
  const prefix = FOOTNOTE_DEFINITION.test(text) ? `  ${sign} footnote ` : `  ${sign} p${paragraph}: `;
  return prefix + text.replaceAll("\n", "\n" + " ".repeat(prefix.length));
}

export function formatComparison(comparison, label) {
  const added = comparison.chapters.filter((chapter) => chapter.status === "added").length;
  const removed = comparison.chapters.filter((chapter) => chapter.status === "removed").length;
  const moved = comparison.chapters.filter((chapter) => chapter.movedFrom).length;
  const lines = [
    `Compared with ${label}`,
    `Chapters: ${comparison.beforeChapters} then, ${comparison.afterChapters} now (${added} added, ${removed} removed${moved > 0 ? `, ${moved} moved` : ""})`,
    `Words: ${formatNumber(comparison.beforeWords)} then, ${formatNumber(comparison.afterWords)} now (${signed(comparison.afterWords - comparison.beforeWords)})`,
    ""
  ];
  if (comparison.chapters.length === 0) {
    lines.push("- No chapters in either version");
  }
  for (const chapter of comparison.chapters) {
    const name = `${chapter.id} ${chapter.title}${chapter.movedFrom ? ` (moved from ${chapter.movedFrom})` : ""}`;
    if (chapter.status === "added") {
      lines.push(`- ${name}: added (${formatNumber(chapter.after)} words)`);
    } else if (chapter.status === "removed") {
      lines.push(`- ${name}: removed (was ${formatNumber(chapter.before)} words)`);
    } else if (chapter.status === "unchanged") {
      lines.push(`- ${name}: unchanged (${formatNumber(chapter.after)} words)`);
    } else {
      lines.push(`- ${name}: ${formatNumber(chapter.before)} -> ${formatNumber(chapter.after)} words (${signed(chapter.after - chapter.before)}), ${formatPercent(chapter.unchanged * 100, 0)}% of paragraphs unchanged`);
    }
    for (const { from, to } of chapter.edits ?? []) {
      if (from) lines.push(formatEdit("-", from));
      if (to) lines.push(formatEdit("+", to));
    }
  }
  return `${lines.join("\n")}\n`;
}

// A paragraph that changed counts as the same one when its words overlap
// this much (Dice coefficient on word multisets).
const SIMILAR_SHARE = 0.5;

// Maps review-copy labels from an earlier version to the current one. Both
// lists are paragraphLabels() output, { label, key, text }. For each
// requested label: the same text (in order within the same chapter
// or matter page, then the nearest remaining copy), else the most similar paragraph at SIMILAR_SHARE
// or more, else not found. Returns one entry per label, in the order asked:
// { label, status: "unchanged" | "edited" | "not-found" | "unknown", to,
// similarity, excerpt }.
export function mapLabels(previous, current, labels) {
  const oldByLabel = new Map(previous.map((entry, index) => [entry.label, { ...entry, index }]));
  const words = current.map((entry) => wordBag(entry.text));
  // Project the old position into the same part of the new book. Edits
  // in earlier chapters must not shift the nearest copy in this one.
  const starts = new Map();
  current.forEach(({ key }, index) => {
    if (!starts.has(key)) starts.set(key, index);
  });
  const offsets = new Map();
  const positions = previous.map(({ key }, index) => {
    if (!offsets.has(key)) offsets.set(key, (starts.get(key) ?? index) - index);
    return index + offsets.get(key);
  });
  const exact = exactPairs(previous, current, positions);
  const reserved = new Set(exact.values());
  return labels.map((label) => {
    const old = oldByLabel.get(label);
    if (!old) {
      return { label, status: "unknown" };
    }
    if (exact.has(old.index)) {
      return { label, status: "unchanged", to: current[exact.get(old.index)].label, similarity: 1 };
    }
    const distance = (entry) => Math.abs(entry.index - (entry.key === old.key ? positions[old.index] : old.index));
    const closer = (left, right) => (right.key === old.key) - (left.key === old.key) || distance(left) - distance(right);
    const bag = wordBag(old.text);
    const best = current
      .map((entry, index) => ({ ...entry, index, similarity: dice(bag, words[index]) }))
      .filter((entry) => !reserved.has(entry.index) && entry.similarity >= SIMILAR_SHARE)
      .sort((left, right) => right.similarity - left.similarity || closer(left, right))[0];
    if (best) {
      return { label, status: "edited", to: best.label, similarity: best.similarity };
    }
    return { label, status: "not-found", excerpt: openingWords(old.text) };
  });
}

// How many current copies of a repeated paragraph, nearest first, an old
// one is paired against, so a text repeated thousands of times on both
// sides costs thousands of pairs, not millions.
const MAX_EXACT_CANDIDATES = 16;

// Match within each part before looking elsewhere. A projected position
// can fall well beyond a shortened chapter, even past the candidate window.
function exactPairs(previous, current, positions) {
  const matched = new Map();
  const taken = new Set();
  for (const local of [true, false]) {
    const parts = new Map();
    current.forEach(({ key, text }, index) => {
      if (taken.has(index)) return;
      const part = local ? key : null;
      if (!parts.has(part)) parts.set(part, new Map());
      const groups = parts.get(part);
      const value = normalise(text);
      if (!groups.has(value)) groups.set(value, { old: [], now: [] });
      groups.get(value).now.push(index);
    });
    previous.forEach(({ key, text }, index) => {
      if (matched.has(index)) return;
      parts.get(local ? key : null)?.get(normalise(text))?.old.push(index);
    });
    for (const groups of parts.values()) {
      for (const { old, now } of groups.values()) {
        if (!old.length) continue;
        if (local && old.length === now.length) {
          old.forEach((index, i) => {
            matched.set(index, now[i]);
            taken.add(now[i]);
          });
        } else {
          pairNearest(old, now, matched, taken, local ? positions : undefined);
        }
      }
    }
    if (matched.size === Math.min(previous.length, current.length)) break;
  }
  return matched;
}

// Distance selects which copies survived. Within a part, pair those
// survivors in reading order so a closer match cannot swap two labels.
function pairNearest(old, now, matched, taken, positions) {
  const pairs = [];
  for (const oldIndex of old) {
    const position = positions ? positions[oldIndex] : oldIndex;
    for (const newIndex of nearest(now, position)) {
      pairs.push({ oldIndex, newIndex, distance: Math.abs(newIndex - position) });
    }
  }
  pairs.sort((left, right) => left.distance - right.distance || left.oldIndex - right.oldIndex);
  for (const { oldIndex, newIndex } of pairs) {
    if (!matched.has(oldIndex) && !taken.has(newIndex)) {
      matched.set(oldIndex, newIndex);
      taken.add(newIndex);
    }
  }
  if (positions) {
    // Overlapping windows can leave copies on both sides. Use them
    // before another part can claim one, without widening the search.
    const remaining = now.filter((index) => !taken.has(index));
    let used = 0;
    for (const index of old) {
      if (used === remaining.length) break;
      if (!matched.has(index)) {
        matched.set(index, remaining[used]);
        taken.add(remaining[used++]);
      }
    }
    const survivors = now.filter((index) => taken.has(index));
    let next = 0;
    for (const index of old) {
      if (matched.has(index)) matched.set(index, survivors[next++]);
    }
  }
}

// The MAX_EXACT_CANDIDATES indexes in a sorted list nearest `index`.
function nearest(indexes, index) {
  if (indexes.length <= MAX_EXACT_CANDIDATES) {
    return indexes;
  }
  let low = 0;
  let high = indexes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (indexes[middle] < index) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const start = Math.max(0, Math.min(low - MAX_EXACT_CANDIDATES / 2, indexes.length - MAX_EXACT_CANDIDATES));
  return indexes.slice(start, start + MAX_EXACT_CANDIDATES);
}

function normalise(text) {
  return String(text).replace(/\s+/g, " ").trim();
}

// How alike two paragraphs are, as mapLabels measures an edited one: the
// share of words they have in common (Dice coefficient on word multisets),
// from 0 to 1. Pass each paragraph's wordBag.
export function paragraphSimilarity(left, right) {
  return dice(left, right);
}

// The words story wordcount counts in `text`, lowercased, with counts.
export function wordBag(text) {
  const bag = new Map();
  for (const word of splitWords(text)) {
    const key = word.toLowerCase();
    bag.set(key, (bag.get(key) ?? 0) + 1);
  }
  return bag;
}

function dice(left, right) {
  let shared = 0;
  let total = 0;
  for (const [word, count] of left) {
    shared += Math.min(count, right.get(word) ?? 0);
    total += count;
  }
  for (const count of right.values()) {
    total += count;
  }
  return total === 0 ? 0 : (2 * shared) / total;
}

export function formatLabelMapping(mapping, label) {
  const lines = mapping.map((entry) => {
    if (entry.status === "unknown") {
      return `${entry.label}: no such label in ${label}`;
    }
    if (entry.status === "not-found") {
      return `${entry.label}: not found in the current text ("${entry.excerpt}")`;
    }
    if (entry.status === "unchanged") {
      return `${entry.label} -> ${entry.to} (text unchanged)`;
    }
    // An edit that keeps every word (punctuation only) still is not 100%.
    return `${entry.label} -> ${entry.to} (edited, ${Math.min(99, Math.round(entry.similarity * 100))}% similar)`;
  });
  return `${lines.join("\n")}\n`;
}

function signed(value) {
  return `${value > 0 ? "+" : value < 0 ? "-" : "±"}${formatNumber(Math.abs(value))}`;
}

export function formatNumber(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
