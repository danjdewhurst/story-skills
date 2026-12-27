import { withoutReferenceHint } from "./findings.js";
import { frontmatterValues } from "./frontmatter.js";
import { frontmatterEnd, lineCursor, lineKey, lineRange, range, textLines, tokenColumns } from "./lsp-text.js";
import { REFERENCE_FIELD_KINDS } from "./scan-schema.js";
import { visitChapterAndSceneIds } from "./scan-links.js";

// Where in its file a finding points, for an editor to underline. Use the
// parser's position, a line the check names or a missing reference's id.
// Otherwise use the first thing the message names that the file holds.
// An id, path, or date (a word with a `-`, `/`, `.`, or a digit beside
// letters) is where it is written, frontmatter before body. A plain word
// counts only as a key, so prose in a message cannot land on prose in the
// file. A field path such as `knowledge-state[2]` points to the item or
// the first thing the rest of the message names inside it. A finding
// about the file as a whole points at its first line.

// Only these checks insert line numbers. Other messages can quote a value
// like "draft (line 12)" that is part of the problem, not its location.
const NUMBERED_FINDINGS = new Set([
  "unreadable-file", "ambiguous-scene-break", "missing-footnote", "unused-footnote",
  "invalid-image", "remote-image", "image-left-out"
]);
const LINE_NUMBERS = /\(lines? (\d+)(?:, \d+)*(?:, and \d+ more)?\)/g;
// A path may open with `./` or `../` and hold backslashes, as the link a
// link-backslash error names does (`..\characters\sera.md`). The opening
// `./` run is read only where a token can start, so a long run of `./` with
// no letter after it is read once, not again from each of its characters.
const MESSAGE_TOKEN = /(?:(?<![.\\/])(?:\.{1,2}[\\/])+)?[\p{L}\p{N}][\p{L}\p{N}_./\\-]*(?:\[\d+\])?/gu;
const TRAILING_PUNCTUATION = "./\\-";
// Messages quote frontmatter values, which a project can make as long as it
// likes; a real place is named well before this many characters.
const MAX_MESSAGE_LENGTH = 2000;
const FIELD_PATH = /^([A-Za-z0-9_-]+)\[(\d+)\]$/;
const SPECIFIC = /[-\d/.\\]/;
const NUMBER = /^\d+$/;
const LIST_ITEM = /^(\s*)-(?:\s|$)/;
const RELATIONSHIP_ID = /^relationship to ([a-z0-9-]+) is missing /;
const MISSING_REFERENCE = "references missing ";
const MISSING_DESTINATION = /^(route|distance) references missing location (.+)$/;
// A cast entry or relationship to change. The rest of the message says why,
// in words that can also be keys (`status: cut`, `mentions`).
const LISTED_CHARACTER = /^lists (.+?), (?:who|whose) /;
const RELATED_CHARACTER = /^has a relationship with (.+?), but /;
const CAST_FIELDS = new Set(["pov", "characters"]);
// Three reference fields have their own name in links diagnostics.
const FIELD_LABELS = new Map([["pov", "POV character"], ["members", "member"], ["owner", "owner"]]);
// A command a message suggests (`run story reindex`, `story wordcount
// --write`), which names no place in the file.
const COMMAND_HINT = /\bstory [a-z-]+(?: --[a-z-]+)*/g;

// A parse error carries the exact location. Image and footnote checks
// name their lines after the path or label. A path like "map (line 12).png"
// must stay in the fingerprint.
function sourceLines(finding, message = findingMessage(finding)) {
  const { code, sourceLine } = finding;
  if (sourceLine) {
    return sourceLine;
  }
  if (!NUMBERED_FINDINGS.has(code)) {
    return null;
  }
  // The filename itself can contain "(line 12)". Locate only the marker
  // in the description, but return offsets in the original message.
  const offset = finding.message.length - message.length;
  let location = null;
  for (const match of message.matchAll(LINE_NUMBERS)) {
    const start = offset + match.index;
    location = { number: Number(match[1]), start, end: start + match[0].length };
  }
  return location;
}

// A check can report hundreds of problems in one chapter. Read and split
// it once for that check. The next check gets a fresh view, including any
// unsaved edits. A reader may return null for a file it cannot open.
export function findingLocator(textOf) {
  const documents = new Map();
  return (file, finding) => {
    if (!documents.has(file)) {
      const text = textOf(file);
      documents.set(file, text === null ? null : { lines: textLines(text) });
    }
    const document = documents.get(file);
    return document === null ? null : findingRange(document, finding);
  };
}

function findingRange(document, finding) {
  const { lines } = document;
  const message = withoutReferenceHint(finding, findingMessage(finding));
  if (finding.todoLine) {
    return lineRange(lines, finding.todoLine - 1);
  }
  const line = sourceLines(finding, message);
  if (line !== null) {
    return lineRange(lines, line.number - 1);
  }
  if (!document.frontmatter) {
    const end = frontmatterEnd(lines);
    const indexes = [...lines.keys()];
    document.frontmatter = indexes.filter((index) => index > 0 && index < end);
    document.body = indexes.filter((index) => index === 0 || index >= end);
    document.lists = new Map();
  }
  const { frontmatter, lists } = document;
  const reference = namedReference(document, finding.code, message);
  if (reference) {
    return reference;
  }
  const tokens = [...message.slice(0, MAX_MESSAGE_LENGTH).replace(COMMAND_HINT, " ").matchAll(MESSAGE_TOKEN)].map(([word]) => trimEnd(word));
  for (const [index, token] of tokens.entries()) {
    const fieldPath = FIELD_PATH.exec(token);
    if (fieldPath !== null) {
      const [, key, number] = fieldPath;
      if (!lists.has(key)) {
        lists.set(key, listItems(lines, frontmatter, key));
      }
      const item = lists.get(key)[Number(number)];
      if (item !== undefined) {
        for (const later of tokens.slice(index + 1)) {
          const found = findIn(lines, item, later);
          if (found !== null) {
            return found;
          }
        }
        return lineRange(lines, item[0]);
      }
    } else {
      const found = findToken(document, token);
      if (found !== null) {
        return found;
      }
    }
  }
  return lineRange(lines, 0);
}

// "references missing character ada" means the value ada, not the first
// character: key in a list. Match the kind too: a location and a character
// can share an id. A field path before "references" still takes precedence.
// A character a chapter or scene lists is their first cast entry.
function namedReference(document, code, message) {
  let target;
  const listed = LISTED_CHARACTER.exec(message);
  const related = RELATED_CHARACTER.exec(message);
  if (listed) {
    target = `cast ${listed[1]}`;
  } else if (related) {
    target = `character ${related[1]}`;
  } else if (code === "missing-reference") {
    const destination = MISSING_DESTINATION.exec(message);
    if (destination) {
      target = `${destination[1]}s ${destination[2]}`;
    } else if (message.startsWith(MISSING_REFERENCE)) {
      target = message.slice(MISSING_REFERENCE.length);
    }
  } else if (code === "missing-field" || code === "missing-backlink") {
    const match = RELATIONSHIP_ID.exec(message);
    if (match) {
      target = `character ${match[1]}`;
    }
  }
  if (!target) {
    return null;
  }
  document.ids ??= referenceRanges(document);
  const value = document.ids.get(target);
  if (value || !/^(chapter|scene) chapter-/.test(target)) {
    return value;
  }
  document.bodyIds ??= bodyReferenceRanges(document);
  return document.bodyIds.get(target);
}

// Index a long cast once. As for editor navigation, a word in a title,
// comment or key is not a reference. Plain list items inherit the key.
function referenceRanges({ lines, frontmatter }) {
  const found = new Map();
  const values = frontmatterValues(frontmatter.map((index) => lines[index]));
  for (const { key, listKey, value, line, start, end } of values) {
    let kinds;
    if (key === "to" && (listKey === "routes" || listKey === "distances")) {
      kinds = [listKey];
    } else if (Object.hasOwn(REFERENCE_FIELD_KINDS, key)) {
      kinds = [FIELD_LABELS.get(key) ?? REFERENCE_FIELD_KINDS[key].join(" or "), ...(CAST_FIELDS.has(key) ? ["cast"] : [])];
    } else {
      continue;
    }
    for (const kind of kinds) {
      const target = `${kind} ${value}`;
      if (!found.has(target)) {
        found.set(target, range(line, start, line, end));
      }
    }
  }
  return found;
}

// In the body only bare chapter and scene ids can be missing references.
// Scan the whole body, since a reference destination may start on the
// next line.
function bodyReferenceRanges({ lines }) {
  const found = new Map();
  const first = frontmatterEnd(lines) + 1;
  const position = lineCursor(lines, first);
  visitChapterAndSceneIds(lines.slice(first).join("\n"), (kind, id, offset) => {
    const target = `${kind} ${id}`;
    if (!found.has(target)) {
      const { line, character } = position(offset);
      found.set(target, range(line, character, line, character + id.length));
    }
  });
  return found;
}

// A moved line must not make the same finding look new in a merge request.
// A repeated footnote definition names the first definition separately.
export function withoutLineNumbers(finding) {
  const line = sourceLines(finding);
  if (line === null) {
    return withoutReferenceHint(finding);
  }
  const message = `${finding.message.slice(0, line.start)}(line)${finding.message.slice(line.end)}`;
  return finding.code === "unused-footnote" ? message.replace(/, on line \d+$/, "") : message;
}

// `word` without the `.`, `/`, `\`, and `-` it ends with, trimmed by hand:
// a regex anchored at the end would read a long run again from each start.
function trimEnd(word) {
  let end = word.length;
  while (end > 0 && TRAILING_PUNCTUATION.includes(word[end - 1])) {
    end -= 1;
  }
  return word.slice(0, end);
}

// The message without the file label it opens with (`chapters/chapter-04.md
// lists ...`, `story.md: Unclosed ...`), since the editor shows the file.
export function findingMessage(finding) {
  const { message, file } = finding;
  if (file === null || !message.startsWith(file)) {
    return message;
  }
  const rest = message.slice(file.length).replace(/^:?\s+/, "");
  return rest === "" ? message : rest;
}

function isSpecific(token) {
  return SPECIFIC.test(token) && !NUMBER.test(token);
}

// Several messages can name the same path or id. Cache misses too, but
// keep searches within an individual list item separate.
function findToken(document, token) {
  const { lines, frontmatter, body } = document;
  document.tokens ??= new Map();
  if (!document.tokens.has(token)) {
    const specific = isSpecific(token);
    const found = findIn(lines, frontmatter, token, specific) ?? (specific ? findIn(lines, body, token, true) : null);
    document.tokens.set(token, found);
  }
  return document.tokens.get(token);
}

// The first of `indexes` (line numbers) where `token` is written: as a word
// standing alone, for a specific token, or as the key a line sets.
function findIn(lines, indexes, token, specific = isSpecific(token)) {
  for (const index of indexes) {
    const lineText = lines[index];
    if (specific) {
      const [column] = tokenColumns(lineText, token);
      if (column !== undefined) {
        return range(index, column, index, column + token.length);
      }
    } else if (lineKey(lineText) === token) {
      const column = lineText.indexOf(token);
      return range(index, column, index, column + token.length);
    }
  }
  return null;
}

// Group line numbers by list item once per key. Several findings can
// point at different items of a long knowledge-state or object-state.
function listItems(lines, frontmatter, key) {
  const keyIndex = frontmatter.find((index) => !/^\s/.test(lines[index]) && lineKey(lines[index]) === key);
  if (keyIndex === undefined) {
    return [];
  }
  const items = [];
  let indent = null;
  for (const index of frontmatter.filter((line) => line > keyIndex)) {
    if (/^\s*#/.test(lines[index])) {
      continue;
    }
    const match = LIST_ITEM.exec(lines[index]);
    // An unindented line that is not an item is the next key.
    if (match === null && /^\S/.test(lines[index])) {
      break;
    }
    indent ??= match?.[1].length ?? null;
    if (match !== null && match[1].length === indent) {
      items.push([index]);
    } else if (items.length > 0) {
      items[items.length - 1].push(index);
    }
  }
  return items;
}
