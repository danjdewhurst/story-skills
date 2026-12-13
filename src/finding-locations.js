import { frontmatterEnd, lineKey, lineRange, range, textLines, tokenColumns } from "./lsp-text.js";

// Where in its file a finding points, for an editor to underline. Findings
// name a file, not a position, so the place is read from the message: the
// first line a finding gives, else the first thing the message names that the
// file holds, in the message's order. An id, path, or date (a word with a
// `-`, `/`, `.`, or a digit beside letters) is where it is written, in the
// frontmatter before the body; a plain word counts only as a frontmatter
// key, so prose in a message cannot land on prose in the file. A field path
// such as `knowledge-state[2]` is that list item, or the first thing the
// rest of the message names inside it. With none of these, the finding is
// about the file and points at its first line.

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
// A command a message suggests (`run story reindex`, `story wordcount
// --write`), which names no place in the file.
const COMMAND_HINT = /\bstory [a-z-]+(?: --[a-z-]+)*/g;

// A parse error carries the exact location. Image and footnote checks
// name their lines after the path or label. A path like "map (line 12).png"
// must stay in the fingerprint.
function sourceLines({ code, message, sourceLine }) {
  if (sourceLine) {
    return sourceLine;
  }
  if (!NUMBERED_FINDINGS.has(code)) {
    return null;
  }
  let location = null;
  for (const match of message.matchAll(LINE_NUMBERS)) {
    location = { number: Number(match[1]), start: match.index, end: match.index + match[0].length };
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
  const message = findingMessage(finding);
  const line = sourceLines(finding);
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
  const { frontmatter, body, lists } = document;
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
      const found = findIn(lines, frontmatter, token) ?? (isSpecific(token) ? findIn(lines, body, token) : null);
      if (found !== null) {
        return found;
      }
    }
  }
  return lineRange(lines, 0);
}

// A moved line must not make the same finding look new in a merge request.
// A repeated footnote definition names the first definition separately.
export function withoutLineNumbers(finding) {
  const line = sourceLines(finding);
  if (line === null) {
    return finding.message;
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

// The first of `indexes` (line numbers) where `token` is written: as a word
// standing alone, for a specific token, or as the key a line sets.
function findIn(lines, indexes, token) {
  for (const index of indexes) {
    const lineText = lines[index];
    if (isSpecific(token)) {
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
