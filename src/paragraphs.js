// A body's paragraphs as every book build sets them, and the lines of a
// verse chapter counted the same way.
import { breaksParagraph, collapseSourceSpace, escaped, flattenHeadings, IMAGE_START, IMAGE_TOKEN, isHeadingLine, isSceneBreakLine, LINE_BREAK, plainLinks, softBreak, splitFences, splitFootnotes, trimSourceSpace, withoutFenceMarkers } from "./markdown.js";

// The body as paragraphs: { sceneBreak: true } for a thematic break (three
// or more of the same marker, optionally spaced), otherwise
// { text, quote, code } where `text` is inline markdown on one line, with
// LINE_BREAK for each hard break, `quote` marks a blockquote paragraph (an
// epigraph, a letter), and `code` one from a code fence, which inlineRuns
// prints as written.
// Whitespace-only lines are blank, as in CommonMark, and a scene-break line
// ends a paragraph even with no blank line around it, as a thematic break
// does (see breaksParagraph); a `---` right under a line of text is a break
// too, not the setext heading CommonMark reads (story validate warns, see
// setextSceneBreakLines). Fence lines go and the code stays, with no breaks
// in it, and a fence's paragraphs stand apart from the prose around them;
// outside code, links print as their text and images are left out,
// as word counts treat them (see plainLinks). Footnotes are read before
// this (see bookBody). A build that indents first
// lines itself passes `ownIndent`, and a paragraph's typed indent (the
// ideographic space a Japanese paragraph opens with) goes, so the two never
// add up; the other builds keep it as the paragraph's only indent. In a
// `verse` chapter (see isVerseChapter) every line break inside a paragraph
// is a hard break, as if each line but a stanza's last ended in a
// backslash, so a blank line is a stanza break; code keeps its own lines.
// A build that places images passes `media`, { images, keep }: each image
// `keep` takes stays in the text as a mark (see plainLinks) and is added to
// `images`, and a line of nothing but such images is a paragraph of its
// own, { figure: true, text, quote }, so the paragraphs around it are the
// ones the other builds read, where that line is blank.
export function markdownParagraphs(markdown, ownIndent = false, verse = false, media = null) {
  const paragraphs = [];
  let lines = [];
  let quote = false;
  const flush = (beforeImage = false) => {
    if (lines.length === 0) {
      return;
    }
    // Each line without the layout whitespace at its ends, which a soft
    // break replaces and a hard break (the backslash, or the trailing
    // spaces) drops.
    const texts = lines.map(({ line, slash, code }, index) => {
      const drop = slash && !code && (verse || beforeImage || index < lines.length - 1);
      return trimSourceSpace(drop ? line.slice(0, -1) : line);
    });
    const joined = texts.map((text, index) => {
      if (index === texts.length - 1) {
        return text;
      }
      // Plain string tests: a pattern for the spaces backtracks
      // quadratically on a long run of them inside the line.
      if ((verse && !lines[index].code) || lines[index].slash || lines[index].line.endsWith("  ")) {
        return `${text}${LINE_BREAK}`;
      }
      // A soft break is a space, except between Chinese or Japanese
      // characters (see softBreak). A heading's text never runs into the
      // line beside it.
      return `${text}${lines[index].heading || lines[index + 1].heading ? " " : softBreak(text, texts[index + 1])}`;
    }).join("");
    // Only layout whitespace collapses, so a typed no-break or ideographic
    // space reaches the book (see collapseSourceSpace). A hard-broken line
    // of nothing but whitespace that opens the paragraph goes. The last
    // line is never blank (a blank line flushes), so none can end it, and
    // text is never empty here.
    const parts = collapseSourceSpace(joined).split(LINE_BREAK).map(trimSourceSpace);
    const kept = parts.slice(parts.findIndex((part) => part.trim() !== "")).join(LINE_BREAK);
    const text = ownIndent ? kept.replace(/^\s+/, "") : kept;
    // A break spaced with typed spaces (`*\u00a0*\u00a0*`) is still a break,
    // and so is one wrapped over lines (`* *` then `*`).
    // Fence lines are blank lines here, so a paragraph is all code or none.
    const { code } = lines[0];
    lines = [];
    paragraphs.push(!code && !text.includes(LINE_BREAK) && isSceneBreakLine(text) ? { sceneBreak: true } : { text, quote, code });
  };
  // Each line, and whether it is code: closed backtick fences lose their
  // fence lines, and the code between them has no breaks.
  // A typed image mark stands for no image.
  // Remember omitted figures until the paragraph above them is closed.
  const omitted = "\uE002\uE003";
  const source = splitFences(markdown.replace(/\r\n?/g, "\n").replace(/[\uE002\uE003]/g, "\uFFFD"), { quotes: true }).flatMap((part) => (part.fenced ? part.shown ?? withoutFenceMarkers(part.text) : plainLinks(part.text, media?.images ?? null, media?.keep, omitted))
    .split("\n")
    .map((line) => ({ line: line.replaceAll(omitted, ""), omittedImage: line.includes(omitted), code: part.fenced, quoted: part.quoted })));
  for (const [index, { line: sourceLine, code, quoted }] of source.entries()) {
    // Quoted code has already lost exactly the enclosing quote markers.
    const heading = !code && isHeadingLine(sourceLine);
    const rawLine = code ? sourceLine : flattenHeadings(sourceLine);
    const marker = code ? null : /^(?:[ \t]*>[ \t]?)+/.exec(rawLine);
    const line = marker ? rawLine.slice(marker[0].length) : rawLine;
    if (line.trim() === "") {
      flush(source[index].omittedImage);
      continue;
    }
    if (!code && breaksParagraph(line)) {
      flush();
      paragraphs.push({ sceneBreak: true });
      continue;
    }
    if (!code && line.includes(IMAGE_START) && line.replace(IMAGE_TOKEN, "").trim() === "") {
      flush(true);
      paragraphs.push({ figure: true, text: line.trim(), quote: Boolean(marker), code: false });
      continue;
    }
    // A quote interrupts a plain paragraph; an unmarked line after a quoted
    // one continues the quote, as CommonMark's lazy continuation does.
    if (lines.length > 0 && marker && !quote) {
      flush();
    }
    if (lines.length === 0) {
      quote = quoted || Boolean(marker);
    }
    lines.push({ line, heading, code, slash: escaped(line, line.length) });
  }
  flush();
  return paragraphs;
}

// The lines of a verse chapter (see isVerseChapter) as the builds print
// them: each line of text of each paragraph, read as markdownParagraphs
// reads a verse chapter. Blank lines (the stanza breaks), scene breaks, a
// lone block-quote marker, fence lines, and a line that is only an image
// print nothing, so they are not counted; a code block counts once, and a
// footnote's definition, a note, not the poem, not at all (see
// splitFootnotes). Pass prose with comments removed (see chapterProse).
export function verseLineCount(prose) {
  return markdownParagraphs(splitFootnotes(String(prose).replace(/\r\n?/g, "\n")).text, false, true)
    .filter((paragraph) => !paragraph.sceneBreak)
    .reduce((sum, paragraph) => sum + paragraph.text.split(LINE_BREAK).filter((line) => line.trim() !== "").length, 0);
}
