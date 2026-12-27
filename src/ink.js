import { escaped, breaksParagraph, fencedLineIndexes, isHeadingLine, quotedFenceLines, softBreak } from "./markdown.js";

// ink source for inkle's ink (Inky, inklecate, inkjs): the title, author,
// and IFID as global tags, then one knot per chapter. A branching book gives
// each chapter its choices as sticky `+ [text] -> knot` lines and ends a
// chapter without choices with `-> END`; a linear book diverts each chapter
// to the next. The prose is left as markdown, like the Twee build.
//
// Escaping follows the ink grammar (inkle's "Writing with ink", checked
// against inklecate): a backslash makes the next character plain text.

// Knot names are ink identifiers: letters, digits, and underscores. Chapter
// ids are kebab-case, so `-` becomes `_`. A name ink rejects (all digits, or
// a reserved word) or one starting with a digit takes a leading `_`. No
// kebab-case id starts with `-`, so an unprefixed name never starts with `_`,
// and the mapping cannot give two chapters one knot.
const INK_RESERVED = new Set(["true", "false", "not", "else", "return", "temp", "function"]);

export function inkKnotName(id) {
  const name = id.replace(/-/g, "_");
  return /^[0-9]/.test(name) || INK_RESERVED.has(name) ? `_${name}` : name;
}

// Characters that mean something anywhere in a line: `\` escapes, `{ } |`
// are logic and alternatives, `#` starts a tag, `[ ]` split choice text,
// `~` is logic (an error inside a choice), `->` diverts, `<-` threads, `<>`
// is glue. `//` and `/*` start comments, which ink strips before parsing,
// so a backslash goes between the two characters.
function inkInline(text) {
  return text
    .replace(/[\\{}|#[\]~]|-(?=>)|<(?=[>-])/g, "\\$&")
    .replace(/\/(?=[/*])/g, "/\\");
}

// At the start of a line `*` and `+` open a choice, `-` a gather, `=` a knot
// or stitch, and INCLUDE, VAR, CONST, LIST, EXTERNAL, and TODO are
// statements. ink drops leading whitespace, so the line starts at its text.
function inkLine(line) {
  const text = inkInline(line.trim());
  return /^[*+\-=]|^(?:INCLUDE|VAR|CONST|LIST|EXTERNAL|TODO)\b/.test(text) ? `\\${text}` : text;
}

// ink prints each source line as a line of its own, so the lines of a
// markdown paragraph are joined, as the other builds read prose: a blank line
// or a scene-break line ends a paragraph (see breaksParagraph), and so does a
// block quote that opens below it; a soft break is a space except between
// Chinese or Japanese characters (see softBreak) and beside a heading, and a
// line ending in two spaces or a backslash is a hard break (the backslash
// dropped) that keeps verse on its lines. In a `verse` chapter (see
// isVerseChapter) every line is a hard break. ink has no block quotes, so
// each line a quoted paragraph prints opens with one `>`, and the markers of
// the lines joined into it go.

// The paragraphs of a chapter body, each { quote, lines }, with the block
// quote markers off its lines. Lines in a code fence stay as written.
function inkParagraphs(body) {
  const lines = body.split(/\r?\n/);
  const openings = new Set();
  const code = fencedLineIndexes(lines, openings);
  const quotedCode = quotedFenceLines(lines.map((line, index) => (code.has(index) ? "" : line)), { openings });
  const paragraphs = [];
  let open = null;
  for (const [index, written] of lines.entries()) {
    const marker = code.has(index) ? null : /^(?:[ \t]*>[ \t]?)+/.exec(written);
    const line = quotedCode.get(index) ?? (marker ? written.slice(marker[0].length) : written);
    if (/^[ \t]*$/.test(line)) {
      open = null;
      continue;
    }
    const literal = code.has(index) || quotedCode.has(index);
    if (!literal && breaksParagraph(line)) {
      paragraphs.push({ quote: false, lines: [{ line }] });
      open = null;
      continue;
    }
    // An unmarked line below a quoted one goes on with the quote; a code
    // fence starts and ends a paragraph even beside unquoted prose.
    if (open === null || (marker && !open.quote) || open.literal !== literal || openings.has(index)) {
      open = { quote: marker !== null, literal, lines: [] };
      paragraphs.push(open);
    }
    open.lines.push({ line, literal });
  }
  return paragraphs;
}

function inkProse(body, verse = false) {
  const out = [];
  for (const { quote, lines } of inkParagraphs(body)) {
    // The pieces of the output line so far, and the source line before.
    let pieces = [];
    let previous = null;
    lines.forEach(({ line, literal }, index) => {
      const last = index === lines.length - 1;
      const slash = escaped(line, line.length);
      const broken = !last && (verse || slash || line.endsWith("  "));
      const text = (slash && !literal && (verse || !last) ? line.slice(0, -1) : line).trim();
      if (previous !== null) {
        pieces.push(isHeadingLine(previous.line) || isHeadingLine(line) ? " " : softBreak(previous.text, text));
      }
      pieces.push(text);
      previous = { line, text };
      if (broken || last) {
        out.push(quote ? `> ${inkInline(pieces.join(""))}` : inkLine(pieces.join("")));
        pieces = [];
        previous = null;
      }
    });
    out.push("");
  }
  return out;
}

// A tag runs to the end of its line, so its value is one line.
function inkTag(name, value) {
  return `# ${name}: ${inkInline(value.replace(/\s+/g, " ").trim())}`;
}

// `story` is { title, author, ifid, branching, passages: [{ name, body,
// links, verse }] }, with passage names and each link's `to` as chapter ids.
export function inkSource(story) {
  const lines = [inkTag("title", story.title)];
  if (story.author.trim() !== "") {
    lines.push(inkTag("author", story.author));
  }
  lines.push(inkTag("ifid", story.ifid.toUpperCase()), "", `-> ${inkKnotName(story.passages[0].name)}`, "");
  story.passages.forEach((passage, position) => {
    lines.push(`=== ${inkKnotName(passage.name)} ===`);
    if (passage.body !== "") {
      lines.push(...inkProse(passage.body, passage.verse === true));
    }
    if (!story.branching) {
      const next = story.passages[position + 1];
      lines.push(`-> ${next ? inkKnotName(next.name) : "END"}`);
    } else if (passage.links.length === 0) {
      lines.push("-> END");
    } else {
      // Sticky choices, like Twine links: a chapter the reader comes back
      // to offers every choice again rather than running out of content.
      for (const link of passage.links) {
        lines.push(`+ [${inkInline(link.text)}] -> ${inkKnotName(link.to)}`);
      }
    }
    lines.push("");
  });
  return `${lines.join("\n").trimEnd()}\n`;
}
