// The book package writers: EPUB, DOCX (Word and Shunn manuscript), the HTML
// review and print parts, and the ZIP container they share. Everything here
// takes a manuscript built by story.js and knows nothing about scanning a
// project.
import { Buffer } from "node:buffer";
import { deflateRaw } from "./deflate.js";
import { readFileBytes, writeFile } from "./files.js";
import { projectError } from "./exit-codes.js";
import { imageSize, proseImageBytes } from "./scan-cover.js";
import { cssString, DROP_CAP_RULE, escapeHtml, headingRule, withBlockquotes } from "./html.js";
import { CLASSIC_STYLE, styleFonts } from "./build-style.js";
import { fillLabel, languagePack } from "./languages/index.js";
import { formatNumber, pluralLabelKey } from "./languages/locale.js";
import { characterReference } from "./entities.js";
import { autolinkEnd, breaksParagraph, characterCount, codeSpanCloser, collapseSourceSpace, escaped, flattenHeadings, footnoteLabel, footnoteMarkers, FOOTNOTE_MARKER, IMAGE_AT, IMAGE_START, IMAGE_TOKEN, isHeadingLine, isSceneBreakLine, plainLinks, quotedFenceLines, scanComments, softBreak, splitFences, splitFootnotes, trimSourceSpace, withoutFenceMarkers, wordCount } from "./markdown.js";
import { creditLines, publishingMeta } from "./publishing.js";
import { typesetting, writtenTag } from "./typesetting.js";

// The timestamp a build records, such as the EPUB modified date and the
// iCalendar DTSTAMP.
export function buildTimestamp() {
  // Deterministic builds: identical sources must produce byte-identical
  // output. Honor SOURCE_DATE_EPOCH when set (seconds since epoch, per the
  // reproducible-builds spec); otherwise fall back to a stable default
  // instead of the current time so local builds are deterministic too.
  const raw = process.env.SOURCE_DATE_EPOCH;
  if (raw !== undefined && raw !== "") {
    // Only whole seconds that give a four-digit year are used; anything else
    // (a fraction, 1e20) falls back to the default like a non-number does.
    const date = /^\d+$/.test(raw.trim()) ? new Date(Number(raw.trim()) * 1000) : null;
    if (date !== null && !Number.isNaN(date.getTime()) && date.getUTCFullYear() <= 9999) {
      return date.toISOString().replace(/\.\d{3}Z$/, "Z");
    }
  }
  return "2000-01-01T00:00:00Z";
}

export function writeEpub(outFile, storyId, manuscript, writeOptions = {}) {
  const meta = manuscript.meta ?? publishingMeta({});
  const lang = xmlEscape(meta.language);
  // Reading systems do not infer direction from the language, so an RTL
  // book says so on every document root and in the spine. A vertical book
  // turns its pages right to left too.
  const type = typesetting(meta.language, meta.writingMode);
  const rtl = type.rtl;
  const root = `xml:lang="${lang}" lang="${lang}"${rtl ? ` dir="rtl"` : ""}`;
  // story.md build-style: its rules join style.css, and its extra
  // stylesheet is extra.css, linked after it so it can override them.
  const style = manuscript.style ?? CLASSIC_STYLE;
  const bylines = manuscript.chapters.some((chapter) => (chapter.byline ?? "") !== "");
  // A book whose prose places an image sets it no wider than the page, and
  // a figure centred, in any reading system.
  const placesImages = [...manuscript.front, ...manuscript.chapters, ...manuscript.back].some((entry) => [...(entry.images?.values() ?? [])].some((image) => image !== null));
  const stylesheet = `${epubStylesheet(type, style, bylines)}${placesImages ? EPUB_IMAGE_RULES : ""}`;
  const extra = style.cssText ?? "";
  const head = [
    stylesheet === "" ? "" : `<link rel="stylesheet" type="text/css" href="style.css"/>`,
    extra === "" ? "" : `<link rel="stylesheet" type="text/css" href="extra.css"/>`
  ].join("");
  // A styled book marks its scene breaks and its chapter and matter bodies
  // for the stylesheet; an unstyled one keeps the plain markup.
  // Only indented paragraphs set a first-line indent of their own.
  // Each image file the prose places is stored once, as images/figure-N,
  // numbered in reading order.
  const figures = new Map();
  // Whether every image placed has alt text, for the accessibility claims.
  let described = true;
  const figure = (image) => {
    if (!figures.has(image.filePath)) {
      const number = figures.size + 1;
      figures.set(image.filePath, { id: `figure-${number}`, href: `images/figure-${number}.${image.extension}`, image });
    }
    return figures.get(image.filePath).href;
  };
  const markup = {
    styled: style.styled,
    sceneBreak: style.sceneBreak ?? "* * *",
    ownIndent: style.paragraphs === "indented",
    image: (image) => {
      described &&= image.alt !== "";
      return `<img src="${figure(image)}" alt="${xmlEscape(image.alt)}"/>`;
    }
  };
  const documents = [];
  const pushMatter = (placement) => (entry) => documents.push({
    id: `${placement}-${entry.id}`,
    label: entry.title,
    content: matterXhtml(entry, placement, root, head, markup)
  });
  manuscript.front.forEach(pushMatter("front"));
  // Duplicate chapter numbers are refused up front in manuscriptParts, so ids
  // here are unique by construction. Matter ids carry a front- or back-
  // prefix, so they cannot collide with chapter-NN.
  for (const chapter of manuscript.chapters) {
    documents.push({
      id: `chapter-${String(chapter.number).padStart(2, "0")}`,
      label: chapter.heading,
      content: chapterXhtml(chapter, root, head, markup),
      bodymatter: true
    });
  }
  manuscript.back.forEach(pushMatter("back"));

  const coverEntries = [];
  const coverItems = [];
  const coverMeta = [];
  const coverSpine = [];
  if (manuscript.cover) {
    const href = `images/cover.${manuscript.cover.extension}`;
    const alt = meta.coverAlt === "" ? fillLabel(meta.labels, "cover-alt", { title: manuscript.title }) : meta.coverAlt;
    // Every cover type (GIF, JPEG, PNG, WebP) is compressed already, so the
    // image is stored without trying to deflate it.
    coverEntries.push(
      { name: `OEBPS/${href}`, content: readFileBytes(manuscript.cover.filePath, manuscript.cover.maxBytes), stored: true },
      { name: "OEBPS/cover.xhtml", content: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" ${root}><head><title>${xmlEscape(manuscript.title)}</title>${head}</head><body epub:type="cover"><img src="${href}" alt="${xmlEscape(alt)}"/></body></html>` }
    );
    coverItems.push(`<item id="cover-image" href="${href}" media-type="${manuscript.cover.mediaType}" properties="cover-image"/>`, `<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>`);
    coverMeta.push(`<meta name="cover" content="cover-image"/>`);
    coverSpine.push(`<itemref idref="cover"/>`);
  }

  const creator = epubCreators(meta, manuscript.chapters);
  const identifier = meta.isbn === "" ? xmlEscape(storyId) : `urn:isbn:${meta.isbn}`;
  const optional = [
    meta.publisher === "" ? "" : `<dc:publisher>${xmlEscape(meta.publisher)}</dc:publisher>`,
    meta.publicationDate === "" ? "" : `<dc:date>${xmlEscape(meta.publicationDate)}</dc:date>`,
    meta.description === "" ? "" : `<dc:description>${xmlEscape(meta.description)}</dc:description>`,
    ...meta.subjects.map((subject) => `<dc:subject>${xmlEscape(subject)}</dc:subject>`),
    meta.copyright === "" ? "" : `<dc:rights>${xmlEscape(meta.copyright)}</dc:rights>`
  ].join("");
  // Compressed already, as the cover is, so stored as they are.
  const figureEntries = [...figures.values()].map((entry) => ({ name: `OEBPS/${entry.href}`, content: proseImageBytes(entry.image), stored: true }));
  const figureItems = [...figures.values()].map((entry) => `<item id="${entry.id}" href="${entry.href}" media-type="${entry.image.mediaType}"/>`);
  const accessibility = epubAccessibilityMeta(Boolean(manuscript.cover), meta.labels, figures.size > 0, described);
  const items = [...figureItems, ...documents.map((doc) => `<item id="${doc.id}" href="${doc.id}.xhtml" media-type="application/xhtml+xml"/>`)];
  const spine = documents.map((doc) => `<itemref idref="${doc.id}"/>`);
  const modified = buildTimestamp();
  writeZip(outFile, [
    // OCF requires mimetype first and uncompressed so the media type sits at
    // a fixed offset in the archive.
    { name: "mimetype", content: "application/epub+zip", stored: true },
    { name: "META-INF/container.xml", content: `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>` },
    { name: "OEBPS/content.opf", content: `<?xml version="1.0" encoding="UTF-8"?><package version="3.0" unique-identifier="book-id" xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">${identifier}</dc:identifier><dc:title>${xmlEscape(manuscript.title)}</dc:title>${creator}<dc:language>${lang}</dc:language>${optional}<meta property="dcterms:modified">${modified}</meta>${accessibility}${coverMeta.join("")}${type.vertical ? `<meta name="primary-writing-mode" content="vertical-rl"/>` : ""}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${stylesheet === "" ? "" : `<item id="style" href="style.css" media-type="text/css"/>`}${extra === "" ? "" : `<item id="extra-style" href="extra.css" media-type="text/css"/>`}${coverItems.join("")}${items.join("")}</manifest><spine${rtl || type.vertical ? ` page-progression-direction="rtl"` : ""}>${coverSpine.join("")}${spine.join("")}</spine></package>` },
    { name: "OEBPS/nav.xhtml", content: navXhtml(manuscript.title, documents, root, meta.labels, head) },
    ...(stylesheet === "" ? [] : [{ name: "OEBPS/style.css", content: stylesheet }]),
    ...(extra === "" ? [] : [{ name: "OEBPS/extra.css", content: extra }]),
    ...coverEntries,
    ...figureEntries,
    ...documents.map((doc) => ({ name: `OEBPS/${doc.id}.xhtml`, content: doc.content }))
  ], writeOptions);
}

// The package's dc:creator and dc:contributor elements. A book by its
// authors alone lists them as plain creators. Once a book also has editors
// (story.md `editor`) or stories by other writers (chapter `author`),
// every name carries its MARC relator roles so reading systems and
// retailers can tell them apart: the authors and editors as creators (aut,
// edt, and both for an editor who also wrote a story), and each other
// story author once, in reading order, as a contributor (aut).
function epubCreators(meta, chapters) {
  const storyAuthors = new Set(chapters.flatMap((chapter) => chapter.authors ?? []));
  const credited = new Set([...meta.authors, ...meta.editors]);
  const contributors = [...storyAuthors].filter((name) => !credited.has(name));
  if (meta.editors.length === 0 && contributors.length === 0) {
    return meta.authors.map((name) => `<dc:creator>${xmlEscape(name)}</dc:creator>`).join("");
  }
  const entry = (element, id, name, roles) => `<dc:${element} id="${id}">${xmlEscape(name)}</dc:${element}>${roles.map((role) => `<meta refines="#${id}" property="role" scheme="marc:relators">${role}</meta>`).join("")}`;
  const authors = new Set(meta.authors);
  return [
    ...meta.authors.map((name, index) => entry("creator", `author-${index + 1}`, name, ["aut"])),
    ...meta.editors.map((name, index) => entry("creator", `editor-${index + 1}`, name, storyAuthors.has(name) && !authors.has(name) ? ["edt", "aut"] : ["edt"])),
    ...contributors.map((name, index) => entry("contributor", `contributor-${index + 1}`, name, ["aut"]))
  ].join("");
}

// The EPUB's stylesheet, or "" when the reading system's defaults serve: a
// Latin-script book without a build-style has none. A book in another
// script names fonts for it, and a vertical book is set in columns (with
// the -epub- prefix older reading systems read). A build-style adds its
// fonts, headings, paragraphs, scene breaks, and drop caps; a choice it
// leaves unset stays with the reading system.
export function epubStylesheet(type, style = CLASSIC_STYLE, bylines = false) {
  const rules = [];
  if (type.vertical) {
    rules.push("html { -epub-writing-mode: vertical-rl; -webkit-writing-mode: vertical-rl; writing-mode: vertical-rl; }");
  }
  // A body font only when the script or the style chooses one, so a
  // Latin-script book keeps the reader's own font otherwise.
  const fonts = styleFonts(style, type);
  if (!type.fonts.latin || fonts.body !== type.fonts.body) {
    rules.push(`body { font-family: ${fonts.body}; }`);
  }
  if (!style.styled) {
    return rules.length === 0 ? "" : `${rules.join("\n")}\n`;
  }
  // A story's byline under its heading (chapter `author`) sits between the
  // heading and the first paragraph, so the rules that start a chapter look
  // past it.
  const opening = bylines ? ["h1 + p:not(.byline)", "h1 + p.byline + p"] : ["h1 + p"];
  if (fonts.heading !== null) {
    rules.push(`h1 { font-family: ${fonts.heading}; }`);
  }
  const heading = headingRule(style.headingStyle, type);
  if (heading !== "") {
    rules.push(`h1 { ${heading} }`);
  }
  // Space after a paragraph is below it, or to its left in vertical columns.
  const after = type.vertical ? "0 0 0 0.8em" : "0 0 0.8em";
  if (style.paragraphs === "indented") {
    rules.push("p { margin: 0; text-indent: 1.5em; }", `${opening.join(", ")}, p.scene-break + p, blockquote p, body.matter p { text-indent: 0; }`, `body.matter p { margin: ${after}; }`);
  } else if (style.paragraphs === "block") {
    rules.push(`p { margin: ${after}; text-indent: 0; }`);
  }
  rules.push("p.scene-break { text-align: center; text-indent: 0; margin: 1em 0; }");
  if (bylines) {
    rules.push(`p.byline { text-align: center; text-indent: 0; margin: ${after}; }`);
  }
  if (style.dropCaps === true && type.cased && !type.vertical) {
    rules.push(`${opening.map((selector) => `body.chapter > ${selector}::first-letter`).join(", ")} { ${DROP_CAP_RULE} }`);
  }
  return `${rules.join("\n")}\n`;
}

// `root` is the html element's language (and direction) attributes,
// `labels` the book's, for the contents heading and the landmark, and
// `head` the stylesheet link, if any.
function navXhtml(title, documents, root, labels, head = "") {
  const links = documents.map((doc) => `<li><a href="${doc.id}.xhtml">${xmlEscape(doc.label)}</a></li>`);
  const start = documents.find((doc) => doc.bodymatter);
  // The nav document is not in the spine, so landmarks point only at spine
  // documents (EPUBCheck RSC-011); reading systems find the toc themselves.
  const landmarks = start ? `<nav epub:type="landmarks" hidden="hidden"><ol><li><a epub:type="bodymatter" href="${start.id}.xhtml">${xmlEscape(fillLabel(labels, "start-of-content"))}</a></li></ol></nav>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" ${root}><head><title>${xmlEscape(title)}</title>${head}</head><body><nav epub:type="toc" id="toc"><h1>${xmlEscape(fillLabel(labels, "contents"))}</h1><ol>${links.join("")}</ol></nav>${landmarks}</body></html>`;
}

// EPUB Accessibility 1.1 discovery metadata for a text-only book with a
// table of contents and a single reading order. The summary is in the
// book's language, from `labels`. A cover or images in the prose
// (`hasImages`) add a visual access mode, and alternative text when every
// image has alt text (`described`); the cover always has its own.
function epubAccessibilityMeta(hasCover, labels, hasImages = false, described = true) {
  const visual = hasCover || hasImages;
  const alternative = (hasCover && !hasImages) || (hasImages && described);
  const features = ["tableOfContents", "readingOrder", "structuralNavigation", ...(alternative ? ["alternativeText"] : [])];
  const summary = xmlEscape(fillLabel(labels, hasImages && described ? "accessibility-summary-images" : hasCover ? "accessibility-summary-cover" : "accessibility-summary"));
  return [
    `<meta property="schema:accessMode">textual</meta>`,
    ...(visual ? [`<meta property="schema:accessMode">visual</meta>`] : []),
    `<meta property="schema:accessModeSufficient">textual</meta>`,
    ...features.map((feature) => `<meta property="schema:accessibilityFeature">${feature}</meta>`),
    `<meta property="schema:accessibilityHazard">none</meta>`,
    `<meta property="schema:accessibilitySummary">${summary}</meta>`
  ].join("");
}

// `markup` is { styled, sceneBreak, ownIndent, image } from writeEpub,
// where `image` gives an image's <img>; `images` are the part's (see
// bookBody), and `verse` keeps every line break (see markdownParagraphs). Each footnote marker links to its note, an EPUB footnote
// aside at the end of the document, whose number links back to the first
// marker, so a reading system can show the note where it is referenced.
function xhtmlParagraphs(body, markup, images = null, verse = false) {
  const sceneBreak = markup.styled ? `<p class="scene-break">${xmlEscape(markup.sceneBreak)}</p>` : "<p>* * *</p>";
  const { paragraphs, notes } = bookBody(body, { ownIndent: markup.ownIndent, images, verse });
  const media = {
    image: markup.image,
    note: (note) => `<a epub:type="noteref" role="doc-noteref" id="${xhtmlNoteRef(note.number, note.reference)}" href="#note-${note.number}"><sup>${note.number}</sup></a>`
  };
  const content = withBlockquotes(paragraphs.filter(shownParagraph).map((paragraph) => {
    const inline = paragraph.sceneBreak ? "" : paragraph.runs.map((run) => runMarkup(run, xmlEscape, "<br/>", media)).join("");
    return {
      quote: Boolean(paragraph.quote),
      markup: paragraph.sceneBreak ? sceneBreak : paragraph.figure ? `<figure>${inline}</figure>` : `<p>${inline}</p>`
    };
  })).join("");
  const asides = notes.map((note) => {
    const texts = note.paragraphs.length === 0 ? [[]] : note.paragraphs;
    const noteParagraphs = texts.map((runs, index) => `<p>${index === 0 ? `<a role="doc-backlink" href="#${xhtmlNoteRef(note.number, 1)}">${note.number}.</a> ` : ""}${runs.map((run) => runMarkup(run, xmlEscape, "<br/>")).join("")}</p>`);
    return `<aside epub:type="footnote" role="doc-footnote" id="note-${note.number}">${noteParagraphs.join("")}</aside>`;
  });
  return content + asides.join("");
}

// The EPUB rules for a book whose prose places images: none wider than
// the page, and a figure centred on a line of its own.
const EPUB_IMAGE_RULES = `figure { margin: 1em 0; text-align: center; }
img { max-width: 100%; height: auto; }
`;

// The id of a footnote marker in an EPUB document: the first reference to
// note 1 is noteref-1, the second noteref-1-2.
function xhtmlNoteRef(number, reference) {
  return reference === 1 ? `noteref-${number}` : `noteref-${number}-${reference}`;
}

// Whether a paragraph prints: a figure only with an image left in it.
function shownParagraph(paragraph) {
  return !paragraph.figure || paragraph.runs.length > 0;
}

function xhtmlDocument(title, root, head, bodyType, content, bodyClass = "") {
  const classes = bodyClass === "" ? "" : ` class="${bodyClass}"`;
  return `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" ${root}><head><title>${xmlEscape(title)}</title>${head}</head><body epub:type="${bodyType}"${classes}>${content}</body></html>`;
}

function chapterXhtml(chapter, root, head, markup) {
  const heading = chapter.heading;
  // XHTML needs a non-blank <title>; an untitled chapter uses its heading.
  const title = String(chapter.title ?? "").trim() || heading;
  const byline = (chapter.byline ?? "") === "" ? "" : `<p class="byline"><em>${xmlEscape(chapter.byline)}</em></p>`;
  return xhtmlDocument(title, root, head, "bodymatter chapter", `<h1>${xmlEscape(heading)}</h1>${byline}${xhtmlParagraphs(chapter.body, markup, chapter.images, chapter.verse)}`, markup.styled ? "chapter" : "");
}

function matterXhtml(entry, placement, root, head, markup) {
  const heading = entry.heading ? `<h1>${xmlEscape(entry.title)}</h1>` : "";
  const bodyType = entry.copyright ? `${placement}matter copyright-page` : `${placement}matter`;
  return xhtmlDocument(entry.title, root, head, bodyType, `${heading}${xhtmlParagraphs(entry.body, markup, entry.images)}`, markup.styled ? "matter" : "");
}

// The manuscript as HTML parts for the review and print builds. Paragraph
// anchors are keyed by the printed chapter number (ch03), an unnumbered
// chapter's title (prologue), or matter id (front-dedication), so they stay
// stable while other chapters change.
export function htmlBook(manuscript, ownIndent = false) {
  // A book counted in characters also counts each part's characters.
  const characters = (body) => (manuscript.unit === "characters" ? { characters: characterCount(body) } : {});
  // An image is set in the page itself, as a data: URI, so the review copy
  // and the print interior stay one file; each file is read once.
  const sources = new Map();
  const image = (entry) => {
    if (!sources.has(entry.filePath)) {
      sources.set(entry.filePath, `data:${entry.mediaType};base64,${Buffer.from(proseImageBytes(entry)).toString("base64")}`);
    }
    return `<img src="${sources.get(entry.filePath)}" alt="${escapeHtml(entry.alt)}">`;
  };
  // A part's paragraphs, and its footnotes when it has any: each marker
  // links to its note, `<key>-fn<n>`, whose number links back to the first
  // marker, `<key>-fnref<n>`, since the review copy and print interior are
  // one page each.
  const content = (key, body, images, verse = false) => {
    const parsed = bookBody(body, { ownIndent, images: images ?? null, verse });
    const ref = (number, reference) => `${key}-fnref${number}${reference === 1 ? "" : `-${reference}`}`;
    const media = {
      image,
      note: (note) => `<sup class="noteref"><a href="#${key}-fn${note.number}" id="${ref(note.number, note.reference)}" role="doc-noteref">${note.number}</a></sup>`
    };
    const plain = (texts) => texts.join("").split(LINE_BREAK).join(" ").replace(/\s+/g, " ").trim();
    const paragraphs = parsed.paragraphs.filter(shownParagraph).map((paragraph) => {
      if (paragraph.sceneBreak) {
        return null;
      }
      const { runs } = paragraph;
      return {
        html: runs.map((run) => runMarkup(run, escapeHtml, "<br>", media)).join(""),
        // Plain text, one line, for matching labels and quoting in note links.
        text: plain(runs.map((run) => run.text)),
        // For story notes only, keep the positions of Shunn's raised numbers.
        ...(runs.some((run) => run.note) ? { numbered: plain(runs.map((run) => run.note
          ? shunnComparisonText(String(run.note.number), true)
          : shunnComparisonText(run.text))) } : {}),
        quote: paragraph.quote,
        // A line of nothing but images, which takes no paragraph label.
        ...(paragraph.figure ? { figure: true } : {})
      };
    });
    const notes = parsed.notes.map((note) => ({
      number: note.number,
      id: `${key}-fn${note.number}`,
      backlink: ref(note.number, 1),
      html: note.paragraphs.map((runs) => runs.map((run) => runMarkup(run, escapeHtml, "<br>")).join(""))
    }));
    return { paragraphs, ...(notes.length > 0 ? { notes } : {}) };
  };
  const matter = (placement) => (entry) => ({
    key: `${placement}-${entry.id}`,
    kind: entry.copyright ? `${placement} copyright-page` : placement,
    copyright: Boolean(entry.copyright),
    placement,
    title: entry.title,
    heading: entry.heading,
    words: wordCount(entry.body),
    ...characters(entry.body),
    ...content(`${placement}-${entry.id}`, entry.body, entry.images)
  });
  const parts = [
    ...manuscript.front.map(matter("front")),
    ...manuscript.chapters.map((chapter) => ({
      key: chapter.key,
      kind: "chapter",
      placement: "body",
      title: chapter.heading,
      heading: true,
      byline: chapter.byline ?? "",
      words: wordCount(chapter.body),
      ...characters(chapter.body),
      ...content(chapter.key, chapter.body, chapter.images, chapter.verse)
    })),
    ...manuscript.back.map(matter("back"))
  ];
  return {
    title: manuscript.title,
    // The unit the print page estimate counts (see estimateBookPages).
    ...(manuscript.unit === "characters" ? { unit: "characters" } : {}),
    authors: manuscript.meta.authors,
    editors: manuscript.meta.editors ?? [],
    language: manuscript.meta.language,
    writingMode: manuscript.meta.writingMode,
    labels: manuscript.meta.labels,
    words: manuscript.chapters.reduce((sum, chapter) => sum + wordCount(chapter.body), 0),
    // Whether any part sets an image or has footnotes, for their rules in
    // the stylesheet.
    ...(sources.size > 0 ? { images: true } : {}),
    ...(parts.some((part) => part.notes !== undefined) ? { notes: true } : {}),
    parts
  };
}

// A chapter body as the post build sets it: { paragraphs, notes }, read
// through bookBody as the other builds read it. `verse` keeps every line
// break. Images are left out (a pasted fragment cannot carry them; the
// post build warns), and a figure left with none is no paragraph. Each
// paragraph is null for a scene break, otherwise { html, lines, quote }:
// the inline HTML, with each footnote marker a raised number linking to
// its note, and the plain text, with each hard break as a line break and
// each marker as [n]. Each note is { number, id, backlink, html, lines },
// its paragraphs as HTML and as plain text; `key` (the chapter id) makes
// the ids `<key>-fn<n>` and `<key>-fnref<n>`, as the review copy names them.
export function postBody(body, { key, verse = false } = {}) {
  const ref = (number, reference) => `${key}-fnref${number}${reference === 1 ? "" : `-${reference}`}`;
  const media = { note: (note) => `<sup><a href="#${key}-fn${note.number}" id="${ref(note.number, note.reference)}">${note.number}</a></sup>` };
  const lines = (runs) => runs.map((run) => (run.note === undefined ? run.text : `[${run.note.number}]`)).join("").split(LINE_BREAK).join("\n");
  const html = (runs) => runs.map((run) => runMarkup(run, escapeHtml, "<br>", media)).join("");
  const parsed = bookBody(body, { verse });
  const paragraphs = parsed.paragraphs.filter((paragraph) => !paragraph.figure || paragraph.runs.length > 0).map((paragraph) => (paragraph.sceneBreak
    ? null
    : { html: html(paragraph.runs), lines: lines(paragraph.runs), quote: paragraph.quote }));
  const notes = parsed.notes.map((note) => ({
    number: note.number,
    id: `${key}-fn${note.number}`,
    backlink: ref(note.number, 1),
    html: note.paragraphs.map(html),
    lines: note.paragraphs.map(lines)
  }));
  return { paragraphs, notes };
}

// A visible closing line survives a conversion that strips custom properties.
export const SAMPLE_END = "[End of manuscript sample]";

export function writeDocx(outFile, manuscript, writeOptions = {}) {
  writeZip(outFile, docxEntries(manuscript), writeOptions);
}

// The parts of the Word build, as writeZip takes them. `trace`, when given,
// gets one entry per paragraph of the document, in order, saying what the
// build put there (see traceEntry), so story apply can tell a chapter's
// paragraphs from the title page and the matter.
export function docxEntries(manuscript, trace = null) {
  const meta = manuscript.meta ?? publishingMeta({});
  const script = docxScript(meta);
  const note = (entry) => trace?.push(entry);
  // The title block: the title, then the book's credits as the HTML and
  // print title pages set them, the authors and then "Edited by" the
  // editors, in the book's language. A story's own author stays in its
  // byline.
  const credits = creditLines(meta);
  const bodyParts = [paragraphXml(script, manuscript.title, "Title"), ...credits.map((line) => paragraphXml(script, line, "Credit"))];
  note(traceEntry("title", null));
  credits.forEach(() => note(traceEntry("credit", null)));
  const pushSection = (heading, body, byline, part, images, verse = false) => {
    if (heading !== null) {
      bodyParts.push(paragraphXml(script, heading, "Heading1"));
      note(traceEntry("heading", part));
    }
    if (byline !== "") {
      bodyParts.push(paragraphXml(script, byline, "Byline"));
      note(traceEntry("byline", part));
    }
    // Normal indents every first line (see docxStyles). A figure (a line
    // of nothing but images) is no paragraph of the text, as the other
    // builds read it, so it takes no index. Each footnote marker is a Word
    // footnote holding its note.
    let index = 0;
    const { paragraphs, notes } = bookBody(body, { ownIndent: true, images, verse });
    const sectionMedia = { drawing: media.drawing, footnote: (reference) => media.footnote(notes[reference.number - 1]) };
    paragraphs.filter(shownParagraph).forEach((paragraph) => {
      if (paragraph.figure) {
        bodyParts.push(paragraphXml(script, "", "Figure", paragraph.runs, sectionMedia));
        // A paragraph added after a figure goes after the text before it.
        note(traceEntry("figure", part, index - 1));
        return;
      }
      bodyParts.push(paragraph.sceneBreak
        ? paragraphXml(script, "* * *", "SceneBreak")
        : paragraphXml(script, "", paragraph.quote ? "Quote" : "", paragraph.runs, sectionMedia));
      note(traceEntry(paragraph.sceneBreak ? "scene-break" : "paragraph", part, index));
      index += 1;
    });
  };
  const media = docxMedia(script);
  const pushMatter = (placement) => (entry) => pushSection(entry.heading ? entry.title : null, entry.body, "", { placement, id: entry.id }, entry.images ?? null);
  manuscript.front.forEach(pushMatter("front"));
  manuscript.chapters.forEach((chapter, chapterIndex) => {
    pushSection(chapter.heading, chapter.body, chapter.byline ?? "", { placement: "body", chapter: chapterIndex }, chapter.images ?? null, chapter.verse);
  });
  manuscript.back.forEach(pushMatter("back"));
  if (manuscript.sample) {
    bodyParts.push(paragraphXml(script, SAMPLE_END, "Credit"));
    note(traceEntry("sample-end", null));
  }
  return docxPackageEntries(script, bodyParts.join(""), "", [], media, manuscript.sample);
}

// The images and footnotes a Word build sets. Each image file is stored
// once as word/media/imageN with a relationship from the document,
// numbered in reading order, and `drawing` gives the run content that sets
// one. `footnote` adds a note ({ paragraphs } of runs) to word/footnotes.xml
// and gives its id: Word numbers footnotes itself, through the whole
// document, so each marker is a footnote of its own, a note referenced
// twice included.
function docxMedia(script) {
  const images = new Map();
  const footnotes = [];
  let drawings = 0;
  return {
    images: () => [...images.values()],
    footnotes: () => footnotes,
    footnote(note) {
      const id = footnotes.length + 1;
      const mark = `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/>${script.rtl}</w:rPr><w:footnoteRef/></w:r><w:r>${script.rtl === "" ? "" : `<w:rPr>${script.rtl}</w:rPr>`}<w:t xml:space="preserve"> </w:t></w:r>`;
      const paragraphs = (note.paragraphs.length === 0 ? [[]] : note.paragraphs).map((runs, index) => paragraphXml(script, "", "FootnoteText", runs, null, index === 0 ? mark : ""));
      footnotes.push(`<w:footnote w:id="${id}">${paragraphs.join("")}</w:footnote>`);
      return id;
    },
    drawing(image) {
      if (!images.has(image.filePath)) {
        const number = images.size + 1;
        const content = proseImageBytes(image);
        images.set(image.filePath, {
          relationship: `rIdImage${number}`,
          name: `image${number}.${image.extension}`,
          extension: image.extension,
          mediaType: image.mediaType,
          content,
          size: imageSize(content, image.mediaType)
        });
      }
      drawings += 1;
      return docxDrawingXml(images.get(image.filePath), image.alt, drawings);
    }
  };
}

// EMUs, Word's drawing unit: 914400 to the inch, so 9525 to a pixel at
// 96 dpi. An image is set at its size at 96 dpi, scaled down to fit 6in by
// 8in, inside the text of a Letter or A4 page; an image whose header gives
// no size is set at 4in by 3in.
const EMU_PER_PIXEL = 9525;
const MAX_IMAGE_EMU = { width: 6 * 914400, height: 8 * 914400 };

// An inline picture, as Word writes one: the extent, the drawing's
// properties with the alt text as its description, and the picture itself,
// a blip that embeds the image part.
function docxDrawingXml(entry, alt, id) {
  const natural = entry.size === null
    ? { width: 4 * 914400, height: 3 * 914400 }
    : { width: entry.size.width * EMU_PER_PIXEL, height: entry.size.height * EMU_PER_PIXEL };
  const scale = Math.min(1, MAX_IMAGE_EMU.width / natural.width, MAX_IMAGE_EMU.height / natural.height);
  const cx = Math.max(1, Math.round(natural.width * scale));
  const cy = Math.max(1, Math.round(natural.height * scale));
  const description = xmlEscape(alt);
  return `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${description}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${entry.name}" descr="${description}"/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill><a:blip r:embed="${entry.relationship}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
}

// What one paragraph of a Word build is: `kind` is "title", "credit",
// "heading", "byline", "paragraph", "scene-break", or, in a Shunn build,
// "title-page", "blank", or "separator" (the # between a short story's
// sections); `part` is null outside a chapter or matter page, else
// { placement: "body", chapter } with the chapter's index in the
// manuscript, or { placement: "front" | "back", id } for a matter page; and
// `index` is a paragraph's place in the part's markdownParagraphs.
function traceEntry(kind, part, index = null) {
  return { kind, part, index };
}

// Word's settings for the book's language and script, as XML fragments:
// `lang` for the run defaults (left out for the default language, en, so
// Word keeps the reader's own), `bidi` and `rtl` to mark each paragraph and
// run right to left, `bold` and `italic` that reach complex-script and
// right-to-left text too (bCs, iCs), `sizeCs` for complex-script text sizes, `fonts` for the
// run defaults, and the section's `direction`: columns set top to bottom
// and right to left for a vertical book, or a right-to-left section.
function docxScript(meta) {
  const language = meta?.language ?? "en";
  const type = typesetting(language, meta?.writingMode);
  const { eastAsia, cs, eastAsian } = type.docx;
  const complex = type.docx.complex || type.rtl;
  const written = writtenTag(language);
  const tag = xmlEscape(written);
  const font = (name) => `"${name ?? "Times New Roman"}"`;
  return {
    lang: written === "en" || written === "und" ? "" : `<w:lang w:val="${tag}"${eastAsian ? ` w:eastAsia="${tag}"` : ""}${complex ? ` w:bidi="${tag}"` : ""}/>`,
    bidi: type.rtl ? "<w:bidi/>" : "",
    rtl: type.rtl ? "<w:rtl/>" : "",
    bold: complex ? "<w:b/><w:bCs/>" : "<w:b/>",
    italic: complex ? "<w:i/><w:iCs/>" : "<w:i/>",
    sizeCs: complex,
    // The eastAsia hint sets quotation marks and other shared punctuation in
    // the East Asian font.
    fonts: `<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia=${font(eastAsia)} w:cs=${font(cs)}${eastAsian ? ` w:hint="eastAsia"` : ""}/>`,
    direction: type.vertical ? `<w:textDirection w:val="tbRl"/>` : type.rtl ? "<w:bidi/>" : ""
  };
}

// The section properties that close the document, in the order the
// WordprocessingML schema gives them (CT_SectPr): a reference to each of
// `headers`, an optional page size and margins (`page`), titlePg when a
// first-page header sets the first page apart, then the text direction.
function docxSection(script, page = "", headers = []) {
  const references = headers.map((header, index) => `<w:headerReference w:type="${header.type}" r:id="${docxHeaderId(index)}"/>`).join("");
  const titlePage = headers.some((header) => header.type === "first") ? "<w:titlePg/>" : "";
  const content = `${references}${page}${titlePage}${script.direction}`;
  return content === "" ? "<w:sectPr/>" : `<w:sectPr>${content}</w:sectPr>`;
}

// The document relationship id of the header at `index`: rId1 is the styles.
function docxHeaderId(index) {
  return `rId${index + 2}`;
}

// Paper for the Shunn manuscript builds: US Letter, the default, or A4 for
// markets outside North America. `css` is the @page size, and `width` and
// `height` are the DOCX page size in twentieths of a point. Margins stay
// 1in (1440 twips, about 25mm) on either paper, as Shunn sets them.
export const SHUNN_PAPERS = new Map([
  ["letter", { css: "letter", width: 12240, height: 15840 }],
  ["a4", { css: "A4", width: 11906, height: 16838 }]
]);
export const DEFAULT_PAPER = "letter";

// Other names `build --format` accepts for a format. Here, and not in
// build.js, since config.js reads it on every command.
export const BUILD_FORMAT_ALIASES = { md: "markdown" };

function shunnPaper(name) {
  const paper = SHUNN_PAPERS.get(name ?? DEFAULT_PAPER);
  if (paper === undefined) {
    throw new Error(`Unsupported paper: ${name}`);
  }
  return paper;
}

// `headers` are the section's headers, as { type, content }: `type` is
// "default" or "first", and `content` the header part's paragraphs. Each is
// written as word/headerN.xml, with its content type and relationship.
// `media`, from docxMedia, adds the images the body sets: each as
// word/media/imageN, stored as it is (compressed already), with the
// default content type of its extension and a relationship.
function docxPackageEntries(script, body, page = "", headers = [], media = null, sample = false) {
  // A partial manuscript must never be mistaken for an editor's cuts.
  // Word preserves custom document properties across ordinary edits.
  const sampleType = sample ? '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>' : "";
  const sampleRelationship = sample ? '<Relationship Id="rIdSample" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/>' : "";
  const properties = sample ? [{
    name: "docProps/custom.xml",
    content: `<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="StorySkillsSample"><vt:bool>true</vt:bool></property></Properties>`
  }] : [];
  const headerName = (index) => `header${index + 1}.xml`;
  const headerTypes = headers.map((header, index) => `<Override PartName="/word/${headerName(index)}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`).join("");
  const headerRelationships = headers.map((header, index) => `<Relationship Id="${docxHeaderId(index)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="${headerName(index)}"/>`).join("");
  const images = media?.images() ?? [];
  const footnotes = media?.footnotes() ?? [];
  // Word's separator lines above the notes come first, as Word writes them.
  const footnoteEntries = footnotes.length === 0 ? [] : [{
    name: "word/footnotes.xml",
    content: `<?xml version="1.0" encoding="UTF-8"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${footnotes.join("")}</w:footnotes>`
  }];
  const footnoteType = footnotes.length === 0 ? "" : `<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>`;
  const footnoteRelationship = footnotes.length === 0 ? "" : `<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>`;
  const imageTypes = [...new Map(images.map((image) => [image.extension, image.mediaType]))].map(([extension, type]) => `<Default Extension="${extension}" ContentType="${type}"/>`).join("");
  const imageRelationships = images.map((image) => `<Relationship Id="${image.relationship}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${image.name}"/>`).join("");
  // The relationships namespace only when a header or image uses it, and
  // the drawing one only with an image.
  const relationshipsNamespace = headers.length === 0 && images.length === 0 ? "" : ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
  const drawingNamespace = images.length === 0 ? "" : ` xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"`;
  return [
    { name: "[Content_Types].xml", content: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${imageTypes}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>${headerTypes}${footnoteType}${sampleType}</Types>` },
    { name: "_rels/.rels", content: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>${sampleRelationship}</Relationships>` },
    ...properties,
    { name: "word/_rels/document.xml.rels", content: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${headerRelationships}${imageRelationships}${footnoteRelationship}</Relationships>` },
    { name: "word/styles.xml", content: docxStyles(script, { figure: images.length > 0, footnotes: footnotes.length > 0 }) },
    ...headers.map((header, index) => ({ name: `word/${headerName(index)}`, content: `<?xml version="1.0" encoding="UTF-8"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${header.content}</w:hdr>` })),
    ...images.map((image) => ({ name: `word/media/${image.name}`, content: image.content, stored: true })),
    ...footnoteEntries,
    { name: "word/document.xml", content: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"${relationshipsNamespace}${drawingNamespace}><w:body>${body}${docxSection(script, page, headers)}</w:body></w:document>` }
  ];
}

// Body text is 12pt Times New Roman (or a font for the book's script) at
// 1.5 spacing with a half-inch first-line indent, so paragraph breaks show
// without blank lines; titles, credits, headings, and scene breaks cancel
// the indent. The credit lines under the title sit together at 14pt, as
// the print title page sets them, with space after the last.
// `figure` adds the style of a line of nothing but images, centred with
// space around it, and `footnotes` the styles of a footnote's text, 10pt
// and single spaced, and of its raised number.
function docxStyles(script, { figure = false, footnotes = false } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`
    + `<w:docDefaults><w:rPrDefault><w:rPr>${script.fonts}<w:sz w:val="24"/><w:szCs w:val="24"/>${script.lang}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:firstLine="720"/></w:pPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr><w:rPr>${script.bold}<w:sz w:val="56"/>${script.sizeCs ? `<w:szCs w:val="56"/>` : ""}</w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Credit"><w:name w:val="Credit"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="240"/><w:ind w:firstLine="0"/><w:contextualSpacing/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="28"/>${script.sizeCs ? `<w:szCs w:val="28"/>` : ""}</w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="480" w:after="240"/><w:ind w:firstLine="0"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr>${script.bold}<w:sz w:val="32"/>${script.sizeCs ? `<w:szCs w:val="32"/>` : ""}</w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="120" w:after="120"/><w:ind w:left="720" w:right="720" w:firstLine="0"/></w:pPr></w:style>`
    + `<w:style w:type="paragraph" w:customStyle="1" w:styleId="SceneBreak"><w:name w:val="Scene Break"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr></w:style>`
    + `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Byline"><w:name w:val="Byline"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr><w:rPr>${script.italic}</w:rPr></w:style>`
    + (figure ? `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Figure"><w:name w:val="Figure"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr></w:style>` : "")
    + (footnotes ? `<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/></w:pPr><w:rPr><w:sz w:val="20"/>${script.sizeCs ? `<w:szCs w:val="20"/>` : ""}</w:rPr></w:style><w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>` : "")
    + `</w:styles>`;
}

// Shunn manuscript format: Courier New 12pt, double spacing, page break
// before each chapter heading, a title page with contact and word count, and
// a running head on every later page. An anonymous build (`meta.anonymous`,
// for a market that reads blind) has no names in it: shunnMeta leaves out
// the author, editor, contact lines, and surname, and the chapter bylines
// go too.
const SHUNN_FONT = `<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>`;
const SHUNN_SIZE = `<w:sz w:val="24"/>`;
const SHUNN_PARAGRAPH_SPACING = `<w:spacing w:line="480" w:lineRule="auto"/>`;

// `script` is docxScript's settings for the book's language. Run properties
// keep the order the WordprocessingML schema gives them: font, bold,
// italic, size, then direction.
function shunnRunProperties(script, { strong = false, em = false, superscript = false } = {}) {
  return `<w:rPr>${SHUNN_FONT}${strong ? script.bold : ""}${em ? script.italic : ""}${SHUNN_SIZE}${superscript ? `<w:vertAlign w:val="superscript"/>` : ""}${script.rtl}</w:rPr>`;
}

// Mark each raised digit separately so Word can split or join runs. Double
// literal carets so typed prose cannot supply a marker.
export function shunnComparisonText(text, raised = false) {
  const escaped = text.replaceAll("^", "^^");
  return raised ? escaped.replace(/\d/g, "^$&") : escaped;
}

// A paragraph's runs in a Shunn manuscript, which has no footnotes: each
// marker is its note's number, raised, and the notes follow the chapter
// (see shunnNotes).
function shunnRunsXml(script, runs) {
  return runs.map((run) => (run.note === undefined ? shunnRunXml(script, run.text, run) : shunnRunXml(script, String(run.note.number), { ...run, superscript: true }))).join("");
}

// A chapter's footnotes as a Shunn manuscript sets them, since standard
// manuscript format has none: after the chapter, a centred heading (the
// `footnotes` label) and each note numbered, as { heading, notes }, where
// each note is its paragraphs of runs, the first opening with its number.
function shunnNotes(notes, labels) {
  return {
    heading: fillLabel(labels, "footnotes"),
    notes: notes.map((note) => (note.paragraphs.length === 0 ? [[]] : note.paragraphs).map((runs, index) => (index === 0 ? [{ text: `${note.number}. `, strong: false, em: false }, ...runs] : runs)))
  };
}

function shunnRunXml(script, text, decoration) {
  return `<w:r>${shunnRunProperties(script, decoration)}${docxTextXml(text)}</w:r>`;
}

// The running head's parts, as the PDF and DOCX print them before the page
// number: Shunn's surname and short title, each left out when empty.
// story.md `surname` and `short-title` set them, and are used whole.
// Otherwise the surname comes from the first author's name (`meta.lead`, an
// editor's in an anthology with no author; see headSurname) and the short
// title is the title before any subtitle, each cut to fit (see headFit), so
// a head the build works out never wraps.
export function shunnHeadParts(meta) {
  const name = meta.surname ? oneLine(meta.surname) : headFit(headSurname(meta.lead ?? meta.author ?? "", meta.pack?.familyNameFirst), HEAD_NAME_COLUMNS, meta.labels);
  const title = meta.shortTitle ? oneLine(meta.shortTitle) : headFit(headTitle(meta.title), HEAD_TITLE_COLUMNS, meta.labels);
  return [name, title].filter((part) => part !== "");
}

// Courier sets 65 characters across a Letter page's text and 62 across
// A4's. A head of a 20-column name, a 30-column title, two " / ", and a
// four-digit page number takes 60.
const HEAD_NAME_COLUMNS = 20;
const HEAD_TITLE_COLUMNS = 30;

// Text on one line: each run of line breaks, other control characters,
// and spaces is one space (LINE_BREAK too, which would split a DOCX run),
// and none is left at the ends. Typed no-break and ideographic spaces stay.
function oneLine(text) {
  return String(text).replace(/[ \u0000-\u001f\u007f-\u009f\u2028\u2029\ue001]+/g, " ").replace(/^ | $/g, "");
}

// The surname in a name: its last word, past a suffix or degree (Jr., III,
// PhD, M.D.), or its first word in a language that puts the family name
// first (`familyFirst`, from the language pack: Chinese, Japanese, Korean,
// Hungarian). Only the part before a comma counts, so "King, Jr.", "Smith,
// PhD", and "Smith, John" all give the surname. A name written with no
// spaces is used whole.
const NAME_SUFFIX = /^(?:jr|jnr|sr|snr|ii|iii|iv|phd|ph\.d|md|m\.d|esq)\.?$/i;

function headSurname(name, familyFirst = false) {
  const words = (oneLine(name).split(",").find((part) => part.trim() !== "") ?? "").split(" ").filter((word) => word !== "");
  if (familyFirst) {
    return words[0] ?? "";
  }
  while (words.length > 1 && NAME_SUFFIX.test(words[words.length - 1])) {
    words.pop();
  }
  return words[words.length - 1] ?? "";
}

// The title before a subtitle: up to a colon and a space, a full-width
// colon, or an em dash, unless nothing comes before it.
function headTitle(title) {
  const text = oneLine(title);
  const main = text.split(/:\s|\uff1a|\u2014/u)[0].replace(/\s+$/u, "");
  return main === "" ? text : main;
}

// Characters a fallback font sets twice as wide as Courier's: Chinese,
// Japanese, and Korean, and full-width forms.
const WIDE_CHARACTER = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;

function headColumns(char) {
  return /\p{M}/u.test(char) ? 0 : WIDE_CHARACTER.test(char) ? 2 : 1;
}

// `text` cut to `limit` columns: at the last space or hyphen that fits, or
// in the middle of a word longer than the limit, less what the cut leaves
// dangling (see withoutDangling).
function headFit(text, limit, labels) {
  let kept = "";
  let width = 0;
  for (const char of text) {
    width += headColumns(char);
    if (width > limit) {
      const cut = /[ -]/.test(char) ? kept.length : Math.max(kept.lastIndexOf(" "), kept.lastIndexOf("-"));
      return withoutDangling(cut > 0 ? kept.slice(0, cut) : kept, labels);
    }
    kept += char;
  }
  return text;
}

// A cut part without the spaces, punctuation, and joining words at its end:
// "&", "/", "and", and the word of the book's `and` label ("und" in German),
// so "Salt and" is "Salt".
function withoutDangling(text, labels) {
  const joiners = new Set(["and", String(labels?.and ?? "").replace(/\{[ab]\}/g, "").trim().toLowerCase()]);
  const dangling = /[\s,;:/&\u2013\u2014\u3001\uff0c-]+$/u;
  let rest = text.replace(dangling, "");
  let space = rest.lastIndexOf(" ");
  while (space > 0 && joiners.has(rest.slice(space + 1).toLowerCase())) {
    rest = rest.slice(0, space).replace(dangling, "");
    space = rest.lastIndexOf(" ");
  }
  return rest;
}

// The DOCX headers, as the PDF sets them: every page but the first carries
// the running head, its parts and then a PAGE field that Word and
// LibreOffice fill in with the page's number, single-spaced at the top
// right, or the top left in a right-to-left book (in a bidi paragraph,
// Word and LibreOffice read jc="right" as the end of the line). The first
// page gets an empty header of its own (titlePg sets it apart), as Shunn
// leaves the title page without a head.
function shunnHeaders(script, meta) {
  const paragraph = (runs) => `<w:p><w:pPr>${script.bidi}<w:spacing w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="right"/></w:pPr>${runs}</w:p>`;
  const text = shunnHeadParts(meta).map((part) => `${part} / `).join("");
  const field = [`<w:fldChar w:fldCharType="begin"/>`, `<w:instrText xml:space="preserve"> PAGE </w:instrText>`, `<w:fldChar w:fldCharType="separate"/>`, `<w:fldChar w:fldCharType="end"/>`]
    .map((content) => `<w:r>${shunnRunProperties(script)}${content}</w:r>`).join("");
  return [
    { type: "default", content: paragraph(`${shunnRunXml(script, text)}${field}`) },
    { type: "first", content: paragraph("") }
  ];
}

// Body paragraphs indent their first line half an inch; centred lines
// (title page, scene breaks) do not, and a quotation is indented as a block.
function shunnParagraphXml(script, runXml, centered, quote = false) {
  const layout = centered
    ? `<w:ind w:firstLine="0"/><w:jc w:val="center"/>`
    : quote ? `<w:ind w:left="720" w:right="720" w:firstLine="0"/>` : `<w:ind w:firstLine="720"/>`;
  return `<w:p><w:pPr>${script.bidi}${SHUNN_PARAGRAPH_SPACING}${layout}</w:pPr>${runXml}</w:p>`;
}

function shunnChapterHeadingXml(script, text) {
  return `<w:p><w:pPr>${script.bidi}${SHUNN_PARAGRAPH_SPACING}<w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr><w:r>${script.rtl === "" ? "" : `<w:rPr>${script.rtl}</w:rPr>`}<w:br w:type="page"/></w:r>${shunnRunXml(script, text, { strong: true })}</w:p>`;
}

// Shunn word counts are rounded: exact under 1,000 words, to the nearest
// 100 below novel length (40,000), and to the nearest 1,000 above it, and
// written as the story's language writes numbers (12.300 in German).
export function shunnWordCount(words, pack = languagePack()) {
  return formatNumber(shunnRounded(words), pack);
}

// A count rounded as shunnWordCount rounds it, as a number.
function shunnRounded(count) {
  const step = count < 1000 ? 1 : count < 40000 ? 100 : 1000;
  return Math.round(count / step) * step;
}

// The title page's length line in the book's language, in characters for a
// book counted in characters (`meta.characters`), rounded the same way. Its
// noun takes the plural form the rounded count needs (see pluralLabelKey).
function shunnLength(meta) {
  const pack = meta.pack ?? languagePack();
  const characters = meta.characters !== undefined;
  const count = shunnRounded(characters ? meta.characters : meta.words);
  const key = pluralLabelKey(meta.labels, characters ? "approximate-characters" : "approximate-words", count, pack);
  return fillLabel(meta.labels, key, { [characters ? "characters" : "words"]: formatNumber(count, pack) });
}

// The title block's byline, as lines: "by" and the author, the name alone
// when the language's `by` label is empty, and nothing without an author,
// then an anthology's editor credit (`meta.editors`, "Edited by Cara
// Editor"), which stands in for the byline when the book has no author.
function shunnByline(meta) {
  const lines = [];
  if (meta.author) {
    const by = fillLabel(meta.labels, "by");
    lines.push(...(by === "" ? [meta.author] : [by, meta.author]));
  }
  if (meta.editors) {
    lines.push(meta.editors);
  }
  return lines;
}

// A story's byline under its heading in a collection or anthology manuscript.
// A short story or flash piece runs its chapters together as one story, so
// it prints none, and an anonymous build names no one.
function shunnChapterByline(chapter, meta) {
  return meta.shortForm || meta.anonymous ? "" : chapter.byline ?? "";
}

function shunnTitlePageXml(script, meta) {
  const line = (text, decoration) => shunnParagraphXml(script, shunnRunXml(script, text, decoration), true);
  const lines = [line(meta.title, { strong: true })];
  lines.push(...shunnByline(meta).map((text) => line(text)));
  lines.push(line(shunnLength(meta)));
  for (const contactLine of meta.contact) {
    lines.push(line(String(contactLine)));
  }
  return lines;
}

// A novel starts each chapter on a new page under its heading. A short story
// or flash piece (`meta.shortForm`) runs on from the title block with no
// headings or page breaks, its chapters joined as sections, and every
// section or scene break is a centred `#`, as Shunn's short-story format
// sets it.
export function writeShunnDocx(outFile, manuscript, meta, writeOptions = {}, paperName = DEFAULT_PAPER) {
  writeZip(outFile, shunnDocxEntries(manuscript, meta, paperName), writeOptions);
}

// The parts of the Shunn Word build, as writeZip takes them, with `trace`
// as docxEntries fills it.
export function shunnDocxEntries(manuscript, meta, paperName = DEFAULT_PAPER, trace = null) {
  const script = docxScript(manuscript.meta);
  const note = (entry) => trace?.push(entry);
  const paragraphs = [...shunnTitlePageXml(script, meta)];
  paragraphs.forEach(() => note(traceEntry("title-page", null)));
  const sceneBreak = meta.shortForm ? "#" : "* * *";
  const hash = shunnParagraphXml(script, shunnRunXml(script, "#"), true);
  if (meta.shortForm) {
    paragraphs.push(shunnParagraphXml(script, "", true));
    note(traceEntry("blank", null));
  }
  let sections = 0;
  manuscript.chapters.forEach((chapter, chapterIndex) => {
    const part = { placement: "body", chapter: chapterIndex };
    // A Shunn manuscript indents every first line half an inch.
    const { paragraphs: body, notes } = bookBody(chapter.body, { ownIndent: true, verse: chapter.verse });
    if (!meta.shortForm) {
      paragraphs.push(shunnChapterHeadingXml(script, chapter.heading));
      note(traceEntry("heading", part));
      const byline = shunnChapterByline(chapter, meta);
      if (byline !== "") {
        paragraphs.push(shunnParagraphXml(script, shunnRunXml(script, byline), true));
        note(traceEntry("byline", part));
      }
    } else if (body.length === 0) {
      return;
    } else if (sections++ > 0) {
      paragraphs.push(hash);
      note(traceEntry("separator", null));
    }
    body.forEach((paragraph, index) => {
      paragraphs.push(paragraph.sceneBreak
        ? shunnParagraphXml(script, shunnRunXml(script, sceneBreak), true)
        : shunnParagraphXml(script, shunnRunsXml(script, paragraph.runs), false, paragraph.quote));
      note(traceEntry(paragraph.sceneBreak ? "scene-break" : "paragraph", part, index));
    });
    if (notes.length > 0) {
      const set = shunnNotes(notes, manuscript.meta?.labels);
      // A paragraph added among the notes goes at the end of the chapter.
      paragraphs.push(shunnParagraphXml(script, shunnRunXml(script, set.heading), true));
      note(traceEntry("notes", part, body.length - 1));
      for (const noteParagraph of set.notes.flat()) {
        paragraphs.push(shunnParagraphXml(script, shunnRunsXml(script, noteParagraph), false));
        note(traceEntry("note", part, body.length - 1));
      }
    }
  });

  if (manuscript.sample) {
    paragraphs.push(shunnParagraphXml(script, shunnRunXml(script, SAMPLE_END), true));
    note(traceEntry("sample-end", null));
  }
  const paper = shunnPaper(paperName);
  const page = `<w:pgSz w:w="${paper.width}" w:h="${paper.height}"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>`;
  return docxPackageEntries(script, paragraphs.join(""), page, shunnHeaders(script, meta), null, manuscript.sample);
}

export function writeShunnMarkdown(outFile, manuscript, meta, writeOptions = {}) {
  const lines = [meta.title];
  lines.push(...shunnByline(meta), "", shunnLength(meta), "");
  for (const contactLine of meta.contact) {
    lines.push(String(contactLine));
  }
  const sceneBreak = meta.shortForm ? "#" : "* * *";
  if (meta.shortForm) {
    lines.push("");
  }
  let sections = 0;
  for (const chapter of manuscript.chapters) {
    // The Shunn format's own half-inch indent, as in the DOCX and PDF, so a
    // typed one goes here too. A footnote marker is its note's number in
    // brackets, and the notes follow the chapter.
    const { text, notes: definitions } = splitFootnotes(chapter.body);
    const body = markdownParagraphs(text, true, chapter.verse);
    const numbers = new Map();
    const numbered = (paragraph) => {
      if (paragraph.code || definitions.size === 0) {
        return paragraph.text;
      }
      let result = "";
      let position = 0;
      for (const marker of footnoteMarkers(paragraph.text)) {
        const label = footnoteLabel(marker.label);
        if (definitions.has(label)) {
          if (!numbers.has(label)) {
            numbers.set(label, numbers.size + 1);
          }
          result += `${paragraph.text.slice(position, marker.start)}[${numbers.get(label)}]`;
          position = marker.end;
        }
      }
      return result + paragraph.text.slice(position);
    };
    if (!meta.shortForm) {
      lines.push("\f", `# ${chapter.heading}`, "");
      const byline = shunnChapterByline(chapter, meta);
      if (byline !== "") {
        lines.push(byline, "");
      }
    } else if (body.length === 0) {
      continue;
    } else if (sections++ > 0) {
      lines.push("#", "");
    }
    for (const paragraph of body) {
      if (paragraph.sceneBreak) {
        lines.push(sceneBreak, "");
        continue;
      }
      // Hard breaks stay backslash breaks; a quote keeps its markers. Code
      // that starts with `#` or `>` is escaped, so it is no heading or quote.
      const prefix = paragraph.quote ? "> " : "";
      const texts = numbered(paragraph).split(LINE_BREAK);
      lines.push((paragraph.code ? texts.map((text) => text.replace(/^(?=#{1,6}(?:[ \t]|$)|>)/, "\\")) : texts).map((text) => `${prefix}${text}`).join("\\\n"), "");
    }
    if (numbers.size > 0) {
      lines.push(fillLabel(manuscript.meta?.labels, "footnotes"), "");
      for (const [label, number] of numbers) {
        const noteBody = markdownParagraphs(definitions.get(label).text).filter((paragraph) => !paragraph.sceneBreak);
        const texts = (noteBody.length === 0 ? [""] : noteBody.map((paragraph) => paragraph.text.split(LINE_BREAK).join("\\\n   ")));
        lines.push(texts.map((noteText, index) => `${index === 0 ? `${number}. ` : "   "}${noteText}`).join("\n\n"), "");
      }
    }
  }

  writeFile(outFile, `${lines.join("\n").trimEnd()}\n`, writeOptions);
}

// The Shunn manuscript as HTML with CSS paged media, the source `build
// --format shunn --pdf` renders: US Letter (or A4, `paperName`) with 1in margins, Courier New 12pt
// double-spaced, half-inch paragraph indents, and a running head of surname,
// short title, and page number on every page after the first. The first page sets
// the contact lines top left and the length top right, then the title and
// byline. A novel starts each chapter on a new page under its heading, a
// third of the way down; a short story or flash piece runs on after the
// byline, as the DOCX and markdown builds lay it out.
export function shunnHtml(manuscript, meta, paperName = DEFAULT_PAPER) {
  const paper = shunnPaper(paperName);
  const language = manuscript.meta?.language ?? "en";
  const type = typesetting(language, "horizontal");
  const fonts = `"Courier New", Courier, ${type.fonts.latin ? "monospace" : type.fonts.body}`;
  const head = shunnHeadParts(meta).map((part) => `"${cssString(part)} / "`).join(" ");
  // The head sits at the top right, or the top left in a right-to-left
  // book, as the DOCX sets it.
  const headBox = type.rtl ? "@top-left" : "@top-right";
  const sceneBreak = meta.shortForm ? "#" : "* * *";
  // A footnote marker is its note's number, raised; the notes follow the
  // chapter (see shunnNotes).
  const media = { note: (note) => `<sup>${note.number}</sup>` };
  const inline = (runs) => runs.map((run) => runMarkup(run, escapeHtml, "<br>", media)).join("");
  const paragraphMarkup = (paragraph) => ({
    quote: Boolean(paragraph.quote),
    markup: paragraph.sceneBreak
      ? `<p class="break">${escapeHtml(sceneBreak)}</p>`
      : `<p>${inline(paragraph.runs)}</p>`
  });
  const notesMarkup = (notes) => {
    if (notes.length === 0) {
      return "";
    }
    const set = shunnNotes(notes, manuscript.meta?.labels);
    return `\n<p class="break">${escapeHtml(set.heading)}</p>\n${set.notes.flat().map((runs) => `<p>${inline(runs)}</p>`).join("\n")}`;
  };
  const body = [];
  let sections = 0;
  for (const chapter of manuscript.chapters) {
    const { paragraphs, notes } = bookBody(chapter.body, { ownIndent: true, verse: chapter.verse });
    if (!meta.shortForm) {
      const byline = shunnChapterByline(chapter, meta);
      body.push(`<section class="chapter"><h2>${escapeHtml(chapter.heading)}</h2>\n${byline === "" ? "" : `<p class="byline">${escapeHtml(byline)}</p>\n`}${withBlockquotes(paragraphs.map(paragraphMarkup)).join("\n")}${notesMarkup(notes)}\n</section>`);
      continue;
    }
    if (paragraphs.length === 0) {
      continue;
    }
    if (sections++ > 0) {
      body.push(`<p class="break">#</p>`);
    }
    body.push(`${withBlockquotes(paragraphs.map(paragraphMarkup)).join("\n")}${notesMarkup(notes)}`);
  }
  const dir = type.rtl ? ` dir="rtl"` : "";
  return `<!DOCTYPE html>
<html lang="${escapeHtml(language)}"${dir}>
<head>
<meta charset="utf-8">
<title>${escapeHtml(meta.title)}</title>
<style>
@page { size: ${paper.css}; margin: 1in;
  ${headBox} { content: ${head === "" ? "" : `${head} `}counter(page); font: 12pt ${fonts}; } }
@page :first { ${headBox} { content: none; } }
html { font: 12pt/2 ${fonts}; }
body { margin: 0; }
p { margin: 0; text-indent: 0.5in; text-align: start; widows: 2; orphans: 2; }
.title-page { line-height: 1.2; }
.title-page p { text-indent: 0; }
.title-page .length { float: ${type.rtl ? "left" : "right"}; }
.title-block { clear: both; text-align: center; margin-top: ${meta.shortForm ? "2.5in" : "3in"}; }
.title-block h1, .chapter h2 { font: inherit; font-weight: bold; margin: 0; }
.title-block p { text-indent: 0; text-align: center; }
.short-form { margin-top: 2em; }
.chapter { break-before: page; }
.chapter h2 { text-align: center; margin: 2.25in 0 1em; break-after: avoid; }
p.break, p.byline { text-align: center; text-indent: 0; }
blockquote { margin: 0 0.5in; }
blockquote p { text-indent: 0; }
</style>
</head>
<body>
<header class="title-page">
<p class="length">${escapeHtml(shunnLength(meta))}</p>
${meta.contact.map((line) => `<p>${escapeHtml(String(line))}</p>`).join("\n")}
</header>
<div class="title-block"><h1>${escapeHtml(meta.title)}</h1>
${shunnByline(meta).map((line) => `<p>${escapeHtml(line)}</p>`).join("\n")}
</div>
${meta.shortForm ? `<div class="short-form">\n${body.join("\n")}\n</div>` : body.join("\n")}
</body>
</html>
`;
}

// The text elements of a DOCX run, with a <w:br/> for each hard break.
function docxTextXml(text) {
  return String(text).split(LINE_BREAK).map((part) => `<w:t xml:space="preserve">${xmlEscape(part)}</w:t>`).join("<w:br/>");
}

// `media` sets each image and footnote run (see docxMedia); without it
// one is left out. `lead` is run XML that opens the paragraph, such as a
// footnote's own mark.
function paragraphXml(script, text, style = "", runs = [{ text }], media = null, lead = "") {
  const properties = `${style ? `<w:pStyle w:val="${style}"/>` : ""}${script.bidi}`;
  const styleXml = properties === "" ? "" : `<w:pPr>${properties}</w:pPr>`;
  const runXml = runs.map((run) => {
    if (run.image !== undefined) {
      return media === null ? "" : `<w:r>${script.rtl === "" ? "" : `<w:rPr>${script.rtl}</w:rPr>`}${media.drawing(run.image)}</w:r>`;
    }
    if (run.note !== undefined) {
      return media === null ? "" : `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/>${script.rtl}</w:rPr><w:footnoteReference w:id="${media.footnote(run.note)}"/></w:r>`;
    }
    const decoration = `${run.strong ? script.bold : ""}${run.em ? script.italic : ""}${script.rtl}`;
    const runStyle = decoration === "" ? "" : `<w:rPr>${decoration}</w:rPr>`;
    return `<w:r>${runStyle}${docxTextXml(run.text)}</w:r>`;
  });
  return `<w:p>${styleXml}${lead}${runXml.join("")}</w:p>`;
}

// Markdown emphasis: **bold** / __bold__, *italic* / _italic_, and both
// nested (***both***, *a **b** c*), following the CommonMark delimiter rules:
// a run opens when it is left-flanking and closes when right-flanking, an
// underscore inside a word is literal, and a backslash escapes punctuation.
// A character reference (`&mdash;`, `&#8212;`) is the character it names,
// and an autolink (`<https://example.com>`) its address, both as plain text,
// so `&#42;` is never emphasis. Code from a fence (`code`) is printed as
// written, with none of this read in it. Returns runs of { text, strong, em }.
function inlineRuns(text, code = false, images = [], notes = null) {
  if (code) {
    return [{ text, strong: false, em: false }];
  }
  const nodes = [];
  const closeSpan = codeSpanCloser(text);
  let buffer = "";
  const flushBuffer = () => {
    if (buffer !== "") {
      nodes.push({ text: buffer });
      buffer = "";
    }
  };
  const isSpace = (char) => char === undefined || char === LINE_BREAK || /\s/u.test(char);
  const isPunct = (char) => char !== undefined && /[\p{P}\p{S}]/u.test(char);
  for (let index = 0; index < text.length;) {
    const char = text[index];
    if (char === "\\" && /[!-/:-@[-`{-~]/.test(text[index + 1] ?? "")) {
      buffer += text[index + 1];
      index += 2;
      continue;
    }
    if (char === "`") {
      // A code span is literal: no emphasis inside, and no backticks shown.
      let run = 0;
      while (text[index + run] === "`") {
        run += 1;
      }
      const end = closeSpan(index, run);
      if (end === -1) {
        buffer += "`".repeat(run);
        index += run;
      } else {
        // One space comes off each end of a span that is not all spaces.
        // Plain string tests: a regex for this backtracks quadratically on a
        // long span.
        const code = text.slice(index + run, end - run).replace(IMAGE_TOKEN, "");
        buffer += code.startsWith(" ") && code.endsWith(" ") && /[^ ]/.test(code) ? code.slice(1, -1) : code;
        index = end;
      }
      continue;
    }
    // A footnote marker whose note `notes` defines is a run of its own.
    if (char === "[" && text[index + 1] === "^" && notes !== null && notes.size > 0) {
      FOOTNOTE_MARKER.lastIndex = index;
      const marker = FOOTNOTE_MARKER.exec(text);
      if (marker !== null && notes.has(footnoteLabel(marker[1]))) {
        flushBuffer();
        nodes.push({ note: footnoteLabel(marker[1]) });
        index += marker[0].length;
        continue;
      }
    }
    // An image a build places (see markdownParagraphs) is a run of its
    // own. Its mark is always whole: markdownParagraphs makes each one and
    // turns a typed mark character into U+FFFD.
    if (char === IMAGE_START) {
      IMAGE_AT.lastIndex = index;
      const image = IMAGE_AT.exec(text);
      flushBuffer();
      nodes.push({ image: images[Number(image[1])] });
      index += image[0].length;
      continue;
    }
    const reference = char === "&" ? characterReference(text, index) : null;
    if (reference !== null) {
      buffer += reference.value;
      index += reference.length;
      continue;
    }
    const autolink = char === "<" ? autolinkEnd(text, index) : -1;
    if (autolink !== -1) {
      buffer += text.slice(index + 1, autolink - 1);
      index = autolink;
      continue;
    }
    if (char !== "*" && char !== "_") {
      buffer += char;
      index += 1;
      continue;
    }
    let end = index;
    while (text[end] === char) {
      end += 1;
    }
    flushBuffer();
    // Delimiters flank Unicode code points, including supplementary symbols.
    const width = text.codePointAt(index - 2) > 0xffff ? 2 : 1;
    const before = index === 0 ? undefined : text.slice(index - width, index);
    const after = end === text.length ? undefined : String.fromCodePoint(text.codePointAt(end));
    const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
    const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
    nodes.push({
      delimiter: char,
      count: end - index,
      original: end - index,
      open: char === "*" ? left : left && (!right || isPunct(before)),
      close: char === "*" ? right : right && (!left || isPunct(after)),
      strong: 0,
      em: 0
    });
    index = end;
  }
  if (buffer !== "") {
    nodes.push({ text: buffer });
  }

  // The CommonMark delimiter stack: openers wait on `stack`; a closer pairs
  // with the nearest usable opener and drops every delimiter between them.
  // `bottom` remembers, per kind of closer, how far down a search already
  // failed, so unmatched delimiters are not rescanned. Emphasis depth is
  // recorded as +1/-1 marks and summed once, so each pair costs O(1).
  const stack = [];
  const bottom = new Map();
  const depth = { strong: new Array(nodes.length + 1).fill(0), em: new Array(nodes.length + 1).fill(0) };
  for (const [closeIndex, closer] of nodes.entries()) {
    if (!closer.delimiter) {
      continue;
    }
    const key = `${closer.delimiter}${closer.open ? 1 : 0}${closer.original % 3}`;
    while (closer.close && closer.count > 0) {
      const floor = bottom.get(key) ?? 0;
      let position = stack.length - 1;
      while (position >= floor && !canPairEmphasis(nodes[stack[position]], closer)) {
        position -= 1;
      }
      if (position < floor) {
        bottom.set(key, stack.length);
        break;
      }
      const openIndex = stack[position];
      const opener = nodes[openIndex];
      const used = opener.count >= 2 && closer.count >= 2 ? 2 : 1;
      opener.count -= used;
      closer.count -= used;
      const marks = depth[used === 2 ? "strong" : "em"];
      marks[openIndex + 1] += 1;
      marks[closeIndex] -= 1;
      // Delimiters between the pair can no longer pair outward.
      stack.length = opener.count > 0 ? position + 1 : position;
      for (const [other, value] of bottom) {
        if (value > stack.length) {
          bottom.set(other, stack.length);
        }
      }
    }
    if (closer.open && closer.count > 0) {
      stack.push(closeIndex);
    }
  }
  let strongDepth = 0;
  let emDepth = 0;
  for (const [index, node] of nodes.entries()) {
    strongDepth += depth.strong[index];
    emDepth += depth.em[index];
    node.strong = strongDepth;
    node.em = emDepth;
  }

  const runs = [];
  for (const node of nodes) {
    const strong = (node.strong ?? 0) > 0;
    const em = (node.em ?? 0) > 0;
    if (node.image !== undefined) {
      runs.push({ text: "", strong, em, image: node.image });
      continue;
    }
    if (node.note !== undefined) {
      runs.push({ text: "", strong, em, note: node.note });
      continue;
    }
    const value = node.delimiter ? node.delimiter.repeat(node.count) : node.text;
    if (value === "") {
      continue;
    }
    const previous = runs[runs.length - 1];
    if (previous && previous.image === undefined && previous.note === undefined && previous.strong === strong && previous.em === em) {
      previous.text += value;
    } else {
      runs.push({ text: value, strong, em });
    }
  }
  return runs;
}

// Openers on the stack can open and have characters left, so only the
// delimiter and CommonMark's rule of three decide: in *foo**bar* the **
// cannot close the *.
function canPairEmphasis(opener, closer) {
  const both = opener.close || closer.open;
  const ruleOfThree = both && (opener.original + closer.original) % 3 === 0 && !(opener.original % 3 === 0 && closer.original % 3 === 0);
  return opener.delimiter === closer.delimiter && !ruleOfThree;
}

// Drops a trailing Pandoc attribute block (`{#arrival .unnumbered}`) and
// closing hashes (`## Title ##`).
export function cleanHeadingText(text) {
  const heading = scanComments(text).text
    .replace(/(?<!\\)\{[#.-][^{}]*\}\s*$/, "")
    .replace(/(?:^|[ \t])#+[ \t]*$/, "")
    .replace(/(?<!\\)\{[#.-][^{}]*\}\s*$/, "")
    .trim();
  return inlineRuns(heading.replaceAll(IMAGE_START, "�")).map((run) => run.text).join("").trim();
}

// Inline markdown (emphasis, code spans, character references, autolinks,
// hard breaks) as HTML, as the review copy sets a paragraph.
export function inlineHtml(text) {
  return inlineRuns(String(text)).map((run) => runMarkup(run, escapeHtml, "<br>")).join("");
}

// HTML or XHTML markup for one run; `escape` is the matching text escaper
// and `lineBreak` the matching break element.
// `media` sets the runs that are no text: { image, note }, each giving
// the markup for a run's `image` or `note`; a run it has no setter for is
// left out.
function runMarkup(run, escape, lineBreak, media = {}) {
  if (run.image !== undefined) {
    return media.image === undefined ? "" : media.image(run.image);
  }
  if (run.note !== undefined) {
    return media.note === undefined ? "" : media.note(run.note);
  }
  let markup = escape(run.text).split(LINE_BREAK).join(lineBreak);
  if (run.em) {
    markup = `<em>${markup}</em>`;
  }
  if (run.strong) {
    markup = `<strong>${markup}</strong>`;
  }
  return markup;
}

// A hard line break inside a paragraph (a backslash or two spaces at a line
// end), carried through inlineRuns as one character and written as each
// format's break: <br> in HTML, <br/> in EPUB, <w:br/> in DOCX. Verse,
// lyrics, and letter sign-offs keep their lines.
export const LINE_BREAK = "\uE001";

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
function markdownParagraphs(markdown, ownIndent = false, verse = false, media = null) {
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
    const texts = lines.map(({ line, slash, literal }, index) => {
      const drop = slash && !literal && (verse || beforeImage || index < lines.length - 1);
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
  const source = splitFences(markdown.replace(/\r\n?/g, "\n").replace(/[\uE002\uE003]/g, "\uFFFD")).flatMap((part) => (part.fenced ? withoutFenceMarkers(part.text) : plainLinks(part.text, media?.images ?? null, media?.keep, omitted))
    .split("\n")
    .map((line) => ({ line: line.replaceAll(omitted, ""), omittedImage: line.includes(omitted), code: part.fenced })));
  const quotedCode = quotedFenceLines(source.map(({ line, code }) => (code ? "" : line)));
  for (const [index, { line: sourceLine, code }] of source.entries()) {
    // Code has no headings and no quotes: a line of it that starts with
    // `#` or `>` prints as written.
    const heading = !code && !quotedCode.has(index) && isHeadingLine(sourceLine);
    const rawLine = code || quotedCode.has(index) ? sourceLine : flattenHeadings(sourceLine);
    // Blockquote markers (nested ones too) come off; the paragraph is
    // marked as quoted instead.
    const marker = code ? null : /^(?:[ \t]*>[ \t]?)+/.exec(rawLine);
    const line = quotedCode.get(index) ?? (marker ? rawLine.slice(marker[0].length) : rawLine);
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
      quote = Boolean(marker);
    }
    lines.push({ line, heading, code, literal: code || quotedCode.has(index), slash: escaped(line, line.length) });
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

// A chapter or matter body as the Word builds set it: one entry per
// paragraph markdownParagraphs reads (with first lines indented by the
// build), { sceneBreak: true } or { quote, code, runs }, where `code`
// marks a paragraph from a code fence and `runs` are inlineRuns' { text,
// strong, em } with LINE_BREAK for each hard break. story apply reads a
// chapter's source through this to know what each of its paragraphs
// prints.
// A footnote marker prints nothing in the text: its number is Word's own.
// `verse` reads a verse chapter, and `defined` (a Map from footnoteLabel to
// the note) adds the notes a whole chapter defines, for a part of one.
export function wordParagraphs(body, verse = false, defined = null, images = null) {
  return bookBody(body, { ownIndent: true, defined, verse, images }).paragraphs.map((paragraph) => {
    if (paragraph.sceneBreak) return { sceneBreak: true };
    if (paragraph.figure) return { figure: true };
    return { quote: paragraph.quote, code: paragraph.code, runs: textRuns(paragraph.runs.filter((run) => run.image === undefined)) };
  });
}

// Runs without the footnote markers, the text runs on either side of one
// joined when they are set alike.
function textRuns(runs) {
  const joined = [];
  for (const run of runs.filter((entry) => entry.note === undefined)) {
    const previous = joined.at(-1);
    if (previous !== undefined && previous.strong === run.strong && previous.em === run.em) {
      joined[joined.length - 1] = { ...previous, text: previous.text + run.text };
    } else {
      joined.push(run);
    }
  }
  return joined;
}

// A chapter or matter body as the builds set it: { paragraphs, notes }.
// `paragraphs` has one entry per paragraph markdownParagraphs reads,
// { sceneBreak: true } or { quote, code, figure, runs }, where `runs` are
// inlineRuns' { text, strong, em }; an image run's `image` is the image
// `imageOf` found for its destination, with its alt text as plain text,
// and a footnote marker's run has `note`, { number, reference }: the
// note's number and which reference to it this is, from 1. `imageOf` (a
// Map from each destination to the image or null) comes from the build;
// without it, or for an image it maps to null, the image is left out as
// the other builds leave it out, and a figure (a line of nothing but
// images) whose images are all left out is not a paragraph. `notes` are
// the footnotes the prose references, numbered in the order of their
// first marker, each { number, label, paragraphs } with its text as
// paragraphs of runs; a definition is no paragraph, and one nothing
// references is left out (see splitFootnotes). `ownIndent` is
// markdownParagraphs', and so is `verse`. `defined` adds the labels of
// notes defined elsewhere, so a marker to one is no text either.
function bookBody(body, { ownIndent = false, images: imageOf = null, defined = null, verse = false } = {}) {
  const images = [];
  const media = imageOf === null ? null : { images, keep: (image) => (imageOf.get(image.destination) ?? null) !== null };
  const { text, notes: definitions } = splitFootnotes(body);
  // The body's own definitions win; `defined` is looked up second, never
  // copied, so a chapter read a block at a time stays linear.
  const known = defined === null ? definitions : {
    size: definitions.size + defined.size,
    has: (label) => definitions.has(label) || defined.has(label),
    get: (label) => definitions.get(label) ?? defined.get(label)
  };
  const notes = [];
  const numbers = new Map();
  const paragraphs = markdownParagraphs(text, ownIndent, verse, media).map((paragraph) => {
    if (paragraph.sceneBreak) {
      return { sceneBreak: true };
    }
    const runs = inlineRuns(paragraph.text, paragraph.code, images, known)
      .map((run) => {
        if (run.image !== undefined) {
          return { ...run, image: { ...imageOf.get(run.image.destination), alt: imageAlt(run.image.alt) } };
        }
        if (run.note === undefined) {
          return run;
        }
        if (!numbers.has(run.note)) {
          const definition = known.get(run.note);
          numbers.set(run.note, notes.length);
          notes.push({ number: notes.length + 1, label: definition.label, references: 0, paragraphs: noteParagraphs(definition.text) });
        }
        const note = notes[numbers.get(run.note)];
        note.references += 1;
        return { ...run, note: { number: note.number, reference: note.references } };
      })
      // A figure is its images; the spaces between them are layout.
      .filter((run) => !paragraph.figure || run.image !== undefined);
    return { quote: Boolean(paragraph.quote), code: Boolean(paragraph.code), figure: Boolean(paragraph.figure), runs };
  });
  return { paragraphs, notes: notes.map(({ number, label, paragraphs: noteText }) => ({ number, label, paragraphs: noteText })) };
}

// A footnote's text, markdown paragraphs apart by a blank line, as
// paragraphs of runs. An image in it is left out, and a footnote marker in
// it prints as written.
function noteParagraphs(text) {
  return markdownParagraphs(text).filter((paragraph) => !paragraph.sceneBreak).map((paragraph) => inlineRuns(paragraph.text, paragraph.code));
}

// An image's alt text, written as markdown, as plain text: what its links,
// emphasis, and escapes print, on one line, as CommonMark reads alt text.
function imageAlt(alt) {
  return inlineRuns(plainLinks(alt)).map((run) => run.text).join("").split(LINE_BREAK).join(" ").replace(/\s+/g, " ").trim();
}

// Every entry is stamped 1980-01-01 00:00, the earliest valid MS-DOS date
// (day and month are 1-based, so an all-zero field is invalid), which keeps
// builds byte-identical.
const ZIP_DOS_DATE = (0 << 9) | (1 << 5) | 1;

// General-purpose bit 11 declares the entry name as UTF-8. Names are always
// written as UTF-8, and a clear bit 11 means IBM Code Page 437 (APPNOTE
// 4.4.4), so a strict reader would misdecode any non-ASCII name without it.
const ZIP_UTF8_NAME_FLAG = 0x0800;
const ZIP_STORED = 0;
const ZIP_DEFLATED = 8;
const ZIP_MAX_BYTES = 0xffffffff;

// `maxBytes` is the most the archive may hold: 4 GiB, as it has no ZIP64.
export function writeZip(outFile, entries, writeOptions = {}, maxBytes = ZIP_MAX_BYTES, compress = deflateRaw) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
    // The archive has no ZIP64 records, so every size and offset must fit
    // in 32 bits.
    if (offset + content.length > maxBytes) {
      throw projectError(`Cannot write the build: its archive would pass 4 GiB, more than a ZIP without ZIP64 can hold; use fewer or smaller images`);
    }
    const crc = crc32(content);
    // Entries marked stored are not compressed: the EPUB mimetype, which
    // must not be, and cover images, which are compressed already.
    // Everything else deflates, except where deflating would not shrink it.
    // Books and skill zips use src/deflate.js, not node:zlib, whose
    // bytes differ between Bun and Node, so the archive is byte-identical on
    // every runtime.
    const deflated = entry.stored ? null : compress(content);
    const compressed = deflated !== null && deflated.length < content.length;
    const body = compressed ? deflated : content;
    const method = compressed ? ZIP_DEFLATED : ZIP_STORED;
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(ZIP_UTF8_NAME_FLAG, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(ZIP_DOS_DATE, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(body.length, 18);
    localHeader.writeUInt32LE(content.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, name, body);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(ZIP_UTF8_NAME_FLAG, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(ZIP_DOS_DATE, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(body.length, 20);
    centralHeader.writeUInt32LE(content.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, name);
    offset += localHeader.length + name.length + body.length;
  }

  let centralSize = 0;
  for (const part of centralParts) {
    centralSize += part.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  writeFile(outFile, Buffer.concat(localParts.concat(centralParts, end)), writeOptions);
}

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const CRC_TABLE = [];
for (let index = 0; index < 256; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  CRC_TABLE.push(value >>> 0);
}

// XML 1.0 forbids most C0 control characters, U+FFFE, U+FFFF, and unpaired
// surrogates even when escaped, so they are dropped.
const XML_INVALID_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function xmlEscape(value) {
  return String(value)
    .replace(XML_INVALID_CHARACTERS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
