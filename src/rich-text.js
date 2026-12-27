// Writes the paragraphs read from a Word document, an OpenDocument text,
// or an EPUB as markdown blocks for story import: headings, italic and
// bold, block quotes, hard line breaks, and scene breaks, with any
// character that markdown would read as markup escaped. Each reader turns
// its own markup into runs of { text, italic, bold } and hands them here,
// so the three formats import alike.
import { characterReference } from "./entities.js";
import { isSceneBreakLine, trimSourceSpace } from "./markdown.js";
import { ArchiveError } from "./archive.js";

// Prose text from a document: control characters other than a tab are
// dropped, a line break or carriage return is a space, as XML and Word
// read them, and the private-use marks this module uses for breaks are
// dropped, so text can never add a markdown line of its own.
export function proseText(text) {
  return text.replace(/[\r\n]/g, " ").replace(/[\u0000-\u0008\u000b-\u001f\u007f\uE010\uE011]/g, "");
}

// Private-use marks for a hard line break and a page break inside a
// paragraph, replaced when the paragraph is written. proseText drops them
// from the document's own text.
export const LINE_BREAK = "\uE010";
export const PARAGRAPH_BREAK = "\uE011";
// A Word drawing rule is a block even in a heading. proseText strips NUL.
export const DRAWING_RULE = "\u0000";

// One paragraph of body text as markdown, as the import writes it: `runs`
// are { text, italic, bold }, with HARD_BREAK for each line break, and
// `quote` makes it a block quote. story apply writes an editor's paragraph
// into a chapter with this. A run of scene-break markers comes back as
// written, so the caller decides what a scene break is.
export function paragraphMarkdown(runs, { quote = false, verse = false } = {}) {
  return blockMarkdown(runs.map((run) => ({ text: run.text.replace(/\u00ad/g, ""), italic: run.italic === true, bold: run.bold === true })), 0, quote, () => null, { verse });
}

// The mark paragraphMarkdown reads as a line break inside a paragraph.
export const HARD_BREAK = LINE_BREAK;

// One paragraph as markdown blocks: `runs` are { text, italic, bold },
// with LINE_BREAK for a line break and PARAGRAPH_BREAK for a page break,
// which splits it. `level` is its heading level (0 for body text), and
// `quote` makes body text a block quote. `chapterLine` tells a chapter
// line ("Chapter 3", "Prologue") from prose: it returns null, or { bare }
// where bare is true when the line has no title of its own. A
// `preformatted` paragraph keeps the no-break spaces that open or end its
// lines, so an indented line keeps its indent.
export function paragraphBlocks(runs, level, quote, chapterLine, { preformatted = false, literalDashes = false } = {}) {
  const pieces = [[]];
  for (const run of runs) {
    const parts = run.text.replace(/\u00ad/g, "").split(PARAGRAPH_BREAK);
    parts.forEach((part, index) => {
      if (index > 0) {
        pieces.push([]);
      }
      pieces.at(-1).push({ ...run, text: part });
    });
  }
  return pieces.map((piece) => blockMarkdown(piece, level, quote && level === 0, chapterLine, { importing: true, preformatted, literalDashes })).filter((block) => block !== "");
}

// The bytes a block adds to the markdown: its own, and the blank line
// that parts it from the next.
export function blockBytes(block) {
  return Buffer.byteLength(block, "utf8") + 2;
}

// The error for markdown over `maxBytes`. Blocks of `size` (the sum of
// their blockBytes) come to size - 1 bytes of text, with its last line end.
export function checkMarkdownSize(size, maxBytes) {
  if (size > maxBytes + 1) {
    throw new ArchiveError(`its text comes to more than the ${maxBytes} byte limit as markdown; split it into several documents and import the folder`);
  }
}

// Markdown blocks as a reader writes them, held to `maxBytes` as markdown,
// so a file of tiny parts that make little text each cannot hold more in
// memory than the import would take.
export function markdownBlocks(maxBytes = Infinity) {
  const blocks = [];
  let size = 0;
  return {
    push(block) {
      checkMarkdownSize(size + blockBytes(block), maxBytes);
      size += blockBytes(block);
      blocks.push(block);
    },
    size() {
      return size;
    },
    text() {
      const text = blocks.join("\n\n");
      return text === "" ? "" : `${text}\n`;
    }
  };
}

// In a `verse` chapter (see isVerseChapter) every line break is kept, so a
// hard break needs no backslash, unless a blank line inside the paragraph
// would end it, or a line shaped like a scene break (`***`), which only a
// backslash at a line end keeps in the paragraph.
function blockMarkdown(runs, level, quote, chapterLine, { importing = false, verse = false, preformatted = false, literalDashes = false }) {
  const plain = runs.map((run) => run.text).join("").replace(/[\t ]+/g, " ").trim();
  if (plain === DRAWING_RULE) {
    return "***";
  }
  const lines = plain.split(LINE_BREAK).map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) {
    return "";
  }
  // A scene break keeps its own markers, unless it is a lone `#`, which
  // markdown would read as an empty heading. Text with backslashes, such as
  // `\* \* \*`, is prose, escaped as written.
  if (!preformatted && level === 0 && /^([*_~-])( ?\1){2,}$/.test(plain)) {
    return plain;
  }
  if (!preformatted && level === 0 && plain === "#") {
    return "***";
  }
  // Keep the title separate so "Chapter Twenty" followed by "One Night"
  // cannot become "Chapter Twenty One". A plain chapter line is level 1.
  if ((lines.length === 2 || (level > 0 && lines.length > 2)) && chapterLine(lines[0])?.bare === true) {
    return `${"#".repeat(level || 1)} ${escapeInline(lines[0] + ": " + lines.slice(1).join(" "))}`;
  }
  if (level > 0 || (lines.length === 1 && chapterLine(lines[0]) !== null)) {
    return `${"#".repeat(level || 1)} ${escapeInline(lines.join(" ").replace(/[ \t]+/g, " "))}`;
  }
  // A preformatted line keeps the no-break spaces that indent it (the
  // reader turns every space that opens a line into one), and loses only
  // the white space that ends it, which shows nothing.
  const trim = (line, index) => preformatted || ((importing || verse) && index > 0) ? trimSourceSpace(line).trimEnd() : line.trim();
  const formatted = inlineMarkdown(runs, importing).split(LINE_BREAK).map(trim);
  const kept = formatted.slice(formatted.findIndex(Boolean), formatted.findLastIndex(Boolean) + 1);
  // Protect EPUB preformatted lines and typed dashes inside prose. A
  // backslash alone would still let the build recognise a scene break.
  if (preformatted || (literalDashes && lines.some((line) => !isSceneBreakLine(line)))) {
    for (const [index, line] of kept.entries()) {
      if ((preformatted || line.trimStart().startsWith("-")) && isSceneBreakLine(line)) {
        kept[index] = line.replace(/\\?([*_~#-])/, (_, mark) => `&#${mark.charCodeAt(0)};`);
      }
    }
  }
  // A final scene break has no following hard break to keep it in the
  // paragraph. Separate it so the previous line needs no backslash.
  const scenes = [];
  while (importing && kept.length > 1 && isSceneBreakLine(kept.at(-1))) {
    scenes.push(kept.pop().replace(/^~~~/, "\\~~~"));
    while (kept.at(-1) === "") kept.pop();
  }
  const plainBreaks = verse && !kept.some((line) => line === "" || isSceneBreakLine(line));
  const text = kept.join(plainBreaks ? "\n" : "\\\n");
  const block = [escapeBlockStart(text), ...scenes.reverse()].join("\n\n");
  return quote ? block.split("\n").map((line) => `> ${line}`).join("\n") : block;
}

// The runs as markdown inline text: runs with the same emphasis merge, and
// white space at the edges of an emphasised run (a no-break space too)
// moves outside its markers, so `*word *` never appears.
function inlineMarkdown(runs, importing) {
  const merged = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = merged.at(-1);
    if (last !== undefined && last.italic === run.italic && last.bold === run.bold) {
      last.text += run.text;
    } else {
      merged.push({ ...run });
    }
  }
  return merged.map((run, index) => {
    const text = run.text.replace(/[\t ]+/g, " ");
    const marker = (run.bold ? "**" : "") + (run.italic ? "*" : "");
    if (!marker) return escapeInline(text);
    const lines = text.split(LINE_BREAK);
    return lines.map((line, part) => {
      // A marker with punctuation inside and a word outside cannot open
      // or close emphasis. Move that punctuation, then any space, outside.
      // Only import may shift punctuation. Apply must preserve the exact
      // emphasis or refuse the edit when it checks the result.
      const left = importing && part === 0 && /[\p{L}\p{M}\p{N}]$/u.test(merged[index - 1]?.text ?? "");
      const right = importing && part === lines.length - 1 && /^[\p{L}\p{M}\p{N}]/u.test(merged[index + 1]?.text ?? "");
      const start = left ? line.match(/^[\p{P}\p{S}]?/u)[0].length : 0;
      const end = right ? line.length - line.match(/[\p{P}\p{S}]?$/u)[0].length : line.length;
      const body = line.slice(start, end).trim();
      if (!body) return escapeInline(line);
      const at = line.indexOf(body, start);
      return escapeInline(line.slice(0, at)) + marker + escapeInline(body) + marker + escapeInline(line.slice(at + body.length));
    }).join(LINE_BREAK);
  }).join("");
}

// Characters that would read as markdown markup in prose are escaped. An
// escaped `<!` also escapes its `!`, so `<!--` in the prose is never read
// as the start of an HTML comment.
function escapeInline(text) {
  return text.replace(/[\\`*_[\]<]/g, "\\$&").replace(/\\<!/g, "\\<\\!")
    .replace(/&/g, (mark, index, source) => characterReference(source, index) ? "\\&" : mark);
}

// A line that would start a heading, list, block quote, or code block is
// escaped at its start.
function escapeBlockStart(text) {
  return text.split("\n").map((line) => line
    .replace(/^(#{1,6})(?=\s|$)/, "\\$1")
    .replace(/^>/, "\\>")
    .replace(/^([-+])(?=\s)/, "\\$1")
    .replace(/^(\d+)([.)])(?=\s)/, "$1\\$2")
    .replace(/^(=+|-+)$/, (marks) => `\\${marks}`)).join("\n");
}
