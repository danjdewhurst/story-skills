// Markdown links in a record body: the parts outside link destinations and
// URLs, and the file targets of inline and reference-style links.
import { UNSPACED_LETTERS } from "./words.js";

// Applies `transform` to the parts of `body` outside link destinations and
// URLs, leaving those untouched. The second argument is the offset in body.
export function mapOutsideLinks(body, transform) {
  let result = "";
  let last = 0;
  for (const definition of body.matchAll(LINK_DEFINITION_PATTERN)) {
    const target = definition[3];
    const end = definition.index + definition[0].length;
    result += mapOutsideInlineLinks(body.slice(last, end - target.length), transform, last) + target;
    last = end;
  }
  return result + mapOutsideInlineLinks(body.slice(last), transform, last);
}

function mapOutsideInlineLinks(body, transform, offset) {
  let result = "";
  let last = 0;
  for (const [start, end] of linksAndUrls(body)) {
    result += transform(body.slice(last, start), offset + last) + body.slice(start, end);
    last = end;
  }
  return result + transform(body.slice(last), offset + last);
}

// Keep ids inside longer words intact. In scripts written without
// spaces, a word or a Korean particle can sit right against a bare id.
const ID_NEIGHBOUR = `[\\p{N}_-]|(?![${UNSPACED_LETTERS}\\p{Script=Hangul}])[\\p{L}\\p{M}]`;
export function idTokenPattern(source) {
  return new RegExp(`(?<!${ID_NEIGHBOUR})${source}(?!${ID_NEIGHBOUR})`, "gu");
}

// At a UTF-16 editor column, test the whole code point even when the
// preceding letter occupies two code units.
const ID_CHARACTER = new RegExp(ID_NEIGHBOUR, "uy");
export function isIdCharacterAt(text, column) {
  ID_CHARACTER.lastIndex = column;
  return ID_CHARACTER.test(text);
}

const CHAPTER_OR_SCENE = idTokenPattern("chapter-\\d+(-scene-\\d+)?");

// The bare chapter and scene ids that links checks in timelines and arcs.
// A path or URL may name another book's chapter. An id inside a longer
// token (pre-chapter-01 or chapter-01-draft) is not a reference either.
export function visitChapterAndSceneIds(body, visit) {
  mapOutsideLinks(body, (text, offset) => {
    for (const match of text.matchAll(CHAPTER_OR_SCENE)) {
      visit(match[1] ? "scene" : "chapter", match[0], offset + match.index);
    }
    return text;
  });
}

// Where a link, autolink, or bare URL can start: a `]`, a `<`, or a letter
// at the start of a word.
const LINK_OR_URL_START = /[\]<]|(?<![A-Za-z0-9_])[A-Za-z]/g;

const SCHEME_RUN = /[A-Za-z0-9+.-]*/y;

// Markdown link destinations, autolinks, and bare URLs, as [start, end]
// pairs in text order: text where a bare id token is part of a path or
// address, not a reference to this book's record. These are the matches of
// /\]\([^)\n]*\)|<[a-z][a-z0-9+.-]*:[^>\s]*>|\b[a-z][a-z0-9+.-]*:\/\/[^\s<>)\]]*/gi
// at any length, found without that regex: the next `)` or line break, and
// the next `>` or space, are found again only once passed, and a word that
// does not reach `://` is skipped whole, so a long line of unclosed `](` or
// `<a:`, or of letters and dots, stays linear.
function linksAndUrls(body) {
  const spans = [];
  const next = (pattern, from) => {
    pattern.lastIndex = from;
    return pattern.exec(body)?.index ?? -1;
  };
  let destinationEnd = -2;
  let autolinkEnd = -2;
  LINK_OR_URL_START.lastIndex = 0;
  for (let match; (match = LINK_OR_URL_START.exec(body)) !== null;) {
    const start = match.index;
    let end = -1;
    if (match[0] === "]") {
      if (body[start + 1] === "(") {
        if (destinationEnd !== -1 && destinationEnd < start + 2) {
          destinationEnd = next(/[)\n]/g, start + 2);
        }
        end = body[destinationEnd] === ")" ? destinationEnd + 1 : -1;
      }
    } else if (match[0] === "<") {
      SCHEME_RUN.lastIndex = start + 1;
      const colon = start + 1 + SCHEME_RUN.exec(body)[0].length;
      if (/[A-Za-z]/.test(body[start + 1] ?? "") && body[colon] === ":") {
        if (autolinkEnd !== -1 && autolinkEnd < colon + 1) {
          autolinkEnd = next(/[>\s]/g, colon + 1);
        }
        end = body[autolinkEnd] === ">" ? autolinkEnd + 1 : -1;
      }
    } else {
      SCHEME_RUN.lastIndex = start;
      const scheme = start + SCHEME_RUN.exec(body)[0].length;
      if (body.startsWith("://", scheme)) {
        const stop = next(/[\s<>)\]]/g, scheme + 3);
        end = stop === -1 ? body.length : stop;
      } else {
        // No later letter of this run of scheme characters reaches `://`
        // either, and none of them can start a link or autolink.
        LINK_OR_URL_START.lastIndex = scheme;
      }
    }
    if (end !== -1) {
      spans.push([start, end]);
      LINK_OR_URL_START.lastIndex = end;
    }
  }
  return spans;
}

// Link titles and prose counts allow a line break inside a title,
// but no blank line. Bound the search for an unclosed quote.
export const LINK_NEXT_LINE = String.raw`\n(?![ \t>]*\r?$)`;
// Consume escapes in pairs so an escaped quote stays in the title and
// a doubled backslash leaves the next quote free to close it. Even a
// backslash before a line break must respect the blank-line rule.
function linkTitle(repeat) {
  const titleText = (close) => String.raw`(?:\\[^\n]|[^${close}\\\n]|\\?${LINK_NEXT_LINE})${repeat}`;
  return String.raw`(?:"${titleText('"')}"|'${titleText("'")}'|\(${titleText("()")}\))`;
}
export const LINK_TITLE = linkTitle("{0,1000}");

// A reference label can wrap, and its destination may start on the next
// line. Only a title may follow it, so "[Day 1]: chapter-01 opens here"
// and footnotes remain prose. Keep the title outside the match so the
// last capture ends exactly at the destination for edits and offsets.
const DEFINITION_LABEL = String.raw`(?!\^|[ \t\r\n]*\])((?:[^[\]\\\r\n]|\\[^\r\n]|\r?\n(?![ \t]*$)){1,999})`;
const DEFINITION_TARGET = String.raw`[ \t]*(?:\r?\n[ \t]*)?(<[^<>\r\n]*>|[^\s<]\S*)`;
export const LINK_DEFINITION_PATTERN = new RegExp(
  String.raw`^( {0,3}\[)${DEFINITION_LABEL}\]:${DEFINITION_TARGET}(?=(?:[ \t]+${LINK_TITLE})?[ \t]*$)`, "gm"
);

// Where each inline link target of `body` is, as [start, end] pairs in text
// order: any `](` up to the next `)`, across line breaks.
// Renames and the language server use these spans, not the full title
// and destination parser below. One with another `](` before that `)` ends there, which also finds
// links after an unclosed one and keeps a run of them linear.
export function inlineLinkTargets(body) {
  const targets = [];
  let close = -1;
  for (let open = body.indexOf("]("); open !== -1;) {
    const start = open + 2;
    if (close < start) {
      close = body.indexOf(")", start);
      if (close === -1) {
        break;
      }
    }
    open = body.indexOf("](", start);
    targets.push([start, open === -1 ? close : Math.min(close, open)]);
  }
  return targets;
}

// The file targets of a body's inline and reference-style links, without
// any #fragment or ?query: validate checks them, and a dry run copies what
// they point at outside the project.
export function extractMarkdownLinkTargets(body) {
  const targets = [];
  // Scan once, restarting at a new opener even after a malformed link.
  // A parenthesized title must end the link: keep "notes (draft).md".
  let start = -1;
  let depth = 0;
  const bracketed = /<[^<>\n]*>/y;
  // Inline titles have no length limit. Stop at the next unescaped
  // delimiter of the same kind so failed candidates cannot rescan a suffix.
  const trailingTitle = new RegExp(linkTitle("*") + String.raw`[ \t]*(?:\r?\n[ \t]*)?\)`, "my");
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "]" && body[i + 1] === "(") {
      start = i + 2;
      while (start < body.length && /\s/.test(body[start])) start++;
      bracketed.lastIndex = start;
      i = (bracketed.test(body) ? bracketed.lastIndex : start) - 1;
      depth = 0;
      continue;
    }
    if (start === -1) continue;
    if (ch === "\\") {
      i++;
      continue;
    }
    const end = i;
    if (i > start && !depth && (ch === '"' || ch === "'" || ch === "(") && /\s/.test(body[i - 1])) {
      trailingTitle.lastIndex = i;
      if (trailingTitle.test(body)) i = trailingTitle.lastIndex - 1;
    }
    if (i === end) {
      if (ch === "(") depth++;
      if (ch !== ")") continue;
      if (depth > 0) {
        depth--;
        continue;
      }
    }
    const inner = body.slice(start, end).trim();
    const target = (/^<([^>]*)>/.exec(inner)?.[1] ?? inner).trim();
    if (target && !/^(https?:|mailto:|#)/i.test(target)) {
      targets.push(target.split("#")[0].split("?")[0]);
    }
    start = -1;
  }
  // Reference-style definitions: `[label]: ../characters/bo.md`.
  for (const definition of body.matchAll(LINK_DEFINITION_PATTERN)) {
    const target = definition[3].replace(/^<|>$/g, "").trim();
    if (target && !/^(https?:|mailto:|#)/i.test(target)) {
      targets.push(target.split("#")[0].split("?")[0]);
    }
  }
  return targets;
}
