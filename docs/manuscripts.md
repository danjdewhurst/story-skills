# Import, export, and builds

This page is for writers who want to bring an existing draft into Story Skills or get a finished book out of it. It covers `story import`, front and back matter, the publishing fields in `story.md`, `story export`, `story build` (markdown, EPUB, DOCX, Shunn manuscript format, an HTML review copy, a print interior, an audiobook narration script, a retailer metadata sheet, a Fountain screenplay skeleton, Twine and ink stories, and a story bible site), and `story synopsis`.

All output shown was captured by running the commands against copies of the examples, with absolute paths shortened to `~/stories`.

**On this page**

- [Overview](#overview)
- [Import an existing manuscript](#import-an-existing-manuscript)
- [What goes into a manuscript](#what-goes-into-a-manuscript)
- [Front and back matter](#front-and-back-matter)
- [Publishing metadata in story.md](#publishing-metadata-in-storymd)
- [Export a markdown manuscript](#export-a-markdown-manuscript)
- [Build a book](#build-a-book): [story authors in collections and anthologies](#story-authors-in-collections-and-anthologies), [EPUB](#epub), [DOCX](#docx), [Shunn](#shunn-standard-manuscript-format), [HTML review copy](#html-review-copy), [print interior](#print-interior), [PDF output](#pdf-output), [narration script](#narration-script), [screenplay skeleton](#screenplay-skeleton-fountain), [retailer metadata sheet](#retailer-metadata-sheet), [Twine story](#twine-story), [ink story](#ink-story), [story bible site](#story-bible-site-codex), [serial episodes](#serial-episodes-post)
- [Build a synopsis](#build-a-synopsis)
- [Output paths and what is disposable](#output-paths-and-what-is-disposable)
- [Common errors](#common-errors)

## Overview

| Command | Reads | Writes | Default output |
|---------|-------|--------|----------------|
| `story import <source\|->` | A manuscript file, a folder of chapter files, or a manuscript piped to stdin (`-`) | A new story project | `./<title-in-kebab-case>/` |
| `story export [path]` | `story.md`, `chapters/`, `matter/` | One markdown manuscript | `dist/manuscript.md` |
| `story build [path]` | `story.md`, `chapters/`, `matter/`, the cover image, the images the prose places, (for narration) `pronunciation` fields in the bible, and (for fountain) scene, location, and character records | One book file, script, or sheet | `dist/<story-id>.<ext>` |
| `story synopsis [path]` | `story.md` and `plot/arcs/` | A synopsis scaffold | Printed to stdout |

```mermaid
flowchart LR
  draft["Existing draft<br/>(.md, .markdown, .txt, .docx, .odt, .epub)"] -->|story import| project["Story project<br/>story.md, chapters/, matter/, plot/arcs/"]
  project -->|story export| manuscript["dist/manuscript.md"]
  project -->|story build| dist["dist/<br/>.md, .epub, .docx, .shunn.docx, .shunn.md,<br/>.html, .print.html, .pdf, .narration.md, .metadata.md, .fountain, .twee, .ink,<br/>codex/, posts/"]
  project -->|story synopsis| synopsis["Synopsis<br/>(stdout or --out)"]
```

Several skills drive these commands:

- [`story-maintenance`](../skills/story-maintenance/SKILL.md) handles import, export, and builds.
- [`submission`](../skills/submission/SKILL.md) builds Shunn manuscripts and rewrites the synopsis scaffold into submission copy.
- [`publishing`](../skills/publishing/SKILL.md) fills the publishing fields in `story.md`, then works through the metadata sheet, the EPUB, and the print interior.
- [`feedback-triage`](../skills/feedback-triage/SKILL.md) builds the HTML review copy for a round of reader notes and sets up its GitHub Pages workflow.
- [`editorial-review`](../skills/editorial-review/SKILL.md) builds DOCX and HTML review copies for editors and sensitivity readers, and tracks permissions for quoted matter.
- [`adaptation`](../skills/adaptation/SKILL.md) builds the narration script for an audiobook, the scene skeleton for a screenplay, and the Twine source for an interactive version.

See the [Skills catalogue](skills.md) for all of them, and the [CLI reference](cli-reference.md) for installing and running the CLI.

## Import an existing manuscript

Add [`--fail-on-loss`](cli-reference.md#import) to stop before writing if the Word, OpenDocument or EPUB reader warns that it would leave content out. Without this flag, import reports the warnings and continues. Always check the result against the original. The readers cannot detect every loss.

`story import` turns a draft you already have into a Story Skills project. It creates the same scaffold as `story init`, then splits your prose into numbered chapter files. It never writes character, location, or other bible files; instead it prints names that appear often, so you can decide which ones deserve an entry.

For a new, empty project, use `story init` instead; see [Getting started](getting-started.md).

### A first import

Here is a small draft, `draft.md`:

```markdown
# The Salt Road

The caravan left before the bells.

## Chapter 1: The Well

Ione Marsh counted the water skins twice. Ione Marsh did not trust the guide, and the guide knew it.
When the wind turned, Ione Marsh walked to the edge of the camp and asked Tobin for the map.
Tobin laughed, but Tobin handed it over, and Tobin said nothing about the torn corner.

## Chapter 2 — The Dunes

The dunes moved at night. Ione Marsh heard them shifting under the tent floor.

## Chapter III: The Oasis

At the oasis, Tobin finally told her the truth.
```

Import it with a title:

```shell
story import draft.md --title "The Salt Road"
```

```text
Imported 4 chapters (82 words) into ~/stories/the-salt-road
Entity candidates (review, then create with story add):
- Ione Marsh (4 mentions)
- Tobin (4 mentions)
```

The draft had three chapter headings but produced four chapters: the text before the first chapter heading became a chapter titled `Opening`, with the book title heading (`# The Salt Road`) dropped. The new project has the usual scaffold (`story.md`, `characters/`, `worldbuilding/`, `plot/`, `continuity/`, and so on; see the [Project format reference](project-format.md)) and one file per chapter:

```text
the-salt-road/chapters/
├── _index.md
├── chapter-01.md
├── chapter-02.md
├── chapter-03.md
└── chapter-04.md
```

Each chapter file gets starter frontmatter, a `# Chapter N: Title` heading, and the prose under `## Chapter Text`. This is `chapters/chapter-04.md`:

```markdown
---
title: The Oasis
number: 4
pov: ""
locations: []
characters: []
arcs-advanced: []
status: draft
word-count: 9
---

# Chapter 4: The Oasis

## Chapter Text

At the oasis, Tobin finally told her the truth.
```

Import fills in `word-count` and rebuilds the chapter registry, so you do not need to run `story wordcount` or `story reindex` afterwards. The `## Synopsis` section of `story.md` holds a placeholder, `Imported from draft.md. Replace with a 2-3 sentence synopsis.`, unless you pass `--synopsis`.

### How chapters are split

A Markdown manuscript can put its [footnotes](#footnotes) at the end of the file. Import moves each unique definition to the chapter that uses it and copies it if several chapters use it. Unused notes stay in place. Each file in a folder is independent.

Chapters can reuse a label such as `[^1]` with their own definitions. If another chapter needs that label and has no definition, import leaves the duplicate definitions in place and reports `unresolved-import-footnote` once for each ambiguous label in the file.

Import leaves all notes in a file in place and gives the same warning if moving a note could break a comment, hide a definition in markup or separate a possible continuation. Import also leaves notes in place and warns if extra copies of shared definitions would total more than 5 MiB per source file. Put the definitions beside their markers and import again.

After a blank line, a paragraph or code fence indented by at least four columns could belong to a Pandoc note. Import checks inside block quotes, skips comment lines and checks indentation before removing it from `.txt` and `.text` files. An unindented fence ends the check. A separate definition starts a new note even if indented in plain text. Builds treat a continuation paragraph as prose, so join the note into one paragraph if needed.

A chapter heading is a markdown heading of any level (`#` to `######`, or a one-line setext heading underlined with `===` or `---` after a blank line) whose text starts with the word `Chapter`, in any letter case (`CHAPTER 9 - Loud` counts too), or is a `Prologue`, `Epilogue`, `Interlude`, or `Afterword` heading:

| Heading in the source | Chapter title |
|-----------------------|---------------|
| `## Chapter 1: The Well` | `The Well` |
| `## Chapter 2 — The Dunes` | `The Dunes` |
| `### Chapter IV: Storm` | `Storm` |
| `## Chapter One: Arrival` | `Arrival` |
| `# Chapter 7. The Bridge` | `The Bridge` |
| `## Chapter 5` | `Chapter N`, its new number |
| `## Chapter 6:` | `Chapter N`, its new number |
| `# Chapter 1: Arrival {#arrival .unnumbered}` | `Arrival` |
| `## Chapter 2: Arrival ##` | `Arrival` |
| `## Chapter 12.5: Half` | `Half` |
| `## Chapter One Hundred` | `Chapter N`, its new number |
| `# Chapter I Am Legend` | `I Am Legend` |
| `# Prologue` | `Prologue` |
| `## Epilogue` | `Epilogue` |
| `# Chapterhouse` | Not a chapter heading |
| `# Chapters` | Not a chapter heading |

The rules behind the table:

- The number after `Chapter` is optional and can be arabic (`12`, or a decimal such as `12.5`), roman (`IV`), or spelled out up to nine hundred and ninety-nine (`One`, `Twenty-One`, `One Hundred and Five`). A `:`, `.`, `-`, en dash, or em dash may separate it from the title.
- A `Prologue`, `Epilogue`, `Interlude`, or `Afterword` heading keeps its whole text as the title.
- Because the number is optional, a heading such as `## Chapter Notes` also starts a chapter (titled `Notes`).
- The source number is discarded. Chapters are renumbered 1, 2, 3, and so on in the order they appear.
- When a `Chapter` heading has no title after the number (`Chapter 6`, `Chapter Six:`), the chapter is titled `Chapter N` with its new number, and its heading is a plain `# Chapter N` rather than `# Chapter N: Chapter N`. Export and build print such a chapter the same way. A bare `Prologue:` is titled `Prologue`.
- A trailing Pandoc attribute block, such as `{#arrival .unnumbered}`, and closing hashes (`## Title ##`) are dropped from the title.
- A heading inside a closed code fence or a closed HTML comment is not a heading, so a commented-out outline never splits the manuscript. An unclosed `<!--` leaves later headings visible.
- Import recognises headings indented by up to three spaces and headings with emphasis, such as `# **Chapter 1: The Well**`. It removes emphasis and HTML comments from titles and reads backslash escapes as literal punctuation.

Import processes each source document in six steps:

1. Leading YAML frontmatter, including keys such as `título` and blocks closed with `...`, is removed (with `--bylines`, after its `author` is read), including frontmatter written by tools such as Pandoc or Obsidian that the CLI's own parser would reject. A leading `---` scene break is kept: a `---` block that starts with a blank line, or holds a line that is not YAML (a key with spaces, such as `She said: go now.`), is prose.
2. The text is cleaned for its source type. In a markdown source (`.md` or `.markdown`), Pandoc's `---` and `\-\--` become an em dash (`—`). Its `--` and `\--` become an en dash (`–`). Text inside inline code spans, closed `` ``` `` code fences, and HTML comments is left alone, and so is everything after a `<!--` that never closes. Link targets (`](...)`), autolinks (`<https://...>`), bare URLs such as `https://example.com/a--b` or `www.example.com/a--b`, email and `mailto:` addresses, and HTML tags (`<span class="x--y">`) keep their hyphens, and so do a line made only of dashes and spaces (a `---`, `\-\--` or `- - -` scene break), a table separator row such as `|---|---|`, and an indented code line (four spaces or a tab). An indented line that continues a list item is prose, so its dashes are converted. In a plain-text source (`.txt`), leading tabs and spaces are removed from every line, so an indented paragraph from Scrivener or a word processor is not read as a markdown code block.
3. If the document has chapter headings, each heading starts a chapter and everything up to the next chapter heading is its prose. Text before the first chapter heading becomes a chapter titled `Opening`, with a leading `# Title` line (or a setext title underlined with `===`) removed. Comments can precede the title. If only comments and scene breaks remain, the comments go to the top of the first chapter, the scene breaks are dropped, and the `<!-- Generated by story export. -->` marker is dropped, so an exported manuscript re-imports with the same chapters. A part heading (`# Part Two: Sea`) directly before a chapter heading opens that chapter's prose.
4. If the document has no markdown chapter headings, as in a manuscript saved as plain text, it is split on chapter lines instead. In English, a chapter line stands alone between blank lines, is at most 80 characters, and is either `Chapter` with a number (`Chapter 3`, `CHAPTER ONE: Arrival`) or one of `Prologue`, `Epilogue`, `Interlude`, and `Afterword`. The number, or the `Prologue`-style word, must end the line or be followed by a separator (`:`, `.`, `-`, `–`, `—`), with or without a title after it, so `Chapter 12 was the worst.`, `Chapter Nine Lives of a Cat`, and `Prologue of doom` do not split, while `Epilogue: After`, a bare `Prologue:`, and `Chapter 3:` (titled `Chapter N` with its new number) do. A single short line before the first chapter line is taken as the book title and dropped; longer text there becomes an `Opening` chapter.
5. If the document has neither, the whole document becomes one chapter. Its title is the first `# ` heading in the document. Text before it stays in the prose, as do lines made only of hashes and spaces, such as `#` and `# # #`. Use a lone `#` for a scene break in builds. With no `# ` heading, the title comes from the file name: `02-smoke.txt` becomes `02 Smoke`. If the file name contains only a chapter word in the import language followed by a space or hyphen and a number, such as `chapter-02.txt` in English or `kapitel-02.txt` in German, the chapter is titled `Chapter N` with its new number.
6. Chapters whose prose is empty are dropped.

When a numbered `Chapter` line (one that would match the step 4 pattern) did not split the document, import prints a warning with the count and the first such line, for example `warning: mix.md: 3 plain-text chapter lines were not used to split chapters (first "Chapter 1" at line 5): the file has markdown chapter headings, ...`. That happens when a file mixes a markdown chapter heading (`# Prologue`) with plain `Chapter N` lines, since markdown headings take precedence for the whole file, or when a `Chapter N` line is followed directly by text with no blank line. Make the lines markdown headings, or add the blank lines, and import again with `--force`.

> [!NOTE]
> In English, only `Chapter`, `Prologue`, `Epilogue`, `Interlude`, and `Afterword` headings split a document. A `## Part Two` heading inside a single manuscript file stays in the prose: at the top of the chapter it comes just before, or otherwise in the chapter around it. Use [`import --language`](cli-reference.md#import) to select the chapter words in your draft. For example, keep `Chapitre` with `--language fr`. For other markers, use a heading the selected language recognises or import a folder with one file per chapter.

### Importing a folder of chapter files

A single source file is read as UTF-8 text, whatever its extension, unless its name ends in `.docx`, `.odt`, or `.epub` (see [Importing a Word document](#importing-a-word-document) and [Importing an OpenDocument text or an EPUB](#importing-an-opendocument-text-or-an-epub)). CRLF or bare CR (classic Mac OS) line endings are read as line breaks. A leading byte-order mark is dropped. Any other zip file, a binary file, or text in another encoding such as Windows-1252 is refused rather than imported with replacement characters. Pass a directory to import every `.md`, `.markdown`, `.txt`, `.docx`, `.odt`, and `.epub` file directly inside it. Subdirectories, other file types, the chapter registry (`_index.md`), hidden files (`.name`), macOS AppleDouble files (`._name`), and Word lock files (`~$name`) are ignored.

A chapter file in Story Skills' own layout, such as one copied from another project, imports as one chapter: its `title` frontmatter is the title, `numbered: false` and `author` are kept, and its prose is the text under `## Chapter Text`, without the outline. Import also recognises `## chapter text` in any letter case and uses the [chapter prose rules](project-format.md#where-chapter-prose-starts) when an outline ends at a `---` divider without a `## Chapter Text` heading. A file counts as one only when its frontmatter has a chapter key such as `number` or `status`, not just a `title` and `author`. The outline above the heading (`## Outline` through its `---` line) is not book text and is not reported. Neither is the `# ` heading that names the chapter's title. Import warns with `unused-chapter-text` when it skips other text above `## Chapter Text` or, without that heading, above `## Outline`. If a manuscript has several chapter headings before an outline and no `## Chapter Text`, import keeps the chapters and leaves out the outline. A manuscript with frontmatter of its own and no chapter key is split with the rules above, so a folder of one-chapter files gives one chapter per file.

For a collection or anthology of other files, `--bylines` sets each chapter's `author` (see [Story authors in collections and anthologies](#story-authors-in-collections-and-anthologies)). It reads a by-line that opens the chapter's prose, such as `By Ben Other` or `*by Ada Writer and Ben Other*` as `story export` writes one, and takes it out of the prose. Without one, it reads the by-line under the file's title, or else the file's frontmatter `author`. A line that is not clearly a by-line stays in the prose, and without the flag, prose that opens with "By" is left alone. [`import`](cli-reference.md#import) gives the full rules.

Files are ordered by the numbers in their names, compared numerically, so `chapter-2` comes before `chapter-10`. Files without a number go last, except files whose names start with `prologue`, `preface`, `foreword`, `introduction`, or `prelude`, which go first. Take a folder `chaps/` with four files:

```text
chaps/
├── chapter-10.md   "# The Door" followed by "The door opened."
├── chapter-2.txt   "Smoke rose over the hill."
├── notes.md        "Some notes here."
└── prologue.md     "Before it all."
```

```shell
story import chaps --title "Door And Smoke" --dir door
```

```text
Imported 4 chapters (14 words) into ~/stories/door
```

| File written | Source | Title |
|--------------|--------|-------|
| `chapter-01.md` | `prologue.md` | `Prologue` |
| `chapter-02.md` | `chapter-2.txt` | `Chapter 2` (its new number) |
| `chapter-03.md` | `chapter-10.md` | `The Door` (from its `# The Door` heading) |
| `chapter-04.md` | `notes.md` | `Notes` |

A file named for a section such as `prologue.md` or `epilogue.md` needs no heading to set `numbered: false`. In this example, the book prints `Prologue`, then `Chapter 1`. The file numbers stay the same.

Remove stray files such as notes from the folder before importing, or delete the chapter files they produce afterwards.

### Importing a Word document

A source file whose name ends in `.docx` is read as a Word document, and so is each `.docx` file in a source folder. Google Docs, LibreOffice, Pages, and Scrivener can all save or compile a `.docx`. The document becomes markdown, which is then split into chapters as a markdown file is:

```shell
story import draft.docx --title "The Salt Road"
```

- A paragraph in a heading style (`Heading 1` to `Heading 6`, in any language Word uses) or with an outline level becomes a markdown heading of that level, and the `Title` style becomes a level 1 heading. An outline level of `Body Text` is not a heading.
- A plain paragraph that is only a chapter line, such as `Chapter 1`, `CHAPTER ONE: The Arrival`, or `Prologue`, becomes a heading too, bold or not, and so does `Chapter 1` with a line break and its title in the same paragraph (`Chapter 1: The Arrival`).
- A heading splits the book only when its text is a chapter heading, as in any manuscript (see [How chapters are split](#how-chapters-are-split)). A heading with only a title, such as `The Arrival`, does not split, and a chapter number that Word's list numbering adds is not in the text, so type the number into the heading, such as `Chapter 1: The Arrival`.
- Italic and bold, set directly or by a character style such as `Emphasis`, become `*italic*` and `**bold**`. The import moves punctuation outside the markers when needed to keep the words in emphasis, as in `*No*—but`. A heading's own bold or italic is left out.
- A paragraph in the `Quote` style becomes a block quote, a line break inside a paragraph becomes a hard line break, and a page break inside a paragraph splits it in two.
- A paragraph that is only a scene break, such as `* * *` or a lone `#`, stays a scene break. A scene break on the last line after a hard line break becomes a separate paragraph. Characters that markdown would read as markup, such as `*` and `_` in the prose or a `#` at the start of a paragraph, are escaped, so they print as written.
- A character put in with Word's Insert > Symbol from the `Symbol` or `Wingdings` font becomes the plain character: a degree sign (`°`), a Greek letter, an arrow, a star. A paragraph of nothing but ornaments (stars, florets, bullets, squares, or diamonds) becomes a scene break (`***`), except in a table; any other sign on its own, such as `☺` or `…`, stays as text. A symbol the import has no character for, such as one from `Webdings`, is left out. The `docx-content-left-out` warning names the font and code of up to 10 different symbols, and counts the rest, so you can find them in Word.
- A Word picture marked as a horizontal rule becomes a scene break (`***`).
- A table of contents, an index, the placeholder text of an empty content control (such as `Click here to enter text.`), and hidden text are left out, and so are ruby (furigana) readings, which keep their base text.
- Tracked changes are read as if every change were accepted. Comments, footnotes and endnotes, images, equations, text in text boxes, list numbering, ruby readings, and symbols with no plain character are left out, and table cells are read as plain paragraphs. For each of these, import warns with the `docx-content-left-out` code and names the document, so accept or reject the changes, and move anything you need into the text, before you import.

A folder import reads every `.docx` file in the folder as a chapter file, so move notes and synopses saved as Word documents out of the folder first. Like `story notes` and `story apply`, import follows relationships inside the Word file to find the main text and styles even when their names or folders differ. If a target is missing, the reader tries the usual Word filename. A document with the standard layout can still open if its relationship files are unreadable. The reader never follows external links.

Import reads only the relationships, main text and styles. Each part may be up to 32 MB unpacked. The file may be up to 64 MB, and the text must come to no more than 5 MB as markdown, as a text source must. A password-protected, damaged, or ZIP64 document is refused, and so is one with two zip entries of the same name.

### Importing an OpenDocument text or an EPUB

A source file whose name ends in `.odt` is read as an OpenDocument text, as LibreOffice, OpenOffice, and Google Docs save one. A source file whose name ends in `.epub` is read as an EPUB ebook. So is each such file in a source folder. Neither needs Pandoc or any other tool. Each becomes markdown, which is then split into chapters as a markdown file is:

```shell
story import draft.odt --title "The Salt Road"
story import the-salt-road.epub --title "The Salt Road"
```

An `.odt` is read as a Word document is (see [Importing a Word document](#importing-a-word-document)):

- A heading paragraph becomes a markdown heading of its outline level, and so does a paragraph in a `Heading 1` to `Heading 6` style or a style with an outline level. The `Title` style becomes a level 1 heading. A plain paragraph that is only a chapter line, such as `Chapter 1` or `Prologue`, becomes a heading too.
- Italic and bold, set directly or by a character style such as `Emphasis`, become `*italic*` and `**bold**`. The import moves punctuation outside the markers when needed to keep the words in emphasis, as in `*No*—but`. A heading's own bold or italic is left out.
- A paragraph in the `Quotations` or `Quote` style becomes a block quote, a line break becomes a hard line break, and a paragraph that is only a scene break, such as `* * *`, stays a scene break.
- An empty paragraph in the `Horizontal Line` style or a style based on it becomes a scene break (`***`).
- A table of contents and other indexes, hidden text, hidden paragraphs, and hidden sections (hidden outright, or by a condition that is true when the file was saved) are left out. Tracked changes are read as if every change were accepted.
- Comments, footnotes and endnotes, images and drawings, text in text boxes, list bullets and numbers (a heading's chapter number from chapter numbering too), and ruby readings are left out, and table cells are read as plain paragraphs. For each of these, import warns with the `import-content-left-out` code and names the file.

An `.epub` is read in its reading order, the spine of its package, one XHTML document after another:

- `<h1>` to `<h6>` become markdown headings of the same level, `<em>`, `<i>`, and `<cite>` become `*italic*`, and `<strong>` and `<b>` become `**bold**`. Italic and bold set in a `style` attribute count too, but italic and bold that only a stylesheet class sets are not read. The import moves punctuation outside the markers when needed to keep the words in emphasis, as in `*No*—but`. A heading's own bold or italic is left out.
- `<blockquote>` becomes a block quote, `<br>` a hard line break, and `<hr>` (or a paragraph with the `scene-break` class, as `story build --format epub` writes one) a scene break. A `<pre>` passage keeps its line breaks, and the spaces that indent its lines or line up its text become no-break spaces, which markdown and the builds keep.
- Inline quotations (`<q>`) get curly double quotation marks and nested quotations get single marks, regardless of the book’s language.
- Equations keep the visible MathML text. The import omits alternative copies such as TeX source in annotations.
- The table of contents is left out: the navigation document, any `<nav>`, the contents page an EPUB 2 package's guide names (when it names a whole document), and a document whose paragraphs are all links to other documents of the book, though a part heading on it, such as `Part One`, stays. So are scripts, styles, print page numbers, deleted text (`<del>`), and elements hidden with the `hidden` attribute or an inline `display: none`. Text that only a stylesheet hides is imported, so check the chapters for it.
- Images, footnotes and endnotes (marked with `epub:type` or a `doc-` role), list bullets and numbers, ruby readings, documents marked `linear="no"`, and documents in the reading order that are not XHTML are left out, and table cells are read as plain paragraphs. So is a contents page found by its links. For each of these, import warns with the `import-content-left-out` code and names the file.
- A heading splits the book only when its text is a chapter heading, as in any manuscript (see [How chapters are split](#how-chapters-are-split)). A new XHTML document does not start a new chapter by itself, so an ebook whose chapters have only titles, such as `The Arrival`, imports as one chapter: type `Chapter 1: The Arrival` into each heading of the draft, or import with the chapters in a folder of files.
- The front matter of an ebook, such as a title page, a copyright page, or an epigraph, comes before the first chapter heading, so it becomes a chapter titled `Opening`. Delete that chapter, or move its text into `matter/`, after the import.

Only the text parts are read: the `.odt`'s `content.xml`, `styles.xml`, and manifest, and the EPUB's container, package, and spine documents. Each part may be up to 32 MB unpacked, and the parts one file needs up to 64 MB together, from a file of up to 64 MB. The import stops as soon as the text comes to more than 5 MB as markdown. A password-protected, damaged, or ZIP64 file is refused, and so is an EPUB locked with DRM. A damaged EPUB document is named in the message. An EPUB's paths are resolved inside the file: a path that climbs out of it, an absolute path, or a URL is refused, and nothing outside the file is read.

### Importing from stdin

With `-` as the source, `import` reads the manuscript from standard input, so a draft another tool prints never needs a file of its own:

```shell
pandoc draft.rtf -t markdown | story import - --title "The Salt Road"
```

Piped text is read as markdown, as a `.md` file is, and split the same way. A piped document with no chapter headings becomes one chapter titled `Chapter 1`, and the synopsis placeholder says `Imported from stdin`. Empty input, a terminal, and text that is not UTF-8 are refused; see [Reading from stdin](cli-reference.md#reading-from-stdin).

### Entity candidates

After importing, the CLI lists names that appear at least three times in the prose, most frequent first, up to 25 of them. It counts runs of capitalised words (`Mara Quill`, `The Long Pier` counted as `Long Pier`) and single capitalised words that follow a lowercase word mid-sentence, in any script (`Élodie`), with straight or curly apostrophes and hyphens (`O’Brien`, `King’s Road`, `Anna-Maria`). A word with a capital inside it (`McAllister`, `O’Brien`) counts at the start of a sentence too, and a possessive `’s` counts toward the name. It skips common words such as `The`, `He`, and `She`, and days and months.

The list is a prompt for you, not a set of facts. Nothing is created from it. Review it, then create the entries that matter with `story add`:

```shell
story add character "Ione Marsh" --role protagonist
story add character "Tobin" --role supporting
```

The [`story-maintenance`](../skills/story-maintenance/SKILL.md) skill offers [manuscript-bible](skills.md#manuscript-bible) after import. Review its proposals against the chapters before you approve them. [Writing workflows](writing-workflows.md) covers building out the bible, and [`discovery-drafting`](../skills/discovery-drafting/SKILL.md) uses the same extract-then-approve loop after each drafted chapter.

### Import options

`--title` is required. Import takes the same scaffold options as `story init`, except the series options and `--form`. Passing `--form` or a series option to import is an error (`--form does not apply to story import`); set `form` (and `target-words`, if you want one) in `story.md` after importing.

| Option | Effect |
|--------|--------|
| `--title <name>` | Story title. Required. The project folder and story id are the title in kebab case. |
| `--dir <path>` | Target directory, relative to the current directory. Defaults to the kebab-case title. |
| `--genre <name>`, `--sub-genre <name>`, `--setting-era <name>` | Written to `story.md`. |
| `--theme <name>`, `--themes <a,b>` | Themes for `story.md`. `--theme` is repeatable. |
| `--pov <style>`, `--tense <tense>` | Written to `story.md`. |
| `--synopsis <text>` | Replaces the placeholder synopsis in `story.md`. |
| `--force` | Import into a directory that already exists, replacing its chapters after saving them in snapshot `before-import-<n>`. See below. |

Import uses `--dir`, not `--path`. Passing `--path` is an error:

```text
import uses --dir for the target directory. --path is the project root for other commands.
```

### Re-importing with `--force`

Without `--force`, import refuses a target directory that already exists:

```text
~/stories/the-salt-road already exists. Use --force to import into it: --force saves the project as snapshot before-import-<n>, then deletes every chapters/chapter-NN.md and writes the imported chapters in their place, adds missing starter files, keeps story.md and the other files, and reindexes. story snapshot --restore before-import-<n> puts the old chapters back.
```

With `--force`, import adds any missing starter files and leaves other existing files alone, with one exception: it **deletes every `chapter-NN.md` file in `chapters/`** before writing the imported chapters.

Before it deletes a chapter, import saves the project as a [snapshot](cli-reference.md#snapshot) named `before-import-<n>`, numbered one past the last (`before-import-1`, then `before-import-2`), and prints the command that puts the old chapters back:

```text
Saved the project in snapshot before-import-1 (.snapshots/before-import-1/) before replacing its chapters
Imported 18 chapters (91200 words) into ~/stories/the-salt-road
Undo it: story snapshot --restore before-import-1 --path the-salt-road
```

The restore deletes any markdown file the snapshot does not have, such as a chapter the import added, so run it with `--dry-run` first. In a project that already had `story.md`, a starter file the import adds is not in the snapshot, so the restore deletes it. In a folder without `story.md`, the starter files and `story.md` are written before the snapshot is saved, so the restore keeps them. A folder with no chapter files to replace gets no snapshot. A `chapter-NN.MD` file, or a symlink or folder named like a chapter, is refused before anything changes, since the snapshot could not keep it. If the snapshot cannot be saved, such as when a chapter is not UTF-8 text, import stops before it deletes any chapter, and if anything fails after it is saved, the error names the snapshot and the restore command. `--dry-run` names the snapshot and lists its files. `.snapshots/` gets a `.gitignore` when the snapshot makes it, so git leaves the copies out (see [`story snapshot`](cli-reference.md#snapshot)).

Before it changes anything, import checks that the project's other files parse, as `story reindex` would; if one does not, it names the file and leaves the project as it was. It holds the [project lock](cli-reference.md#where-commands-write) from reading the project's language, count unit, and style sheet to the final reindex, so while another story command is changing the project it refuses with exit code 4 and changes nothing. An existing `story.md` is kept, so a different `--title` or another `story.md` option is not applied, and import says so in a warning. It also prints a note to run `story links`, since scenes, bible entries, and continuity files may name chapters that are gone or changed.

> [!WARNING]
> Chapter frontmatter you filled in (POV, locations, characters, status) is gone from the project with the old chapter files; only the `before-import-<n>` snapshot keeps it. Scene files, bible entries, and `matter/` pages are kept, but scenes may now point at chapters with different content. The `story-maintenance` skill asks you before it runs a forced import.

### Import limits and safety

- Each source file, and a manuscript piped to stdin, can be at most 5 MiB, and a source folder can contain at most 500 importable files.
- No chapter file may come out over 5 MiB, the most any story command reads. A one-chapter manuscript near the limit is refused before anything is written: `Cannot import: chapter-01.md would be <n> bytes, over the 5242880 byte limit story reads. Split the manuscript with chapter headings first`.
- A source that is a symlink is refused. Inside a source folder, a symlink to a document is refused and any other symlink is skipped.
- Import never follows a symlinked target directory.
- A source folder that has a `story.md` is refused as a story project, so a project's bible files are never imported as chapters.

### After importing

An imported project validates, but it has no bible yet. `story validate` warns that each chapter has no machine-readable scene records:

```text
Project is valid: 0 errors, 4 warnings, 0 dismissed
warning: chapters/chapter-01.md has no machine-readable scene records [no-scene-records]
warning: chapters/chapter-02.md has no machine-readable scene records [no-scene-records]
warning: chapters/chapter-03.md has no machine-readable scene records [no-scene-records]
warning: chapters/chapter-04.md has no machine-readable scene records [no-scene-records]
```

Ask your agent to **“Build a bible from my draft.”** The [manuscript-bible skill](skills.md#manuscript-bible) quotes the evidence for each proposed record, distinguishes appearances from mentions and asks you to confirm uncertain identities and events. It preserves the prose. Compare [coverage](cli-reference.md#continuity) before and after with `story continuity .`. A fresh import can pass with no recorded cast or deaths.

A typical next pass:

1. Replace the synopsis placeholder in `story.md` and fill in its frontmatter.
2. Create confirmed characters and locations with `story add`, then fill each chapter's `pov`, `characters`, and `locations`.
3. Add arcs, scenes, and continuity entries as you reverse-outline the draft.
4. Run `story reindex .`, `story wordcount . --write`, and `story check .` after each batch of changes.

## What goes into a manuscript

Export and the book formats assemble the book from the same parts, in this order. The Shunn builds leave out every matter page, the narration script leaves out a front-matter copyright page, and the metadata sheet contains no prose at all.

1. The title from `story.md`.
2. A generated copyright page, when `story.md` sets `copyright` and no matter page is already a copyright page. See [Publishing metadata in story.md](#publishing-metadata-in-storymd).
3. Front matter pages from `matter/` with `placement: front`, by `order`.
4. Chapters from `chapters/`, by their `number` frontmatter (or the number in the file name when `number` is missing).
5. Back matter pages with `placement: back`, by `order`.

Only chapter prose goes in. Scene files, outlines, notes, and the bible do not. The CLI finds a chapter's prose this way:

- If the chapter has a `## Chapter Text` heading, the prose is everything after it.
- Otherwise, if it has a `## Outline` section, the prose is everything after the `---` line directly below the outline's list. A `---` after prose is a scene break, not the divider. With no divider, it is everything after the outline's last list item or heading. A line right under that last list item, with no blank line, continues the item and is outline too.
- Otherwise, the prose is the whole body with a leading `# ` heading removed.

HTML comments (`<!-- ... -->`) in the prose are left out of the word count and of every build format, so they are a safe place for notes to yourself. Close each one: `story validate` warns about a chapter whose `<!--` never closes, because the text after it then shows in builds. A `<!--` or `-->` inside a closed `` ``` `` code fence or an inline code span (`` `<!-- x -->` ``) is literal text: it neither opens nor closes a comment, and the validate warning ignores it.

`story wordcount` uses the same rule, so the manuscript contains exactly the words that were counted. Keep notes and TODOs above `## Chapter Text`, or they end up in the book. The [reconcile loop](../skills/discovery-drafting/references/reconcile-loop.md) puts its post-hoc chapter notes there for this reason.

Each chapter gets the heading `Chapter N: Title`, built from its `number` and `title` frontmatter. A chapter with `numbered: false` (a Prologue, Interlude, or Epilogue) is headed by its title alone and takes no number, so the chapters after it keep the author's numbering: chapter files Prologue, Arrival, Departure build as `Prologue`, `Chapter 1: Arrival`, `Chapter 2: Departure`. An unnumbered chapter needs a title. `story import` sets `numbered: false` for Prologue, Epilogue, Interlude, and Afterword headings and for headings Pandoc marks `{.unnumbered}` or `{-}`.

For a book not in English, set `language` in `story.md`: the headings follow the language's convention (`Kapitel 1: Die Glocke`, `第1章　風`), and `labels` changes them (see [Build labels](#build-labels)). Two chapters with the same `number` stop every export and build:

```text
Duplicate chapter number 3: refusing to build with colliding EPUB ids
```

A project with no chapters cannot be exported or built (`No chapters found to export`).

A chapter `number` that is not a positive integer also stops them:

```text
chapters/chapter-03.md: chapter number must be a positive integer to build
```

> [!IMPORTANT]
> Export, build, and synopsis refuse to run while an entity file, registry, or `story.md` fails to parse (`Cannot export: fix this file first`, `Cannot build: ...`, `Cannot build a synopsis: ...`), but they do not run the other checks. Run `story validate .` before you build a copy to send anyone.

## Front and back matter

Front and back matter are pages outside the chapters: a dedication, an epigraph, a copyright page, acknowledgments, an author's note, an about-the-author page, or an also-by list. Each page is a markdown file in `matter/`, indexed by `matter/_index.md`.

Create one with `story add matter`:

```shell
story add matter "Dedication"
story add matter "Acknowledgments" --placement back
```

```text
Created matter dedication: ~/stories/the-salt-road/matter/dedication.md
Created matter acknowledgments: ~/stories/the-salt-road/matter/acknowledgments.md
```

The new file is a scaffold with a heading and no text:

```markdown
---
title: Dedication
placement: front
order: 1
heading: true
---

# Dedication

```

| Field | Required | Values | Meaning |
|-------|----------|--------|---------|
| `title` | Yes | Text | The page title, used as its heading and in the EPUB table of contents. |
| `placement` | Yes | `front` or `back` | Before or after the chapters. `story add matter` defaults to `front`; `--placement` sets it. |
| `order` | No | Integer, 0 or more | Position within its placement. `story add matter` uses one more than the highest `order` already in that placement; `--order` sets it. Ties sort by file name. |
| `heading` | No | `true` or `false` | Whether the page shows its title as a heading. Defaults to `true`. Set `false` for a dedication or epigraph, with `story add matter "Dedication" --heading=false` or by editing the scaffolded `heading:` line. |
| `permission` | No | `not-needed`, `pending`, `granted`, or `public-domain` | Whether quoted material on the page, such as an epigraph, lyrics, or a poem, is cleared for publication. |
| `rights-holder` | No | Text | Who granted permission for quoted material. |
| `credit` | No | Text | The credit line the rights holder asked for. |

The three permission fields are for your records; no build prints them. `story validate` checks their values and warns when a page's `permission` is still `pending` while `story.md` has `status: complete`, or is `granted` with no `rights-holder`. Put the credit line in the page text yourself. The [`editorial-review`](../skills/editorial-review/SKILL.md) skill walks through clearing permissions.

A page whose `permission` is `pending` is left out of `story export` and of every build that prints matter pages (see the table in [Build a book](#build-a-book)), whatever the story status, with a warning for each:

```text
warning: matter/epigraph.md permission is still pending, so it is left out; pass --include-pending to include it [permission-pending-left-out]
```

A page whose permission cannot be read is left out the same way: one with a key that misspells `permission` (`permissions`, `Permission`), or a value other than `not-needed`, `granted`, or `public-domain` (`Pending`, `[pending]`, a blank). The warning then says `has permissions rather than permission` or `permission is not one of not-needed, granted, or public-domain`. A page with no `permission` at all prints as before.

So no file you send, upload, or publish carries quoted material that is not cleared yet, and the [review copy workflow](automation.md#review-copy-workflow) never puts the page on GitHub Pages. Once the rights holder agrees, set `permission: granted` and `rights-holder`, and the next build includes the page. To see the page in a proof that only you read, such as a print PDF to check the layout, add `--include-pending` to that one command. Do not share that file. `cli-defaults` in `story.md` cannot set `include-pending`, so it never reaches a build that you did not run by hand.

A matter page whose id is `copyright`, or whose title contains the word "Copyright" in any letter case, counts as the book's copyright page. The EPUB marks it as a copyright page wherever it sits. When it is front matter, the print interior places it before the contents and the narration script skips it; a back-matter copyright page stays at the end of the print interior and is narrated.

Matter file names must be kebab-case, because they become EPUB file names. A build stops on a name such as `matter/About_Me.md` with `matter/About_Me.md: matter file names must be kebab-case to build`. A page with text also needs a title, even with `heading: false`, since the title names the page in the EPUB contents. Export and every build stop on a blank one with `matter/dedication.md: a matter page needs a title to build`, and `story validate` reports it as a missing field.

The page text is found with the same rule as chapter prose. For a normal matter page, that is the file body with its leading `# ` heading removed, so the heading in the file is for you and the `heading` field decides what readers see. A page with no text is left out of every export and build, and `story validate` warns about it:

```text
warning: matter/acknowledgments.md has no text and is left out of export and build [empty-matter]
```

A `[TODO` marker in a page's text or `title`, such as the `[TODO: author to supply]` the [`publishing`](../skills/publishing/SKILL.md) skill leaves on the copyright page's ISBN line, prints as written. `story validate` warns about it, and export and every build that includes the page warn again and build anyway:

```text
warning: matter/copyright.md still has 1 [TODO marker, which this build prints: ask the author to supply the text before you publish [matter-todo-markers]
```

A placeholder stands for text only you can supply, such as an ISBN you have not bought yet, so replace it with the real text. A marker inside an HTML comment, a link destination, or a URL is not counted, since no reader sees it. The page generated from the `story.md` `copyright` line warns the same way about a marker inside the `copyright`, `publisher`, or `ai-disclosure` value it prints. To make a release build fail while a placeholder remains, promote `matter-todo-markers` to `level: error` in `story.md` (see [Failing on warnings](automation.md#failing-on-warnings)).

The [`the-last-ember`](../examples/the-last-ember/matter/epigraph.md) example has an epigraph with `heading: false`.

Write matter text yourself. The `story-maintenance` skill will not invent acknowledgments, biographical facts, or copyright details; it asks you for them.

## Publishing metadata in story.md

`story.md` can hold the details that retailers, distributors, and ebook readers need. Every field is optional. The book formats read them, and `story validate` checks their shape. The [Project format reference](project-format.md) lists every `story.md` field; these are the ones builds use:

| Field | Type | Used by |
|-------|------|---------|
| `author` | Text | The author in the EPUB (`dc:creator`), HTML, print, narration, and metadata builds, the credit under the title in the plain DOCX build, and the byline in both Shunn builds. |
| `authors` | List of text | Replaces `author` for co-authored books in every build, including the Shunn byline. `validate` warns when both are set. |
| `editor` | Text, or a list of text | The editor of a collection or anthology. The EPUB names them as creators with the `edt` role; the HTML, print, codex, and Shunn title pages and the plain DOCX title block credit them under the authors as `Edited by` (the `edited-by` label); the print running heads use the editor's name, and the Shunn running heads the editor's surname, when no author is set; the narration script's opening credits speak them as `Edited by Miriam Hale.` (the `narration-edited-by` label); the metadata sheet lists them. Each story's own writer goes in its chapter's `author` field: see [Story authors in collections and anthologies](#story-authors-in-collections-and-anthologies). |
| `language` | BCP 47 tag, such as `en`, `en-GB`, or `fr` | EPUB `dc:language` and the `lang` attribute of every EPUB document; the `lang` attribute of the HTML and print builds; the metadata sheet; the language of all generated text (see [Build labels](#build-labels)). Defaults to `en`. A right-to-left language (such as `he`, `ar`, `fa`, or `ur`, or any tag with an Arabic or Hebrew script subtag) also sets `dir="rtl"` on every EPUB, HTML, and print document and `page-progression-direction="rtl"` on the EPUB spine, and the print interior opens from the right: chapters start on left-hand pages and the running heads swap sides. The language's script also picks the fonts and layout of the HTML, print, EPUB, and DOCX builds, and the DOCX build's Word language for any tag but `en`; see [Typesetting other scripts](#typesetting-other-scripts). |
| `isbn` | ISBN-13 or ISBN-10, hyphens and spaces allowed | The EPUB identifier (`urn:isbn:...`) in place of the story id; the generated copyright page; the metadata sheet. `validate` checks the checksum. Quote it, so a leading zero survives. |
| `publisher` | Text | EPUB `dc:publisher`, the generated copyright page, the metadata sheet. |
| `publication-date` | Date, such as `2026-10-01` | EPUB `dc:date`, the metadata sheet. |
| `description` | Text | EPUB `dc:description`, the metadata sheet. |
| `keywords` | List of text | The metadata sheet. `validate` warns above 7. |
| `subjects` | List of BISAC codes, such as `FIC022000` | EPUB `dc:subject`, the metadata sheet. `validate` rejects anything not shaped like a BISAC code. |
| `copyright` | Text, such as `Copyright © 2026 Ada Writer` | EPUB `dc:rights`, the generated copyright page, the metadata sheet. |
| `cover-alt` | Text | The EPUB cover image's alt text, instead of `Cover of <title>` in the book's language; the metadata sheet. |
| `ai-disclosure` | Text | The generated copyright page and the metadata sheet. |
| `labels` | List of `key: text` entries | Replaces any generated text in builds, such as the chapter headings or `All rights reserved.` See [Build labels](#build-labels). |
| `chapter-label` | Text, such as `Teil` | The word in every generated chapter heading, in place of the language's own (`Chapter` in English): `Teil 1: Die Glocke`. A `{n}` in it places the number, as in `第{n}章`. The same as a `chapter` entry in `labels`, which wins. |
| `chapter-numerals` | `western` (the default) or `native` | The numerals chapter headings print their numbers in. `native` uses the language's own: Han numerals in Japanese and Chinese (`第十二章`), the script's digits in Arabic, Persian, Hindi, Thai, and other languages that have them (`الفصل ١٢`). See [Chapter numerals](#chapter-numerals). |
| `contents-label` | Text, such as `Übersicht` | The table of contents heading, in place of the language's own (`Contents` in English). The same as a `contents` entry in `labels`, which wins. |
| `writing-mode` | `horizontal` (the default) or `vertical` | `vertical` sets a Japanese, Chinese, or Korean book in columns, top to bottom and right to left, in the EPUB, HTML, print, and DOCX builds, with pages that turn right to left. `validate` errors when the `language` is not set vertically; see [Typesetting other scripts](#typesetting-other-scripts). |
| `form` | `flash`, `short-story`, `novelette`, `novella`, `novel`, `serial`, `picture-book`, `chapter-book`, or `poetry-collection` | The metadata sheet, and the Shunn layout: `short-story` and `flash` builds use the short-story layout (see [Shunn](#shunn-standard-manuscript-format)). `story init --form` sets it along with a default `target-words` (none for `serial` and `poetry-collection`), and `validate` warns when `target-words`, or the finished manuscript, falls outside the form's usual range. |

A value that starts with `[TODO`, such as the `[TODO: author to supply]` placeholder the publishing skill leaves, counts as missing: builds leave it out, the metadata sheet leaves its box unticked, and `validate` warns about it.

A value that fails validation does not stop a build: builds never validate the project first. An ISBN with a bad checksum, for example, is dropped, and the EPUB falls back to the story id as its identifier. Run `story validate .` before building a copy to send out.

### Build labels

Every piece of text a build generates for readers is in the book's `language`: chapter headings, the contents heading, the generated copyright page, the name screen readers announce for a scene break, the footnotes heading, the EPUB cover alt text, landmark, and accessibility summary, the HTML review copy's title, note, and link names, the Shunn title block, the narration script's spoken credits, the Fountain title page, the post build's author's note label, and the codex site's page names, headings, table columns, and notes. The language packs translate these labels for Arabic (`ar`), Chinese (`zh`, Mandarin `cmn`, and the other Chinese languages in Simplified characters; `zh-Hant`, `zh-TW`, `zh-HK`, `zh-MO`, Cantonese `yue` or `zh-yue`, and Classical Chinese `lzh` get Traditional, and a script subtag wins, then a region, so `yue-Hans` and `yue-CN` are Simplified and `cmn-Hant` and `cmn-TW` Traditional, as their typesetting is), Dutch (`nl`), French (`fr`), German (`de`), Hebrew (`he`), Hindi (`hi`), Italian (`it`), Japanese (`ja`), Korean (`ko`), Persian (`fa`), Polish (`pl`), Portuguese (`pt`, in Brazilian Portuguese; `pt-PT` changes the few labels that differ, such as `Direitos de autor` and `ligação`), Russian (`ru`), Spanish (`es`), Swedish (`sv`), Turkish (`tr`), and Ukrainian (`uk`). Any other language gets the English labels.

Spanish credits use `e` before names such as Inés and Hilda, and keep `y` before Hierro. The choice follows the spelling. For unusual pronunciations, set the `and` label explicitly in `story.md`. An explicit `{a} y {b}` always uses `y`. French editor, contributor and screenplay source credits put names after a colon, as in `Direction : Émile Roux` and `Contributions : Alice Petit`.

Each pack follows its language's conventions. Chapter headings read `Kapitel 1: Die Glocke`, `Chapitre 1 : La Cloche` (a no-break space before the colon), `Глава 1. Колокол`, or `第1章　風` (an ideographic space). Numbers keep Latin digits in every language unless `chapter-numerals: native` asks for the language's own in chapter headings (see [Chapter numerals](#chapter-numerals)), with the language's separators in the Shunn word count (`Environ 87 000 mots` in French). Where a name would need a grammatical case or a suffix to agree with the words around it, as in Polish, Russian, Ukrainian, Turkish, and Korean, the labels set it after a colon or on its own instead. Where a word about one person, such as a character, an author, an editor, a narrator, or the reader, would take that person's gender, as in Arabic, Hebrew, and Hindi, the labels use a noun for the action, the passive, or the name alone (`تحرير`, `בעריכת`, `संपादन`), and Hebrew asks the reader in the plural, its usual neutral form. Words about a group, such as the listeners a narration addresses (`استمعتم`, `האזנתם`), keep the plural's usual masculine form. Have a native reader check the labels before you publish.

To change any label, list it under `labels` in `story.md`, one `key: text` entry per line. `{name}` places a value, and a label you leave out keeps the pack's text:

```yaml
language: de
labels:
  - chapter: Teil {n}
  - chapter-heading: "{chapter} – {title}"
  - all-rights-reserved: Alle Rechte bei der Autorin.
```

| Key | English | Used in |
|-----|---------|---------|
| `chapter` | `Chapter {n}` | Every numbered chapter heading. Without `{n}`, the number follows the label. |
| `chapter-heading` | `{chapter}: {title}` | A chapter heading with its title. A title that only repeats `{chapter}` is left out. |
| `contents` | `Contents` | The table of contents heading in the EPUB, HTML review copy, and print interior. |
| `and` | `{a} and {b}` | Bylines and credits with more than one author: three names read `A and B and C`. |
| `copyright` | `Copyright` | The generated copyright page's name in tables of contents. |
| `all-rights-reserved` | `All rights reserved.` | The generated copyright page. |
| `published-by` | `Published by {publisher}` | The generated copyright page. |
| `scene-break` | `Scene break` | What screen readers announce for a scene break in the HTML and print builds. |
| `footnotes` | `Notes` | The heading over a chapter's footnotes in the HTML, print, and Shunn builds (see [Footnotes](#footnotes)). |
| `author-note` | `Author's note` | The label over a chapter's `author-note` in the [post build](#serial-episodes-post). |
| `cover-alt` | `Cover of {title}` | The EPUB cover's alt text when `cover-alt` is not set. |
| `start-of-content` | `Start of Content` | The EPUB landmark that points at the first chapter. |
| `accessibility-summary` | `Text-only book with a navigable table of contents, …` | The EPUB accessibility summary. |
| `accessibility-summary-cover` | `Text book with a described cover image, …` | The same, for a book with a cover. |
| `accessibility-summary-images` | `Text book with described images, …` | For a book whose [images](#images) in the prose all have alt text. |
| `accessibility-summary-unlabeled-images` | `Text book with images, …` | For a book with at least one image in the prose without alt text. |
| `review-title` | `{title}: review copy` | The HTML review copy's page title. |
| `review-intro`, `review-intro-build` | `Review copy.`, `Review copy, build {build}.` | The first sentence of the review copy's note, without and with `--stamp`. |
| `review-labels` | `Every paragraph has a label such as {label} (chapter 3, paragraph 12).` | The review copy's note. |
| `review-quote`, `review-quote-build` | `Quote the label with each note, …` | The review copy's note, without and with `--stamp`. |
| `review-note-link` | `The Note link beside each label opens a note with these filled in.` | The review copy's note, with `--note-url`. |
| `note`, `note-title` | `Note`, `Write a note on {label}` | The note link beside each paragraph label, and its tooltip. |
| `anchor-title` | `Link to {label}` | A paragraph label's tooltip. |
| `by` | `by` | The line before the author in the Shunn title block. Empty leaves the line out. |
| `byline` | `by {names}` | A story's own author under its heading, from chapter `author`. |
| `edited-by` | `Edited by {names}` | The editor's credit from story.md `editor` on the HTML, print, codex, and Shunn title pages and under the plain DOCX build's title. |
| `approximate-words` | `Approximately {words} words` | The Shunn title block. |
| `approximate-characters` | `Approximately {characters} characters` | The Shunn title block of a book [counted in characters](project-format.md#counting-in-characters). |
| `narration-opening`, `narration-opening-anonymous` | `{title}. Written by {authors}. Narrated by {narrator}.` | The narration script's opening credits, with and without an author. |
| `narration-closing`, `narration-closing-anonymous` | `The end. You have been listening to {title}, …` | The narration script's closing credits, with and without an author. |
| `narration-byline` | `Written by {names}.` | A story's spoken credit after its heading in the narration script, from chapter `author`. |
| `narration-edited-by` | `Edited by {names}.` | The narration script's opening credits: the editors from story.md `editor`. |
| `narration-contributors` | `With contributions by {names}.` | The narration script's opening credits: the story authors that the book's authors and editors leave out. |
| `screenplay-credit` | `Written by` | The Fountain `Credit`. |
| `screenplay-source`, `screenplay-source-anonymous` | `Based on the {form} by {authors}` | The Fountain `Source`, with and without an author. `{form}` is the English noun for `form` (`novel`, `short story`), so other languages leave it out. |
| `codex-story-bible`, `codex-timeline`, `codex-threads`, `codex-progress` | `Story bible`, `Timeline`, `Threads and clues`, `Progress` | The [codex](#story-bible-site-codex) pages' names in the header and their headings. `codex-story-bible` also names the header's navigation for screen readers. |
| `codex-index-title` | `{title}: story bible` | The codex index page's title. |
| `codex-characters`, `codex-locations`, `codex-factions`, `codex-artifacts`, `codex-systems`, `codex-arcs` | `Characters`, `Locations`, … | Each kind of entity in the codex header, index, and counts, and as a field or column naming more than one. |
| `codex-character`, `codex-location`, `codex-faction`, `codex-artifact`, `codex-system`, `codex-arc` | `Character`, `Location`, … | An entity page's kind, the kind beside each backlink, and the field or column naming one. |
| `codex-chapters`, `codex-scenes`, `codex-questions`, `codex-promises`, `codex-clues` | `Chapters`, `Scenes`, … | The codex index counts, and the headings and columns that list them. |
| `codex-note-spoilers`, `codex-note-safe` | `Story bible with spoilers: …`, `Spoiler-safe story bible: …` | The note on the codex index page, with and without `--spoilers`. `{flag}` places `--spoilers`. |
| `codex-no-entities`, `codex-no-dates`, `codex-none` | `No characters, places, or other entities yet.`, … | What a codex page says when it has nothing to list. `{field}` places `date`. |
| `codex-relationships`, `codex-appears-in`, `codex-advanced-in`, `codex-linked-from`, `codex-changes`, `codex-knows`, `codex-notes` | `Relationships`, `Appears in`, … | The headings of a codex entity page. `codex-notes` also heads the timeline's notes column. |
| `codex-change`, `codex-known-from-start`, `codex-learned-in` | `From {chapter}: {field} becomes {value}`, … | A progression and a piece of knowledge on a spoiler codex's character page. |
| `codex-role`, `codex-aliases`, `codex-status`, `codex-dies-in`, `codex-revived-in`, `codex-type`, `codex-region`, `codex-setting`, `codex-notable-characters`, `codex-routes`, `codex-members`, `codex-owner`, `codex-themes`, `codex-pronunciation` | `Role`, `Aliases`, … | The fields on a codex entity page. `codex-status` also heads the status columns. |
| `codex-hours` | `{hours} h` | A route's travel time on a codex location page. |
| `codex-date`, `codex-time`, `codex-scene`, `codex-chapter`, `codex-pov`, `codex-words`, `codex-share`, `codex-first`, `codex-last`, `codex-longest-gap`, `codex-death`, `codex-target` | `Date`, `Time`, … | Codex table columns. |
| `codex-undated`, `codex-point-of-view`, `codex-presence`, `codex-plot-grid`, `codex-session-log` | `Undated`, `Point of view`, … | Codex timeline and progress page headings. |
| `codex-timeline-note`, `codex-threads-note`, `codex-clues-note`, `codex-grid-note` | `Story events in story-time order, as {command} lists them.`, … | The notes on the codex timeline, threads, and progress pages. `{command}` places the command, and `{flag}` places `--spoilers`; P, R, and x stay as the grids print them. |
| `codex-clue-totals-one`, `codex-clue-totals` | `{planted} of {total} planted, {revealed} revealed, {herrings} red herring.` | The clue totals on a spoiler codex, with one red herring and with any other number. |
| `codex-told-late`, `codex-flashback`, `codex-unspecified`, `codex-dies-in-chapter`, `codex-red-herring`, `codex-significance-delayed`, `codex-unknown` | `told out of order`, `flashback to {date}`, … | The notes beside codex rows. |
| `codex-question`, `codex-raised-in`, `codex-resolved-in`, `codex-promise`, `codex-planted-in`, `codex-paid-off-in`, `codex-clue` | `Question`, `Raised in`, … | The codex threads page's columns. |
| `codex-total-words`, `codex-total-characters`, `codex-target-words`, `codex-target-characters`, `codex-done`, `codex-remaining`, `codex-deadline`, `codex-character-count` | `Total words`, … | The codex progress page. `codex-character-count` is a count of written characters, on the progress page and the timeline's point-of-view table, for a book [counted in characters](project-format.md#counting-in-characters). |
| `codex-beat`, `codex-hook`, `codex-outcomes` | `Beat`, `Hook`, `Outcomes` | The plot grid's extra rows in a spoiler codex. The beat row appears once any chapter has a `beat`, and then the grid is shown even in a book with no arcs. |

`chapter-label` and `contents-label` still work and set `chapter` and `contents`; a `labels` entry wins over them. Quote a value that starts with `{` or contains `: `. A blank entry is ignored, so no title, heading, or landmark comes out empty, except `by`, where blank leaves the Shunn `by` line out; a `[TODO` placeholder is ignored like any other. An `and` label without both `{a}` and `{b}` would drop an author, so names are then joined with commas. Only the first `{a}` and the first `{b}` are filled, and a repeat is left out, so a label that repeats one cannot multiply the names. `story validate` reports `labels` that is not a list of `key: text` entries, or an entry whose value is not text, as an error; an entry that names no label as an `unknown-label` warning; a blank entry (other than `by`) as a `blank-label` warning; and a `[TODO` entry as a `todo-placeholder` warning. Builds ignore all three.

#### Chapter numerals

Chapter headings print their numbers in Western digits (`第1章`, `الفصل 3`) unless `story.md` sets `chapter-numerals: native`, which prints them in the language's own numerals:

```yaml
language: ja
writing-mode: vertical
chapter-numerals: native
```

| Language | `native` prints | Chapters 1, 12, 21, 101 |
|----------|-----------------|-------------------------|
| Japanese (`ja`) | Han numerals, Japanese style: no `一` before `十`, `百`, or `千`, and no zero | `第一章`, `第十二章`, `第二十一章`, `第百一章` |
| Simplified Chinese (`zh`, `zh-CN`, `cmn`) | Han numerals, Chinese style: `一` before every `百` and `千`, and before `十` except at the start; `零` for skipped places | `第一章`, `第十二章`, `第二十一章`, `第一百零一章` |
| Traditional Chinese (`zh-Hant`, `zh-TW`, `yue`) | The same, with `萬` for ten thousand | `第一章`, `第十二章`, `第二十一章`, `第一百零一章` |
| Arabic (`ar`), Sorani Kurdish (`ckb`), Arabic-script Kurmanji (`ku-Arab`, `ku-IQ`, `ku-IR`, `ku-LB`), Sindhi (`sd`) | Arabic-Indic digits | `١`, `١٢`, `٢١`, `١٠١` |
| Persian (`fa`) and Dari (`prs`), Urdu (`ur`), Pashto (`ps`), Kashmiri (`ks`), Punjabi in Shahmukhi (`pa-Arab`), Azerbaijani and Uzbek in Arabic script (`az-IR`, `az-Arab`, `uz-AF`, `uz-Arab`) | Extended Arabic-Indic digits | `۱`, `۱۲`, `۲۱`, `۱۰۱` |
| Hindi (`hi`), Marathi (`mr`), Nepali (`ne`), and other Devanagari languages | Devanagari digits | `१`, `१२`, `२१`, `१०१` |
| Thai (`th`) | Thai digits | `๑`, `๑๒`, `๒๑`, `๑๐๑` |

Bengali (and Manipuri, `mni`), Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam, Lao, Tibetan, Myanmar, Khmer, traditional Mongolian (`mn-Mong`), Meitei Mayek (`mni-Mtei`), and N'Ko (`nqo`) books get their script's digits the same way, by the script the language is written in (see [Typesetting other scripts](#typesetting-other-scripts)). The `chapter` label places the number as before (`第{n}章`, `الفصل {n}`, or a `labels` entry of your own), so `native` changes only the number. Every heading that prints a chapter number uses it: the chapter's heading and its contents entry in the EPUB, HTML review copy, and print interior, and the markdown, Shunn, DOCX, narration, and Fountain builds. File names, EPUB ids, anchors, and paragraph labels such as `ch03-p12` keep Western digits, so links and review notes still match. The builds write the numerals out themselves rather than asking the system's locale data, so every machine builds the same bytes.

A title that only repeats the number, in either form (`第3章` or `第三章`), is left out, as for `chapter-heading`. Korean, Hebrew, and the Latin, Cyrillic, and other scripts without numerals of their own print Western digits; for them `story validate` reports `unsupported-chapter-numerals` and builds ignore the field:

```text
error: story.md chapter-numerals native needs a language with its own numerals, such as ja, zh, ar, fa, hi, or th; en prints 0-9, so builds ignore it [unsupported-chapter-numerals]
```

Text for the author, not the reader, stays in English: the retailer metadata sheet, the narration script's headings, runtime line, `[pause]` and `[narrator]` markers, the Fountain notes and synopses, Fountain's `INT.` and `EXT.` scene headings (which are Fountain syntax), the paragraph labels such as `ch03-p12`, and the chapter files `story add chapter` writes.

### The generated copyright page

When `story.md` sets `copyright` and no matter page is a copyright page, `story export` and the markdown, EPUB, DOCX, HTML, and print builds add one as the first front matter page, without a heading. The Shunn builds and the narration script leave it out. On a copy of *The Last Ember* with these fields added:

```yaml
author: Ada Writer
language: en-GB
isbn: "978-0-306-40615-7"
publisher: Ember Press
copyright: "Copyright © 2026 Ada Writer"
```

`story export` starts:

```markdown
# The Last Ember

<!-- Generated by story export. -->

Copyright © 2026 Ada Writer

All rights reserved.

Published by Ember Press

ISBN 9780306406157

> An ember given is a fire kept. An ember taken is a debt the mountain remembers.
```

The page holds the `copyright` line, `All rights reserved.`, then `Published by` the `publisher`, the `isbn`, and the `ai-disclosure` text when each is set, in the book's language (`Alle Rechte vorbehalten.` and `Erschienen bei` for `de`; see [Build labels](#build-labels)). The ISBN is printed as bare digits. For different wording, such as a Creative Commons licence or a disclaimer, write your own page with `story add matter "Copyright" --order 0 --heading=false`; the generated page is then left out. The [`publishing`](../skills/publishing/SKILL.md) skill has a template for it.

## Export a markdown manuscript

`story export` writes the whole book as one markdown file. With a dedication (`heading: false`) and acknowledgments (`heading: true`) filled in on the imported project from earlier:

```shell
story export . --out dist/manuscript.md
```

```text
Exported 4 chapters to ~/stories/the-salt-road/dist/manuscript.md
```

```markdown
# The Salt Road

<!-- Generated by story export. -->

For everyone who crossed the salt.

# Chapter 1: Opening

The caravan left before the bells.

# Chapter 2: The Well

Ione Marsh counted the water skins twice. Ione Marsh did not trust the guide, and the guide knew it.
When the wind turned, Ione Marsh walked to the edge of the camp and asked Tobin for the map.
Tobin laughed, but Tobin handed it over, and Tobin said nothing about the torn corner.

# Chapter 3: The Dunes

The dunes moved at night. Ione Marsh heard them shifting under the tent floor.

# Chapter 4: The Oasis

At the oasis, Tobin finally told her the truth.

# Acknowledgments

Thanks to the *first readers*.
```

The prose is copied as written, markdown included, with LF line endings even when the chapters were checked out with CRLF. Every heading is level 1, so the file converts cleanly with tools such as Pandoc.

| Option | Effect |
|--------|--------|
| `[path]` or `--path <path>` | Project root. Defaults to the current directory. |
| `--out <file>` | Output file. Defaults to `dist/manuscript.md`. See [Output paths](#output-paths-and-what-is-disposable). |
| `--include-pending` | Keep the matter pages whose `permission` is `pending` or cannot be read. See [Front and back matter](#front-and-back-matter). |

With `--out manuscript.md`, the manuscript lands in the project root, and `story validate` then warns about it:

```text
warning: manuscript.md is not part of the story project model and is ignored [stray-file]
```

The warning is harmless, and the default `dist/` path avoids it. `story build` with the default `markdown` format produces the same file in `dist/`, with the comment `Generated by story build.` instead.

## Build a book

`story build` writes one file into `dist/`. Pick the format with `--format`:

| `--format` | Output | Default file | Includes matter |
|------------|--------|--------------|-----------------|
| `markdown` (default) or `md` | Markdown manuscript, as `story export` | `dist/<story-id>.md` (`dist/manuscript.book.md` when the story id is `manuscript`, so it does not replace `story export`'s `dist/manuscript.md`) | Yes |
| `epub` | EPUB 3 ebook | `dist/<story-id>.epub` | Yes |
| `docx` | Word document | `dist/<story-id>.docx` | Yes |
| `docx` with `--shunn` | Word document in Shunn manuscript format | `dist/<story-id>.shunn.docx` | No |
| `shunn` | Plain-text Shunn manuscript | `dist/<story-id>.shunn.md` | No |
| `html` | Single-file review copy with a label on every paragraph | `dist/<story-id>.html` | Yes |
| `print` | Print interior as HTML with CSS paged media, to render to PDF | `dist/<story-id>.print.html` | Yes |
| `print` with `--pdf` | Print interior rendered to PDF by an installed engine | `dist/<story-id>.pdf` | Yes |
| `shunn` with `--pdf` | Shunn manuscript rendered to PDF by an installed engine | `dist/<story-id>.shunn.pdf` | No |
| `narration` | Audiobook narration script with a pronunciation guide and runtimes | `dist/<story-id>.narration.md` | Yes, except the copyright page |
| `metadata` | Retailer metadata sheet with a readiness checklist | `dist/<story-id>.metadata.md` | No prose at all |
| `fountain` | Screenplay scene skeleton in Fountain, from the scene records | `dist/<story-id>.fountain` | No prose at all |
| `twee` | Twine story in Twee 3: one passage per chapter, linked by chapter `choices` | `dist/<story-id>.twee` | No |
| `ink` | ink story for inkle's Inky and inklecate: one knot per chapter, with chapter `choices` as choices | `dist/<story-id>.ink` | No |
| `ics` | iCalendar file of the writing schedule: the deadline, serial release dates, and daily target, to import into a calendar app or subscribe to | `dist/<story-id>.ics` | No prose at all |
| `codex` | Story bible as a static site of linked HTML pages: characters, places, factions, artifacts, systems, arcs, timeline, threads, and progress | `dist/codex/` (a folder) | No prose at all |
| `post` | Each chapter as a serial episode to paste into a serial site or newsletter: an HTML fragment and a plain-text file, with the chapter's `author-note` after it | `dist/posts/` (a folder) | No |

The story id is the kebab-case title from `story.md` (see [Identifiers and filenames](project-format.md#identifiers-and-filenames) for titles without ASCII letters or digits). Build every format of the example *The Last Ember* like this:

<!-- replay: the-last-ember -->
```shell
story build .
story build . --format epub
story build . --format docx
story build . --format shunn
story build . --format html
story build . --format print
story build . --format narration
story build . --format metadata
story build . --format fountain
```

```text
Built 1 chapters as markdown to ~/stories/the-last-ember/dist/the-last-ember.md
Built 1 chapters as epub to ~/stories/the-last-ember/dist/the-last-ember.epub
Built 1 chapters as docx to ~/stories/the-last-ember/dist/the-last-ember.docx
Built 1 chapters as shunn to ~/stories/the-last-ember/dist/the-last-ember.shunn.md
Built 1 chapters as html to ~/stories/the-last-ember/dist/the-last-ember.html
Built 1 chapters as print to ~/stories/the-last-ember/dist/the-last-ember.print.html
Built 1 chapters as narration to ~/stories/the-last-ember/dist/the-last-ember.narration.md
Built 1 chapters as metadata to ~/stories/the-last-ember/dist/the-last-ember.metadata.md
Built 1 chapters as fountain to ~/stories/the-last-ember/dist/the-last-ember.fountain
warning: No setting (interior, exterior, or both) for whispering-vale: their scene headings are forced without INT. or EXT. [scene-no-setting]
```

For chapters numbered 1 to 3 in frontmatter, use `story build . --format docx --to 3`. For a sample of up to 10,000 words, use `story build . --format shunn --pdf --max-words 10000`. Combine the options to apply a word limit within a range.

An unnumbered prologue with `number: 1` counts toward that range. DOCX samples include the closing line `[End of manuscript sample]`, also in Shunn format. A sample keeps the printed chapter numbers and the format's usual front and back matter. Check those pages before you send it. The limit counts chapter prose only. Samples keep the notes referenced in that prose, including those on an opening heading. A sample keeps trailing wordless spreads if the build includes their images. Shunn builds omit images. A Shunn title page still reports the length of the full manuscript. If the first prose paragraph exceeds the limit, the command stops even if pictures come first. A selection with only pictures can build if the format includes them. The default filename adds `.sample` before the format suffix, for example `dist/my-book.sample.docx`. An explicit `--out` still takes precedence.

The confirmation counts chapters, even for the metadata sheet and the screenplay skeleton. A `codex` build counts its pages instead, an `ics` build its calendar events, and a `post` build its episodes.

| Option | Effect |
|--------|--------|
| `[path]` or `--path <path>` | Project root. Defaults to the current directory. |
| `--format <name>` | `markdown` (or `md`), `epub`, `docx`, `shunn`, `html`, `print`, `narration`, `metadata`, `fountain`, `twee`, `ink`, `ics`, `codex`, or `post`. Case-insensitive. Defaults to `markdown`. |
| `--shunn` | With `--format docx`, apply Shunn formatting. An error with every other format. |
| `--trim <size>` | With `--format print`, the trim size: `5x8`, `5.25x8`, `5.5x8.5`, `6x9`, or `a5`. Case-insensitive. Defaults to `5.5x8.5`. An error with every other format. |
| `--paper <letter\|a4>` | With `--format shunn --pdf` or `--format docx --shunn`, the manuscript's paper: `letter` (US Letter) or `a4`. Case-insensitive. Defaults to `letter`. An error with every other build, including the Shunn markdown file, which has no pages. See [Paper size](#paper-size). |
| `--pdf` | With `--format print` or `--format shunn`, render to PDF with an installed engine. An error with every other format. See [PDF output](#pdf-output). |
| `--pdf-engine <name\|path>` | With `--pdf`, the engine to use: `prince`, `weasyprint`, `pagedjs-cli`, `chrome`, or the path to one. |
| `--spoilers` | With `--format codex`, include the synopsis, notes, statuses, deaths, knowledge, clues, and resolutions. An error with every other format. |
| `--include-pending` | With a build that includes matter, keep the pages whose `permission` is `pending` or cannot be read, which are otherwise left out. An error with every other build. See [Front and back matter](#front-and-back-matter). |
| `--chapter <chapter>` | Build one chapter by id or number with `post`, `markdown`, `docx`, `epub`, `print` or `shunn`. Use the frontmatter `number`, which can differ from the printed number after an unnumbered prologue. Combining `--chapter` with a range or selecting an unknown chapter gives an error. |
| `--from <chapter>`, `--to <chapter>` | Build an inclusive range in the same formats. Use ids or chapter numbers. Omit either end to include the first or last chapter. A reversed range gives an error. |
| `--max-words <n>` | Limit a manuscript sample to complete paragraphs within a positive word count. Unavailable for `post`. |
| `--out <file>` | Output file instead of the default in `dist/`; for `codex` and `post`, a folder. |

Any other format is an error:

```text
Unsupported build format: pdf. Supported formats: markdown, epub, docx, shunn, html, print, narration, metadata, fountain, twee, ink, ics, codex, post
```

For a book PDF, build the [print interior](#print-interior) with `--pdf`. For a manuscript PDF, build the [Shunn manuscript](#shunn-standard-manuscript-format) with `--pdf`. Both need a paged-media engine installed; see [PDF output](#pdf-output).

### Story authors in collections and anthologies

In a collection or anthology, each chapter is one story, and a story by another writer names them in its chapter's `author` field: one name, or a list for a story written together. The book's own credit goes in `story.md`: `author` for a collection by one writer, and `editor` for an anthology's editor.

```yaml
# story.md
editor: Miriam Hale
labels:
  - chapter-heading: "{title}"

# chapters/chapter-03.md
title: The Lantern Room
author:
  - Tomas Reyes
  - Ada Writer
```

Every build prints the story's author under its heading, as `by Tomas Reyes and Ada Writer` (the `byline` label, in the book's language): an italic line in the EPUB and the markdown build, a centred italic `Byline` paragraph in the DOCX build, a line under the heading in the HTML review copy, the print interior, and the Shunn builds, and a note beside the story in the codex progress table. The narration script speaks it after the story's heading instead, as `Written by Tomas Reyes and Ada Writer.`, and names the story authors in its opening credits, except in a book whose stories all name the book's own authors and no one else: its opening credit already names them, so the script speaks no story credits (see [Narration script](#narration-script)). The byline is not prose, so `story wordcount`, the Shunn length, and every other count leave it out. A chapter without `author` prints no byline, and `story split` copies a story's `author` to both halves. `story import --bylines` sets `author` from each story's by-line or frontmatter (see [Importing a folder of chapter files](#importing-a-folder-of-chapter-files)). A `[TODO` placeholder in `author` is left out of builds, and `story validate` warns about it. The Shunn short-story layout (`form: short-story` or `flash`) runs the chapters together as one story, so it prints no chapter bylines.

The EPUB package lists the book's authors and editors as `dc:creator` and each story author not already credited as a `dc:contributor`, in reading order. Once a book has an editor or a story author, every name carries its [MARC relator](https://id.loc.gov/vocabulary/relators.html) role (`aut` or `edt`, or both for an editor who also wrote a story) through a `refines` entry, so a reading system can tell the editor from the writers. A book by its authors alone keeps plain `dc:creator` entries. [`salt-and-lantern`](../examples/salt-and-lantern/) is an anthology set up this way.

### EPUB

The EPUB build is an EPUB 3 package with one XHTML document per matter page and per chapter, and a navigation document that lists them in reading order under a contents heading in the book's language (`Contents` in English; see [Build labels](#build-labels)). It reads the [publishing metadata](#publishing-metadata-in-storymd) in `story.md`, and one more field:

| Field | Effect |
|-------|--------|
| `cover` | Path to a cover image inside the project, such as `art/cover.jpg`. The image is embedded as the EPUB cover and shown on a cover page before the front matter. Its alt text is `cover-alt`, or `Cover of <title>` when that is not set. |

```yaml
author: Ada Writer
cover: art/cover.png
```

The cover must be a `.gif`, `.jpeg`, `.jpg`, `.png`, or `.webp` file inside the project, no larger than 50 MiB, and not a symlink, and its path must not hold a control character (C0, DEL, C1, or a bidirectional mark or control). Its first bytes must be the signature of the image its extension names, since the EPUB declares the image type from the extension. `story validate` checks the path and the file, and an EPUB build stops if either is wrong:

```text
story.md cover art/cover.png does not exist
story.md cover art/cover.png holds a JPEG image, not a PNG one: rename it to end in .jpeg or .jpg
story.md cover art/cover.png does not hold a PNG image: its first bytes are not the PNG signature
```

Other formats do not read the image, so a DOCX build succeeds even with a broken cover path. With the cover and author set, *The Last Ember* builds to these entries:

```text
mimetype
META-INF/container.xml
OEBPS/content.opf
OEBPS/nav.xhtml
OEBPS/images/cover.png
OEBPS/cover.xhtml
OEBPS/front-epigraph.xhtml
OEBPS/chapter-01.xhtml
```

Chapter documents are named `chapter-NN.xhtml`, and matter documents `front-<id>.xhtml` or `back-<id>.xhtml`; a [generated copyright page](#the-generated-copyright-page) is `front-copyright.xhtml`. A `.jpeg` cover is stored as `images/cover.jpg`. Each image the prose places is stored once as `images/figure-N` with its extension, numbered in reading order (see [Images](#images)).

The package metadata comes from `story.md`:

- The identifier is `urn:isbn:<digits>` when `isbn` is set and valid, and the story id otherwise.
- Each name in `authors` (or the single `author`) becomes its own `dc:creator`.
- `language` sets `dc:language` and the `lang` of every document. It defaults to `en`.
- `publisher`, `publication-date`, `description`, each `subjects` code, and `copyright` become `dc:publisher`, `dc:date`, `dc:description`, `dc:subject`, and `dc:rights`. Fields that are not set are left out.

The look of the text is left to the reading system unless `story.md` has a [build style](#build-styles), which adds `style.css` and, with `css`, the writer's own `extra.css`.

Each document is tagged for reading systems: chapters as `bodymatter chapter`, matter pages as `frontmatter` or `backmatter`, a copyright page as `copyright-page`, and the cover page as `cover`. A hidden landmarks list points at the first chapter, so readers open at the story. The package also carries EPUB Accessibility discovery metadata: a textual access mode (plus a visual one when there is a cover or an image in the prose), a table of contents, a single reading order, structural navigation, no hazards, and, when there is a cover or an image, alternative text. The summary says the book has a described cover image, or described images when the prose places any.

The copy of *The Last Ember* with the fields from [The generated copyright page](#the-generated-copyright-page) and no cover produces this metadata (abridged):

```xml
<dc:identifier id="book-id">urn:isbn:9780306406157</dc:identifier>
<dc:title>The Last Ember</dc:title>
<dc:creator>Ada Writer</dc:creator>
<dc:language>en-GB</dc:language>
<dc:publisher>Ember Press</dc:publisher>
<dc:rights>Copyright © 2026 Ada Writer</dc:rights>
<meta property="dcterms:modified">2000-01-01T00:00:00Z</meta>
<meta property="schema:accessMode">textual</meta>
<meta property="schema:accessibilityFeature">tableOfContents</meta>
```

### DOCX

The DOCX build is a Word document with:

- the book title in a centred `Title` style,
- the book's credits under the title in a centred 14 pt `Credit` style,
- each chapter, and each matter page with `heading: true`, under a `Heading 1` style,
- one Word paragraph per prose paragraph, with bold and italic carried over, in a `Normal` style of 12 pt Times New Roman at 1.5 line spacing with a half-inch first-line indent,
- scene breaks centred in a `Scene Break` style.

The credits match the HTML and print title pages: a line with the `author` or `authors` names, joined with the `and` label, then a line with the `editor` names as `Edited by` (the `edited-by` label), in the book's language. A line is left out when its field is not set. A story's own `author` stays in the `Byline` paragraph under its heading; see [Story authors in collections and anthologies](#story-authors-in-collections-and-anthologies).

The title and its credits open the first page, and the text after them follows on the same page. For a title page of its own, page layout, headers, and other fonts, open the file in a word processor and add a page break or change the styles.

For a `language` other than `en`, the document declares it, so Word spell-checks and lays out the text in that language, and picks East Asian or complex-script fonts for the book's script. A right-to-left book has every paragraph and run marked right to left. See [Typesetting other scripts](#typesetting-other-scripts).

#### The editor's round trip

A round with an editor in Word goes out as a build and comes back in four steps:

1. **Send.** Tag the commit (or save a [snapshot](cli-reference.md#snapshot)) so you know which version the editor got, then build the file: `story build . --format docx`, or `--format docx --shunn` for manuscript format.
2. **Read.** When the file comes back, [`story notes`](cli-reference.md#notes) lists each comment, reply, and tracked change on the paragraph's current review-copy label, such as `ch03-p12`. It still finds the paragraph after you edit the chapter, and it only reads the file.
3. **Decide.** Accept or reject each tracked change in Word, and save the file.
4. **Apply.** Use a full manuscript for an editorial round. Never apply a sample. Omitted paragraphs can look like cuts. The CLI refuses a DOCX with the `StorySkillsSample` property or the closing line `[End of manuscript sample]`. A conversion or edit can remove both markers.

    [`story apply`](cli-reference.md#apply) writes the document's text back into the chapters' prose, paragraph by paragraph. Pass the version sent with `--ref` or `--snapshot`, so an edit you made after sending is kept and a clash is reported, and run it with `--dry-run` first to see what it would change.

```shell
git tag sent-to-editor-1
story build . --format docx
story notes ~/Downloads/the-gull-rock-light-jane.docx
story apply ~/Downloads/the-gull-rock-light-jane.docx --ref sent-to-editor-1 --dry-run
story apply ~/Downloads/the-gull-rock-light-jane.docx --ref sent-to-editor-1
story reindex .
story wordcount . --write
story check .
```

`apply` changes only the paragraphs the editor changed, added, cut, or moved, and leaves every other byte of the chapter files as it was: frontmatter, headings, the outline, comments, and the markdown of each unchanged paragraph. It writes no heading, matter page, or scene file, and it never rewrites a paragraph whose markdown holds a link, code, or a comment. It can move one whole within its chapter, and one with a comment but no link or code to another chapter. Edits that go together, such as the cut and the addition of a rewritten paragraph or the two halves of a join, are written together or not at all; every other edit is written or refused on its own, so one paragraph it cannot write holds back only itself. It lists what it does not write for you to make by hand. Without `--ref` or `--snapshot`, every paragraph you edited after sending goes back to the document's text, so name the version sent whenever you can. The report gives the file's SHA-256: check that the real run's matches the dry run's. It saves the project as snapshot `before-apply-<n>` before it writes, so `story snapshot --restore before-apply-1` puts it back. Do not use `story import --force` for a returned file: it replaces the chapter files whole and loses their frontmatter.

### Shunn standard manuscript format

Shunn manuscript format is the plain layout that many agents, publishers, and short-fiction markets ask for. There are two Shunn builds:

```shell
story build . --format docx --shunn   # Word document in a .shunn.docx file
story build . --format shunn          # plain text in a .shunn.md file
story build . --format shunn --pdf    # PDF, with an installed engine
```

All three read these `story.md` fields for the title page:

| Field | Type | Used for |
|-------|------|----------|
| `author` or `authors` | Text, or a list of text | The byline under `by`. As in every build, `authors` wins when both are set, and its names are joined with "and". Left out when neither is set. |
| `editor` | Text, or a list of text | An anthology's editor, credited after the byline as `Edited by Miriam Hale`. With no author set, the editor's credit takes the byline's place, and the running head of the DOCX and PDF uses the editor's surname. |
| `contact` | List of text lines | Your name, address, email, and so on, one line each. Shunn builds omit lines starting with `[TODO`. Validation warns about them. |
| `surname` | Text | The name in the running head of the DOCX and PDF, when the one the build works out is wrong: `Le Guin`, `García Márquez`, or `Writer & Other` for co-authors. See [Running head](#running-head). |
| `short-title` | Text | The title in the running head, when the one the build works out is wrong. See [Running head](#running-head). |

```yaml
author: Ada Writer
contact:
  - Ada Writer
  - 12 Harbour Street, Portsmouth
  - ada@example.com
```

The title page lists the title, `by` and the author (both left out when no author is set), `Approximately N words`, and the contact lines, in the book's language: `von` and `Etwa 87.000 Wörter` in German, and the author alone, with no `by`, in languages that set a byline that way, such as Japanese and Russian (see [Build labels](#build-labels)). `N` is the word count of chapter prose, as `story wordcount` reports it, rounded as Shunn format asks: exact under 1,000 words, to the nearest 100 under 40,000, and to the nearest 1,000 above that. Each chapter starts on a new page under its heading, and front and back matter are left out, as submissions expect. When `story.md` sets `form: short-story` or `form: flash`, both builds use Shunn's short-story layout instead: the text runs on from the title block with no chapter headings or page breaks, chapters are joined as sections with a centred `#` between them, every scene break is a `#` as well, and a chapter with no prose is skipped.

The start of *The Last Ember* in `--format shunn`, with those fields set:

```text
The Last Ember
by
Ada Writer

Approximately 993 words

Ada Writer
12 Harbour Street, Portsmouth
ada@example.com

# Chapter 1: The Ember Wakes

The grove was quieter than it should have been.
```

In the `.shunn.md` file, a form-feed character (`\f`) on its own line before each chapter heading marks the page break, and each prose paragraph is joined onto one line with a blank line after it. Markdown emphasis such as `*italic*` is left as written.

The DOCX version uses Courier New at 12 point and double line spacing throughout, indents each paragraph's first line half an inch, centres the title page and scene breaks, starts each chapter with a page break and a bold chapter heading, and turns `**bold**` and `*italic*` into real bold and italic. When the book’s `language` specifies or implies Arabic or Hebrew script, the build also sets Courier New as Word’s complex-script font. It sets the page to US Letter (or A4 with `--paper a4`) with 1 in margins, and every page after the title page has the [running head](#running-head). The page number is a Word page field, so it stays correct when you edit the file. Check each market's own guidelines.

The PDF is laid out as Shunn sets a manuscript page: US Letter (or A4 with `--paper a4`) with 1 in margins, Courier New 12 pt, double-spaced, with the contact lines at the top left of the first page and the length at the top right, the title and byline centred below them, and the [running head](#running-head) on every later page. Chapters, and the short-story layout, follow the other Shunn builds. See [PDF output](#pdf-output) for the engines it can use.

#### Running head

Every page of the DOCX and PDF after the title page has a running head at the top right (the top left in a right-to-left book): the author's surname, a short title, and the page number, as in `Writer / The Last Ember / 2`. The build works out the two parts:

- **Surname:** the last word of the first author's name (the first editor's in an anthology with no author), passing over a final `Jr.`, `Sr.`, `Jnr`, `Snr`, `II`, `III`, `IV`, `PhD`, `MD`, or `Esq.`. Only the part before a comma counts, so `Martin Luther King, Jr.` and `King, Martin` both give `King`, and `Mary Smith, PhD` gives `Smith`. In a book in Chinese, Japanese, Korean, or Hungarian (its `language`), which write the family name first, the surname is the first word instead: `浅野 千尋` gives `浅野`, and `Szabó Magda` gives `Szabó`. A name written without spaces is used whole.
- **Short title:** the title up to its subtitle, which starts at the first colon followed by a space, full-width colon (`：`), or em dash. So `The Last Ember: Book One` gives `The Last Ember`.

To keep the head on one line, the surname the build works out is cut to 20 characters and the short title to 30, at the last space or hyphen that fits, or within a single longer word. A Chinese, Japanese, or Korean character counts as two. A cut also drops a joining word or mark it leaves at the end: `&`, `/`, `and`, or the book's own `and` (`und` in German), so `The Extraordinarily Long and Winding Road Home` becomes `The Extraordinarily Long`. A line break or other control character in either part becomes a space.

A surname of more than one word (`Le Guin`), a Latin-script name in a Chinese, Japanese, or Korean book, co-authors, or a short title you choose need `surname` and `short-title` in `story.md`. The build uses them in place of its own, whole and never cut, so keep them short: together, about 50 characters fit on one line.

```yaml
author: Ursula K. Le Guin
surname: Le Guin
short-title: Left Hand
```

#### Anonymous manuscripts

Some magazines and contests read submissions blind, and their guidelines ask for no name anywhere in the manuscript. Add `--anonymous` to a Shunn build to leave out every name: the byline, the editor credit, the contact lines, each story's byline in a collection, and the surname in the running head, which keeps only the short title and page number. The title, length, and text stay.

```shell
story build . --format docx --shunn --anonymous
story build . --format shunn --pdf --anonymous
```

`--anonymous` works with `--format shunn` (with or without `--pdf`) and `--format docx --shunn`, and is an error with any other build. It cannot be a `cli-defaults` entry, because a blind submission is one run, not a habit. Check the built file before sending it, and remove any name that is in the chapter text itself.

#### Paper size

Shunn's format is set on US Letter, which North American agents and magazines expect, so the PDF and DOCX use it unless you ask for A4, the paper most markets elsewhere print on:

```shell
story build . --format shunn --pdf --paper a4
story build . --format docx --shunn --paper a4
```

Only the page changes: the margins stay 1 in (about 25 mm) on either paper, as Shunn sets them, and the text, spacing, and title page are the same. The paper is not taken from the book's `language`, because a writer's language does not say where they are submitting: a British writer may send to an American magazine on Letter, and a book in French may go to a Canadian market that wants Letter too. Check the market's guidelines. To use A4 for every build, set it once in `story.md`:

```yaml
cli-defaults:
  - command: build
    paper: a4
```

Like a default `--pdf-engine`, a default paper waits for a build it applies to: the Shunn PDF and DOCX use it, and every other build ignores it, so `story build . --format epub` still works. `story validate` reports a default paper other than `letter` or `a4`.

The [`submission`](../skills/submission/SKILL.md) skill runs these builds as part of preparing a submission package.

### HTML review copy

`--format html` writes one self-contained HTML file for readers who never open a terminal: beta readers, critique partners, editors, and agents. It holds the title, the byline, a short note telling readers how to cite a paragraph, a contents list, and every matter page and chapter in reading order. It loads nothing from the network, works offline, and follows the reader's light or dark setting.

Every paragraph carries a small label that is also its link target: `ch03-p12` is chapter 3, paragraph 12. Readers quote the label in an email, a comment, or a GitHub issue, so each note points at an exact paragraph. On *Harbor of Second Light*, unchanged:

<!-- replay: harbor-of-second-light -->
```shell
story build . --format html
```

```text
Built 1 chapters as html to ~/stories/harbor-of-second-light/dist/harbor-of-second-light.html
```

The body of the file starts:

```html
<header>
<h1>Harbor of Second Light</h1>
<p class="byline">Morgan Hale</p>
<p class="note">Review copy. Every paragraph has a label such as <code>ch03-p12</code> (chapter 3, paragraph 12). Quote the label with each note, with the paragraph's first few words, so the author can find the exact spot after the text changes.</p>
</header>
<nav aria-label="Contents"><h2>Contents</h2><ol>
<li><a href="#ch01">Chapter 1: The Bell Under the Reef</a></li>
</ol></nav>
<section id="ch01" class="chapter"><h2>Chapter 1: The Bell Under the Reef</h2>
<p id="ch01-p1"><a class="anchor" href="#ch01-p1" title="Link to ch01-p1">ch01-p1</a>The bell was ringing under the reef.</p>
```

How the labels are made:

| Part | Section id | Paragraph labels |
|------|------------|------------------|
| Chapter | `ch` and the printed chapter number, padded to two digits: `ch01`, `ch12` | `ch01-p1`, `ch01-p2`, and so on |
| Unnumbered chapter (`numbered: false`) | Its title in kebab case, such as `prologue`; `unnumbered-<NN>` with the file's number when that is blank, taken, reserved (`ch01`, or anything that starts with `front-`, `back-`, `matter-`, or `unnumbered-`), or when one chapter's id would be another's paragraph or footnote label, as `prologue-p1` is beside `prologue` | `prologue-p1`, and so on |
| Front matter page | `matter-front-<id>` | `front-<id>-p1`, such as `front-epigraph-p1` |
| Back matter page | `matter-back-<id>` | `back-<id>-p1`, such as `back-acknowledgments-p1` |
| Generated copyright page | `matter-front-copyright` | `front-copyright-p1` |

Paragraphs are numbered from 1 within each chapter or page. A scene break is drawn as `* * *`, or as a [build style](#build-styles)'s `scene-break`, and takes no number: in *Harbor of Second Light*, `ch01-p37` is the last paragraph before the break and `ch01-p38` the first after it. Prose is converted as in the [table below](#how-prose-is-converted-for-epub-docx-shunn-html-and-print), and all text is HTML-escaped. A matter page with `heading: false` gets a visually hidden heading, so screen readers still announce it. The label is faint until the reader hovers over or links to a paragraph; on a narrow screen it sits above the paragraph.

Raw HTML in manuscript text prints as text, never as markup. A tag such as `<img>` shows on the page as written. Builds drop an HTML comment (`<!-- note -->`) as an author note, but not a comment inside a code fence. A line of three backticks opens a fence only when a later line of three backticks closes it. So a stray fence line can make an author note visible to readers. Close or remove each stray fence line before you share the copy, and check the Pages site after you push.

A label depends only on its chapter's printed number and that chapter's own paragraphs, so editing chapter 5 never moves a label in chapter 3. A label is a position, not a permanent id: revising a chapter shifts the labels after the edit within that chapter, and `story move` changes the chapter part. Name the build with `--stamp` (`story build . --format html --stamp beta-round-1` prints `Review copy, build beta-round-1.` at the top), tag the commit you shared, and ask readers to quote the paragraph's first few words with the label. To find where an old label's paragraph is now, run `story compare . --ref <tag> --anchor <label>` (repeat `--anchor` for several notes). It labels the tagged version exactly as this build does and reports the paragraph's current label, whether its text is unchanged or edited, or its first few words when it is gone:

```text
$ story compare . --ref beta-round-1 --anchor ch01-p3 --anchor ch01-p20 --anchor ch09-p3
ch01-p3 -> ch01-p4 (text unchanged)
ch01-p20 -> ch01-p21 (text unchanged)
ch09-p3: no such label in git ref beta-round-1
Comparison complete: 0 errors, 0 warnings, 0 dismissed
```

That is *Harbor of Second Light* after one new paragraph near the start of chapter 1.

See [`compare`](cli-reference.md#mapping-review-copy-labels) for how paragraphs are matched. The [`editorial-review`](../skills/editorial-review/SKILL.md) skill runs review rounds this way, and [`line-editing`](../skills/line-editing/SKILL.md) cites its own notes with the same labels.

`--note-url <url>` adds a faint **Note** link beside every label. It sends the label, the `--stamp` build and the paragraph's first six words to the note form when the reader follows it. The GitHub `manuscript-note.yml` form and other forms get separate fields (`title`, `anchor`, `build`, `quote`). For [GitLab issues](automation.md#reader-notes-on-gitlab), the same details go in the title and description.

For a project in a GitHub repository, the `review-copy.yml` workflow template rebuilds this file on every push, links every label to the `manuscript-note.yml` issue form with `--note-url`, and publishes it to GitHub Pages. Like every build, it leaves out a matter page whose `permission` is still `pending`. See [Automation and CI](automation.md#review-copy-workflow).

### Print interior

`--format print` writes the interior of a paperback as one HTML file styled with CSS paged media. It is not a PDF. Add `--pdf` to have the CLI render it with a paged-media engine you have installed, such as [Paged.js](https://pagedjs.org/) (`pagedjs-cli`), [WeasyPrint](https://weasyprint.org/), or [Prince](https://www.princexml.com/) (see [PDF output](#pdf-output)), or render the HTML with one yourself, then send the PDF to your printer. Pick a trim size with `--trim`:

<!-- replay: harbor-of-second-light -->
```shell
story build . --format print --trim 6x9
```

```text
Built 1 chapters as print to ~/stories/harbor-of-second-light/dist/harbor-of-second-light.print.html
```

| `--trim` | Page size | Words per page, for the estimate | Characters per page |
|----------|-----------|----------------------------------|---------------------|
| `5x8` | 5 × 8 in | 230 | 480 |
| `5.25x8` | 5.25 × 8 in | 250 | 520 |
| `5.5x8.5` (default) | 5.5 × 8.5 in | 275 | 580 |
| `6x9` | 6 × 9 in | 300 | 640 |
| `a5` | 148 × 210 mm | 270 | 560 |

A book [counted in characters](project-format.md#counting-in-characters) (Chinese, Japanese) is estimated in characters per page: a full page of this horizontal layout, less the short lines that dialogue and paragraph ends leave, as the word figures allow. It is rougher than the word estimate, and a vertical layout sets a different count.

Any other size stops the build with `Unsupported trim size: 7x10. Supported sizes: 5x8, 5.25x8, 5.5x8.5, 6x9, a5`. The trim is not part of the default file name, so pass `--out` to keep interiors for two trims side by side.

The file opens with a comment that records the trim, the estimated page count, and how to render it:

```html
<!-- Print interior for 6x9 trim (6in x 9in), about 10 pages.
     Render to PDF with a CSS paged-media engine, for example:
       npx pagedjs-cli book.print.html -o book.pdf
       weasyprint book.print.html book.pdf
       prince book.print.html -o book.pdf
     Check the printer's current specs for margins, bleed, and fonts before upload. -->
```

The layout:

- **Page order.** A title page with the author and editor credits centred under the title; the copyright page, if there is one, on the page after it; a contents page listing the chapters with page numbers; the other front matter; the chapters; the back matter. The title page, contents, other front matter pages, chapters, and back matter pages each start on a right-hand page.
- **Running heads and page numbers.** Left-hand pages show the author at the top (the title when no author is set); right-hand pages show the current chapter title, or nothing on a back matter page with `heading: false`. Chapter and back matter pages have a centred page number at the foot. Front matter pages and blank pages have neither.
- **Margins.** 0.75 in top and bottom, 0.5 in on the outside edge. The inside (gutter) margin widens with the estimated page count so text does not disappear into the spine: 0.625 in up to 150 pages, 0.75 in up to 300, 0.875 in up to 500, and 1 in beyond.
- **Text.** 11 pt Georgia, or a similar serif, at 1.4 line spacing, justified and hyphenated, with indented paragraphs. The first paragraph of a chapter, and the first after a scene break, is not indented, and a chapter's first letter is enlarged. Scene breaks are centred asterisks, including in front and back matter. A book in another script gets fonts for it, and a script without capitals (Japanese, Arabic, Hindi) keeps its first letter at size and drops the small caps and italic running heads; see [Typesetting other scripts](#typesetting-other-scripts). A [build style](#build-styles) in `story.md` changes the fonts, headings, scene breaks, first letter, and paragraphs.
- **Matter pages.** Paragraphs are not indented. Front matter pages are centred, apart from the copyright page, which is left-aligned at 9 pt.

The page estimate follows this layout: two pages for the title page and its back (the copyright page or a blank), the contents (a page per 25 chapters), and then each matter page, chapter, and back matter page rounded up to whole pages at the trim's words per page, with about a third of a page for a heading's sink and half a blank page on average for starting on a right-hand page. A 60-chapter, 80,000-word book at 6x9 comes to about 336 pages, not the 267 its words alone would fill. It is still for planning; the rendered PDF's real page count is what printers use to price the book and size the spine. Check the rendered PDF against your printer's current requirements for margins, bleed, and fonts before ordering a proof. Opened in a browser, the file shows the text in one column at the trim width, which is useful for proofreading but is not the paged layout.

The [`publishing`](../skills/publishing/SKILL.md) skill covers choosing a trim, rendering the PDF, and checking the proof.

### PDF output

`--pdf` turns the print interior or the Shunn manuscript straight into a PDF, using a paged-media engine already on your machine. The CLI bundles none. It looks for these on your `PATH`, in this order, and uses the first it finds:

1. [Prince](https://www.princexml.com/) (`prince`): commercial, free for non-commercial use with a watermark on the first page.
2. [WeasyPrint](https://weasyprint.org/) (`weasyprint`): free; `pip install weasyprint`.
3. [Paged.js CLI](https://pagedjs.org/) (`pagedjs-cli`): free; `npm install -g pagedjs-cli`.
4. Chrome, Chromium, or Edge, in headless mode: a fallback. Chrome 131 and later print page numbers and the author’s running head. In print interiors Chrome omits the chapter title on right-hand pages (left-hand pages in right-to-left or vertical books). It also omits page numbers from the contents and skips the blank pages that start chapters on the right.

```shell
story build . --format print --trim 6x9 --pdf
story build . --format shunn --pdf --pdf-engine weasyprint
```

```text
Built 1 chapters as print PDF (weasyprint) to ~/stories/harbor-of-second-light/dist/harbor-of-second-light.pdf
Built 1 chapters as shunn PDF (weasyprint) to ~/stories/harbor-of-second-light/dist/harbor-of-second-light.shunn.pdf
```

`--pdf-engine` picks the engine by name (`prince`, `weasyprint`, `pagedjs-cli`, `chrome`), by a browser's command name (`chromium`, `msedge`), or by the path to its executable, for one that is not on your `PATH`. To use one engine for every PDF build of a project, set its name (never a path, so a project cannot pick a program to run) in `story.md`:

```yaml
cli-defaults:
  - command: build
    pdf-engine: prince
```

With no engine installed, the build stops (exit code 4) and lists what to install. The CLI runs the engine on a temporary copy of the HTML and writes only the PDF, so no `.print.html` file is left in `dist/`; build without `--pdf` when you want the HTML too. Different engines lay out the same HTML slightly differently, so check the page count and proof in the PDF you will upload. See the [CLI reference](cli-reference.md#pdf-output) for the details.

### Narration script

`--format narration` writes a markdown script for recording an audiobook, whether you narrate it, hire a narrator, or use a synthetic voice. On *Harbor of Second Light*:

```shell
story build . --format narration
```

```markdown
# Harbor of Second Light: Narration Script

Estimated finished runtime: 0h 10m at 155 words per minute (1489 words). Narration pace varies; time a sample chapter and rescale.

## Pronunciation Guide

| Name | Say it | Kind |
| --- | --- | --- |
| Councillor Ilya Venn | EEL-ya VEN | character |

## Opening Credits

Harbor of Second Light. Written by Morgan Hale. Narrated by [narrator].

## Chapter 1: The Bell Under the Reef

[about 10 min]

The bell was ringing under the reef.
```

The script ends with closing credits: `The end. You have been listening to Harbor of Second Light, written by Morgan Hale, narrated by [narrator].` Replace `[narrator]` with the narrator's name. A title or name that already ends a sentence takes no second full stop in a credit (`Run! Written by …`, `Written by Martin Luther King Jr.`), and a line break in a title or name is read as a space, so it cannot start a heading in the script. The credits are spoken, so they are in the book's language (see [Build labels](#build-labels)); the rest of the script is working notes, in English.

What goes in:

- **Pronunciation guide.** Every `pronunciation` field on a character, location, system, faction, artifact, or glossary term, sorted by name. Characters with `status: cut` are left out. When there are none, the section says how to add them. Use plain respelling, such as `pronunciation: "SEER-ah VOSS"`; `story validate` rejects a value that is not text.
- **Sections.** Every front matter page except the copyright page, every chapter under its heading (`Chapter N: Title`, or the title alone for an unnumbered chapter), then every back matter page. Each opens with its estimated runtime, `[about N min]` or `[under 1 min]`.
- **Collection credits.** In a collection or anthology, a chapter with its own `author` (see [Story authors in collections and anthologies](#story-authors-in-collections-and-anthologies)) has a spoken credit after its runtime, `Written by Tomas Reyes and Ada Writer.` (the `narration-byline` label). After the book's credit, the opening credits name the editors from `editor`, `Edited by Miriam Hale.` (the `narration-edited-by` label), and then the story authors that the book's authors and editors leave out, each once and in reading order: `With contributions by Owen Pryce and Ines Calder and Tomas Reyes and Ada Writer.` (the `narration-contributors` label). An editor who also wrote a story is credited as the editor in the opening and as the writer after their story's heading, as in the EPUB. A book whose stories all name its own authors and no one else gets no story credits and no contributors line, as its opening credit already names them. These credits are not prose, so the runtime leaves them out.
- **Text.** Paragraphs as written, with markdown emphasis kept so the narrator can see where the stress falls. A scene break, in any of the forms the [table below](#how-prose-is-converted-for-epub-docx-shunn-html-and-print) lists (including `\* \* \*` and a lone `#`), becomes `[pause]`, also with no blank line around it, and a backslash at the end of a line is dropped. Blockquote markers are kept as well, so an epigraph reads `> An ember given is a fire kept.`
- **Runtime.** Every word in those sections, matter included, at the language's narration pace, rounded to the minute: 155 words per minute in English, and an estimate for most languages with translated labels (120 for German, 135 for French), with English's pace for Persian, Hindi, and every language without a pack. A book [counted in characters](project-format.md#counting-in-characters) is timed in characters: 300 a minute for Japanese and Chinese, about the pace of Japanese broadcast narration (Mandarin narration runs a little slower, and the count includes punctuation, which is not read), and the same 300 for a book in another language set to `count-unit: characters`. The first line names the rate and unit used. Pace varies by narrator and genre, so time a sample chapter and rescale.

The [`adaptation`](../skills/adaptation/SKILL.md) skill prepares an audiobook from this script and writes it to `adaptations/audiobook/narration-script.md` with `--out`. The [`worldbuilding`](../skills/worldbuilding/SKILL.md) and [`character-management`](../skills/character-management/SKILL.md) skills add pronunciations when they create invented names.

### Screenplay skeleton (Fountain)

`--format fountain` writes the start of a screenplay adaptation in [Fountain](https://fountain.io), the plain-text screenplay markup that Highland, Beat, Fade In, WriterSolo, Afterwriting, and other screenwriting apps open. It does not convert prose: turning a chapter into action and dialogue means choosing what a camera can show, which is writing, not formatting. The build lays out what the records already say, one scene heading per scene record, and leaves the pages to the writer. On *Harbor of Second Light*:

```shell
story build . --format fountain
```

```fountain
Title: Harbor of Second Light
Credit: Written by
Author: Morgan Hale
Source: Based on the novel by Morgan Hale

[[Scene skeleton built by story build from the scene records. Notes and synopses are not printed. Draft the action and dialogue under each heading, and merge, cut, or reorder scenes as the adaptation needs.]]

## Chapter 1: The Bell Under the Reef

EXT. BELLWETHER REEF

= Reef Bell Discovery

[[Source: chapter-01-scene-01]]
[[Characters: MARA QUILL]]
[[Outcome: yes-but]]
```

What goes in:

- **Title page.** `Title`, then `Credit: Written by` and `Author` from `author` or `authors` in `story.md` (left out when neither is set), and `Source: Based on the <form> by <author>`, where the form is `novel`, `novella`, `short story`, and so on from `form`, or `book` when `form` is not set. In another language, `Credit` and `Source` are in that language and leave the form out: `Source: Nach einer Vorlage von <author>` in German. Add `Draft date` and `Contact` by hand.
- **Sections.** One `##` section per chapter, under its book heading, leaving `#` for the acts you add. Sections are not printed. A chapter with no scene records gets a note saying so, and a warning.
- **Scene headings.** One per scene record, in reading order: chapters by number, scenes by `scene` number. The heading is `INT.`, `EXT.`, or `INT./EXT.` from `setting` (`interior`, `exterior`, or `both`; the scene's own `setting` wins over its location's), the location's `name` in capitals (both read as the location stands in the scene's chapter, after its [progressions](project-format.md#progressions)), and the time of day. Named times read as `DAWN`, `MORNING`, `DAY` (`midday` and `afternoon`), `EVENING`, and `NIGHT`; an `HH:MM` time reads as `DAY` from 06:00 to 17:59 and `NIGHT` otherwise, or `DAY` in the middle half of a story calendar's longer or shorter day ([`hours-per-day`](project-format.md#hours-per-day)); any other value is printed in capitals as written. A scene with no `time` takes its chapter's. With no `setting` on the scene or its location, the heading is forced with a leading period (`.BELLWETHER REEF`) rather than guessing interior or exterior, and the build warns once per location. A scene with no `location` reads `LOCATION TBD`, and one whose `location` has no record reads the id as a name (`sea-cave` as `SEA CAVE`); both warn.
- **Notes and synopses.** Under each heading, the scene title as a synopsis (`= Reef Bell Discovery`) and notes for the source scene id, the cast in capitals (`pov`, unless the pov is only in `mentions`, then `characters`, by character name), the story date and time, `flashback-to`, `dilemma`, and `outcome`. Screenwriting apps do not print notes or synopses, so the script prints as headings until you write under them. Keep the `[[Source: ...]]` notes so each screen scene traces back to the book.
- **Escaping.** Names, titles, and notes are single lines with Fountain's markers neutralised: `*` and `_` are escaped with a backslash, and `[[`, `]]`, and `/*` cannot open a note or boneyard. A forced heading always starts with a single period and a letter or digit, and a heading never ends with `#`, which Fountain reads as a scene number.

Scenes whose `chapter` is not in the book are left out, with a warning. Front and back matter and chapter prose are never included.

The [`adaptation`](../skills/adaptation/SKILL.md) skill uses this build as the first draft of `adaptations/screenplay/<story-id>.fountain`: `story build . --format fountain --out adaptations/screenplay/<story-id>.fountain` writes it once, and refuses to replace it after that, so the drafted script is safe from a rebuild. Build to `dist/` to compare a new skeleton with the draft.

### Retailer metadata sheet

`--format metadata` writes a markdown sheet with the fields a retailer or distributor upload form asks for, filled from `story.md`, then a checklist of what is still missing. Use it to fill in KDP, IngramSpark, Draft2Digital, and similar forms, and to see what the book still needs. The build succeeds however many fields are missing. *Harbor of Second Light* sets `author`, `language`, `description`, `keywords`, `subjects`, and `form`:

```shell
story build . --format metadata
```

```markdown
# Harbor of Second Light: Retailer Metadata

Generated from story.md. Retailer limits change; check each retailer's current requirements before upload.

| Field | Value |
| --- | --- |
| Title | Harbor of Second Light |
| Series | (missing) |
| Author(s) | Morgan Hale |
| ISBN | (missing) |
| Publisher | (missing) |
| Publication date | (missing) |
| Language | en |
| Genre | science-fiction / coastal-mystery |
| Form | novel |
| Word count | 1489 |
| Estimated print pages | 10 at 5.5x8.5, 10 at 6x9 |
| Description | 170 characters (limit 4000) |
| Keywords | 4 of 7: floating city; memory archive; salvage diver; near-future mystery |
| BISAC subjects | FIC028000; FIC022000 |
| Copyright | (missing) |
| Cover | (missing) |
| Cover alt text | (missing) |
| AI disclosure | (missing) |

## Description

When a storm exposes an illegal memory archive beneath a floating harbor, salvage diver Mara Quill finds proof that her dead brother was not the saboteur everyone blames.

## Readiness

- [x] Author named (`author` or `authors`, or an anthology's `editor`)
- [ ] ISBN for this edition (`isbn`), or a retailer-assigned identifier
- [ ] Publisher or imprint (`publisher`)
- [ ] Publication date (`publication-date`)
- [x] Description under 4000 characters (`description`)
- [x] Keywords, up to 7 (`keywords`)
- [x] BISAC subjects (`subjects`)
- [ ] Copyright line (`copyright`) or copyright matter page
- [ ] Cover image (`cover`)
- [ ] Cover alt text (`cover-alt`)
- [ ] AI-use statement decided (`ai-disclosure`)
- [x] Permissions cleared for quoted matter (`permission`)
- [x] No `[TODO` markers in chapter prose
- [x] No `[TODO` markers on matter pages
- [ ] Story status is complete
```

Notes on the fields:

- **Series** is the `series-title` (or the `series` id when there is none), with `, book N` when `book-number` is set, such as `the-ember-cycle, book 1` or `The Ember Cycle, book 1`.
- **Word count** is chapter prose only, as `story wordcount` counts it.
- **Estimated print pages** uses the [print interior](#print-interior) estimate for the two most common trims.
- **Description** shows its length against a 4,000-character limit; the full text follows under `## Description`.
- **Cover** is the `cover` path as written. The readiness box is ticked only when that file is an image the EPUB build would accept.
- The copyright item is ticked by either a `copyright` line or a copyright matter page that the builds print. A copyright page they leave out for its permission adds ``(pending permission: <id>)``.
- The permissions item is ticked unless a matter page has `permission: pending`, or a permission that cannot be read (see [Front and back matter](#front-and-back-matter)); it then reads ``Permissions cleared for quoted matter (`permission`; pending: <ids>)``, naming each such page.
- The two `[TODO` items name each chapter, then each written matter page, that still holds a `[TODO` marker a reader would see (not one inside an HTML comment or a link destination; a matter page's `title` counts), such as ``No `[TODO` markers on matter pages (found in: copyright)``.
- The sheet reads the book as the other builds print it, so the page estimates leave out the matter pages they leave out.

The limits are common defaults, not any one retailer's rules. The [`publishing`](../skills/publishing/SKILL.md) skill fills the missing fields with you, rebuilds the sheet until the checklist is clean, and checks each field against the retailer's current requirements.

### Writing schedule calendar (iCalendar)

`--format ics` puts the book's dates into a calendar file, `dist/<story-id>.ics`, in the [iCalendar](https://www.rfc-editor.org/rfc/rfc5545) format that Google Calendar, Apple Calendar, and Outlook import. It reads `story.md` and the chapters' release dates, not the prose, and it holds these all-day events:

| Event | From | When |
|---|---|---|
| `Deadline: <title>` | [`deadline`](project-format.md#story-file), with `target-words` (or `target-characters`) in its description | On the deadline |
| `Episode <n> release: <title>` | The [release schedule](project-format.md#release-schedule): each chapter's `release-date`, or its place on the `release-every` cadence from `release-start` | On each chapter's release date. A serial whose `status` is not `complete` also gets the next episode on the cadence after the last chapter, which has no chapter yet |
| `Write <n> words: <title>` | `daily-target-words` (or `daily-target-characters`) and `writing-days` | A recurring event on each writing day (every day without `writing-days`), until the deadline when there is one. It starts on the first writing day on or after the earliest of the first session in `progress.md`, `release-start`, and the first release date. A complete story has none |

The words a day that `story progress` says the deadline needs are not in the calendar. That number changes each time you write, and a calendar file keeps the number from the day you built it. The daily target is a number that you set, so the calendar can hold it. A field that `story validate` reports as invalid is left out, as `progress` and `next` leave it out. With nothing to put in the calendar, the build stops with exit code 3. With a daily target but no day to start it, or a first writing day after the deadline, the build leaves the target out and warns ([`ics-daily-target-left-out`](cli-reference.md#codes-build-and-export)).

The serial example has a weekly cadence, three chapters, and a daily target on four writing days:

<!-- replay: the-left-luggage-office -->
```shell
story build . --format ics
```

```text
Built a calendar of 5 events to ~/stories/the-left-luggage-office/dist/the-left-luggage-office.ics
```

Like every build, the file is the same each time for the same sources. Each event's `UID` comes from the story id and the event, such as `episode-3.the-left-luggage-office@story-skills`, so a rebuilt calendar updates the events that you imported before and does not add copies. The story id comes from the title, so a new title gives new UIDs. After you rename the book, delete the events that you imported before. A subscription updates itself. `DTSTAMP` is a fixed time, or `SOURCE_DATE_EPOCH` when it is set, as in the EPUB. The dates are days with no time and no time zone, so a release shows on its date wherever you are. Lines end in CRLF and are folded at 75 octets, and text is escaped, as RFC 5545 asks.

To use the file once, import `dist/<story-id>.ics` into your calendar app. Import it again after a change. To have the calendar update itself, publish the file at a URL and subscribe to that URL. Google Calendar calls this "From URL", Apple Calendar "New Calendar Subscription", and Outlook "Subscribe from web". The [review-copy workflow](../templates/github/review-copy.yml) publishes `review-site/` to GitHub Pages. To publish the calendar there too, add this line to its build step, after the HTML build:

```shell
story build "$STORY_DIR" --format ics --out "$GITHUB_WORKSPACE/review-site/schedule.ics"
```

Subscribe to `https://<owner>.github.io/<repo>/schedule.ics`. A Pages site is public, so anyone with the link can see the deadline, the release dates, and the title of each chapter with a release date, also a chapter that has no words yet. They can also see the daily target and the day it starts, which can be the date of your first session in `progress.md`. The workflow skips its build and deploy steps until the book has a chapter, so a calendar published this way appears only after the first chapter exists. The template does not add this step by default, for three reasons: most books have no schedule, and the build stops without one; the `STORY_VERSION` that the template pins must be a release that has `--format ics`; and not every writer wants a public deadline.

### Twine story

`--format twee` writes the book as [Twee 3](https://github.com/iftechfoundation/twine-specs/blob/master/twee-3-specification.md), the text format of the [Twine](https://twinery.org) interactive fiction editor. Each chapter becomes a passage named by its chapter id, and the [`choices`](project-format.md#branching-chapters) in its frontmatter become links. [`examples/the-gull-rock-light`](../examples/the-gull-rock-light/) is a branching story built this way:

<!-- replay: the-gull-rock-light -->
```shell
story build . --format twee
```

```text
Built 6 chapters as twee to ~/stories/the-gull-rock-light/dist/the-gull-rock-light.twee
```

```twee
:: StoryTitle
The Gull Rock Light

:: StoryData
{
  "ifid": "649C4AC9-78FE-4B32-B821-24D0802D1DD9",
  "start": "chapter-01"
}

:: chapter-01
The supply boat backs off the landing before your boots are dry. ...

[[Search the rocks for Tobias->chapter-02]]
[[Climb the tower to the lamp->chapter-03]]

:: chapter-02
...
```

- The story starts at the first chapter. A chapter with no choices is an ending, unless no chapter has choices at all: then each chapter links to the next with `[[Continue->chapter-NN]]`, so a linear book still plays through.
- The passage text is the chapter prose as written, without the chapter heading. A line that starts with `::` is escaped as `\::` so it cannot open a new passage. Front and back matter are left out.
- `StoryData` names no story format, so Twine uses its default (Harlowe) and Tweego its own or the one you pass with `-f`. Story formats read markup differently: Chapbook reads markdown, Harlowe reads `*` and `**` emphasis, SugarCube uses its own. Pick one and check how the prose looks in it.
- The IFID, the id every Twine story carries, comes from `ifid` in `story.md`. Without one, the build derives it from the story id, so every rebuild writes the same one, and warns: `story.md has no ifid, so the build derived <IFID> from the story id; add ifid: <IFID> to story.md to keep it if the title changes`. Add that line: a new title means a new derived IFID, and two books with one title would share it. The example sets `ifid`.
- The build stops, listing each problem, while a choice is malformed or leads to a chapter that does not exist yet, a chapter file name is not kebab-case, or `ifid` is not a version 4 UUID. It warns about chapters no choice path reaches.

Compile the file with [Tweego](https://www.motoslave.net/tweego/) (`tweego -o gull-rock.html dist/the-gull-rock-light.twee`) or import it into Twine 2 with **Library > Import**. The [adaptation skill](../skills/adaptation/references/interactive-fiction.md) plans the branches.

### ink story

`--format ink` writes the same branching book as [ink](https://www.inklestudios.com/ink/), inkle's narrative scripting language, for the Inky editor, the `inklecate` compiler, and game engines through inkjs or the Unity integration. It follows the same rules as the [Twine story](#twine-story): the same start, endings, IFID, checks, and refusals, with `Cannot build ink until these are fixed:` in place of `twee`.

```shell
story build . --format ink
```

```ink
# title: The Gull Rock Light
# ifid: 649C4AC9-78FE-4B32-B821-24D0802D1DD9

-> chapter_01

=== chapter_01 ===
The supply boat backs off the landing before your boots are dry. ...

+ [Search the rocks for Tobias] -> chapter_02
+ [Climb the tower to the lamp] -> chapter_03

=== chapter_05 ===
...

-> END
```

- The title, the author (`authors` or `author` in `story.md`, left out when neither is set), and the IFID are global tags at the top, which a game reads from `story.globalTags`. A divert to the first chapter's knot starts the story.
- Each chapter is a knot named by its chapter id with `-` written as `_`, since ink names cannot contain hyphens: `chapter-03` becomes `chapter_03`. A name ink would reject, one that starts with a digit or is a reserved word such as `true` or `else`, gets a leading `_` (`01` becomes `_01`). Chapter ids never start with `-`, so no two chapters share a knot.
- Each choice is a sticky choice, `+ [text] -> knot`, so a chapter the reader returns to on a loop offers every choice again, as a Twine link does. A chapter with no choices ends with `-> END`. With no choices anywhere, each chapter diverts straight to the next (`-> chapter_02`) and the last ends the story.
- The prose is the chapter's, without the heading. ink prints each source line as its own line, so the lines of each paragraph are joined with spaces (none between two Chinese or Japanese characters), and a scene-break line ends a paragraph, as the other builds read them; a line ending in two spaces or a backslash keeps its break, as in verse. The text is escaped so ink prints it as text: a backslash goes before `\`, `{`, `}`, `|`, `#`, `[`, `]`, `~`, the `-` of `->`, and the `<` of `<-` and `<>`, and between the slashes of `//` and `/*`, which would start a comment. A line starting with `*`, `+`, `-`, or `=`, or with `INCLUDE`, `VAR`, `CONST`, `LIST`, `EXTERNAL`, or `TODO`, gets a backslash in front. Choice text gets the same inline escapes. ink drops leading and repeated spaces and has no markdown, so `*emphasis*` shows as written. A fenced block starts a new paragraph and ends it before the next prose line. The backticks stay visible. It has no block quotes either, so each paragraph of a quote opens with one `>`, and the `>` of the lines joined into it go.

Open the file in [Inky](https://github.com/inkle/inky) to play it, or compile it with `inklecate -o gull-rock.json dist/the-gull-rock-light.ink`.

### Story bible site (codex)

`story build --format codex` writes the story bible as a small static website in `dist/codex/`, for browsing the cast and world the way World Anvil, Campfire, or NovelCrafter's codex show them. It is built from the same views the other commands print (`timeline`, `clues`, `grid`, `progress`, and `mentions`), so the site and the terminal never disagree.

```text
dist/codex/
  index.html            every entity, grouped by kind, with counts
  characters/<id>.html  one page per character
  locations/<id>.html   ... and per location, faction, artifact, system, and arc
  timeline.html         dated scenes in story-time order, undated ones, POV balance, presence
  threads.html          open questions and promises (with --spoilers: all of them, and the clue grid)
  progress.html         length against target, chapters, the plot grid, and the session log
```

Each entity page shows the entity's fields, its relationships, the chapters it appears in (listed in a chapter's or scene's frontmatter, or named in drafted prose), and the other entity pages that link to it: a location page lists the characters whose `locations` name it. Every name links to its page. The pages are plain HTML with inline CSS, a dark-mode palette, and the book's language, direction, and fonts, as the [review copy](#html-review-copy) sets them; there is no script and nothing is loaded from elsewhere, so the folder works opened from disk or served from any static host. The site's own page names, headings, table columns, and notes are in the book's language too, and `labels` in `story.md` rewords any of them (the `codex-` keys in [Build labels](#build-labels)). Chapters are named by the number the book prints, so an unnumbered prologue shows its title alone and takes no number, in the presence table as everywhere else. Entity fields, statuses, and chapter titles are shown as written, and command names and the grids' P, R, and x stay as the CLI prints them.

In entity notes, indent each line of a block quote to the text of its list item. The quote stays inside that item even after a blank line.

**Spoilers.** By default the codex is safe to share with readers: it leaves out each entity file's notes (its markdown body), character, faction, artifact, and arc statuses, deaths and revivals, `arc` lines, artifact owners and locations, `progressions`, `knowledge-state`, the clue grid, chapter beats, hooks, and scene outcomes, and resolved questions and promises with their payoffs. Add `--spoilers` for the author's whole bible, with all of these, the `## Synopsis` section of `story.md` on the index page, and each entity file's notes, both rendered as HTML. The synopsis is left out while it holds only the starter text that `init` or `import` wrote, and HTML comments never show. A spoiler build is for you and your collaborators; do not publish it where readers will find it.

Like every build, the codex is deterministic and carries no date: the progress page shows only what does not change from day to day, so it leaves out streaks, pace, and days to the deadline (see `story progress` for those). A rebuild writes every page first, each replacing its old copy, then removes the pages an earlier codex wrote that this one did not, so a removed character's page goes too and an interrupted build still leaves a whole codex behind. Only pages the codex wrote are removed (they carry a `generator` meta tag naming it); a page you add to the folder by hand stays. The progress page reads `progress.md`, so the build refuses to run while that file does not parse. `--out` names the folder; it is refused when it holds the project, is project source, or already holds files that are not an earlier codex, so `--out dist` with other builds in it is refused rather than cleared. A folder whose `index.html` is a symlink is never taken for an earlier codex, and the link is not followed.

To publish the codex with GitHub Pages, see [Story bible on GitHub Pages](automation.md#story-bible-on-github-pages).

### Serial episodes (post)

`story build --format post` writes each chapter as an episode that you paste into a serial site, such as Royal Road, Wattpad, or AO3, or into a newsletter. Each chapter gets two files in `dist/posts/`:

```text
dist/posts/
  01-the-ticket.html   the episode as an HTML fragment
  01-the-ticket.txt    the same episode as plain text
  02-the-umbrella.html
  02-the-umbrella.txt
```

The name is the chapter number and the chapter id. The number has a leading zero to the width of the highest chapter number, so the files sort in reading order. A chapter id must be kebab-case to build its posts.

The HTML file is a fragment: it has no `<head>`, no page wrapper, and no class or style that a site removes. Paste it into the site's HTML or source view. It keeps italics (`<em>`), bold (`<strong>`), scene breaks (`<hr>`), block quotes, and hard line breaks (`<br>`), as the [review copy](#html-review-copy) renders them. In a [verse chapter](project-format.md#verse-chapters), both files keep every line break and stanza break. Footnotes are numbered after the episode, before the author's note, and linked in the HTML file (see [Footnotes](#footnotes)). Images are left out, with an `image-left-out` warning for each: upload them through the site's own editor (see [Images](#images)). The chapter heading is not in the file, because a serial site takes the title in its own field. A chapter `author` (see [Story authors in collections and anthologies](#story-authors-in-collections-and-anthologies)) goes first as a byline. Links print as their text, as in every build, so write a web address in full.

The text file has the same episode for a site or a newsletter that takes plain text. A blank line separates the paragraphs. A hard line break is a line break, a quoted paragraph has an indent of four spaces, and a scene break is the `build-style` [`scene-break`](#build-styles) (`* * *` by default). Plain text has no italics or bold, so their marks are removed. Use the HTML file to keep them.

**Author's note.** A serial episode often ends with a note to readers. Put it in the chapter's `author-note` field, as markdown text:

```yaml
author-note: |
  Thank you for reading! The next episode is out on *Friday*.

  Support the serial at https://example.com/support
```

An HTML comment in the note stays private, as in the prose, and `story validate` warns about one that never closes (`unclosed-comment`). The post build prints the note after the episode, under a rule and the `author-note` label (`Author's note` in English; see [Build labels](#build-labels)). A footnote in it is numbered on its own and printed after it, and an image in it is left out with the same `image-left-out` warning as one in the episode. No other build prints it, and it never counts toward word counts.

**One episode at a time.** On a release day, build only the episode that is due. `--chapter` takes a chapter id or the chapter's `number` field. In a book with an unnumbered prologue, that number is not the printed chapter number. `--from` and `--to` take a range, and either one alone runs to the last chapter or from the first:

```shell
story build . --format post --chapter 3
story build . --format post --from 3 --to 5
```

[`story next`](cli-reference.md#next) names the next episode due. With `jq`, build it in one step:

```shell
story build . --format post --chapter "$(story next . --json | jq -r '.data.release.next.chapter')"
```

When the next episode has no chapter yet, `chapter` is `null`, and the build stops with an error.

A build writes the posts of the chapters that you select. It also writes `.story-posts.json`, a hidden manifest that lists the posts it wrote, so the next build knows which files are its own. A build of every chapter deletes the posts that the manifest lists for a chapter that is gone, renamed, or renumbered, and says how many files it removed. A build of some chapters deletes nothing, so the posts of the other chapters stay. When a chapter number gains a digit (chapter 100), every file name changes: build every chapter once to write the new names and remove the old ones. No build deletes a file that it did not write, so a file that you put in the folder stays. `--out` names the folder. A folder that holds the project, is project source, or has files and no manifest is refused (hidden files, such as `.DS_Store` or `.gitkeep`, do not count), so `--out dist` with other builds in it is refused and not cleared. The build stops at the files: it does not post to a site.

### Build styles

The EPUB, the HTML review copy, and the print interior share one look: Georgia, centred chapter headings, indented paragraphs, and asterisks for scene breaks. A `build-style` block in `story.md` changes it. Pick a preset, override any part of it, and add a stylesheet of your own if you need more:

```yaml
build-style:
  - preset: elegant
    scene-break: "~"
    css: styles/book.css
```

The frontmatter has no nested fields, so `build-style` is a list of `key: value` entries like `cli-defaults`, usually one. *Harbor of Second Light* uses `preset: elegant` with `scene-break: "~"`.

| Key | Values | Effect |
|-----|--------|--------|
| `preset` | `classic` (default), `modern`, `elegant` | A set of the choices below. |
| `body-font` | font names, comma-separated | The text font, such as `Iowan Old Style, Georgia, serif`. Names are quoted for you; the generic families (`serif`, `sans-serif`, `system-ui`, and the rest) stay bare. |
| `heading-font` | font names, comma-separated | The chapter heading and title font. Running heads and page numbers in the print interior use it too. |
| `heading-style` | `centered`, `small-caps`, `left` | Chapter headings centred, centred in spaced small capitals, or bold and set flush with the start of the line (the right in a right-to-left book). |
| `scene-break` | one line of text | What a scene break prints, such as `"* * *"`, `"~"`, or `"❦"`. Quote it: YAML reads an unquoted `*` as an alias. |
| `drop-caps` | `true`, `false` | A drop cap about three lines deep on each chapter's first paragraph, even after a byline or illustration, or none. A leading scene break suppresses the initial. Unset, the print interior keeps its enlarged first letter. |
| `paragraphs` | `indented`, `block` | A first-line indent with no space between paragraphs, or no indent with space between them. |
| `css` | a `.css` file in the project | An extra stylesheet added after the build's own rules, so it can override them. |

The presets:

| Preset | Fonts | Headings | Scene break | Drop caps | Paragraphs |
|--------|-------|----------|-------------|-----------|------------|
| `classic` | Georgia (an EPUB keeps the reader's font) | Each build's own | `* * *` | Print interior's enlarged first letter | Each build's own: indented in print, blocks in the review copy, the reading system's in the EPUB |
| `modern` | Classic text, sans-serif headings (Avenir Next, Segoe UI, Helvetica Neue, Arial) | `left` | `• • •` | None | `block` |
| `elegant` | Palatino, Book Antiqua, or Iowan Old Style | `small-caps` | `❦` | `true` | `indented` |

In custom print CSS, target `span.drop-cap` for a floated initial. The default raised initial still uses `::first-letter`. The print interior marks the first paragraph of a chapter or scene with `p.first` and adds `.after-break` after a scene break.

A key set in `build-style` beats the preset's choice, so `preset: elegant` with `drop-caps: false` keeps everything elegant but the drop cap. A key cannot be set twice.

Without `build-style`, or with `preset: classic` and nothing else, every build is byte for byte what it was before the field existed. A styled EPUB adds `style.css` with the style's rules and marks its scene breaks (`<p class="scene-break">`) and its chapter and matter documents (`class="chapter"`, `class="matter"`) for them. Any choice the style leaves unset stays with the reading system, as before.

**Other scripts.** A preset's fonts are Latin fonts, so a book in another script keeps the fonts for its script (see [Typesetting other scripts](#typesetting-other-scripts)) and takes the rest of the preset. A `body-font` or `heading-font` you name comes first, followed by the script's fonts, so a character your font lacks still has one. Small capitals and drop caps need a script with capitals, as the enlarged first letter does, and are left out of vertical text.

**The extra stylesheet.** `css` names a UTF-8 `.css` file inside the project, no larger than 5 MiB, and not a symlink. The review copy and print interior carry it in a second `<style>` element after their own; the EPUB stores it as `extra.css`, lists it in the package manifest, and links it from every document after `style.css`. One file serves all three formats, so scope a rule when it should reach only one: `main` exists only in the review copy, `.title-page` only in the print interior, and `@page` rules matter only to a paged-media engine. Keep the file self-contained: an `@import` or `url()` that points at another file is not packaged. Line endings and a byte order mark are normalised, so the build is the same on every system. A build's `--out` never replaces this file.

The Shunn manuscript (`--format shunn`, `--format docx --shunn`, and their PDFs) follows a fixed submission format, and the DOCX build uses Word styles you change in Word, so neither reads `build-style`.

`story validate` reports `invalid-build-style` for a value that is not a list of entries, an unknown key, a key set twice, a preset, heading style, or paragraph style it does not know, a font list with characters CSS could misread (`;`, `{`, `}`, `<`, `>`, `/`, `\`, or parentheses), a blank or multi-line scene break, a `drop-caps` other than `true` or `false`, and a `css` path that holds a control character, is not a `.css` file, is outside the project, is missing, is a symlink, or contains `</style`. The EPUB, HTML, and print builds stop on the same problems:

```text
Cannot build until story.md build-style is fixed:
story.md build-style css styles/book.css does not exist
```

### How prose is converted for EPUB, DOCX, Shunn, HTML, and print

The markdown export copies prose as written, and the narration script nearly does (see [Narration script](#narration-script)). The EPUB, DOCX, Shunn, HTML, and print builds convert it to paragraphs:

| In the chapter prose | In EPUB, DOCX, Shunn, HTML, and print output |
|----------------------|---------------------------------|
| Blank line | Paragraph break. Other line breaks inside a paragraph become spaces, except a break between two Chinese or Japanese characters (Han, kana, or full-width punctuation such as 。 and 「), which is dropped, since Chinese and Japanese set no spaces between words. A curly quote, dash, or ellipsis (`“ ” — …`) beside such a character joins it the same way, so `他说：` on one line and `“你好。”` on the next print as `他说：“你好。”`. A line that ends or starts with an emphasis or code marker (`*`, `_`, or a backtick), or a heading line, keeps the space, so the markup on either side stays apart. |
| Runs of spaces, tabs, and line breaks | One space. Spaces typed as text stay as typed: a no-break space (U+00A0) or narrow no-break space (U+202F), as French sets inside « » and before ? and !, and an ideographic space (U+3000) inside a line. |
| A typed space that opens a paragraph, such as the ideographic space (U+3000) that indents a Japanese or Chinese paragraph | The paragraph's indent, the first paragraph's too, in a build with no first-line indent of its own: the EPUB and the HTML review copy unless [`build-style`](#build-styles) sets `paragraphs: indented` (the markdown export and narration script keep it too). Print (unless `paragraphs: block`), DOCX, and the Shunn builds indent first lines themselves, so they drop a typed indent instead of adding it to their own. |
| An unescaped backslash, or two or more spaces, at the end of a line inside a paragraph | A hard line break, so verse, lyrics, and a letter's sign-off keep their lines: `<br>` in HTML and print, `<br/>` in EPUB, a line break in DOCX, and a backslash break in the `.shunn.md` build. The `\` never shows. |
| Any line break inside a paragraph of a [verse chapter](project-format.md#verse-chapters) (every chapter of a `poetry-collection`, or one with `verse: true`) | A hard line break, as a backslash at the line end makes, so a poem keeps every line with no backslashes, and a blank line is a stanza break. Stanzas start without a first-line indent and have space between them, even with indented prose. A code block is not changed. |
| `**bold**` or `__bold__` | Bold (the `.shunn.md` build keeps the markup) |
| `*italic*` or `_italic_` | Italic (the `.shunn.md` build keeps the markup). Underscores inside a word, as in `snake_case`, stay literal. |
| `***both***`, or emphasis nested inside emphasis (`*a **b** c*`) | Bold and italic together, following the CommonMark emphasis rules |
| A backslash before a markdown character, as in `\*literal\*` | The character itself, without the backslash |
| `<!-- comment -->` | Left out, as it is from word counts and every other build format |
| Three or more `-`, `*`, `_`, or `~` on a line of their own, optionally spaced (`---`, `***`, `* * *`, `~~~`) or backslash-escaped as Pandoc writes them (`\* \* \*`), or a lone `#` on a line of its own | Scene break, written as `* * *`. The line ends the paragraph above it even with no blank line between them, as a CommonMark thematic break does, unless it is indented by four columns or more, or is in a fenced code block: then it is text, as in CommonMark. A `---` right under a line of text is a scene break here too, but CommonMark, and so a markdown viewer or the markdown export, reads it as an underline that makes the text above a heading: `story validate` warns with `ambiguous-scene-break`, and a blank line above the `---` settles it. |
| `#` heading markers | Removed; the heading text becomes an ordinary paragraph, also in the narration script, and also inside a block quote (`> ## NOTICE`). A heading with no text (`## `) is dropped. |
| `` `code` `` spans and `` ``` `` fenced code | The code as plain text, without backticks or fence lines. This also applies inside a block quote, where HTML comments and footnote definitions in the code print literally. Fence language names do not print or count as words. No emphasis, escape, link, character reference, or autolink is read inside, and a fence's lines make paragraphs of their own, where even a lone `***` line is text, and a line that starts with `#` or `>` keeps it (the `.shunn.md` build keeps a span's backticks, and puts a backslash before a `#` or `>` that opens a fence's text, so it is not read as a heading or a quote) |
| `[text](target)` links and `![alt](image)` images | The link's text only. An image of a file inside the project is placed in the EPUB, DOCX, HTML, and print builds with its alt text, and left out of the Shunn builds (see [Images](#images)). Links are read as CommonMark reads them: the target may hold parentheses in pairs and a title, so `[Foo](https://en.wikipedia.org/wiki/Foo_(bar))` and `[Foo](https://example.com "Title (x)")` both print `Foo`. Text that is not a link, such as `[Aside](not a link)`, prints as written, and so does a link inside code. A link never runs across a blank line, a scene break, a heading, or the start of a block quote. |
| `&mdash;`, `&nbsp;`, `&#8212;`, `&#x2014;`, and other HTML character references | The character the reference names (`—`, a no-break space), as in CommonMark: any name in the HTML5 list, or a decimal or hexadecimal number, ending in `;`. Anything else, such as `&copy` without the `;`, prints as written, and a reference to a control character other than a tab or line break prints the replacement character U+FFFD. Word and character counts read references the same way; the `.shunn.md` build keeps them as written. |
| `<https://example.com>` and `<name@example.com>` autolinks | The address, without the angle brackets, with nothing in it read as markdown (the `.shunn.md` build keeps them). Word and character counts read it the same way. |
| `[^1]` footnote markers and `[^1]: The note.` footnote definitions | Footnotes, numbered in each chapter in the order of their first marker: linked notes after the chapter in EPUB, HTML, and print, real footnotes in DOCX, and numbered notes under a Notes heading in the Shunn builds (see [Footnotes](#footnotes)). A marker with no definition prints as written. |
| `>` blockquote paragraphs | A block quotation, indented on both sides: `<blockquote>` in EPUB, HTML, and print, the `Quote` style in DOCX, a half-inch block indent in the Shunn DOCX, and kept `>` markers in the `.shunn.md` build. Consecutive quoted paragraphs share one quotation with space between paragraphs, and nested `>>` markers are read as one level. |

Lists, tables, reference-style links (`[text][label]`), and HTML tags other than comments are not converted and appear as their literal text. Keep book prose to paragraphs, emphasis, scene breaks, images, and footnotes.

### Images

An image in chapter or matter prose, `![alt text](path)`, is placed in the EPUB, DOCX, HTML, and print builds, with its alt text. Use it for a picture book's finished spreads, a chapter book's spot illustrations, a map, or a frontispiece on a matter page:

```markdown
![Bo and Nana Bracken at the door of the sett, looking up at the moon](../art/spread-01.png)

Every night, before bed, Bo and Nana Bracken stood at the door of the sett and looked up.
```

The path is read as a markdown viewer reads it: from the file that holds the image, so a chapter in `chapters/` names `../art/spread-01.png`, or from the project root when it starts with `/` (`/art/spread-01.png`). `%20` and other %-escapes are decoded, a query or fragment (`?raw=true`, `#top`) is left off, and a path with spaces can go in angle brackets (`![Map](<../art/the map.png>)`). The image must be what an [EPUB cover](#epub) must be: a `.gif`, `.jpeg`, `.jpg`, `.png`, or `.webp` file inside the project, no larger than 50 MiB, not a symlink, and holding the image its extension names. Alt text is read as plain text, so emphasis in it prints as its words. When the description wraps inside a block quote, the quote markers stay out of the alt text.

- **A line of its own.** An image alone on its line (or several images, with nothing else) is set as a figure, centred on a line of its own, and splits the paragraph around it. An image inside a line of text is set inline, in the line.
- **EPUB.** Each image file is stored once, as `images/figure-N`, listed in the manifest, and set with `<img alt="...">`; a figure is a `<figure>`. `style.css` keeps every image within the page and centres a figure. The accessibility metadata adds a visual access mode, and alternative text when every image has alt text.
- **DOCX.** Each image file is stored once in `word/media/` and set as an inline picture with the alt text as its description, at its size at 96 dpi, scaled down to fit 6 by 8 inches. A figure takes the centred `Figure` style. Older versions of Word do not show WebP images.
- **HTML and print.** Each image is set in the page as a `data:` URI, so the review copy and the print interior stay one file each, no wider than the text. In vertical EPUB, HTML and print books, images scale to fit both the width and height of the page. A figure takes no paragraph label in the review copy, so the labels of the paragraphs around it do not change.
- **Left out.** The Shunn builds, the narration script, and word counts leave images out. Emphasis around an omitted image disappears with it. A caption in the same emphasis keeps its formatting, including inside a block quote. A line break separating it from an omitted image goes with the image. If the caption continues on both sides of an image-only line, it keeps one break between the surviving lines. Outside emphasis, the figure still separates paragraphs. The [post build](#serial-episodes-post) leaves them out too, with an `image-left-out` warning for each, because a serial site takes images through its own editor and a `data:` image in a pasted fragment is not portable. The markdown build keeps them as written.

`story validate` reports an image that is not such a file with an `invalid-image` warning that gives its lines, and warns with `remote-image` about a web address (`http://`, `https://`, or `//`): builds never fetch one, so save the image in the project. A build that cannot place an image leaves it out and goes on, with an `image-left-out` warning; to stop instead, promote either warning with [`severity`](cli-reference.md#defaults-and-severity-from-storymd). So does an image in a footnote, which builds set as text only, and an image that would take a build's images past 360 MiB in the HTML and print builds, which set the whole image in the page at each use, or 1 GiB in an EPUB or DOCX, which store each file once. `story validate` warns about an image in a footnote too:

```text
warning: chapters/chapter-01.md image ../art/spread-01.png does not exist, so it is left out [image-left-out]
```

### Footnotes

A footnote is a marker in the prose and a definition anywhere in the same chapter or matter page, as GitHub and Pandoc write them:

```markdown
The keeper logged the light at dusk.[^log]

[^log]: The lighthouse log, kept since 1822, records every lighting.
```

A definition runs on over the lines below it until a blank line, so a note is one paragraph; use a backslash or two spaces at a line's end for a line break in it. GitHub and Pandoc read a line indented four spaces after a blank line as the note's next paragraph, but builds read it as prose, since a writer may indent every paragraph. Labels match in any letter case, hold no spaces, and need not be numbers: the builds number the notes in each chapter from 1, in the order of their first marker, so a note referenced twice keeps its number. A definition is no paragraph of the text, and its words do not count toward the word count.

- **EPUB.** Each marker is a raised number linked to the note (`epub:type="noteref"`), and the notes follow the chapter as footnote asides (`epub:type="footnote"`), which most reading systems show as a pop-up. Each note's number links back to its first marker.
- **HTML and print.** The notes follow the chapter under a Notes heading, each linked to and from its first marker. The notes take no paragraph labels in the review copy.
- **DOCX.** Real Word footnotes, at the foot of the page. Word numbers footnotes through the whole document, not per chapter, and a marker that repeats a note gets a footnote of its own with the same text.
- **Shunn.** Standard manuscript format has no footnotes, so each marker is the note's number, raised in the DOCX and PDF and in brackets (`[1]`) in the `.shunn.md` build, and the notes follow the chapter under a centred Notes heading.
- **Post.** The [post build](#serial-episodes-post) numbers the notes per chapter after the episode, under a rule and the Notes heading, and before the author's note. In the HTML fragment each marker is a raised number linked to its note, and each note links back. In the `.txt` file each marker is `[1]` and each note starts with `1.`.
- **Narration and markdown.** The narration script drops the markers and leaves the notes out. The markdown build keeps the markdown as written, in one file, so two chapters that both use `[^1]` share one label there: a markdown viewer links both markers to the first note. Give notes labels unique to the book (`[^lamp-log]`) if the markdown build is read in a viewer.

The heading is the `footnotes` [label](#build-labels) in the book's language (`Notes` in English). `story validate` warns with `missing-footnote` about a marker with no definition, which builds print as written, and with `unused-footnote` about a definition no marker references, which builds leave out, or a label defined twice, where builds use the first definition.

### Typesetting other scripts

The book's `language` decides its script: the tag's script subtag when it has one (`sr-Latn`, `zh-Hant`), else the language's usual script (`ja` is Japanese, `zh-TW` and `yue` Traditional Chinese, `cmn` Simplified, `ru` Cyrillic, `fa` and `prs` Arabic, `chr` Cherokee) or its script in the tag's region (`az-IR`, `uz-AF`, and `ku-IQ` are Arabic), else Latin. The tag is read as the language packs read it, the same on every runtime: an old or three-letter code counts as its modern one (`iw` is Hebrew, `jpn` Japanese), and `zh-yue` is Cantonese. Only the subtag right after the language is a script, so an extension or private-use subtag (`ar-u-nu-latn`, `en-x-hani`) never changes it. A Latin-script book builds exactly as an English one does. For other scripts:

- **Fonts.** The HTML review copy, the print interior, and the EPUB name serif fonts for the script: system fonts on macOS, Windows, and Android first, then Noto, then the generic `serif`. Japanese, for example, is `"Hiragino Mincho ProN", "Yu Mincho", YuMincho, "MS Mincho", "Noto Serif JP", "Noto Serif CJK JP", serif`. There are stacks for Japanese, Simplified and Traditional Chinese, Korean, Arabic, Hebrew, Devanagari, Thai, Cherokee, and Cyrillic and Greek; other scripts use the Latin stack, and the browser finds each missing character in a font of its own. An EPUB in a Latin script has no stylesheet, so the reader's own font applies, unless a [build style](#build-styles) sets one; another script's EPUB adds `style.css` with the font stack.
- **Capitals.** Small caps, the print interior's enlarged first letter, and italic running heads need a script with capitals and italics. A script without them, such as Japanese, Chinese, Arabic, Hebrew, Devanagari, or Thai, leaves them out. `ja-Latn` (romaji) keeps them.
- **DOCX.** Any `language` but `en` is written, in its usual form (`jpn` as `ja`, `zh-hant-tw` as `zh-Hant-TW`), as Word's language for the text (`w:lang`), with its East Asian or complex-script language too where the script needs one, so Word checks spelling and breaks lines for it. Japanese, Chinese, and Korean text uses MS Mincho, SimSun (Simplified), PMingLiU (Traditional), or Batang; Hindi uses Mangal and Thai Tahoma. A right-to-left book marks every paragraph, run, and the section right to left, and bold and italic reach complex-script text.

#### Vertical text

`writing-mode: vertical` in `story.md` sets a book in columns read top to bottom, right to left, as Japanese and Chinese novels often are, and Korean ones can be:

```yaml
language: ja
writing-mode: vertical
```

The EPUB adds `writing-mode: vertical-rl` (and the older `-epub-writing-mode`) in `style.css` and turns its pages right to left (`page-progression-direction="rtl"`), with `<meta name="primary-writing-mode" content="vertical-rl"/>` in the package for Kindle. The HTML review copy and the print interior set `writing-mode: vertical-rl`, and the print interior opens from the right like a right-to-left book: chapters start on left-hand pages and the running heads swap sides. The DOCX section is set `tbRl`, Word's vertical layout. Render a vertical print interior with an engine that sets vertical text, such as [Vivliostyle](https://vivliostyle.org/) or Prince.

Only Japanese, Chinese, and Korean can go vertical: `ja`, `zh` (and `zh-Hant`, `zh-TW`, `yue`, `cmn`, `lzh`), `ko`, or a tag with a `Jpan`, `Hani`, `Hans`, `Hant`, `Kore`, or `Hang` script subtag. For any other language, `story validate` reports `unsupported-writing-mode` and builds ignore the field:

```text
error: story.md writing-mode vertical needs a language set in vertical columns, such as ja, zh, zh-Hant, or ko; en is set horizontally, so builds ignore it [unsupported-writing-mode]
```

Traditional Mongolian (`mn-Mong`) is vertical too, but its columns run left to right (`vertical-lr`), which the builds do not set yet; `validate` says so with the same code.

### Reproducible builds

Builds are deterministic: the same sources produce byte-identical files. If the runtime lacks sorting, number formatting or plural rules for the book’s language, it uses English for the missing rules on every machine. The HTML, print, narration, metadata, twee, ink, and codex builds contain no dates or timestamps (an HTML build prints a `--stamp` label only when you pass one), so a diff between two builds shows only what changed in the book. EPUB and DOCX packages date every ZIP entry 1980-01-01, and drop control characters that XML does not allow. Entries are compressed by the CLI's own deflate encoder rather than the runtime's zlib, so Bun, Node, and the bundled fallback write the same bytes, and their names carry the ZIP UTF-8 name flag; the EPUB `mimetype` entry stays first and uncompressed as the OCF container format requires, and the cover and the images the prose places, compressed already, are stored as they are. The EPUB `dcterms:modified` date comes from the `SOURCE_DATE_EPOCH` environment variable (whole seconds since the Unix epoch) when it is set, and is `2000-01-01T00:00:00Z` otherwise, including when the value is not a whole number of seconds or falls after the year 9999:

```shell
SOURCE_DATE_EPOCH=1700000000 story build . --format epub
```

That build records `2023-11-14T22:13:20Z` as the modified date. Set `SOURCE_DATE_EPOCH` when a retailer or reader app needs a real publication timestamp.

## Build a synopsis

`story synopsis` assembles a synopsis scaffold from the project's own files. It invents nothing, so it is only as good as your arc files.

```shell
story synopsis .
```

On *The Last Ember*:

```markdown
# Synopsis: The Last Ember

Logline: In a world where magic flows from living embers — fragments of a dying god's heart — Sera Voss returns to the Ashen Citadel to reclaim her birthright from Lord Maren, the usurper who murdered her parents and seized control of the Northern Reach.

## Sera's Reclamation

Sera and Kael have survived twelve years in the Whispering Vale. The embers are fading — even in the Vale, the wild motes grow dimmer each season.

Sera gathers information, allies, and ember power. She discovers the ember well beneath the citadel isn't just sealed — it's being drained.

Because Sera infiltrates the citadel through the Whisper Gate. Sera chooses to unseal the ember well and release its power back into the land rather than claim it.
```

The scaffold is built from:

1. **Logline**: the first sentence of the `## Synopsis` section in `story.md`, or `No logline recorded.` when that section is empty or holds only the starter text that `init` or `import` wrote.
2. **One section per arc** in `plot/arcs/`, in file-name order, headed with the arc's `name`. With `--pages 1` it takes:
   - the first two sentences of its `## Setup` section,
   - the first two sentences of its `## Rising Action` section,
   - a line starting `Because`, followed by the first sentence of `## Climax` and the first sentence of `## Resolution`. When the climax starts with a common opener such as `The`, `A`, `She`, `They`, `It`, or `When`, that word is lowercased (`Because she chooses...`); a name keeps its capital (`Because Sera infiltrates...`). Only a whole word is lowercased, so `A.J.` and `He-Man` keep theirs.

Sections an arc does not have are skipped; an arc with none of them gets only its heading. The starter sentences that `story add arc` writes (`Initial state and inciting pressure.`, `First escalation.`, and so on) are skipped too, so an unfilled arc adds nothing but its heading. An arc without a `name` is headed with its file name in title case.

With `--pages 3` each arc takes up to four Setup sentences, eight Rising Action sentences, and two sentences each from Climax and Resolution. On *The Last Ember* that adds two more Setup sentences, four more Rising Action sentences, and a second sentence of climax and of resolution to the `Because` line.

Sentences end at `.`, `?`, `!`, or `…` followed by a space, and a full stop inside closing quotes (`"Run."`) ends one too. A period after a title or initial (`Dr`, `Mr`, `Mrs`, `Ms`, `St`, `Mt`, `Jr`, `Sr`, `Prof`, `Capt`, `Gen`, `Col`, `Lt`, `Sgt`, `Rev`, `Fr`, `e.g.`, `i.e.`, a single letter, or a dotted initialism such as `U.S.`) never ends a sentence. After `No.`, `vs.`, `etc.`, `a.m.`, or `p.m.` the sentence ends unless the next word starts in lower case or with a digit, so `No. 5` and `9 a.m. sharp` continue while `She leaves at 9 a.m. Then the tide turns.` is two sentences, and a final sentence with no closing punctuation gets a period. In a list, each item counts as one sentence, without its bullet or number, and gets a period if it has no closing punctuation. A book in another language splits at its own stops and quote marks (`。`, `؟`, `।`, `« … »`); see [Sentences and dialogue in other languages](continuity.md#sentences-and-dialogue-in-other-languages).

| Option | Effect |
|--------|--------|
| `[path]` or `--path <path>` | Project root. Defaults to the current directory. |
| `--pages <n>` | `1` (the default) for a 500-word budget, or `3` for 1,500 words. Any other value is an error. |
| `--out <file>` | Write the synopsis to this file instead of printing it. |

When the scaffold runs over budget, it is cut back in steps until it fits:

1. Every arc's rising action is dropped.
2. Every arc's resolution is dropped.
3. The text is truncated at the word limit and ends with `…`. Headings and paragraph breaks before the cut are kept, and a heading left with nothing under it is dropped.

A 3-page synopsis therefore takes more from each arc and keeps detail that a 1-page synopsis drops.

<!-- replay: the-last-ember -->
```shell
story synopsis . --pages 3 --out submission/synopsis-3-page.md
```

```text
Wrote synopsis to ~/stories/the-last-ember/submission/synopsis-3-page.md
```

The result is a draft, not submission copy. Literary agents expect present tense, the main characters' names in capitals on first use, and the ending, all in polished prose. The [`submission`](../skills/submission/SKILL.md) skill generates both lengths into `submission/`, then rewrites them. If the scaffold is thin, fill the arcs' Setup, Rising Action, Climax, and Resolution sections with the [`plot-structure`](../skills/plot-structure/SKILL.md) skill and run `story synopsis` again. See [Writing workflows](writing-workflows.md).

## Output paths and what is disposable

`--out` works the same way for `export`, `build`, `synopsis`, and `diagram`:

- A relative `--out` path is resolved against the **project root**, not your current directory. `story export ~/stories/the-salt-road --out dist/book.md` writes `~/stories/the-salt-road/dist/book.md`.
- A relative path must stay inside the project. `--out ../outside.md` is refused:

  ```text
  Refusing to access path outside project root: ~/stories/outside.md
  ```

- An absolute path can point anywhere, such as `--out ~/Desktop/the-salt-road.epub`.
- Missing parent folders are created. For a relative path, writing through a symlinked folder is refused. Writing onto a symlinked file is always refused.
- The output is written to a temporary file beside the target and renamed over it, so a failed write leaves the old file intact. An existing file keeps its permissions and a read-only one is refused (`Cannot write to dist/manuscript.md: permission denied`). An `--out` file that is a hard link to another file is replaced by a new file with the same permissions, and the file it was linked to is left unchanged. When that replacement fails, the error reads `Cannot replace hard-linked <path>: <code>`.
- An existing output file is overwritten without asking, but project source never is. `--out` naming `story.md`, `style-sheet.md`, `progress.md`, or a path under `characters/`, `chapters/`, `scenes/`, `worldbuilding/`, `plot/`, `continuity/`, `glossary/`, `matter/`, or `research/` is refused:

  ```text
  Refusing to write generated output to chapters/chapter-01.md: it is project source. Use a path such as dist/ instead
  ```

  Folder names match in any letter case, so `Chapters/x.md` is refused too, and a path through a symlinked folder is checked against the real folder it points to: with `lnk` linked to `chapters`, `--out lnk/x.md` is refused. The real path is compared in any letter case too, on every system, so on a case-insensitive disk such as the macOS default an absolute path typed in another case (`/users/me/book/chapters/x.md` for a project at `/Users/me/Book`) is refused. On a case-sensitive disk this errs on the safe side: a sibling folder that differs from the project only in case is refused as well. Names are also compared as a disk may read them, on every system (see the `.git` rule below), so `story.md.`, `story.md::$DATA` (the file's text on NTFS), `chapters::$INDEX_ALLOCATION/x.md`, `chapters` with a zero-width character in it, and the NTFS short names `CHAPTE~1/x.md` and `STYLE-~1.MD` are refused too. The hashed short name NTFS falls back to once four names in a folder start with the same six letters (`CH1A2B~1`) is not recognised.
- The files `story.md` names for a build to read, the `cover` image and the `build-style` `css` stylesheet, are refused the same way, in any letter case, as a disk may read their names, through a symlinked folder, and wherever they are, outside the project too, so `--out cover.png` cannot replace the cover:

  ```text
  Refusing to write generated output to art/cover.png: story.md names it as the cover. Use a path such as dist/ instead
  ```
- A path inside a `.git` folder, typed in any letter case or reached through a symlinked folder, is refused for every `--out`, so a build can never replace a repository's own files such as `.git/config`. Every name a disk reads as `.git` counts too: `.git.` and `.git ` (Windows, vfat, and exFAT drop trailing dots and spaces), the short name `GIT~1`, a name with a stream after a colon such as `.git::$INDEX_ALLOCATION` (NTFS reads it as the folder itself), and `.git` with zero-width or other ignorable characters in it, such as a zero-width non-joiner (U+200C) after the `g` (HFS+ leaves those characters out when it looks a name up). These count on every system, since Linux reaches the same disks through WSL's `/mnt/c`, a USB stick, or an `hfsplus` mount. Only the folders below the project (or, for a path outside it, below the folder the two share) are checked, so a book that itself sits inside a folder named `.git` still builds to its own `dist/`:

  ```text
  Refusing to write generated output to .git/config: it is inside a .git folder. Choose a path outside .git
  ```
- The skill-owned folders `feedback/`, `submission/`, `publishing/`, and `adaptations/` take a new generated file, such as the synopsis draft in `submission/`, but an existing file there is never replaced, because it may be a reader's notes or a draft you have since rewritten. Delete it first to regenerate it:

  ```text
  Refusing to overwrite submission/synopsis-1-page.md: files in feedback/, submission/, publishing/, adaptations/ may hold hand-written work. Delete it first to regenerate it, or use a path such as dist/ instead
  ```
- `--out` must name a file, except for `--format codex`, which takes a folder (see [Story bible site](#story-bible-site-codex)). `--out dist`, an existing folder, or any path ending in `/` is refused with `--out <path> is a directory: give a file path`, whether or not the folder exists yet; an empty `--out` is refused with `--out needs a file path`.

Treat everything in `dist/` as disposable. It is regenerated from the markdown on every build, so never edit a built file to fix the book: change the chapter or matter file and build again. `story validate` and `story links` do not read `dist/`, and `story rename` and `story remove` never rewrite references inside it. `story init` and `story import` write a `.gitignore` that lists `dist/` when the project has none. They never edit an existing one, and print a note when it does not ignore `dist/`: add the line yourself unless you want to commit a particular build. A project created by an older version or by hand needs the line added too.

`submission/` is different. The `submission` skill keeps hand-edited package files there, such as the rewritten synopsis and the query letter. The CLI does not validate `submission/`, and builds never include it.

## Common errors

| Message | Cause | Fix |
|---------|-------|-----|
| `A story title is required` | `story import` without `--title` | Add `--title "Your Title"`. |
| `A story title must be a single line` | The title holds a line break, U+2028, or U+2029 | Put the title on one line. |
| `Cannot derive a story id from title ...` | The title has no ASCII letters or digits, and no Cyrillic or Greek to transliterate | Pass `--dir` with an ASCII folder name; the story id comes from the folder name. |
| `Unsupported tense "<tense>": ...` | `--tense` is not `past`, `present`, `future`, or `mixed` | Use one of those values. |
| `Refusing to import symlinked source: <path>` | The source, or a document inside a source folder, is a symlink | Import the real file or folder. |
| `Import source not found: <path>` | The source path is wrong | Check the path; it is relative to the current directory. |
| `<source> is already a story project (it has story.md); ...` | The source folder is a Story Skills project, not a draft | Point `import` at the manuscript files. |
| `No markdown, text, Word, OpenDocument, or EPUB files found in <dir>` | The folder has no `.md`, `.markdown`, `.txt`, `.docx`, `.odt`, or `.epub` files at its top level | Point at the folder that contains the chapter files. |
| `No chapter content found in import source` | Every document was empty after frontmatter was removed | Check the source files. |
| `Cannot import <file>: it is a zip archive ...`, `... not valid UTF-8 text ...` | The source is a zip other than a `.docx`, `.odt`, or `.epub`, such as a Pages file, a binary file, or text in another encoding | Save or export it as a `.docx` or `.odt`, or as UTF-8 markdown or plain text. |
| `Cannot import <file>.docx: it is not a readable zip file ...`, `... is password-protected ...`, `... is damaged ...` | The `.docx` is not a Word document, is locked with a password, or is damaged | Open it in Word or another editor and save it again as a `.docx`, without a password. |
| `Cannot import <file>.odt: ...` or `Cannot import <file>.epub: ...` | The `.odt` is not an OpenDocument text, the `.epub` is not an EPUB or is locked with DRM, or either is password-protected or damaged | Save the `.odt` again from your word processor, without a password. Export the `.epub` again, or import the manuscript the ebook was made from. |
| `<dir> already exists. Use --force to import into it: ...` | The import target exists | Choose another `--dir`, or use `--force`, which replaces its chapters after saving them in snapshot `before-import-<n>`. |
| `... The import stopped before deleting any chapter: it could not save the project as snapshot before-import-<n> first` | `import --force` could not save the project before deleting its chapters, often because a chapter is not UTF-8 text | Fix the problem the message names, then import again. No chapter was deleted. |
| `Cannot import: chapters/<file> ..., so the snapshot import --force takes before replacing the chapters cannot keep it, ...` | A `chapter-NN.MD` file, or a symlink or folder named like a chapter, is in `chapters/` | Rename, move, or delete it, then import again. Nothing was changed. |
| `Cannot import: chapters is a symlink, ...` or `... chapters is not a folder, ...` | The `chapters` entry of a project that `import --force` would replace is a symlink or a file | Replace it with a folder of chapter files, then import again. Nothing was changed. |
| `<path> is not a story project: missing story.md` | The project path is wrong | Pass the folder that contains `story.md`. |
| `No chapters found to export` | The project has no chapter files | Add chapters first. |
| `Duplicate chapter number N: ...` | Two chapters share a `number` | Renumber one of them, then run `story reindex .`. |
| `... matter file names must be kebab-case to build` | A `matter/` file name is not kebab-case | Rename the file to a kebab-case name, such as `about-me.md`, then run `story reindex .`. |
| `story.md cover <path> ...` | The cover path is missing, outside the project, holds a control character, or is not a supported image, or the file cannot be read or its contents are not the image its extension names | Fix `cover` in `story.md`, or remove it; save the cover again, or rename it to match its format. |
| `<file>: a matter page needs a title to build` | A `matter/` page with text has a blank `title` | Give the page a `title`. |
| `Unsupported build format: <name>. ...` | An unknown `--format` | Use `markdown`, `epub`, `docx`, `shunn`, `html`, `print`, `narration`, `metadata`, `fountain`, `twee`, `ink`, `ics`, `codex`, or `post`. |
| `Refusing to write the codex into <path>: it holds other files. ...` | `--format codex` with an `--out` folder that already holds files from something else, such as `dist` | Use a new or empty folder, such as `dist/codex`. |
| `Cannot build twee until these are fixed: ...` or `Cannot build ink ...` | A chapter's `choices` is malformed or leads to a missing chapter, a chapter file name is not kebab-case, or `ifid` is malformed | Fix each listed problem; `story validate` and `story links` report most of them too. |
| `Unsupported trim size: <size>. ...` | An unknown `--trim` with `--format print` | Use `5x8`, `5.25x8`, `5.5x8.5`, `6x9`, or `a5`. |
| `Unsupported paper: <paper>. ...` | An unknown `--paper` with the Shunn PDF or DOCX | Use `letter` or `a4`. |
| `--paper applies only to --format shunn --pdf and --format docx --shunn ...` | `--paper` with another build | Leave it out, or use `--trim` to size a print interior. |
| `--include-pending applies only to builds that print matter pages; --format <name> prints none` | `--include-pending` with a build that has no matter pages, such as Shunn, metadata, or codex | Leave it out. |
| `Unsupported synopsis length: <n>. Supported pages: 1, 3` | An unsupported `--pages` value | Use `1` or `3`. |
| `Refusing to access path outside project root: <path>` | A relative `--out` that leaves the project | Use a path inside the project, or an absolute path. |
| `<path>: Refusing to write through symlink` | The `--out` file is a symlink | Delete the symlink or choose another file. |
| `Refusing to write generated output to <path>: it is project source. ...` | `--out` names a project file or a path inside an entity folder | Write to `dist/` or another folder outside the project source. |
| `Refusing to write generated output to <path>: it is inside a .git folder. ...` | `--out` names a path inside a `.git` folder | Write to a folder outside `.git`, such as the project's `dist/`. |
| `Refusing to write generated output to <path>: story.md names it as the cover. ...` (or `as the build-style css`) | `--out` names the cover image or the extra stylesheet | Write to `dist/` or another file. |
| `Refusing to overwrite <path>: files in feedback/, submission/, ... may hold hand-written work. ...` | `--out` names an existing file in a skill-owned folder | Delete the file first if you mean to regenerate it, or write to `dist/`. |
| `--out <path> is a directory: give a file path` | `--out` names a directory, such as `dist` | Add a file name, such as `dist/book.epub`. |
| `Cannot export: fix this file first ...`, `Cannot build: ...`, or `Cannot build a synopsis: ...` | An entity file, registry, or `story.md` fails to parse | Fix the listed files; `story validate` reports them too. |
| `<file>: chapter number must be a positive integer to build` | A chapter's `number` is set but is not a positive integer, such as `three` or `0` | Set `number` to the chapter's number. |

## See also

- [Project format reference](project-format.md) for every `story.md`, chapter, and matter field.
- [CLI reference](cli-reference.md) for every command and option.
- [Writing workflows](writing-workflows.md) for drafting, revising, and preparing a submission.
- [Automation and CI](automation.md) for running checks in GitHub Actions.
- [Documentation index](README.md): every page, by audience and task
