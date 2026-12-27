import { composedText } from "./unicode.js";

// Words in scripts written without spaces between them. Word counts and
// comparisons share the same word patterns, so `story wordcount`, `compare`,
// `similarity`, and the prose checks split these scripts the same way.

// Characters that continue a word: letters, combining marks (vowel signs,
// viramas, harakat, niqqud, decomposed accents), digits, and the invisible
// joiners ZWNJ, ZWJ, and the soft hyphen. A word starts with a letter or digit.
const WORD_CHARS = "\\p{L}\\p{M}\\p{N}\\u200C\\u200D\\u00AD";
// Marks that join two parts of one word: apostrophes, hyphens (ASCII,
// U+2010, U+2011), the Hebrew maqaf, geresh, and gershayim (בית־ספר,
// ג׳ירפה, צה״ל), and the Armenian apostrophe and the emphasis, exclamation,
// question, and abbreviation marks set inside a word (Ո՞վ).
const JOINING_MARKS = "'\\u2019\\u2010\\u2011\\-\\u05BE\\u05F3\\u05F4\\u055A-\\u055C\\u055E\\u055F";
// The word rule `story wordcount` counts with, and `compare`, `similarity`,
// `voices`, and the prose checks split with, for the text between the
// unspaced scripts (see wordSpans): letters and digits in any script, joined
// by those marks, by underscores (`snake_case`, which markdown reads as
// text inside a word), by a `"` between Hebrew letters (צה"ל, as gershayim is
// often typed), and by `.` `,` `:` between digits, so `don’t`, `well-known`,
// `$1,000`, `3.14`, and `9:30` are one word each.
export const WORD_PATTERN = new RegExp(
  `[\\p{L}\\p{N}][${WORD_CHARS}]*(?:(?:[${JOINING_MARKS}]|_+|(?<=\\p{Script=Hebrew})"(?=\\p{Script=Hebrew})|(?<=\\p{N})[.,:](?=\\p{N}))[\\p{L}\\p{N}][${WORD_CHARS}]*)*`,
  "gu"
);

// A numeric token, including the separators WORD_PATTERN keeps between digits.
export function isNumberWord(word) {
  return /^\p{N}+(?:[.,:]\p{N}+)*$/u.test(word);
}

// One Han, Hiragana, or Katakana character, or the Katakana long-vowel mark,
// which Unicode files under no single script. Chinese and Japanese count a
// word per character, as Word and Scrivener count them. A combining mark
// after the character is part of it, as it is after a Latin letter.
const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u30FC";
// A run of Thai, Lao, Khmer, or Myanmar (Burmese) script. These also put no
// spaces between words, but a word is several characters, so the run is
// split by Intl.Segmenter's dictionary. That dictionary is the runtime's ICU
// data, so a count can shift slightly between Node and Bun versions.
const SOUTHEAST_ASIAN = "\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";
// Soft hyphens and zero-width joiners inside a word keep the run going, so
// the segmenter sees the whole word.
const JOINER = "\\u00AD\\u200C\\u200D";
// Every letter of those scripts, as the body of a character class.
export const UNSPACED_LETTERS = `${CJK}${SOUTHEAST_ASIAN}`;
const UNSPACED = new RegExp(`[${CJK}]\\p{M}*|[${SOUTHEAST_ASIAN}](?:[${SOUTHEAST_ASIAN}]|[${JOINER}]+(?=[${SOUTHEAST_ASIAN}]))*`, "gu");
const CJK_START = new RegExp(`^[${CJK}]`, "u");

// Node 18 and 20 segment a long unbroken run in more than linear time (a
// 200,000-character run takes seconds), so a run is segmented this many
// characters at a time. The last few words of a window may be cut short or
// split differently once the text after them is seen, so the next window
// starts again at the RESTART_WORDS-th word from the end.
const WINDOW = 10000;
const RESTART_WORDS = 4;

// Created on first use, so text without these scripts never needs it.
let segmenter;

// The words of one run of Southeast Asian script, as [word, offset] pairs.
// `window` is the window size, which tests shrink.
export function segmentRun(run, window = WINDOW) {
  segmenter ??= new Intl.Segmenter("en", { granularity: "word" });
  const words = [];
  let offset = 0;
  while (offset < run.length) {
    const end = offset + window;
    const found = [];
    for (const { segment, index, isWordLike } of segmenter.segment(run.slice(offset, end))) {
      if (isWordLike) {
        found.push([segment, offset + index]);
      }
    }
    const restart = end < run.length && found.length > RESTART_WORDS ? found[found.length - RESTART_WORDS][1] : end;
    for (const word of found) {
      if (word[1] < restart) {
        words.push(word);
      }
    }
    offset = restart;
  }
  return words;
}

// The words of `text` in order, as { word, start, end } with offsets into
// `text`. Each Chinese or Japanese character is a word, each run of Thai,
// Lao, Khmer, or Burmese is split by the segmenter, and the text between
// them is matched with `pattern` (a global regex), the caller's rule for
// words in spaced scripts. Those scripts are cut out first, so a word in
// `pattern` never runs on into them. The text is read in NFC, so a letter
// with a combining mark is one character (か and U+3099 are が) and a word
// has one spelling in either form; `word` is that NFC spelling, and the
// offsets still point at the text as written.
export function wordSpans(text, pattern) {
  const view = composedText(text);
  const source = view.text;
  const spans = [];
  const add = (word, start, end) => {
    const [from, to] = view.original(start, end);
    spans.push({ word, start: from, end: to });
  };
  let last = 0;
  const between = (end) => {
    if (end > last) {
      for (const match of source.slice(last, end).matchAll(pattern)) {
        add(match[0], last + match.index, last + match.index + match[0].length);
      }
    }
  };
  for (const match of source.matchAll(UNSPACED)) {
    between(match.index);
    if (CJK_START.test(match[0])) {
      add(match[0], match.index, match.index + match[0].length);
    } else {
      for (const [word, offset] of segmentRun(match[0])) {
        add(word, match.index + offset, match.index + offset + word.length);
      }
    }
    last = match.index + match[0].length;
  }
  between(source.length);
  return spans;
}

// The offsets in `text` where a word of those scripts starts or ends, as a
// Set: a name or phrase in them sits against the next word with no space,
// so its edges must fall here to count as whole words.
export function unspacedBoundaries(text) {
  const boundaries = new Set();
  for (const { start, end } of wordSpans(text, /(?!)/gu)) {
    boundaries.add(start);
    boundaries.add(end);
  }
  return boundaries;
}

// One letter of a script written with spaces, as a regex source: the edge a
// name or phrase pattern stops at. A letter of an unspaced script is left to
// wordMatcher, which checks those edges against the words around them.
export const SPACED_LETTER = `(?![${UNSPACED_LETTERS}])[\\p{L}\\p{M}\\p{N}]`;
export const UNSPACED_LETTER = new RegExp(`[${UNSPACED_LETTERS}]`, "u");
const UNSPACED_START = new RegExp(`^[${UNSPACED_LETTERS}]`, "u");
const UNSPACED_END = new RegExp(`[${UNSPACED_LETTERS}]$`, "u");
const JOINER_CHARACTER = new RegExp(`[${JOINER}]`, "u");

// `body`, the regex source for `phrase`, bounded by SPACED_LETTER as whole
// words, for wordMatcher. An end of the phrase in an unspaced script needs
// no bound: a letter of another script beside it starts a new word, as
// wordSpans splits them, and one of its own is checked by wordMatcher. Only
// a combining mark after it (the dakuten of が written as か plus U+3099)
// is still part of its last character.
export function wholeWords(body, phrase) {
  const before = UNSPACED_START.test(phrase) ? "" : `(?<!${SPACED_LETTER})`;
  const after = UNSPACED_END.test(phrase) ? "(?!\\p{M})" : `(?!${SPACED_LETTER})`;
  return `${before}${body}${after}`;
}

// A name has a fixed last word. Check its edges after a match so the
// engine only compiles the large Unicode assertions once for all names.
// Sticky matching tests the same positions as wholeWords, even next to
// supplementary characters. Variable-length phrases still use wholeWords
// so the engine can backtrack to another ending.
const NAME_START = new RegExp(`(?<!${SPACED_LETTER})`, "uy");
const NEXT_NAME_START = new RegExp(NAME_START.source, "gu");
const NAME_END = new RegExp(`(?!${SPACED_LETTER})`, "uy");
const NO_MARK = /(?!\p{M})/uy;

function nameEdges(text, name, start, end) {
  NAME_START.lastIndex = start;
  const after = UNSPACED_END.test(name) ? NO_MARK : NAME_END;
  after.lastIndex = end;
  return (UNSPACED_START.test(name) || NAME_START.test(text)) && after.test(text);
}

// Index literal filter words once per book. Walk only matching prefixes
// at each position and emit the longest complete word immediately. Text
// and entries have already been normalised to the book's case.
export function filterMatcher(words) {
  const root = new Map();
  for (const word of words) {
    let node = root;
    for (let i = 0; i < word.length; i++) {
      if (!node.has(word[i])) node.set(word[i], new Map());
      node = node.get(word[i]);
    }
    node.set(null, word);
  }
  return function* matches(text) {
    let boundaries;
    const whole = (offset) => {
      const edge = joinedEdge(text, offset);
      if (!edge) return true;
      boundaries ??= unspacedBoundaries(text);
      return boundaries.has(edge[0]) || boundaries.has(edge[1]);
    };
    for (let start = 0; start < text.length;) {
      let node = root;
      let best = null;
      for (let end = start; end < text.length; end++) {
        node = node.get(text[end]);
        if (!node) break;
        const word = node.get(null);
        if (word && nameEdges(text, word, start, end + 1) && whole(start) && whole(end + 1)) best = word;
      }
      if (best) yield best;
      start = best ? start + best.length : nextCharacter(text, start);
    }
  };
}

// A finder for whole-word matches in `text`, for names and author-supplied
// phrases (watch words, avoided spellings, voice phrases). Call it with a
// global pattern bounded by SPACED_LETTER (or a narrower spaced letter),
// or a literal name pattern and its `name` for nameEdges. It
// returns each match's [start, end] in `text` whose edges between two
// letters of an unspaced script fall between two of its words, so a Chinese
// or Japanese phrase matches at any character and a Thai one only at the
// segmenter's word boundaries. Matches do not overlap; with `first`, only
// the first is returned. An optional accept(start, end) can reject a span
// without consuming it. Patterns run on `text` in NFC (composedText), or
// on `cased`, `text` as matchingText gives it, so they must be in NFC too;
// their spans map back to `text` as written. The boundaries
// are found once, the first time an edge needs them, so one finder serves
// every pattern looked for in the same text.
export function wordMatcher(text, cased = null) {
  const source = String(text);
  const view = cased ?? composedText(source);
  const searched = view.text;
  let boundaries = null;
  return (pattern, { first = false, name, accept } = {}) => {
    const spans = [];
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(searched)) !== null) {
      const end = match.index + match[0].length;
      if (name && !nameEdges(searched, name, match.index, end)) {
        // The next whole match can overlap this one. Skip starts inside
        // a spaced word so a long repeated alias is not retried at each
        // letter of an even longer run.
        const next = nextCharacter(searched, match.index);
        NEXT_NAME_START.lastIndex = next;
        pattern.lastIndex = UNSPACED_START.test(name) ? next : NEXT_NAME_START.exec(searched)?.index ?? searched.length;
        continue;
      }
      const span = view.original(match.index, end);
      const edges = span.map((offset) => joinedEdge(source, offset)).filter(Boolean);
      if (edges.length > 0) {
        boundaries ??= unspacedBoundaries(source);
      }
      if (edges.every(([from, to]) => boundaries.has(from) || boundaries.has(to)) && (!accept || accept(span[0], span[1]))) {
        spans.push(span);
        if (first) {
          break;
        }
        pattern.lastIndex = end > match.index ? end : nextCharacter(searched, match.index);
      } else {
        // A rejected match may overlap a valid one further on.
        pattern.lastIndex = nextCharacter(searched, match.index);
      }
    }
    pattern.lastIndex = 0;
    return spans;
  };
}

// The edge at `offset` as [from, to], widened over the soft hyphens and
// zero-width joiners around it, when it falls between two letters of an
// unspaced script; else null. Joiners keep a run one word, so the edge is
// whole if a word boundary falls on either side of them.
function joinedEdge(text, offset) {
  let from = offset;
  let to = offset;
  while (from > 0 && JOINER_CHARACTER.test(text[from - 1])) {
    from -= 1;
  }
  while (to < text.length && JOINER_CHARACTER.test(text[to])) {
    to += 1;
  }
  return UNSPACED_LETTER.test(text[from - 1] ?? "") && UNSPACED_LETTER.test(text[to] ?? "") ? [from, to] : null;
}

function nextCharacter(text, index) {
  return index + (text.codePointAt(index) > 0xffff ? 2 : 1);
}
