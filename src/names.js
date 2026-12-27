import path from "node:path";
import { err, warn } from "./findings.js";
import { checkSet, languagePack } from "./languages/index.js";
import { lowerCase } from "./languages/locale.js";
import { foldLatin, splitWords } from "./markdown.js";
import { editDistance } from "./edit-distance.js";
import { nfc } from "./unicode.js";
import { UNSPACED_LETTERS } from "./words.js";

// Collision check for candidate names before they enter the bible. An exact
// clash with an existing name or alias is an error; look-alikes and a shared
// initial with a major character are warnings, because readers skim names by
// their shape.

const MAJOR_ROLES = new Set(["protagonist", "antagonist", "deuteragonist", "narrator"]);

const UNSPACED_LETTER = new RegExp(`[${UNSPACED_LETTERS}]`, "u");
// The interpuncts that part a foreign name written in Japanese (ジョン・スミス)
// or Chinese (哈利·波特), and brackets around a reading set against a name
// (王小明(John), 大島源治（おおしま）).
const NAME_DOT = /[・·()（）[\]［］【】「」『』]/u;
const EDGE_PUNCTUATION = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;

// The words of a name. Prose splits Chinese and Japanese into a word per
// character and Thai, Lao, Khmer, and Burmese by dictionary, but a name in
// those scripts is one word unless spaces, an interpunct, or a bracketed
// reading part it, so
// 大島源治 is one word and 大島 源治 two. Every other name splits as prose
// does. The words are in NFC, so a name spelled with か + U+3099 gives the
// same words as one spelled with が.
export function nameWords(name) {
  const text = nfc(name);
  if (!UNSPACED_LETTER.test(text)) {
    return splitWords(text);
  }
  return text.trim().split(/\s+/u).flatMap((part) => (UNSPACED_LETTER.test(part)
    ? part.split(NAME_DOT).map((word) => word.replace(EDGE_PUNCTUATION, "")).filter((word) => word !== "")
    : splitWords(part)));
}

// Style lists use straight apostrophes. Keep the punctuation-free spelling
// for abbreviations and existing lists, and allow French l’ before a title.
export function isTitleWord(word, pack) {
  const titles = checkSet(pack, "titleWords");
  if (!titles) {
    return false;
  }
  const key = lowerCase(word, pack).replace(/’/g, "'");
  return titles.has(key) || titles.has(key.replace(/[.']/g, ""))
    || (pack.code === "fr" && key.startsWith("l'") && titles.has(key.slice(2).replace(/\./g, "")));
}

// The first word of a name that is not a title or article ("Lord Maren" is
// known as Maren), or "" when the name is all titles. The titles are the
// language pack's `titleWords`; without them every name keeps its first
// word.
export function givenName(name, pack = languagePack()) {
  const words = nameWords(name);
  const index = words.findIndex((word) => !isTitleWord(word, pack));
  return index === -1 ? "" : words[index];
}

// Whether a given name is an initial: one letter of a script with capital
// letters, as the J of "J. R. Dunn" is, so "the letter J" does not name
// the character. One Hangul syllable or Chinese character is a name (김 of
// 김 민준).
export function isInitial(word) {
  return /^[\p{Lu}\p{Ll}\p{Lt}]$/u.test(word);
}

// Every name and alias in the bible, as { kind, id, name, full, role,
// given, file }. Cut characters are left out unless `cut` is true.
export function existingNames(project, { cut = false } = {}) {
  const pack = project.pack ?? languagePack();
  const names = [];
  // `given` marks the one word a reader knows the name by; only character
  // names have one. Every other entry is compared as a whole name. `file`
  // is the entity's file, relative to the project root.
  const add = (kind, entity, name, role = "", given = false, full = name) => {
    if (typeof name === "string" && name.trim() !== "") {
      const file = path.relative(project.root, entity.file).split(path.sep).join("/");
      names.push({ kind, id: entity.id, name: name.trim(), full: String(full).trim(), role, given, file });
    }
  };
  for (const character of project.characters) {
    if (character.status === "cut" && !cut) {
      continue;
    }
    const first = givenName(character.name, pack);
    const single = first !== "" && first === nfc(String(character.name).trim());
    add("character", character, String(character.name), character.role, single);
    if (first !== "" && !single) {
      add("character", character, first, character.role, true, character.name);
    }
    for (const alias of character.aliases ?? []) {
      add("character", character, alias, character.role);
    }
  }
  for (const [kind, list] of [["location", project.locations], ["faction", project.factions], ["artifact", project.artifacts], ["system", project.systems]]) {
    for (const entity of list) {
      add(kind, entity, String(entity.name));
    }
  }
  for (const term of project.glossaryTerms) {
    add("term", term, String(term.term));
    for (const alias of term.aliases ?? []) {
      add("term", term, alias);
    }
  }
  return names;
}

export function checkNames(candidates, names, pack = languagePack()) {
  const errors = [];
  const warnings = [];
  const results = [];
  for (const raw of candidates) {
    const candidate = String(raw).trim();
    if (candidate === "") {
      continue;
    }
    const key = normalize(candidate);
    const first = normalize(givenName(candidate, pack));
    const clashes = [];
    const lookalikes = [];
    const initials = [];
    const seen = new Set();
    for (const entry of names) {
      const tag = `${entry.kind} ${entry.id}`;
      const existing = normalize(entry.name);
      const initial = entry.given && isInitial(entry.name);
      const wholeMatch = existing === key && (!initial || entry.name === entry.full);
      if (wholeMatch || (entry.given && !initial && existing === first)) {
        if (!seen.has(`clash ${tag}`)) {
          clashes.push(entry);
          seen.add(`clash ${tag}`);
        }
        continue;
      }
      // A given name is compared word to word; whole names are compared
      // whole, so "The Hollow" is not measured against "The Shadow".
      const alike = entry.given
        ? looksAlike(first, existing)
        : !existing.includes(" ") && !key.includes(" ") && looksAlike(key, existing);
      if (alike && !seen.has(`like ${tag}`)) {
        lookalikes.push(entry);
        seen.add(`like ${tag}`);
      } else if (entry.given && MAJOR_ROLES.has(entry.role) && first !== "" && first[0] === existing[0] && !seen.has(`initial ${entry.id}`)) {
        initials.push(entry);
        seen.add(`initial ${entry.id}`);
      }
    }
    // A look-alike of an entity the name clashes with, or a shared initial
    // with a character it clashes with or looks like, is not reported again.
    const reportedLookalikes = lookalikes.filter((entry) => !clashes.some((clash) => clash.kind === entry.kind && clash.id === entry.id));
    const reportedInitials = initials.filter((entry) => !clashes.concat(lookalikes).some((other) => other.kind === "character" && other.id === entry.id));
    for (const entry of clashes) {
      errors.push(err("name-clash", `"${candidate}" clashes with ${entry.kind} ${entry.id} (${entry.name})`));
    }
    for (const entry of reportedLookalikes) {
      warnings.push(warn("name-look-alike", `"${candidate}" looks like ${entry.kind} ${entry.id} (${entry.full})`));
    }
    for (const entry of reportedInitials) {
      warnings.push(warn("name-shared-initial", `"${candidate}" shares an initial with ${entry.role} ${entry.id} (${entry.full})`));
    }
    const status = clashes.length > 0 ? "taken" : reportedLookalikes.length + reportedInitials.length > 0 ? "check" : "clear";
    results.push({ name: candidate, status, clashes: clashes.map(match), lookalikes: reportedLookalikes.map(match), initials: reportedInitials.map(match) });
  }
  return { results, errors, warnings };
}

// An existing name a candidate matched, as story names --json lists it:
// `name` is the name or alias matched and `full` the whole name it belongs to.
function match(entry) {
  return { kind: entry.kind, id: entry.id, name: entry.name, full: entry.full, file: entry.file };
}

function looksAlike(left, right) {
  if (left.length < 3 || right.length < 3) {
    return false;
  }
  if (left.slice(0, 4) === right.slice(0, 4) && Math.min(left.length, right.length) >= 4) {
    return true;
  }
  const limit = Math.min(left.length, right.length) >= 5 ? 2 : 1;
  return left[0] === right[0] && editDistance(left, right) <= limit;
}

function normalize(value) {
  return nfc(foldLatin(value).toLowerCase()).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

export function formatNames(report) {
  const lines = [];
  for (const result of report.results) {
    lines.push(`${result.name}: ${result.status}`);
  }
  return `${lines.join("\n")}\n`;
}
