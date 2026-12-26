import { BLOCK_HEADER_PATTERN, splitComment } from "./frontmatter.js";
import { isKebabId } from "./scan.js";
import { inlineLinkTargets, isIdCharacterAt, LINK_DEFINITION_PATTERN } from "./scan-links.js";

// Positions in a document's text, as the language server reads them: lines
// and columns count from 0, and a column counts UTF-16 code units, as LSP
// does by default and as a JavaScript string indexes its text.

export function textLines(text) {
  return text.split(/\r?\n/);
}

// Convert successive match offsets in lines.slice(line).join("\n") to
// editor positions. Matches arrive in order, so visit each line once.
export function lineCursor(lines, line = 0) {
  let start = 0;
  return (offset) => {
    while (offset >= start + lines[line].length + 1) {
      start += lines[line].length + 1;
      line += 1;
    }
    return { line, character: offset - start };
  };
}

function opensFrontmatter(lines) {
  return /^\uFEFF?---[ \t]*$/.test(lines[0]);
}

// The line of the `---` that closes the frontmatter, or -1 when the text
// opens with none (or never closes it): keys sit on the lines between.
export function frontmatterEnd(lines) {
  if (!opensFrontmatter(lines)) {
    return -1;
  }
  // An indented --- belongs to a block scalar, not the closing fence.
  return lines.findIndex((line, index) => index > 0 && /^---[ \t]*$/.test(line));
}

// A frontmatter line that sets a key, as a top-level entry (`pov: sera`) or
// a mapping list item (`  - character: sera`): its indent, and the key.
const KEY_LINE = /^(\s*)(-\s+)?([A-Za-z0-9_-]+):(?=\s|$)/;
const LIST_ITEM = /^(\s*)-(?=\s|$)/;

// A line inside a literal or folded scalar can itself look like a field.
// Check its enclosing lines even while the document is incomplete.
function inBlockScalar(lines, line) {
  let indent = indentOf(lines[line]);
  for (let index = line - 1; index > 0 && indent > 0; index -= 1) {
    const parent = lines[index];
    if (parent.trim() === "" || indentOf(parent) >= indent) {
      continue;
    }
    const prefix = KEY_LINE.exec(parent) ?? LIST_ITEM.exec(parent);
    // A mapping item's next key lines up with the first key after the dash.
    const keyIndent = indentOf(parent) + (prefix?.[2]?.length ?? 0);
    if (keyIndent >= indent) {
      continue;
    }
    indent = keyIndent;
    if (prefix && BLOCK_HEADER_PATTERN.test(splitComment(parent.slice(prefix[0].length)).value)) {
      return true;
    }
  }
  return false;
}

// The key the value at `character` of frontmatter line `line` belongs to:
// the key on that line when the position is after its colon, else, for a
// plain list item, the key the list sits under. null anywhere else, the key
// names themselves included.
export function keyAt(lines, line, character) {
  const current = lines[line];
  const match = KEY_LINE.exec(current);
  const item = LIST_ITEM.exec(current);
  const prefix = match ?? item;
  if (!prefix || character < prefix[0].length || inBlockScalar(lines, line)) {
    return null;
  }
  const { comment } = splitComment(current.slice(prefix[0].length));
  if (comment && character >= current.lastIndexOf(comment) + comment.indexOf("#")) {
    return null;
  }
  if (match !== null) {
    return match[3];
  }
  const indent = item[1].length;
  for (let index = line - 1; index > 0; index -= 1) {
    const parent = KEY_LINE.exec(lines[index]);
    if (parent !== null && parent[2] === undefined && parent[1].length <= indent) {
      return parent[3];
    }
  }
  return null;
}

// The list item frontmatter line `line` sits in, as { listKey, lines }: the
// key the list is under (null when none can be read), and the item's line
// numbers. null for a line in no list item.
export function listItemAt(lines, line, end) {
  const indent = indentOf(lines[line]);
  let start = null;
  for (let index = line; index > 0 && start === null; index -= 1) {
    const item = LIST_ITEM.exec(lines[index]);
    if (item !== null && (index === line || item[1].length < indent)) {
      start = index;
    } else if (index < line && lines[index].trim() !== "" && indentOf(lines[index]) < indent) {
      return null;
    }
  }
  if (start === null) {
    return null;
  }
  const itemIndent = indentOf(lines[start]);
  const itemLines = [start];
  for (let index = start + 1; index < end && (lines[index].trim() === "" || indentOf(lines[index]) > itemIndent); index += 1) {
    itemLines.push(index);
  }
  let listKey = null;
  for (let index = start - 1; index > 0 && listKey === null; index -= 1) {
    const parent = KEY_LINE.exec(lines[index]);
    if (parent !== null && parent[2] === undefined && parent[1].length <= itemIndent) {
      listKey = parent[3];
    }
  }
  return { listKey, lines: itemLines };
}

// The plain value a list item gives `key` (`field: arc` gives `arc`), or null.
export function itemField(lines, item, key) {
  for (const index of item.lines) {
    const match = KEY_LINE.exec(lines[index]);
    if (match !== null && match[3] === key) {
      return lines[index].slice(match[0].length).trim().replace(/^(["'])(.*)\1$/, "$2");
    }
  }
  return null;
}

// The parts of a document's link targets on each line, as a Map of line to
// [{ target, start, end }]: of inline links, which story rename reads
// across line breaks, and of link definitions. No link crosses out of the
// frontmatter, so a stray `](` in a value cannot take in the keys below it.
function linkTargetsByLine(lines) {
  const targets = new Map();
  const add = (target, from, to) => {
    for (let line = from.line; line <= to.line; line += 1) {
      const start = line === from.line ? from.character : 0;
      const end = line === to.line ? to.character : lines[line].length;
      if (!targets.has(line)) {
        targets.set(line, []);
      }
      targets.get(line).push({ target, start, end });
    }
  };
  const definitionPosition = lineCursor(lines);
  for (const match of lines.join("\n").matchAll(LINK_DEFINITION_PATTERN)) {
    const end = match.index + match[0].length;
    add(match[3], definitionPosition(end - match[3].length), definitionPosition(end));
  }
  // Frontmatter that never closes, as while it is being typed, is all keys.
  const end = frontmatterEnd(lines);
  const bodyLine = end === -1 && opensFrontmatter(lines) ? lines.length : end + 1;
  for (let line = 0; line <= bodyLine; line += 1) {
    const text = line < bodyLine ? lines[line] : lines.slice(bodyLine).join("\n");
    const position = lineCursor(lines, line);
    for (const [start, end] of inlineLinkTargets(text)) {
      add(text.slice(start, end), position(start), position(end));
    }
  }
  return targets;
}

// The target of the inline link or link definition at this position. The
// index is built once per document in a navigation request.
export function linkTargetAt(document, line, column) {
  document.linkTargets ??= linkTargetsByLine(document.lines);
  return document.linkTargets.get(line)?.find(({ start, end }) => column >= start && column < end)?.target ?? null;
}

function indentOf(lineText) {
  return lineText.length - lineText.trimStart().length;
}

// The entity id under `character` on `lineText`: the run of letters,
// digits, `_`, and `-` around it, when that run is a kebab-case id. A link
// target such as `../characters/sera-voss.md` gives `sera-voss`.
export function idAt(lineText, character) {
  let start = character;
  while (start > 0 && isIdCharacterAt(lineText, start - 1)) {
    start -= 1;
  }
  let end = character;
  while (end < lineText.length && isIdCharacterAt(lineText, end)) {
    end += 1;
  }
  const text = lineText.slice(start, end);
  return isKebabId(text) ? { text, start, end } : null;
}

// The columns at which `token` stands alone on `lineText`: not part of a
// longer run of letters, digits, `_`, or `-`.
export function tokenColumns(lineText, token) {
  const columns = [];
  for (let column = lineText.indexOf(token); column !== -1; column = lineText.indexOf(token, column + 1)) {
    if ((column === 0 || !isIdCharacterAt(lineText, column - 1)) && !isIdCharacterAt(lineText, column + token.length)) {
      columns.push(column);
    }
  }
  return columns;
}

// The key a frontmatter line sets, or null: `characters` for `characters:`
// and for `  - character: sera` alike.
export function lineKey(lineText) {
  return KEY_LINE.exec(lineText)?.[3] ?? null;
}

// The range of a whole line, from its first character that is not a space.
export function lineRange(lines, line) {
  const index = Math.min(Math.max(line, 0), lines.length - 1);
  const text = lines[index];
  return range(index, text.length - text.trimStart().length, index, text.length);
}

export function range(startLine, startCharacter, endLine = startLine, endCharacter = startCharacter) {
  return { start: { line: startLine, character: startCharacter }, end: { line: endLine, character: endCharacter } };
}

// The smallest edit that turns `before` into `after`: the text between
// what they open and end with alike. Neither end splits a surrogate pair or
// a `\r\n`, so every position is one an editor can hold.
export function minimalEdit(before, after) {
  const splits = (text, index) => /[\uD800-\uDBFF\r]/.test(text[index - 1] ?? "");
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start += 1;
  }
  while (start > 0 && splits(before, start)) {
    start -= 1;
  }
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) {
    end += 1;
  }
  while (end > 0 && splits(before, before.length - end)) {
    end -= 1;
  }
  const from = positionAt(before, start);
  const to = positionAt(before, before.length - end);
  return { range: range(from.line, from.character, to.line, to.character), newText: after.slice(start, after.length - end) };
}

function positionAt(text, offset) {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines[lines.length - 1].length };
}
