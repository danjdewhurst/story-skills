# Project format reference

This page is the file-format contract for a Story Skills project (schema v2): every file and directory, every frontmatter field the tools read, how registries and cross-references work, and how to upgrade an older project. Use it when you hand-edit project files, write tooling against them, or need to know exactly what `story validate`, `story links`, and `story continuity` enforce.

For the ideas behind the format, read [Core concepts](concepts.md). For command syntax, read the [CLI reference](cli-reference.md).

**On this page**

- [Principles](#principles)
- [Project layout](#project-layout)
- [Identifiers and filenames](#identifiers-and-filenames)
- [Frontmatter syntax](#frontmatter-syntax)
- [Markdown bodies and word counts](#markdown-bodies-and-word-counts)
- [Story file](#story-file)
- [Characters](#characters)
- [Worldbuilding](#worldbuilding)
- [Plot](#plot)
- [Chapters](#chapters)
- [Scenes](#scenes)
- [Continuity](#continuity)
- [Glossary](#glossary)
- [Optional files](#optional-files)
- [Registries](#registries)
- [References and backlinks](#references-and-backlinks)
- [Dates and times](#dates-and-times)
- [Analysis views](#analysis-views)
- [Allowed values](#allowed-values)
- [Scanning limits and safety](#scanning-limits-and-safety)
- [JSON schema](#json-schema)
- [Migrating older projects](#migrating-older-projects)

## Principles

- **Plain markdown.** Every file is markdown with a YAML frontmatter block. There is no database and no generated story content. Git, any editor, and any agent can read the project.
- **One entity per file.** Each character, location, chapter, scene, and so on is its own file. The filename (without `.md`) is the entity's id.
- **Frontmatter is the machine layer; the body is for people.** The CLI reads and checks frontmatter. Bodies hold prose and notes, and the CLI reads only a few named sections.
- **Registries are generated.** Each directory's `_index.md` table is rebuilt from the entity files with `story reindex`. Do not maintain registry rows by hand.
- **`story.md` marks the project root.** Every command except `init` and `import` expects it directly inside the project path (the current directory, a `[path]` argument, or `--path`); the CLI does not search parent directories. It must declare `schema-version: 2`.

## Project layout

A full project looks like this. Only the files in the [required-paths table](#required-paths) below must exist; entity folders, entity files, `dist/`, and paths marked optional can be absent. A missing required path makes `story validate` report `Missing required path`.

```text
story.md                          story bible and project metadata
style-sheet.md                    optional: house style, read by story prose
progress.md                       optional: word-count session log
characters/
  _index.md                       character registry
  <character-id>.md
worldbuilding/
  _index.md                       world registry
  locations/<location-id>.md
  systems/<system-id>.md
  factions/<faction-id>.md
  artifacts/<artifact-id>.md
plot/
  _index.md                       plot registry
  timeline.md                     story timeline
  arcs/<arc-id>.md
chapters/
  _index.md                       chapter registry
  chapter-01.md
scenes/
  _index.md                       scene registry
  chapter-01-scene-01.md
continuity/
  state.md                        durable character, object, and knowledge state
  exemptions.md                   optional: dismissed findings
  motifs.md                       optional: skill-owned, no check reads its status
  theme-audit.md                  optional: skill-owned, no check reads its verdict
  questions/_index.md
  questions/<question-id>.md
  promises/_index.md
  promises/<promise-id>.md
  clues/_index.md
  clues/<clue-id>.md
glossary/
  _index.md                       glossary registry
  terms/<term-id>.md
matter/                           optional: front and back matter
  _index.md
  <matter-id>.md
research/                         optional: research notes
  _index.md
  <research-id>.md
feedback/round-<N>/*.md           optional: skill-owned, not read by the CLI
feedback/briefs/*.md              optional: skill-owned, not read by the CLI
submission/*.md                   optional: skill-owned; only story submissions reads tracker.md
publishing/*.md                   optional: skill-owned, not read by the CLI
adaptations/                      optional: skill-owned, not read by the CLI
dist/                             optional: disposable output of story build
.github/                          optional: copied GitHub templates, not read by the CLI
.gitignore                        optional: written by story init, only checked for a dist/ rule
```

`story init` creates every directory and registry above except `matter/`, `research/`, `feedback/`, `submission/`, `publishing/`, `adaptations/`, and `.github/`, plus `story.md`, `style-sheet.md`, `plot/timeline.md`, `continuity/state.md`, and a `.gitignore` (see [init](cli-reference.md#init)). It creates no entity files, and none of `progress.md`, `continuity/exemptions.md`, `continuity/motifs.md`, `continuity/theme-audit.md`, or `dist/`.

`story export` writes `dist/manuscript.md` by default. Like everything in `dist/`, it is disposable output, not part of the project.

### Required paths

`story validate` requires these files:

| Required file | Kind |
|---------------|------|
| `story.md` | project metadata |
| `characters/_index.md`, `worldbuilding/_index.md`, `plot/_index.md`, `chapters/_index.md`, `scenes/_index.md`, `glossary/_index.md` | registries |
| `continuity/questions/_index.md`, `continuity/promises/_index.md`, `continuity/clues/_index.md` | registries |
| `plot/timeline.md` | story timeline |
| `continuity/state.md` | continuity state |

Entity folders such as `worldbuilding/locations/`, `plot/arcs/`, and `glossary/terms/` are not required. Git does not track empty folders, so a fresh clone of a new project lacks them and still validates; `story add` creates a folder when it writes the first entity into it.

### Files the tools ignore

The CLI reads only the files described on this page. Two kinds of extra file produce a warning from `story validate`:

- A `.md` file at the project root other than `story.md`, `style-sheet.md`, and `progress.md`. This includes a `README.md`, and a `manuscript.md` written there with `story export --out manuscript.md`; the default export path, `dist/manuscript.md`, avoids the warning.
- A `.md` file in a subdirectory of an entity directory, such as `characters/minor/old-nell.md`. Entity directories are flat.

```text
warning: notes.md is not part of the story project model and is ignored [stray-file]
warning: characters/minor/old-nell.md is nested inside an entity directory and is ignored [nested-file]
```

Some skills keep their own working files in the project. The CLI ignores these without a warning:

- `continuity/motifs.md` and `continuity/theme-audit.md`, written by the [theme-craft skill](../skills/theme-craft/SKILL.md)
- `feedback/round-<N>/`, written by the [feedback-triage skill](../skills/feedback-triage/SKILL.md) (and by the [reader-panel skill](../skills/reader-panel/SKILL.md) for simulated rounds, whose files carry `source: simulated`), and `feedback/briefs/`, where the [editorial-review skill](../skills/editorial-review/SKILL.md) saves sensitivity-reader briefs
- `submission/`, written by the [submission skill](../skills/submission/SKILL.md)
- `publishing/`, where the [publishing skill](../skills/publishing/SKILL.md) keeps `launch-plan.md`, `retailer-copy.md`, `rights.md`, and `one-sheet-<right>.md`
- `adaptations/`, where the [adaptation skill](../skills/adaptation/SKILL.md) keeps audiobook, screenplay, picture-book, comics, and interactive-fiction working files (`adaptations/audiobook/`, `adaptations/screenplay/`, and so on). Screenplay and interactive sources use their own extensions (`.fountain`, `.ink`, `.twee`).

Any other directory that is not an entity directory (for example `notes/` or `images/`) is ignored without a warning too. So is `.github/`, where you copy the workflows and the `ISSUE_TEMPLATE/manuscript-note.yml` issue form from [`templates/github/`](../templates/github/); recursive scans skip every directory whose name starts with `.`. [Automation](automation.md) covers those templates.

## Identifiers and filenames

An entity's id is its filename without `.md`. Frontmatter never carries a separate `id` field. Ids must be kebab-case: lowercase ASCII letters and digits in groups joined by single hyphens (`sera-voss`, `chapter-03`, `ember-magic`). `story validate` reports `filename id must be kebab-case` otherwise.

When `story add`, `story rename`, or `story init` derives an id from a name, it:

1. transliterates Cyrillic and Greek letters (`Пётр` becomes `petr`, `Ολυμπία` becomes `olympia`; see [Transliteration](#transliteration)),
2. strips accents (`Élan` becomes `elan`) and spells out Latin letters that have none to strip (`Æthelred` becomes `aethelred`, `Søren` becomes `soren`, `Straße` becomes `strasse`, and likewise `ł`, `đ`, `ð`, `þ`, and `œ`),
3. drops straight and curly apostrophes (`Sera's Reclamation` becomes `seras-reclamation`),
4. lowercases, and
5. replaces every run of other characters with one hyphen and trims hyphens from the ends.

Names themselves are free text in any script, and ids stay ASCII so that filenames are portable. A name written only in a script with no transliteration table (`李明`, `محمد`, `דוד`, Thai, Devanagari, and the rest) leaves nothing to slug, so `story add --id` and `story rename --id` give the id by hand: `story add character "李明" --id li-ming` writes `characters/li-ming.md` with `name: 李明`. `--id` also overrides a transliteration you would spell differently (`story add character "Юлия" --id julia`). `story init --dir` does the same job for a story title. Chapter and scene ids come from their numbers, so they take `--number` or `--chapter`/`--scene` rather than `--id`.

Existing ids are never rewritten: transliteration only changes the id a new `add` or `rename` derives, and `story validate` accepts exactly the ids it accepted before.

Windows reserves the file names `con`, `prn`, `aux`, `nul`, `com1` to `com9`, and `lpt1` to `lpt9` with any extension, so a project with `characters/con.md` cannot be checked out there. `story init` and `story import` also refuse a project folder with such a name (`con.txt` included), a name ending in a dot or space, or a name containing `< > : " | ? *`. `story add` and `story rename` refuse those ids:

```text
Cannot use character id con: Windows reserves the file name con.md. Choose a longer name, such as "con character"
```

`story init` refuses them as a story id or as the name of the target folder:

```text
Cannot use story id con: Windows reserves the file name con. Choose a longer name, such as "con story"
```

`story validate` warns about an entity file that already has one:

```text
warning: characters/nul.md uses a file name Windows reserves, so the project cannot be checked out on Windows; rename the entity [windows-reserved-name]
```

The story id is derived the same way from the `title` in `story.md` (`The Last Ember` becomes `the-last-ember`), or from the project directory name when the title has no ASCII letters or digits. The story id is recomputed from the title on every run, so it is never transliterated: a Cyrillic or Greek title keeps the folder-name id it has always had. Neither is the folder name, so a project in `Проект-Book/` keeps the id `book`. `story init` without `--dir` names the folder after the story id: the title's ASCII slug when it has one (`Война и мир 2` goes in `2/`, the id `2`), or else the transliterated title (`Война и мир` goes in `voyna-i-mir/`, which then gives the story id). Registries and state files record it in their `story` field.

`story init` refuses a project whose title and folder name both lack ASCII letters or digits, but a project folder renamed later (a clone into `東京物語/`, say) can reach that state. Its story id is then a substitute: `story-` and eight hex digits hashed from the title (or from the folder name when there is no title), such as `story-d209412e` for `東京物語`. It is never transliterated, even for a Cyrillic or Greek title, since a later release that spells more letters would change it, and with it the build file names, the EPUB identifier, and the IFID. The title is hashed in Unicode normal form C, so the same title gives the same id on every system and in every release, and two titles give two ids. Like an id from the title, it changes with the title: `story reindex` writes it into the registries, and `story validate` reports `story-id-mismatch` where they still hold an older one. It names every build file, so `story validate` and `story build` warn about it (`substitute-story-id`); rename the folder with ASCII letters or digits to choose the id, then run `story reindex`.

Chapters and scenes use fixed filename patterns instead of names:

| Entity | Filename | Rule |
|--------|----------|------|
| Chapter | `chapter-{NN}.md` | `NN` is the chapter number. `story add chapter` pads it to two digits (`chapter-07.md`); larger numbers grow (`chapter-112.md`). Frontmatter `number` must equal the filename number. |
| Scene | `{chapter-id}-scene-{NN}.md` | For example `chapter-03-scene-02.md`. `story add scene` pads `NN` to two digits. Frontmatter `chapter` and `scene` must equal the filename parts. |

Because chapter and scene ids come from their numbers, `story rename chapter` and `story rename scene` change only the `title`; the id and filename stay the same. `story move` changes a chapter's number or a scene's chapter and position, renaming the files and rewriting the references to the old id. Renaming any other entity derives a new id from the new name and renames the file.

### Transliteration

One fixed table per script, the same for every language that uses it, so the same name always gives the same id:

- **Cyrillic** follows a simplified BGN/PCGN romanisation of Russian: `а б в г д е ё ж з и й к л м н о п р с т у ф х ц ч ш щ ы э ю я` become `a b v g d e e zh z i y k l m n o p r s t u f kh ts ch sh shch y e yu ya`, and the signs `ъ` and `ь` are dropped (`Хрущёв` becomes `khrushchev`). Letters other languages add take their usual forms: Ukrainian `є ye`, `і i`, `ї yi`, `ґ g`; Belarusian `ў u`; Serbian and Macedonian `ђ dj`, `ј j`, `љ lj`, `њ nj`, `ћ c`, `џ dz`, `ѓ gj`, `ќ kj`, `ѕ dz`; Bulgarian and Macedonian `ѐ e`, `ѝ i`. The Ukrainian apostrophe (`Мʼята`) is dropped like any other apostrophe. Because the table is shared, language-specific spellings are not applied: Ukrainian `и` is `i`, not `y`, and Bulgarian `щ` is `shch`, not `sht`, and Bulgarian `ъ` is dropped rather than written `a` (`България` becomes `blgariya`). Pass `--id` when you want them.
- **Greek** follows ELOT 743 (the Greek national standard the UN adopted), simplified to fixed values: `α β γ δ ε ζ η θ ι κ λ μ ν ξ ο π ρ σ/ς τ υ φ χ ψ ω` become `a v g d e z i th i k l m n x o p r s t y f ch ps o`, with the digraphs `ου ou`, `αυ av`, `ευ ev`, `ηυ iv`, `γγ ng`, `γξ nx`, and `γχ nch` (`Ευριπίδης` becomes `evripidis`). Two ELOT rules are simplified away: `αυ`, `ευ`, and `ηυ` stay `av`, `ev`, and `iv` before a voiceless consonant, where ELOT writes `af`, `ef`, and `if` (`Αύγουστος` is `avgoustos`, but `Ευθύμιος` is `evthymios`, not `efthymios`), and `μπ`, `ντ`, and `γκ` stay `mp`, `nt`, and `gk` at the start of a word, where ELOT writes `b`, `d`, and `g` (`Μπάμπης` is `mpampis`). Accents and breathings are dropped (`Ἀλέξανδρος` becomes `alexandros`); a diaeresis keeps two vowels apart, so `Αϋπνία` becomes `aypnia`.

A Cyrillic or Greek letter outside these tables, such as Kazakh `қ` or pre-reform `ѣ`, is never silently dropped: a name containing one is not transliterated at all, so `Қазақ` leaves nothing to slug and needs `--id`, just as before.

## Frontmatter syntax

Every entity file, registry, and state file starts with a frontmatter block between two `---` lines. A file without one fails with `is missing YAML frontmatter`. Skill notes kept beside them, such as `continuity/motifs.md` and `continuity/theme-audit.md`, may be plain markdown, as may an `_index.md` in a folder the CLI does not manage, such as `notes/_index.md`. A UTF-8 byte order mark and Windows line endings are accepted. A carriage return with no line feed after it fails with `Unsupported line break`, as YAML reads it as a line break inside the line.

The CLI uses its own YAML parser, which supports a deliberate subset of YAML:

| Construct | Example | Parsed as |
|-----------|---------|-----------|
| Plain scalar | `status: draft` | the string `draft` |
| Integer | `number: 3`, `number: 007` | the number `3`, `7` |
| Decimal | `travel-hours: 1.5` | the number `1.5` |
| Boolean | `sequel: true`, `sequel: True` | `true` for `true`, `True`, or `TRUE`; `false` for `false`, `False`, or `FALSE` |
| Double-quoted string | `title: "Dawn: Part One"` | JSON-unescaped string |
| Single-quoted string | `title: 'Night'`, `title: 'It''s Late'` | the text between the quotes, with `''` read as `'` |
| Empty value | `payoff:`, `payoff: ""`, `payoff: ~`, or `payoff: null` | an empty string |
| Empty list | `tags: []` | an empty list |
| Block list | `themes:` then `  - loyalty` (or `- loyalty` at the start of the line) | a list of scalars |
| Flow list | `themes: [loyalty, "grief, old"]` | a list of scalars |
| List of mappings | `relationships:` then `  - character: kael-voss` and `    type: sibling` | a list of objects |
| Literal block scalar | `summary: \|` then indented lines | the lines joined with line breaks |
| Folded block scalar | `summary: >` then indented lines | the lines joined with spaces; a blank line becomes a line break |
| Comment line | `# note` on its own line | ignored |
| Inline comment | `title: Ash # draft` | `Ash`; the comment is ignored |

Use these rules when editing frontmatter.

- Keys contain only letters, digits, `_`, and `-`. A duplicate key is an error.
- Every item of a list has the same indent, which may be none. The keys of a mapping item line up under its first key. Comment lines and blank lines may sit between items. A list inside a list item, or a mapping inside a mapping, is not supported, except a flow list as a mapping item's value (`  - filter-words: [sintió, vio]`).
- A list item needs a space after a key's colon to be read as a mapping, so `  - https://example.com/tides` stays a string.
- `#` starts a comment at the beginning of a line, or after a space or tab. `Issue#4` and `C#` keep their `#`, as does a `#` inside quotes: `title: "Ash # Ember"`.
- A block scalar's text is every following line indented past its key. `|` keeps the line breaks and `>` folds them into spaces; both end with one line break unless you write `|-` or `>-` (none) or `|+` or `>+` (keep trailing blank lines).
- Quote text that contains a colon followed by a space or tab, ends in a colon, or starts with `- ` or `? `. After a key, quote a lone `-` or `?` too. For example, write `title: "Dawn: Part One"`. A URL such as `https://example.com` needs no quotes. Also quote text starting with `@`, `%`, a backtick, a comma, `]` or `}`. In flow lists, quote entries that start with `?`, `|`, `>` or `#`, as in `themes: ["?what", "#draft", C#]`. A lone hyphen directly before a comma or `]` is text. For compatibility, the CLI still reads these plain values as text. `story validate` warns because other YAML readers may reject them or read them differently.
- A value that starts with `[` is a flow list, except a `[TODO` placeholder, which stays text. Quote other text that starts with `[`, `{`, `*`, `&`, `!`, `|`, or `>`, such as `note: "[sic] as written"`. Flow mappings (`{a: b}`), lists inside a flow list, anchors, aliases, and tags are not supported.
- Dates such as `2026-09-24` stay strings. So do YAML's other number forms (`1e21`, `0x1F`, `+5`, `.5`, `.inf`), which other YAML tools read as numbers, and the YAML 1.1 booleans `yes`, `no`, `on`, and `off`. Quote them so every tool reads them as text.
- U+2028 and U+2029 inside a value are ordinary characters, as in YAML 1.2. Other tools may read them as line breaks, so the CLI writes them as escapes. Only spaces and tabs separate and trim, as in YAML: a no-break space or U+3000 at either end of a value is part of it, and `#` after one does not start a comment.
- The frontmatter ends at the first line holding only `---` (trailing spaces allowed). `----` or `--- # end` does not close it, and a file whose block never closes fails with `has unclosed YAML frontmatter`.

An error names the file and the line, and shows how to write the value instead, for example `chapters/chapter-02.md: Unsupported frontmatter line: author: me (line 4). Nested fields are not supported. Write a list of key: value items, such as relationships: then   - character: sera-voss`.

Fields the tools do not know are kept and ignored. Some example character files carry an `age` field, for instance; record a [`born`](#birth-dates-and-ages) date instead to have the tools work out the age at each chapter. Add your own fields freely, but stay within the syntax above.

Because an unknown field is ignored, a misspelt one drops its data silently, so `story validate` warns (`near-miss-key`) about a field that looks like a misspelling of one the file's kind defines: a different case, `_` or a space for `-`, a dropped hyphen, or a small typo: one wrong, missing, extra, or swapped letter, or two in a name of six letters or more that starts with the right letter. When two fields are equally close, such as `number` and `numbered` for `numberd`, it names the ones not set. On a chapter, `arcs_advanced` gives `chapters/chapter-03.md has arcs_advanced; did you mean arcs-advanced?` and `stauts` gives `did you mean status?`. It stays quiet when the intended field is also set, for small typos in fields shorter than four letters, for names far from every known field, and for a field another kind of file defines, such as `location` on a chapter.

This check also covers the top-level keys in `continuity/state.md`, `style-sheet.md` and `progress.md`. For example, `knowledge_state`, `watch_words` and `session` should be `knowledge-state`, `watch-words` and `sessions`.

In an entity file, `near-miss-key` tells you to remove variants such as `ID`, `Id` and `_id`. The file name sets the id. An exact `id` field gets the same advice under `frontmatter-id`.

### How the CLI rewrites frontmatter

Several commands edit frontmatter in place: `story wordcount --write`, `story add` (for backlinks), `story rename`, `story move`, `story remove`, `story reindex` (for the `story` field), `story migrate`, `story progress --log` (which rewrites `progress.md`), `story passes` with `--init`, `--start`, or `--done` (which rewrites `revision-passes` in `story.md` or the chapter selected by `--chapter`), `story translation --record` (which writes chapter `source-hash`), and `story init --follows` or `--precedes` (which adds the backlink to the linked book's `story.md`). They rewrite only the entries whose values changed:

- Comment lines, blank lines, unchanged entries (with their original quoting and number formatting), and unchanged list items keep their exact text, including their own line ending in a file that mixes LF and CRLF.
- The body is untouched, except that `story rename` and `story move` update links to a renamed file, and `story move` updates a moved chapter's `# Chapter N:` heading and bare chapter and scene ids in `plot/timeline.md`, arc bodies, and `plot/_index.md`. When a rename changes one key of a list item, the item's other keys keep their text.
- A file whose content does not change is not written at all.
- A changed entry is written in the standard form, but keeps the inline comment on its line: `word-count: 5 # stale` becomes `word-count: 7 # stale`. A flow list stays a flow list, and its entries that remain keep their text: renaming `kael-voss` turns `characters: [sera-voss, kael-voss]  # cast` into `characters: [sera-voss, kael-storm]  # cast`. A flow list that gains a mapping, or an empty `[]` that gains items, becomes a block list, and a flow list's first entry is quoted when it starts with the word TODO, so the list does not read as a `[TODO ...]` placeholder. A changed block scalar becomes a double-quoted string with `\n` for each line break. A changed list item keeps the inline comment of the item it replaces, and a changed key of a mapping item keeps the comment of the same key. Comment and blank lines between list items, or between a list item's keys, stay in place when an item changes, and go with an item that is removed. New items in a block list take the indent of the items already there. A list inside a list item is written as a flow list.

When the CLI writes a new value, it double-quotes strings that this parser or another YAML parser would otherwise misread: empty strings; strings that look like numbers (including `0x1F`, `1e3`, and `.inf`), booleans (`true`, `yes`, `off`, in any case), `null`, or `~`; strings that start with a YAML indicator such as `[`, `{`, `*`, `&`, `!`, `|`, `>`, `%`, `@`, a backtick, or `-`; strings with leading or trailing spaces; and strings containing `:`, `#`, a quote, a control character, U+0085, U+2028, U+2029, or a byte order mark. So `story add chapter "[Redacted]"` writes `title: "[Redacted]"`. Inside the quotes, a line break, control character, DEL, U+0085, U+2028, U+2029, or byte order mark is written as an escape such as `\n` or `\u2028`, so the value stays on one line for every YAML parser. Dates stay bare. A number is written in plain decimal, such as `1000000000000000000000` rather than `1e+21`, which this parser would read back as text.

## Markdown bodies and word counts

The body is free markdown. Starter files from `story init` and `story add` contain headed sections as prompts; you can rewrite them. The CLI reads only these parts of bodies:

| File | What the CLI reads |
|------|--------------------|
| `chapters/*.md` | The chapter prose, for word counts, export, build, and prose checks (rules below); also `## Outline`, up to the `---` line above the prose or the next heading, used by `story context` |
| `matter/*.md` | The page text, found the same way as chapter prose |
| `story.md` | The first sentence of `## Synopsis`, used as the premise by `story synopsis`; also `## Tone & Style`, `## Setting`, and `## Central Conflict`, used by `story context` |
| `style-sheet.md` | The whole body apart from the `# ` title, used by `story context` |
| `characters/*.md` | `## Appearance`, `## Personality & Traits`, `## Motivations & Goals`, and `## Voice & Speech Patterns`, used by `story context` for the cast's cards |
| `scenes/*.md` | `## Purpose`, used by `story context` for the target scene and the scenes before it |
| `continuity/promises/*.md`, `continuity/clues/*.md`, `continuity/questions/*.md` | `## Setup` in a promise, `## Clue` in a clue, and `## Question` in a question, used by `story context` for open threads |
| `plot/arcs/*.md` | `## Setup`, `## Rising Action`, `## Climax`, and `## Resolution`, used by `story synopsis`; also every `chapter-NN` token and `.md` link, checked by `story links` |
| `plot/timeline.md` | Every `chapter-NN` token and `.md` link, checked by `story links` |
| Registries | The preserved hand-written sections listed under [Registries](#registries) |

Section lookups match a `## Heading` line without regard to case and run to the next `##` heading. `story context` skips a section that is empty or still holds the starter text `story init` or `story add` wrote, and gives no warning for a missing one, so a renamed heading drops that section from the drafting context without notice. Keep these headings as they are.

### Where chapter prose starts

`story wordcount`, `story export`, `story build`, and `story prose` all find the prose in a chapter body the same way:

1. If the body has a `## Chapter Text` heading, the prose is everything after it.
2. Otherwise, if it has a `## Outline` heading, the prose is everything after a `---` line directly below the outline: only list items, their indented continuation lines, headings, and blank lines may come between. A `---` further down, after prose, is a scene break, not the divider. With no such divider, the outline ends at its last list item or heading, and everything after it counts. A standalone code fence starts the prose. A fence indented under a list item belongs to the outline.
3. Otherwise the prose is the whole body, minus a leading `# Heading` line (or a heading underlined with `===`). Comments may precede this heading. If fenced code comes first, the code and the heading both count as prose.

The headings may be indented up to three spaces and have extra spaces or closing hashes (`##  Chapter Text ##`). A heading or `---` inside an HTML comment or a closed `` ``` `` fence does not count. If an HTML comment starts in the outline or on the chapter heading and continues into the prose, the text after its closing `-->` is kept.

The chapter starter file from `story add chapter` uses the first layout:

```markdown
# Chapter 1: The First Frost

## Outline

1. Opening beat
2. Escalation
3. Turn or decision

---

## Chapter Text

```

### How words are counted

A word is a run of letters or digits in any script, with any combining marks (Indic vowel signs, Arabic harakat, decomposed accents) and zero-width joiners or soft hyphens inside it. Chinese and Japanese are the exception: they put no spaces between words, so each Han, Hiragana, or Katakana character (and the Katakana long-vowel mark `ー`) counts as one word, as Word and Scrivener count them, and `。`, `！`, and `？` end a sentence for `story prose`. Thai, Lao, Khmer, and Burmese also put no spaces between words, but a word there is several characters, so each run of those scripts is split into words with the dictionary in `Intl.Segmenter`: `ฉันรักแมว` counts as three words (`ฉัน รัก แมว`). That dictionary comes with the runtime's ICU data, so a count in these scripts can shift by a word or two between Node and Bun versions; every other count is the same everywhere. A soft hyphen or zero-width joiner inside such a word keeps it one word. Straight or curly apostrophes and hyphens (including U+2010 and U+2011) join a word, so `don’t` and `well-known` each count once; `U.S.A` counts as three words. So do an underscore inside a word (`snake_case`), the Hebrew maqaf, geresh, and gershayim (`בית־ספר`, `ג׳ירפה`, `צה״ל`, and `צה"ל` typed with a straight quote), and the Armenian apostrophe and the emphasis, exclamation, question, and abbreviation marks set inside a word (`Ո՞վ`). A `.`, `,`, or `:` between digits joins too, so `$1,000`, `3.14`, and `9:30` are one word each, and so is a bare URL or email address. Scripts written without spaces put none around an address, so a URL ends at a full-width punctuation mark, or at a Chinese, Japanese, Thai, Lao, Khmer, or Burmese character that does not follow a `/`, `=`, or `#`: `打开www.example.com，然后` is five words. An email address holds no character of a script written without spaces. `story compare`, `story similarity`, `story voices`, and `story prose` split words by these same rules. Code counts, because every build prints it: the words inside inline code and between `` ``` `` fences count, and only the fence lines do not. Before counting, the CLI removes HTML comments (`<!-- ... -->`) and images, keeps a link's visible text (builds print the same; a link inside code, or text that is not a link such as `[Aside](not a link)`, counts as written), reads a backslash escape as the character it escapes (`didn\'t` is one word), leaves out footnote definitions (`[^1]: The note.`), since a note is not the text, and treats the markdown characters `` # > * ~ | ` ``, `:`, and an underscore that is not inside a word as spaces.

Counts also leave out markdown and HTML syntax that is not prose, but never the text it marks up. The builds print most of this syntax as written for now, and a reader of a build sees it, but it is markup, not words. That is the name and attributes of an HTML tag (`<span class="smallcaps">Lord</span>` counts `Lord`), footnote markers (`[^1]`), task-list boxes (`- [x]`), and a reference definition (`[mill]: mill.md`) whose label a reference link in the chapter uses, with the label of each full reference to it (`[the mill][mill]` counts `the mill`). An HTML entity counts as the character it stands for, so `&amp;` is not a word and `don&rsquo;t` is one, and an autolink (`<https://example.com>`) as its address, as builds print them. An inline tag such as `<em>` or `<span>`, or a custom element's (`<book-note>`), leaves no gap, so `<i>un</i>known` is one word; any other tag, such as `<br>` or `<p>`, parts the words on either side.

Anything a reader could take for words stays in the count. A tag is markup only when its name is a lowercase HTML element, or a custom one with a hyphen, and every word after the name is an attribute with a value (`class="x"`) or one HTML sets by name alone (`hidden`, `open`). So `<I hear you>`, `<Time is short>`, and `<i hear you>` count as speech. A line shaped like a definition is prose when no reference uses its label, as in a chat log (`[Mira]: Hello?`), or when it is indented four spaces or more; so is a full reference whose label is not defined (`[sic][1]`). An entity whose name is not in the HTML5 list, or is written in another case (`&Amp;`), counts as written, as `Smith&Wesson;` does; builds print it as written too. The text inside a tag always counts, a ruby reading in `<rt>` included. Markup inside inline code, a code fence, or an autolink counts as written, and so does markup escaped with a backslash (`\<b>`, though not `\\<b>`); a backslash before a backtick stops it opening inline code.

Only a `` ``` `` fence that closes counts as code: a `` ``` `` with no closing fence is ordinary text, and a `~~~` line is a scene break, not a fence. A `<!--` or `-->` written inside a code block or an inline code span (`` `<!-- x -->` ``) is code: it neither opens nor closes a comment. A fence inside a comment is part of the comment, which runs to the first `-->`. A `<!--` with no closing `-->` removes nothing, so the text after it is counted and built; `story validate` warns, ignoring any `<!--` inside code:

```text
warning: chapters/chapter-01.md opens an HTML comment (<!--) that never closes, so the text after it shows in builds and word counts [unclosed-comment]
```

`story wordcount . --write` stores the result in each chapter's `word-count`. `story validate` warns when the stored value differs from the prose:

```text
warning: chapters/chapter-01.md declares 1200 words but contains 993 [stale-word-count]
```

A `word-count` that is not an integer, such as `lots`, is an error instead (`frontmatter field word-count must be an integer`), and is not compared with the prose.

Word counts and builds remove an HTML comment without leaving a gap, so `really<!--x-->quiet` counts as one word. `story prose` and `story voices` put a space where the comment was, so they read it as two words, `really` and `quiet`.

### Counting in characters

Chinese and Japanese manuscripts are measured in characters (10万字, sheets of 400字 manuscript paper), not words, so a book whose `language` is `zh` or `ja` (any tag under them, such as `zh-Hant-TW`, and the other Chinese languages, such as `cmn`, `yue`, and `lzh`) counts its length in characters. `count-unit` in `story.md` overrides the language either way: `count-unit: characters` for another language, or `count-unit: words` to keep a Chinese or Japanese book in words.

A character is a grapheme cluster that is not whitespace, after the same markdown handling as word counts: comments, images, link targets, fence lines, scene break lines (a line that is one as written, so `&#45;&#45;&#45;` counts three characters), markup syntax (see [How words are counted](#how-words-are-counted)), though not the text it marks up, so a ruby reading counts, and the markdown characters `` # > * _ ~ | ` `` (every underscore, even one inside a word) are left out, an HTML entity is the character it stands for, and a backslash escape is the character it escapes. Punctuation counts (`「どこで」と言った。` is 10 characters), as it fills a square of manuscript paper; whitespace, including a full-width indent (`　`), does not. A base character with its combining marks, or an emoji with its modifiers, counts once.

In a book counted in characters:

- `story wordcount` prints each chapter's characters and `Total: N characters`, and `--write` records `character-count` beside `word-count` in each chapter. `story validate` warns when either is missing or stale (`declares 10 characters but contains 32`), with the same `stale-word-count` code. `story import` and `story add chapter` write both fields.
- `target-characters` in `story.md` and in chapters is the target: `story progress`, `story report`, `story context`, and the form range read it. A `target-words` there is not measured, and `story validate` says so (`unused-target`); the same goes for `target-characters` in a book counted in words.
- `story progress --log` records `characters` beside `words` in each `progress.md` session, and pace is measured from the sessions that have it. Sessions logged before the book counted characters have none: `story validate` and `story progress` name them (`session-without-characters`), so add `characters` by hand or remove them.
- Switching `count-unit` (or `language`) changes the registry's generated total heading, and `story reindex` replaces the old `## Total Word Count` or `## Total Character Count` heading rather than keeping it as a section of your own.
- The chapter registry's column and total are `Character Count`; `story report`, `story pacing`, and `story progress` give lengths in characters, and `story timeline` measures POV balance in characters (`data.unit` in its `--json`, with `characterCount` on each `data.pov` row). In `--json`, every `report`, `pacing`, and `progress` result has `unit` (`words` or `characters`); word counts (`words`, `wordCount`, `medianWords`) are word counts in every book, and the character counts beside them (`characterCount`, `medianCharacterCount`, `targetCharacters`) are null in a book counted in words. A target and what is measured against it (`target`, `percent`, `remaining`, `perDay`, `since`, `pace`) follow `unit`.
- `story build --format metadata` gives a `Character count`, the Shunn title page says `Approximately N characters`, the print page estimate uses characters a page, and the narration script times the book at 300 characters a minute.

Everything else stays in words: word-based analysis (`story prose`, `story voices`, `story compare`, `story similarity`) and the empty-chapter checks, which look for prose at all.

## Story file

`story.md` holds project-wide metadata. Its body is the story bible: synopsis, tone, setting, and notes. A new project's file looks like this:

```yaml
---
title: The Glass Orchard
schema-version: 2
genre: fiction
sub-genre: general
setting-era: unspecified
status: planning
themes:
  - change
pov: third-person-limited
tense: past
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `title` | string | yes | Book title. The story id is derived from it, or from the project directory name when `title` is missing or has no ASCII letters or digits (`Война и мир`), or is a substitute when neither has any (see [Identifiers and filenames](#identifiers-and-filenames)). Reports and builds show the directory name when `title` is missing. |
| `schema-version` | integer | yes | Must be `2`. `story migrate` sets it. |
| `genre` | string | yes | Free text, for example `fantasy`. `story init` defaults it to `fiction`. |
| `status` | enum | yes | `planning`, `drafting`, `in-progress`, `revising`, `complete`, or `abandoned`. `story init` sets `planning`. |
| `themes` | list of strings | yes | Themes as short labels, for example `power-and-corruption`. Set with `story init --theme` (repeatable) or `--themes a,b`; default `change`. |
| `pov` | string | yes | Narrative point of view, free text, for example `third-person-limited` (the `story init --pov` default). Not a character id. |
| `tense` | enum | yes | `past`, `present`, `future`, or `mixed`. `story init --tense` defaults to `past`. |
| `sub-genre` | string | no | Free text; `story init --sub-genre` sets it (default `general`). `story report` shows `Genre: <genre> / <sub-genre>`. |
| `setting-era` | string | no | Free text; `story init --setting-era` sets it (default `unspecified`). |
| `series` | kebab-case id | no | Series id, identical in every linked book. `story init --series` sets it. It is an id, not the retail series name. |
| `series-title` | string | no | The retail series name, such as `The Ember Cycle`. The metadata sheet and the `story series` header print it in place of the `series` id. Keep it identical in every linked book; `story series` warns when books differ. |
| `book-number` | number ≥ 0 | no | Publication order within the series. `0` suits a prequel published later (often a reader magnet) and a decimal such as `1.5` a between-books novella. `story series` errors when two linked books share a number. |
| `follows` | list of paths | no | Paths, relative to this project's root, to books set earlier in the chronology. |
| `precedes` | list of paths | no | Paths to books set later in the chronology. |
| `translation-of` | path | no | A translated edition: the path, relative to this project's root and with `/`, to the source project it translates, such as `../book-en`. `story links` checks that it names another story project; `story translation` compares the two projects (see [Translations](series.md#translations)). Not a series link: a translation leaves out the source's `series`, `book-number`, `follows`, and `precedes`. |
| `stories` | list of paths | no | A collection or anthology: the story projects it gathers, in reading order, each a folder path relative to this project's root, such as `../low-tide`. Each must be a story project in a sibling folder of the collection; `story links` reports one that is not. `story collect` rewrites the collection's chapters from them. See [Short-story collections and anthologies](series.md#short-story-collections-and-anthologies). |
| `premise` | string | no | Controlling idea: one sentence of value plus cause. |
| `counter-premise` | string | no | The antagonist's counter-argument to the premise. |
| `author` | string | no | Author name, used on the Shunn title page and as the EPUB creator. |
| `contact` | list of strings | no | Contact block lines for the Shunn title page. |
| `surname` | string | no | The name in the Shunn running head, used whole in place of the surname the build takes from the first author's name, such as `Le Guin`. See [Running head](manuscripts.md#running-head). |
| `short-title` | string | no | The title in the Shunn running head, used whole in place of the title before its subtitle. See [Running head](manuscripts.md#running-head). |
| `season-goal` | string | no | One-sentence goal for a season or volume of serial fiction. |
| `form` | enum | no | The story's form: `flash`, `short-story`, `novelette`, `novella`, `novel`, `serial`, `picture-book`, `chapter-book`, or `poetry-collection`. `story init --form` also sets a default `target-words` except for `serial` and `poetry-collection`. See [Story form](#story-form). `story report` shows it. |
| `target-words` | integer ≥ 1 | no | Word-count target for the book, used by `story progress` and `story report`. |
| `target-characters` | integer ≥ 1 | no | Character target for a book [counted in characters](#counting-in-characters), used in place of `target-words`. |
| `count-unit` | `words` or `characters` | no | The unit lengths are counted in. Defaults from `language`: `characters` for Chinese (`zh`) and Japanese (`ja`), `words` otherwise. See [Counting in characters](#counting-in-characters). |
| `deadline` | `YYYY-MM-DD` | no | Due date; `story progress` reports days left and words a day needed. Must be a real calendar day. |
| `daily-target-words` | integer ≥ 1 | no | Words a writing day aims for. `story progress` reports today's words against it, and a day counts toward the streak only when it reaches it. A book [counted in characters](#counting-in-characters) sets `daily-target-characters` instead. |
| `writing-days` | list of weekdays | no | The days you plan to write: `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`, or the full names, in any letter case. A day not listed never breaks the `story progress` streak. Unset or `[]` means every day. |
| `release-every` | integer ≥ 1, or `<n> month` / `<n> months` with *n* from 1 to 999999 | no | Days between a serial's episodes, such as `7` for weekly or `14` for fortnightly, or months, such as `1 month` for monthly. Needs `release-start`. See [Release schedule](#release-schedule). |
| `release-start` | `YYYY-MM-DD` | no | The real-world day episode 1 releases. Needs `release-every`. Always a Gregorian date, even with a `calendar`. |
| `release-warn-days` | integer ≥ 0 | no | How many days before its release an episode with no prose is warned about. Default `3`. See [Release schedule](#release-schedule). |
| `calendar` | list of mappings | no | A secondary world's months, weekdays, and eras. Chapter and scene dates are then written in it, such as `3 Thaw 302 AE`. See [Custom calendars](#custom-calendars). |
| `distance-unit` | string | no | The unit location distances and travel speeds are in, as free text such as `miles`, `km`, or `leagues`. Default `units`. See [Geography](#geography). |
| `map-scale` | number > 0 | no | How many distance units one unit of a location's `coordinates` spans. Default `1`. See [Geography](#geography). |
| `travel-modes` | list of mappings | no | The ways characters travel and how fast. With at least one, `story continuity` checks `travel-hours` against distance. See [Geography](#geography). |
| `draft-mode` | enum | no | `discovered` marks a discovery-drafted project, `outlined` an outline-first one; any other value is a validate error. In a `discovered` project, `story next` treats a drafted chapter with no `mode` of its own as discovered. |
| `revision-passes` | list of mappings | no | Named revision passes and their progress. See [Revision passes](#revision-passes). |
| `cli-defaults` | list of mappings | no | Default flags for `story` commands. See [CLI defaults and severity](#cli-defaults-and-severity). |
| `severity` | list of mappings | no | Named warnings promoted to errors or turned off. See [CLI defaults and severity](#cli-defaults-and-severity). |
| `queries` | list of mappings | no | Named `story list` filters, run with `story list --query <name>`. See [Saved queries](#saved-queries). |
| `checks` | list of mappings | no | Rules of the project's own, which `story continuity` and `story check` run. See [Project checks](#project-checks). |
| `build-style` | list of mappings | no | How the EPUB, HTML review copy, and print interior look: a `preset` (`classic`, `modern`, or `elegant`) and overrides for `body-font`, `heading-font`, `heading-style`, `scene-break`, `drop-caps`, `paragraphs`, and an extra `css` file inside the project. Unset, builds look as they always have. The Shunn and DOCX builds ignore it. See [Build styles](manuscripts.md#build-styles). |
| `cover` | path | no | Cover image inside the project: `.jpg`, `.jpeg`, `.png`, `.gif`, or `.webp`, holding the image its extension names. `story build --format epub` embeds it, and `--out` never replaces it. |
| `ifid` | UUID | no | The interactive fiction id `story build --format twee` and `--format ink` write, a version 4 UUID such as `3F2C9A61-7B1D-4E8A-9C3B-2A6D5E4F1B07`. Without it the build derives one from the story id, the same on every build, and warns with the line to add: a title change changes the derived IFID, and two books with the same title share it. `story validate` and the build error on a value that is not a version 4 UUID. See [Branching chapters](#branching-chapters). |
| `authors`, `editor`, `language`, `isbn`, `publisher`, `publication-date`, `description`, `keywords`, `subjects`, `copyright`, `cover-alt`, `ai-disclosure`, `chapter-label`, `chapter-numerals`, `contents-label`, `labels`, `writing-mode` | various | no | Publishing metadata read by `story build`. See [Publishing metadata](#publishing-metadata). |

`story validate` errors when `cover` names a missing file, a file outside the project, or an unsupported extension. The craft fields `premise`, `counter-premise`, and `season-goal` have no CLI flags: edit `story.md` directly. See the [theme-craft](../skills/theme-craft/SKILL.md), [genre-craft](../skills/genre-craft/SKILL.md), and [discovery-drafting](../skills/discovery-drafting/SKILL.md) skills for how they are used.

### Story form

`form` names the kind of book, and each form has a usual length range. `story init --form <form>` writes `form` and a default `target-words`, or `target-characters` for a book [counted in characters](#counting-in-characters); a form with no range writes no target. Any other `--form` value is refused, and `story validate` reports an unsupported `form` as an error.

| `form` | Usual range (words) | Default `target-words` |
|--------|---------------------|------------------------|
| `flash` | up to 1,500 | 1,000 |
| `short-story` | 1,000 to 7,500 | 5,000 |
| `novelette` | 7,500 to 17,500 | 12,000 |
| `novella` | 17,500 to 40,000 | 30,000 |
| `novel` | 40,000 to 200,000 | 80,000 |
| `serial` | no range | none |
| `picture-book` | up to 1,000 | 500 |
| `chapter-book` | 4,000 to 15,000 | 10,000 |
| `poetry-collection` | no range | none |

A poetry collection is measured in poems and pages, not words, so it has no range and `story init --form poetry-collection` writes no target. It also sets `genre: poetry` unless `--genre` names another, and every chapter of it is a poem: see [Verse chapters](#verse-chapters).

The ranges are advisory. `story validate` warns when `target-words` falls outside the form's range, and, when the story `status` is `complete`, when the manuscript's prose does:

```text
warning: story.md target-words 30000 is outside the usual novel range of 40000-200000 words [form-length-range]
```

A book counted in characters is checked against character ranges for its language, with `target-characters`, but only for the forms a source sets: `flash`, `short-story`, `novella`, and `novel`. Neither Chinese nor Japanese has a novelette, and no source sets picture-book or chapter-book lengths in characters, so those forms are not checked and `story init --form` writes no target for them; set one by hand if you want it measured. A novel has a minimum and no maximum, because the sources set none.

The Chinese ranges follow the China Writers Association's prize rules: 小小说 under 2,000, 短篇小说 under 25,000, and 中篇小说 25,000 to 130,000 ([Lu Xun Literary Prize call for entries, 2022](https://www.chinawriter.com.cn/n1/2022/0315/c403937-32375409.html)), and 长篇小说 130,000 and up ([Mao Dun Literature Prize rules, 2023](https://www.chinawriter.com.cn/n1/2023/0315/c403937-32644335.html)). Those rules count 版面字数, a page-layout count of lines times characters a line, which runs above a count of characters, since short lines and blank space count.

Japanese has no official lines. 中編 is usually about 100 to 300 sheets of 400字 manuscript paper (40,000 to 120,000), 短編 up to 100 sheets, and 長編 300 sheets and up ([中編小説, Wikipedia](https://ja.wikipedia.org/wiki/%E4%B8%AD%E7%B7%A8%E5%B0%8F%E8%AA%AC)), and ショートショート about 10 sheets ([ショートショート, Wikipedia](https://ja.wikipedia.org/wiki/%E3%82%B7%E3%83%A7%E3%83%BC%E3%83%88%E3%82%B7%E3%83%A7%E3%83%BC%E3%83%88)). The flash cap of 10,000 is a contest rule, not a definition: the Hoshi Shinichi Award takes entries of up to 10,000 characters ([日経「星新一賞」](https://hoshiaward.nikkei.co.jp/)). Like 版面字数, sheets times 400 overstates a count of characters: the end of each paragraph and the short lines of dialogue leave cells blank, so a 300-sheet manuscript holds well under 120,000 characters. Check the market or contest you write for.

| `form` | Chinese (characters) | Default | Japanese (characters) | Default |
|--------|----------------------|---------|-----------------------|---------|
| `flash` | up to 2,000 | 1,500 | up to 10,000 | 4,000 |
| `short-story` | 2,000 to 25,000 | 10,000 | 4,000 to 40,000 | 20,000 |
| `novella` | 25,000 to 130,000 | 60,000 | 40,000 to 120,000 | 80,000 |
| `novel` | 130,000 and up | 200,000 | 120,000 and up | 150,000 |
| `novelette`, `serial`, `picture-book`, `chapter-book`, `poetry-collection` | not checked | none | not checked | none |

Another language counted in characters (`count-unit: characters`) has no ranges, so its length is not checked against its form.

The [premise-workshop skill](../skills/premise-workshop/SKILL.md) helps choose a form.

### Release schedule

A serial can record when each episode goes out. Each chapter is an episode, in reading order: the first chapter is episode 1. Set a cadence in `story.md`, and give a chapter its own `release-date` only when it moves off the cadence, such as a holiday week:

```yaml
# story.md
form: serial
release-every: 7          # days between episodes, or months: 1 month
release-start: 2026-09-04 # episode 1
release-warn-days: 3      # optional: warn this many days ahead (default 3)
```

```yaml
# chapters/chapter-06.md
release-date: 2026-10-12  # episode 6, three days late this once; episode 7 stays on 2026-10-16
```

Episode *n* is due `release-start` plus (*n* − 1) × `release-every` days, unless its chapter sets `release-date`.

A monthly serial sets `release-every` to a number of months instead, such as `1 month` or `3 months`. Each episode then goes out on the same day of the month as `release-start`, or on the month's last day when the month is shorter. Every month counts from `release-start`, so a short month does not move the episodes after it. A serial that starts on 31 January goes out on 28 February, or 29 February in a leap year, then on 31 March and 30 April. To release on the last day of each month, start on the 31st.

A book with no cadence can schedule episodes with `release-date` alone. Release dates are real-world days, so they are always `YYYY-MM-DD` even when the book has a [custom calendar](#custom-calendars), and `story validate` errors on an impossible day such as `2026-02-30`, on a `release-every` that is not a day count or a month count from 1 to 999999, such as `2 weeks`, on a `release-warn-days` that is not a whole number 0 or more, and on `release-every` or `release-start` set without the other. `story progress` reports the same errors, and leaves an episode whose `release-date` is not a real day out of the schedule rather than put it back on the cadence. A cadence that runs past 9999-12-31 schedules nothing more.

[`story progress`](cli-reference.md#progress) and [`story next`](cli-reference.md#next) then print the next release, the first one today or later:

```text
Next release: episode 3 (chapter-03) on 2026-09-18, in 4 days (drafted)
```

An episode counts as drafted once its chapter has prose. Both commands warn with `release-undrafted` when an episode is due within `release-warn-days` days (3 when unset), or was due already, and its chapter has no prose. `release-warn-days: 0` warns only from the release day; a larger window, such as `7` for a monthly serial, warns sooner. The window applies with or without a cadence. With a cadence, the episodes after the last chapter are scheduled too, so the next release can be one with no chapter yet, and a due episode with no chapter is warned about once, with a count of any more behind it. `--date YYYY-MM-DD` sets "today"; it cannot be a [`cli-defaults`](#cli-defaults-and-severity) entry. `story validate`, `story check`, and `story doctor` never report the warning, since it depends on the day they run.

Once `story.md` has `status: complete`, the chapters are every episode there is, so the cadence stops at the last chapter: no episode past it is scheduled or warned about. Chapters whose release dates are still ahead keep them. When every chapter has a release date, the line marks the final release, as in `(drafted, the last episode)`, and after it has gone out says so:

```text
Next release: none, the story is complete; episode 12 (chapter-12) on 2026-11-20 was the last
```

To put the release dates in a calendar app, build them as an iCalendar file with `story build . --format ics`, which holds the `deadline` and the daily target too. See [Writing schedule calendar](manuscripts.md#writing-schedule-calendar-icalendar).

To post an episode on its release day, build it with `story build . --format post --chapter <id-or-number>`: an HTML fragment to paste into a serial site and a plain-text copy, in `dist/posts/`, with the chapter's `author-note` after the episode. See [Serial episodes](manuscripts.md#serial-episodes-post).

### Revision passes

`revision-passes` records a revision as separate named passes, each looking for one kind of problem. It is a list of mappings:

```yaml
revision-passes:
  - pass: structure
    status: done
  - pass: character
    status: in-progress
  - pass: sensitivity-read
    status: pending
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `revision-passes[].pass` | kebab-case name | yes | The pass name, unique in the list. Any kebab-case name is allowed. |
| `revision-passes[].status` | enum | no | `pending`, `in-progress`, or `done`. A missing status reads as `pending`. |

`story validate` errors when the field is not a list of mappings, when a pass name is not kebab-case or appears twice, and when a status is not one of the three values.

`story passes` reads and writes the field. Plain `story passes` prints the checklist, with each default pass's focus and the commands it runs. `--init` appends the default passes that are not already listed, after any passes you have; `--start <pass>` marks a pass `in-progress` and `--done <pass>` marks it `done`, adding the pass when it is new. The command updates only `revision-passes` in `story.md` or, with `--chapter`, in the selected chapter. The default ladder runs from the largest problems to the smallest:

| Pass | Focus | Commands |
|------|-------|----------|
| `structure` | Order of events, act turns, scenes that do not change anything | `story timeline`, `story pacing`, `story diagram arcs` |
| `character` | Wants, arcs, motivation, and who knows what when | `story voices`, `story knowledge`, `story diagram relationships` |
| `theme` | Premise, counter-premise, motifs, and the lie/truth arc | `story report` |
| `continuity` | Deaths, props, travel, promises, clues, and backlinks | `story continuity`, `story clues`, `story links` |
| `pacing` | Scene outcomes, sequels, chapter hooks, and chapter lengths | `story pacing` |
| `line` | Sentence-level clarity, rhythm, and distinct voices | `story prose`, `story voices` |
| `copyedit` | Spelling, usage, and consistency against the style sheet | `story prose` |
| `proof` | Typos and layout in the built book | `story build --format print`, `story build --format html` |

While the story `status` is `revising`, `story next` recommends the pass that is `in-progress`, or else the first pass that is not `done`, or `story passes --init` when no passes are recorded. The [revision-continuity skill](../skills/revision-continuity/SKILL.md) works through the passes.

### CLI defaults and severity

Two optional fields configure the `story` CLI for this project, so a CI job or a writer's own habits live beside the manuscript rather than in a script. Both are lists of mappings, like `revision-passes`:

```yaml
cli-defaults:
  - command: build
    format: html
  - command: prose
    max-adverbs: 10
    max-filter-words: 8
severity:
  - warning: todo-markers
    level: error
  - warning: prose-avoided-spelling
    level: error
  - warning: stale-word-count
    level: off
```

`cli-defaults` sets default flags per command:

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `cli-defaults[].command` | command name | yes | A `story` command that reads a project. `init` and `import`, which create one, cannot take defaults. Nor can `add`, `rename`, `move`, `remove`, `split`, `merge`, `impact`, and `knowledge`, which act on named entities: each run is about one entity, so a default for the whole story makes no sense, and a run that leaves out `split --at` fails with a usage error instead of splitting where a default says. Give each command one entry. |
| `cli-defaults[].<flag>` | string, number, or boolean | no | A flag that command accepts, without the leading `--`: `format: html` is `--format html`. A boolean flag takes `true` or `false` (or `yes`, `no`, `on`, `off`, `1`, `0`). |

A flag given on the command line always wins, so with the entry above `story build --format epub` builds an EPUB. Some flags only make sense together, so a command-line flag drops the defaults for its whole group: any of `--format`, `--shunn`, `--trim`, `--stamp`, `--note-url`, or `--pdf` on `build` (a default `--paper` is kept, and ignored by builds other than the Shunn PDF and DOCX; it must be `letter` or `a4`. A default `--pdf-engine` is kept too, and ignored by builds without `--pdf`; it must be `prince`, `weasyprint`, `pagedjs-cli`, or `chrome`, never a path, so a project cannot choose a program to run), and `--ref`, `--against`, or `--snapshot` on `compare`. The same rule applies to `--ref` and `--snapshot` on `apply`, and to `--against` and `--snapshot` on `similarity`. `passes --start`, `--done`, `--expect-hash` and `--chapter`, `progress --date`, `next --date`, `submissions --date`, `translation --chapter`, and `build --chapter`, `--from`, and `--to` name one target and cannot be defaults, nor can `snapshot --force`, `--list`, `--id`, `--restore` or `--only`, `export` and `build` `--include-pending`, `list --query`, `build --anonymous`, `build --max-words`, `translation --record`, or `check --format`, which belong to one run, and `json` cannot be one either, because it changes the output a script reads: pass `--json` on the command line. A default `out` on `build` names the file of your usual build, so any flag of the `--format` group on the command line drops it too, and the other build gets its own default name, such as `dist/<story-id>.epub`. An explicit `--format` drops a default `--spoilers` unless the format is `codex`. Changing `--spoilers` alone keeps the configured format and drops the default `out`. Only a `--format` that names the default format again keeps it, with no other flag of the group on the command line or in the defaults. `--chapter`, `--from`, `--to`, and `--max-words` drop it as well, and their sample goes to `dist/<story-id>.sample.<ext>`; with `format: post` they keep it, since a post build writes the same folder for part of the book. An `--out` on the command line always wins. Defaults also apply to `--json` runs and to a passage piped to `story prose -` or `story voices -` inside a project (the project is `--path`, else the current directory). `path` cannot be set: the project is the folder `story.md` is in. A default `out` must be a path inside the project, such as `dist/book.md`. An absolute path, a Windows drive path such as `C:book.md`, a path whose `..` climbs out of the project, or one with a control character is an `invalid-cli-config` error, so a project cannot choose a file outside itself for `story export` or `story build` to replace. Give such a path with `--out` on the command line. When a command fails with an error about a flag `cli-defaults` filled in, such as an unknown `--format` or an `--out` file it cannot write, the error ends with that flag, such as `(story.md cli-defaults set --format scroll)`, so a bad value is easy to trace. Only an error about the flag itself names it: `story progress --date 2024-13-02` fails on `--date`, so a default `weeks: 2` is not named, though the date holds a 2.

`severity` changes how a named warning is reported:

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `severity[].warning` | warning code | yes | A warning code from the [CLI reference](cli-reference.md#finding-codes), or the `custom-<id>` code of a [project check](#project-checks) whose `level` is `warning`. Give each code once. |
| `severity[].level` | enum | yes | `error` reports the warning as an error, with its code in brackets, so the command exits 1; with `--json` it is a diagnostic with `severity: "error"` and `ok` is false. `off` reports it as `dismissed`, with the note `severity <code> is off in story.md` (the `exemption` of its `--json` diagnostic). `warning` keeps the default. |

Every warning has a code, printed in brackets at the end of its `warning:` line; the [CLI reference](cli-reference.md#finding-codes) lists them all, by command. An override applies wherever its warning is reported: in the command that checks it, in the checks `report`, `next`, and `doctor` summarise, and in the warnings `build`, `export`, `context`, `add`, `rename`, `move`, `remove`, and `list --query` print after their output (a promoted one makes them exit 1). Errors cannot be overridden: an error means the project is broken or a check failed, not a matter of house style, so an entry naming an error code is rejected. `init` and `import` run before there is a `story.md` to read, so an entry naming one of their warnings (`kept-story-options`, `unsplit-chapter-lines`) is rejected. To dismiss one finding rather than every warning of a code, add a [continuity exemption](#exemptions) with the `code` and the finding's `file` or `chapter`; exemptions apply before `severity`, so an exempted finding stays dismissed when its code is promoted.

The eleven codes `severity` accepted before every warning had one keep their names: `todo-markers`, `stale-registry`, and `stale-word-count` (`validate`), `prose-filter-words`, `prose-adverbs`, `prose-bookisms`, and `prose-avoided-spelling` (`prose`), `pacing-no-hook` (`pacing`), `clue-unplanted` and `clue-late-plant` (`clues`), and `voice-avoid` (`voices`).

The `prose` thresholds are flags (`--max-filter-words`, `--max-adverbs`, `--max-bookisms`), so `cli-defaults` sets them too. See [`story prose`](cli-reference.md#prose). So is `similarity`'s `--min-words` and its `--against` text, so a book can keep its earlier volumes as the default reference (`against: ../book-one`), and `progress`'s `--weeks`, for a longer writing history, and the `--days` of `submissions` and `next`, for a longer or shorter response window. Each command takes its own: set `days` on both entries to keep them in step. A relative `against` here, for `similarity` or `compare`, is read from the project folder, wherever you run the command.

`story validate` errors on a field that is not a list of mappings, an unknown or repeated command, a command or flag that cannot take defaults (including `json`), a flag the command does not accept (with a suggestion for a near miss), a boolean flag with a value other than true or false, a value flag with no value, a `prose` threshold that is not a number 0 or more, a `similarity` `min-words` that is not a whole number 5 or more, a `progress` `weeks` that is not a whole number 1 to 52, a `submissions` or `next` `days` that is not a whole number 1 to 3650, an unknown or repeated warning code, an error code, a `custom-<id>` code with no check of that id in `checks` or whose check has `level: error`, a level other than `error`, `warning`, or `off`, and any other key in a `severity` entry. While either field is invalid, every command except `validate`, `report`, `next`, and `doctor` (`check` included) refuses to run, lists the problems, and exits 3 (an unusable project; with `--json`, as the JSON error object), so a typo cannot silently drop a severity a CI job relies on; those four ignore both fields and report the problems through validation.

### Saved queries

`queries` names the [`story list`](cli-reference.md#list) filters you run often, so `story list --query <name>` runs one without retyping its `--where` flags. It is a list of mappings:

```yaml
queries:
  - name: mara-drafts
    kind: chapters
    where: [status=draft, pov=mara-quill]
  - name: unhooked-drafts
    kind: chapter
    where: [status=draft, "!hook"]
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `queries[].name` | kebab-case name | yes | The name `--query` takes, unique in the list. Quote a name that is all digits, such as `"2025"`, which YAML would otherwise read as a number. |
| `queries[].kind` | enum | yes | The kind listed, plural or singular, as `story list` takes it: `chapters`, `scenes`, `characters`, `locations`, `systems`, `factions`, `artifacts`, `arcs`, `questions`, `promises`, `clues`, `terms`, `research`, or `matter`. Write it in lower case. |
| `queries[].where` | list of strings | yes | One or more filters in the `--where` syntax: `key=value`, `key!=value`, `key`, or `!key`. A file must match every one. Write the list in flow style, as above, and quote a `!key` filter, which YAML would otherwise read as a tag. |

`story list --query mara-drafts` lists what `story list chapters --where status=draft --where pov=mara-quill` lists. A kind given as well must be the query's kind, and `--where` flags add to the query's filters. See [`story list`](cli-reference.md#list).

`story validate` errors when the field is not a list of mappings (`field-not-list`, `field-invalid-items`), when a name is missing (`missing-field`), an unquoted number (`field-not-text`), not kebab-case (`id-not-kebab`), or appears twice (`duplicate-query`), when `kind` or `where` is missing (`missing-field`), and (`invalid-query`) when the kind is not one of the kinds above, `where` is not a list of one or more filters, a filter does not read as one of the four forms, or an entry has a key other than `name`, `kind`, and `where`. `story list --query` refuses to run a query with any of these errors and exits 3; the other commands ignore `queries`.

A filter on a key that the kind does not define and that no file of the kind sets is a warning (`query-unknown-key`), not an error: it may be a misspelling, with the nearest key the kind defines suggested, or a custom key no file sets yet, and a query should not start failing `story check` because another file stopped setting a key. The filter then matches as an unset key, so `key=value` matches nothing and `!key` everything. `story list --query` runs the query and prints the warning after the count. The check waits until every file parses, as `story list` does.

Filters name entities by id, so `story rename`, `story move`, and `story merge` point every filter that compares a reference key with the old id (`pov=mara-quill`, `characters!=mara-quill`) at the new one. They also update `id=` and `id!=` filters when the query lists the affected kind. `story remove` leaves the filters that name the removed id as written and lists them (`stale-query`), since dropping a filter would widen the query. The filters of [project checks](#project-checks) follow the same rules.

### Project checks

`checks` adds rules of the project's own to `story continuity` and `story check`, such as "every draft chapter has a `hook`" or "no scene without a `location`". Each rule names a kind and the [`story list`](cli-reference.md#list) filters that describe the problem, so a writer does not have to remember to run a [saved query](#saved-queries) and read what it lists. It is a list of mappings:

```yaml
checks:
  - id: chapter-needs-hook
    kind: chapter
    where: [status=draft, "!hook"]
    level: warning
    message: has no hook
  - id: scene-needs-location
    kind: scenes
    where: ["!location"]
    level: error
    message: has no location
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `checks[].id` | kebab-case id | yes | The check's name, unique in the list, at most 64 characters. Its findings have the code `custom-<id>`, such as `custom-chapter-needs-hook`. |
| `checks[].kind` | enum | yes | The kind checked, plural or singular, as `story list` takes it: `chapters`, `scenes`, `characters`, `locations`, `systems`, `factions`, `artifacts`, `arcs`, `questions`, `promises`, `clues`, `terms`, `research`, or `matter`. |
| `checks[].where` | list of strings | yes | One or more filters in the `--where` syntax, `key=value`, `key!=value`, `key`, or `!key`, that describe the problem. A file that matches every one is reported. Write the list in flow style and quote a `!key` filter, as for `queries`. |
| `checks[].level` | enum | yes | `error` or `warning`: the level of each finding. |
| `checks[].message` | string | yes | The text after the file in each finding, such as `has no hook`. |

With the first entry above, a draft chapter with no `hook` gives this line in `story check` and `story continuity`:

```text
warning: chapters/chapter-03.md has no hook [custom-chapter-needs-hook]
```

A check's finding ends with its code at either level. The finding is about the matched file, and carries no `chapter`. It is a finding like any other: `story check --strict` fails on a warning, `--json` gives the code as the diagnostic's `code`, the language server shows it on the file, a [`severity`](#cli-defaults-and-severity) entry can promote or turn off a `warning` check's code, and a [continuity exemption](#exemptions) with the code and the `file` dismisses one finding, at either level. A check matches files as `story list` does, with the same code, so `story list --where status=draft --where '!hook' chapter` lists what the check reports. A file that fails to parse is reported on its own and not checked.

`story validate` reports the problems with the list: a field that is not a list of mappings (`field-not-list`, `field-invalid-items`), an id that is missing (`missing-field`), an unquoted number (`field-not-text`), not kebab-case (`id-not-kebab`), or listed twice (`duplicate-check`), a missing `kind`, `where`, `level`, or `message` (`missing-field`), and (`invalid-check`) a kind that is not one of the kinds above, a `where` that is not a list of one or more filters, a filter that does not read as one of the four forms, a `level` other than `error` or `warning`, an empty `message` or one longer than 200 characters, an `id` longer than 64 characters, or a key other than these five. `story continuity` skips an entry with an error, so a broken entry never stops the run. An id listed twice belongs to its first entry: a later entry with the same id never runs, and `severity` reads the first entry's `level`. A filter on a key that the kind does not define and that no file of the kind sets is a warning (`check-unknown-key`), as for `queries`: the check runs, and the filter matches as an unset key.

Checks stay declarative: they compare frontmatter values only, and run no project scripts. Filters name entities by id, so `story rename`, `story move`, and `story merge` point a check's filters that compare a reference key or the matching kind's `id` with the old id (`pov=mara-quill`) at the new one, as they do for [saved queries](#saved-queries), and `story remove` lists the check filters that name the removed id (`stale-query`).

### Publishing metadata

These optional fields describe the published edition. Edit them in `story.md` by hand (there are no flags); the [publishing skill](../skills/publishing/SKILL.md) covers what each one is for. `story build` reads them.

| Field | Type | Meaning and checks |
|-------|------|--------------------|
| `author` | string | A single author name (see the table above). |
| `authors` | list of strings | Author names for a co-written book. Builds use it in place of `author`; `story validate` warns when both are set. |
| `editor` | string or list of strings | The editor of a collection or anthology. Title pages credit them as `Edited by` (the `edited-by` label), the narration script's opening credits speak them (the `narration-edited-by` label), and the EPUB names them with the `edt` role. Kept apart from `author` so a book can name both, and so `author` always means a writer, in `story.md` and on a chapter alike. See [Story authors in collections and anthologies](manuscripts.md#story-authors-in-collections-and-anthologies). |
| `language` | string | BCP 47 language tag such as `en`, `en-GB`, or `fr-CA`. Default `en`. `story validate` errors on a value that is not a tag. The EPUB package and every EPUB document declare it. It also picks the language pack whose word lists `story prose`, `story voices`, and `story names` use (a set but invalid tag picks by its first subtag, never English); English, Spanish, French, and German have word lists, and another language skips the checks whose lists it lacks unless `style-sheet.md` supplies them (see [Books not in English](continuity.md#books-not-in-english) and [Word lists](#word-lists)). |
| `isbn` | string | ISBN-13 or ISBN-10 of the edition being built; hyphens and spaces are allowed. `story validate` checks the checksum. Quote an ISBN-10 that starts with `0`: unquoted, YAML reads it as a number and drops the zero, and validation then fails. The EPUB identifier becomes `urn:isbn:<digits>`. |
| `publisher` | string | Publisher name, written to the EPUB package and the copyright page. |
| `publication-date` | `YYYY-MM-DD` | Must be a real calendar day. Written to the EPUB package. |
| `description` | string | The retailer description, written to the EPUB package. The metadata sheet measures it against a 4,000-character limit. |
| `keywords` | list of strings | Retailer search keywords. `story validate` warns over 7. |
| `subjects` | list of strings | BISAC subject codes such as `FIC022000`. `story validate` errors on any other shape. Written as EPUB subjects. |
| `copyright` | string | The copyright line, such as `© 2026 Jane Doe`. See below. |
| `cover-alt` | string | Alt text for the EPUB cover image. Default `Cover of <title>`, in the book's language. |
| `ai-disclosure` | string | A short statement of how AI tools were used, for retailer and agent disclosure forms. |
| `chapter-label` | string | The word for generated chapter headings, in place of the language's own (`Chapter` in English). A `{n}` in it places the number (`第{n}章`). The same as a `chapter` entry in `labels`. |
| `chapter-numerals` | `western` or `native` | The numerals in generated chapter headings. Default `western` (0-9). `native` prints the language's own: Han numerals in Japanese and Chinese (`第十二章`), the script's digits in Arabic, Persian, Hindi, Thai, and others (`١٢`). `story validate` errors with `unsupported-chapter-numerals` for a language without its own numerals, and with `unsupported-value` on any other value. See [Chapter numerals](manuscripts.md#chapter-numerals). |
| `contents-label` | string | The generated table of contents heading, in place of the language's own (`Contents` in English). The same as a `contents` entry in `labels`. |
| `writing-mode` | `horizontal` or `vertical` | How builds set the text. Default `horizontal`. `vertical` sets columns top to bottom and right to left, with pages turned right to left, and is valid only for Japanese, Chinese, or Korean (`ja`, `zh`, `zh-Hant`, `ko`); `story validate` errors with `unsupported-writing-mode` otherwise, and with `unsupported-value` on any other value. See [Typesetting other scripts](manuscripts.md#typesetting-other-scripts). |
| `labels` | list | Replacements for any generated build text, as `- key: text` entries, such as `- chapter: Teil {n}`. The language pack supplies the rest. See [Build labels](manuscripts.md#build-labels). |

The scalar fields must be text (an unquoted ISBN-13 is also accepted), and `authors`, `keywords`, and `subjects` must be lists of text; `story validate` errors otherwise:

```text
error: story.md language english must be a BCP 47 tag such as en, en-GB, or fr
error: story.md subject fiction must be a BISAC code such as FIC022000
warning: story.md lists 8 keywords; most retailers accept 7 [too-many-keywords]
```

When `copyright` is set and no matter page is a copyright page (one with id `copyright` or a title containing "Copyright"), the markdown export and the DOCX, EPUB, HTML, and print builds add a copyright page as the first front matter page. The Shunn builds and the narration script leave it out, and the metadata sheet only notes whether one exists. It holds the copyright line, "All rights reserved.", and the publisher, ISBN, and `ai-disclosure` when they are set.

EPUB builds also write EPUB Accessibility discovery metadata (access modes, features such as `tableOfContents` and `readingOrder`, no hazards, and a summary), mark each document with `epub:type` (`bodymatter chapter`, `frontmatter`, `backmatter`, or `copyright-page`), and add a landmarks navigation list. `story build --format metadata` writes a retailer metadata sheet from these fields, with `(missing)` for each field not set. [Import, export, and builds](manuscripts.md) describes every build format.

Series links need a backlink: a book that lists another in `follows` must appear in that book's `precedes`, and the reverse. `story links` checks that each path is a story project, carries the backlink, and uses the same `series` id. `story init --follows <path>` or `--precedes <path>` writes both sides for you and inherits the linked book's `series` id, `series-title`, `author` or `authors`, and `language`. [Series](series.md) covers linked books and the canon checks of `story series`.

## Characters

Files: `characters/<character-id>.md`. Created with `story add character 'Name'`.

```yaml
---
name: "Sera Voss"
role: protagonist
status: alive
aliases:
  - "The Ember Queen"
relationships:
  - character: kael-voss
    type: sibling
  - character: lord-maren
    type: antagonist
locations:
  - whispering-vale
tags:
  - ember-bearer
arc: redemption
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `name` | string | yes | Display name. |
| `role` | enum | yes | `protagonist`, `antagonist`, `supporting`, `minor`, `narrator`, or `deuteragonist`. `story add` defaults to `supporting`. |
| `status` | enum | yes | `alive`, `deceased`, `unknown`, `missing`, or `cut`. `story add` defaults to `alive`. |
| `born` | date or year | no | Birth date: a day such as `2001-09-14` or a year alone such as `1968`, in the story calendar when the book has one. Set it with `story add character --born <date>`. See [Birth dates and ages](#birth-dates-and-ages). |
| `aliases` | list of strings | no | Other names and titles. |
| `relationships` | list of mappings | no | Each entry has `character` (a character id) and `type` (free text). See below. |
| `locations` | list of location ids | no | Places the character is tied to. Each location must list the character in `notable-characters`. |
| `tags` | list of strings | no | Free labels. |
| `died-in` | chapter id | no | Chapter in which the character dies on the page. Set it with `status: deceased` once that chapter is drafted. |
| `revived-in` | chapter id | no | Chapter in which a character who died in `died-in` comes back. It ends the dead window, so casts from this chapter on are allowed again. Set `status: alive` once that chapter is drafted, unless a `status` progression after it makes the character `deceased` again in a drafted chapter (a second death). |
| `arc` | string | no | Short theme label for the personal arc, such as `redemption`. Free text: `story links` does not check it as an arc id. Set it with `story add character --arc <theme>`. If the value happens to equal an arc id, `story rename arc` and `story remove arc` update or clear it. |
| `arc-type` | enum | no | `change-positive`, `change-negative`, or `flat`. |
| `lie` | string | no | The false belief that drives the character. |
| `truth` | string | no | The belief that resolves the lie. |
| `ghost-wound` | string | no | The formative wound behind the lie. |
| `voice-words` | list of strings | no | Words and phrases the character reaches for in dialogue. |
| `voice-avoid` | list of strings | no | Words the character would never say. |
| `pronunciation` | string | no | A respelling such as `SHUR-sha`, for the narration build's pronunciation guide. |
| `progressions` | list of mappings | no | Changes to single-value fields from a chapter on. See [Progressions](#progressions). |

Status notes:

- `status: deceased` with `died-in` lets `story continuity` report the character in the cast of any later chapter or scene. A cut character can keep `died-in` on record. For other characters, `died-in` without `status: deceased` is an error, unless the `died-in` chapter is still an `outline` (a planned death, so later casts are allowed until that chapter is drafted) or a drafted `revived-in` chapter has brought the character back. Characters who died before chapter 1 use `status: deceased` without `died-in`; `story continuity` warns when one is in a chapter or scene cast, since they can appear only in `mentions`.
- "Later" is story time when both chapters are dated: a chapter's `date`, or else its earliest dated scene without `flashback-to`. A 2034 prologue read first comes after a 2024 death. Otherwise chapters compare by number. When only some chapters are dated, an undated chapter takes the latest date among the chapters read before it, so the order never goes in a circle (see [Story continuity](continuity.md#story-continuity)).
- `status: cut` keeps the file for a character removed during discovery drafting, out of canon but on record.

The arc-craft fields `arc-type`, `lie`, `truth`, and `ghost-wound` have no CLI flags. `story validate` checks only their shape: `arc-type` must be `change-positive`, `change-negative`, or `flat`, and the other three must be text. See the [character-management](../skills/character-management/SKILL.md) and [theme-craft](../skills/theme-craft/SKILL.md) skills.

`voice-words` and `voice-avoid` have no flags either. `story validate` errors when either is not a list of strings, and [`story voices`](#dialogue-voices) reads both. The [line-editing](../skills/line-editing/SKILL.md) and [voice-style](../skills/voice-style/SKILL.md) skills propose them.

`pronunciation` is also accepted on locations, systems, factions, artifacts, and glossary terms. `story validate` errors when it is not text. `story build --format narration` gathers every `pronunciation` into the script's pronunciation guide, leaving out cut characters. See the [adaptation skill](../skills/adaptation/SKILL.md).

### Birth dates and ages

`born` gives a character's birth date, so the tools can work out their age at each dated chapter. It is one of:

- a day: `2001-09-14`, or under a [custom calendar](#custom-calendars) a day of that calendar, such as `3 Thaw 270 AE`;
- a year alone, when the day does not matter: `1968`, or `270 AE` under a custom calendar. Without a calendar the year has four digits; quote a year before 1000, such as `born: "0968"`, because YAML reads `0968` as the number 968.

```yaml
---
name: "Ines Achebe"
role: protagonist
status: alive
born: 2001-09-14
---
```

`story validate` reports a `born` that is not a day or a year (`invalid-date`). A progression cannot change it (`progression-fixed-field`). A character with no `born` has no age, and nothing is checked.

The age at a chapter is in whole years from `born` to the chapter's story date: its own `date`, or its earliest dated scene that is not a flashback. A scene target in `story context` uses the scene's own date when it has one, so a flashback card shows the age in the flashback. A birthday counts on its day of the year, and a birthday on 29 February counts on 1 March in other years. A custom calendar counts its own years, and has no leap days. With a year alone, the age is a range, such as `57 or 58`. In the year of that birth it is `0, or not born yet`, and before a birth it is `not born yet`. An undated chapter has no age. The editor hover in a dated scene uses the scene's date too.

`story context` puts the age on each character's card, `story knowledge` prints it first (and gives it as `age` with `--json`), and the [language server](editors.md) shows it in the hover. [`story continuity`](continuity.md#birth-dates) reports a character in a cast dated before their birth, a birth after the death, and a parent who is not born before their child. [`story series`](series.md) warns when a shared character's `born` contradicts an earlier book.

### Relationship types

Every relationship needs a backlink: if Sera lists Kael, Kael must list Sera. For the types below, `story links` also checks the backlink's type.

| Type | Backlink type |
|------|---------------|
| `parent` / `child` | `child` / `parent` |
| `grandparent` / `grandchild` | `grandchild` / `grandparent` |
| `uncle`, `aunt` | `nephew` or `niece` |
| `nephew`, `niece` | `uncle` or `aunt` |
| `mentor` / `student` | `student` / `mentor` |
| `employer` / `subordinate` | `subordinate` / `employer` |
| `former-supervisor` / `former-subordinate` | `former-subordinate` / `former-supervisor` |
| `sibling`, `spouse`, `partner`, `in-law`, `friend`, `ally`, `rival`, `enemy`, `adversary`, `cousin`, `colleague`, `foil`, `confidant`, `love-interest` | the same type |

The CLI checks both directions. For types outside the table, use a backlink outside the table too. For example, pair `antagonist` with `protagonist`. A backlink of `enemy` would itself require `enemy`.

Two pairings the relationship reference allowed before 0.10.0, `former-supervisor` on both sides and `adversary` answered by `antagonist`, are warnings rather than errors, so an upgraded project still passes: `<file> relationship <type> to <target> has backlink <types>, a pairing from before story-skills 0.10.0; change the backlink to <expected>`.

## Worldbuilding

### Locations

Files: `worldbuilding/locations/<location-id>.md`. Created with `story add location 'Name'`.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `name` | string | yes | Display name. |
| `type` | string | yes | Free text, for example `city` or `forest` (default `other`). |
| `region` | string | no | Larger region the place belongs to. |
| `population` | string or whole number | no | Free text, such as `about 300`, or a whole number, such as `300`. |
| `controlled-by` | string | no | Faction or character id in control. Not checked by `story links`, but `story rename` and `story remove` keep it current. |
| `notable-characters` | list of character ids | no | Characters tied to the place. Each character must list the location in `locations`. |
| `tags` | list of strings | no | Free labels. |
| `status` | string | no | Free text (default `unknown`). |
| `routes` | list of mappings | no | Journeys to other locations, with travel times. See below. |
| `coordinates` | list of two numbers | no | The place on the story's own map, `[x, y]`. See [Geography](#geography). |
| `distances` | list of mappings | no | How far it is to other locations. See [Geography](#geography). |
| `setting` | enum | no | `interior`, `exterior`, or `both`: the `INT.`, `EXT.`, or `INT./EXT.` in the scene headings of `story build --format fountain`. A scene's own `setting` overrides it, and a [progression](#progressions) can change it from a chapter on. |
| `pronunciation` | string | no | Respelling for the narration build (see [Characters](#characters)). |
| `progressions` | list of mappings | no | Changes from a chapter on, such as `status` or `controlled-by`. See [Progressions](#progressions). |

#### Routes

`routes` records how long it takes to get from this location to others, so `story continuity` can check travel:

```yaml
routes:
  - to: bellwether-reef
    hours: 0.5
    mode: dive skiff
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `routes[].to` | location id | yes | The destination. |
| `routes[].hours` | number > 0 | yes | The fastest the journey can be made, in hours. |
| `routes[].mode` | string | no | Free text, such as `cart`, `ferry`, or `on foot`. |

A route is two-way unless the destination declares its own route back, which then sets the return time. `story validate` errors when an entry has no `to`, when `hours` is not a positive number, and when `mode` is not text: a list, a mapping, or a number or `true` written without quotes (`mode: "4"`). `story links` errors when `to` names a missing location or the location itself. `story rename location` rewrites `to`, and `story remove location` drops the routes that lead to the removed location. [Route travel](#route-travel) describes the continuity check, and `story diagram locations` draws the network. The [worldbuilding skill](../skills/worldbuilding/SKILL.md) and its [maps and routes reference](../skills/worldbuilding/references/maps-and-routes.md) cover how to set travel times.

#### Geography

Routes give journey times. Geography gives distances instead, and `story.md` gives the speed of each way to travel, so `story continuity` can check a scene's `travel-hours` (see [Distance travel](#distance-travel)). The check is opt-in: without `travel-modes` in `story.md`, `story continuity` checks no distances. `story validate` still checks the shape of `coordinates` and `distances` wherever they appear, since they are now defined fields.

Nothing assumes Earth. Coordinates are a flat grid on the story's own map, and a distance table needs no map at all. In `story.md`:

```yaml
distance-unit: leagues
map-scale: 4
travel-modes:
  - mode: on foot
    speed: 1
    per-day: 8
  - mode: horse
    speed: 3
    per-day: 15
  - mode: wyvern
    speed: 12
```

| Field | Type | Meaning |
|-------|------|---------|
| `distance-unit` | string | Free text, printed in the findings. Default `units`. |
| `map-scale` | number > 0 | Distance units per unit of `coordinates`, such as `4` when one square on the map is 4 leagues. Default `1`. |
| `travel-modes[].mode` | string | The name a scene's `travel-mode` uses, matched ignoring letter case and extra spaces (`On  Foot` matches `on foot`, but `onfoot` does not). Each mode once. |
| `travel-modes[].speed` | number > 0 | The top speed while moving, in distance units an hour. |
| `travel-modes[].per-day` | number > 0 | Optional. The most distance one day of travel covers. A longer journey then takes at least a whole day, of the [`hours-per-day`](#hours-per-day) in the story calendar, for each full day's distance before the last stretch. |

On a location, give either or both of these:

```yaml
coordinates: [12, 40]
distances:
  - to: greyhaven
    distance: 30
  - to: the-barrow
    distance: 7
```

| Field | Type | Meaning |
|-------|------|---------|
| `coordinates` | two numbers | Where the place is on the story's map, `[x, y]`, in map units. |
| `distances[].to` | location id | The other place. |
| `distances[].distance` | number > 0 | How far it is, in the distance unit, by the way people go. |

A distance is two-way unless the other place lists its own distance back. The distance between two places is the first of these that the geography gives:

1. A distance listed between them.
2. The straight line between their `coordinates`, times `map-scale`.
3. The shortest chain of listed distances, which may pass through other places.

`story validate` errors on a `story.md` geography it cannot read (`invalid-geography`): a `map-scale` that is not a number above 0, or a travel mode with no text `mode`, a repeated `mode`, or a `speed` or `per-day` that is not a number above 0. It errors when `coordinates` is not two numbers (`invalid-coordinates`), when a `distances` entry has no `to` or a `distance` that is not a positive number (`invalid-distance`), and warns when a location lists two distances to one place (`duplicate-distance`; the check uses the shorter). When `story.md` lists travel modes, it warns when a scene's `travel-mode` is not one of them (`unknown-travel-mode`). `story links` errors when `to` names a missing location or the location itself (`distance-to-self`). `story rename location` rewrites `to`, and `story remove location` drops the entries that lead to the removed location. `story add location --coordinates 12,40` writes `coordinates`, and `story add scene --travel-mode horse` writes `travel-mode`. The [maps and routes reference](../skills/worldbuilding/references/maps-and-routes.md) covers how to choose distances and speeds.

### Systems

Files: `worldbuilding/systems/<system-id>.md`, for magic, technology, religion, economics, and other rule sets. Created with `story add system 'Name'`.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `name` | string | yes | Display name. |
| `type` | string | yes | Free text, for example `magic` (default `other`). |
| `prevalence` | string | no | How common it is (default `uncommon`). |
| `pronunciation` | string | no | Respelling for the narration build, for an invented magic or technology name. |

### Factions

Files: `worldbuilding/factions/<faction-id>.md`. Created with `story add faction 'Name'`.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `name` | string | yes | Display name. |
| `type` | enum | yes | `family`, `guild`, `government`, `military`, `religion`, `company`, `community`, `criminal`, or `other` (default `other`). |
| `status` | enum | yes | `active`, `hidden`, `declining`, `defeated`, `disbanded`, or `unknown` (default `active`). |
| `members` | list of character ids | no | Members. |
| `locations` | list of location ids | no | Where the faction operates. |
| `tags` | list of strings | no | Free labels. |
| `pronunciation` | string | no | Respelling for the narration build. |
| `progressions` | list of mappings | no | Changes from a chapter on, such as `status`. See [Progressions](#progressions). |

### Artifacts

Files: `worldbuilding/artifacts/<artifact-id>.md`, for objects that matter to the plot. Created with `story add artifact 'Name'`.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `name` | string | yes | Display name. |
| `type` | enum | yes | `object`, `weapon`, `document`, `technology`, `relic`, `symbol`, `resource`, or `other` (default `object`). |
| `status` | enum | yes | `active`, `lost`, `destroyed`, `hidden`, `transferred`, or `unknown` (default `active`). |
| `owner` | string | no | Character or faction id. |
| `location` | string | no | Location id. |
| `tags` | list of strings | no | Free labels. |
| `pronunciation` | string | no | Respelling for the narration build. |

The [worldbuilding skill](../skills/worldbuilding/SKILL.md) has body templates for each kind.

### Progressions

A character, location, or faction file describes the entity as the story opens. When something about it changes partway through, a scar, a new title, a city falling, a guild disbanding, record the change as a progression instead of editing the opening value. Then an agent drafting chapter 5 does not see what happens in chapter 20.

```yaml
progressions:
  - from: chapter-10
    field: status
    value: occupied
  - from: chapter-10
    field: controlled-by
    value: lord-maren
  - from: chapter-11
    field: status
    value: "sealed and cooling"
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `progressions[].from` | chapter id | yes | The first chapter in which the new value holds. It may be a planned `chapter-NN` with no file yet. |
| `progressions[].field` | kebab-case string | yes | The field that changes. It may be a field the file already has (`status`, `role`, `controlled-by`) or a new one (`scar`, `title`). |
| `progressions[].value` | string, number, or boolean | yes | The value from that chapter on. An empty string clears the field, such as a location no longer `controlled-by` anyone. |

At a given chapter, an entity's state is its frontmatter with every progression from that chapter or earlier applied in story order, so a change listed `from: chapter-10` already holds while chapter 10 is drafted. Chapters compare in story time, as `died-in` does: by date when both chapters are dated, else by number. A planned chapter compares by the number in its id. When only some chapters are dated, an undated chapter takes the latest date among the chapters read before it, and a planned chapter the place an undated chapter with its number would have, so which progressions apply and their order follow one story order (see [Story continuity](continuity.md#story-continuity)). `story knowledge <character-id> --at <chapter-id>` prints the changes that apply to a character after its knowledge. The resolver behind it, `entityStateAt(frontmatter, chapterId, chronology)` in `src/progressions.js`, is exported for other commands.

Rules:

- `story validate` errors when `progressions` is not a list, when an entry is not a mapping or lacks `from`, `field`, or `value`, when `field` is not kebab-case, when `value` is a list or mapping, and when two entries change the same field from the same chapter. Entries must be listed in story order: an entry whose chapter comes before the previous entry's is an error.
- A progression holds one value, so it cannot change a list field (`aliases`, `relationships`, `locations`, `tags`, `voice-words`, `voice-avoid`, `notable-characters`, `routes`, `coordinates`, `distances`, `members`). It also cannot change `id`, `progressions`, `died-in`, or `revived-in`, nor a character's `born`. Record a changed relationship as a progression on its own field, such as `field: standing-with-kael` with `value: estranged`.
- A value for an enum field must be allowed there: a character's `role` and `status`, a location's `setting`, a faction's `type` and `status`.
- A character progression to `status: deceased` warns unless `died-in` names the same chapter, since the `story continuity` death checks read `died-in`. Without `died-in`, `story continuity` still treats the progression as the death and warns about later appearances, and it warns when a status progression contradicts `died-in` or `revived-in`; see [Status progressions](continuity.md#status-progressions).
- `story links` errors when `from` names a chapter that does not exist and is not a planned `chapter-NN` spelled the way `story add chapter` writes it.

`story move chapter` rewrites `from` like any other chapter reference and puts each rewritten list back in story order, and `story remove chapter` refuses while a progression starts in that chapter. `story rename` rewrites a `value` whose `field` is a reference field, such as `controlled-by` or a character's `arc`, and `story remove` clears a `value` that named the removed entity, as it clears the field itself.

## Plot

### Arcs

Files: `plot/arcs/<arc-id>.md`. Created with `story add arc 'Name'`.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `name` | string | yes | Display name. |
| `type` | enum | yes | `main`, `subplot`, `character`, or `thematic` (default `subplot`). |
| `status` | enum | yes | `planned`, `in-progress`, or `resolved` (default `planned`). |
| `characters` | list of character ids | no | Characters the arc involves. |
| `themes` | list of strings | no | Themes the arc carries. |
| `acts` | list of strings | no | Acts the arc spans, for example `act-1`. |
| `mice-threads` | list of strings | no | MICE threads the arc carries: `milieu`, `inquiry`, `character`, `event`. `story validate` checks that it is a list, not which threads it names. `story continuity` does not read it. |

The arc body's `## Setup`, `## Rising Action`, `## Climax`, and `## Resolution` sections feed `story synopsis`. Any `chapter-NN` token in the body must name an existing chapter or a scheduled one with no file yet, and any `chapter-NN-scene-MM` token an existing scene (a token is a whole word: `chapter-01-draft` and `pre-chapter-01` are not ids; see [References and backlinks](#references-and-backlinks)). Any relative `.md` link must point at an existing entity file (one named by a kebab-case entity id) inside the project. Links to other files, such as `story.md` or `style-sheet.md`, are reported as missing; `_index.md` and `*` wildcard targets are skipped (see [References and backlinks](#references-and-backlinks)). The [plot-structure skill](../skills/plot-structure/SKILL.md) covers arc design and MICE threading.

### Plot registry and timeline

`plot/_index.md` is the arc registry. Besides `type: plot-registry` and `story`, it requires a `structure` field naming the structure model; `story init` sets `three-act`, and `story reindex` keeps whatever value you set.

`plot/timeline.md` has frontmatter `type: timeline` and `story`. Its body is a hand-kept table of events:

```markdown
| When | Event | Arc | Chapter |
|------|-------|-----|---------|
```

`story reindex` never rewrites the timeline body; it only corrects the `story` field. `story links` checks every `chapter-NN` token and `.md` link in it, except links to an `_index.md` registry or containing a `*` wildcard. Inline links can have a quoted title containing parentheses or a title in parentheses, such as `[Bram](../characters/bram.md (the elder))`. Each link must point at an existing entity file inside the project; a link to `story.md` or `style-sheet.md` is reported as missing. For a timeline computed from scene dates, use `story timeline` (see [Continuity and analysis](continuity.md#story-timeline)).

## Chapters

Files: `chapters/chapter-{NN}.md`. Created with `story add chapter 'Title'`, which numbers it after the highest existing chapter unless you pass `--number`.

```yaml
---
title: The Bell Under the Reef
number: 1
pov: mara-quill
locations:
  - bellwether-reef
  - port-kestrel
characters:
  - mara-quill
mentions:
  - theo-quill
arcs-advanced:
  - the-drowned-witness
status: draft
hook: revelation
beat: Inciting Incident
word-count: 1489
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `title` | string | yes | Chapter title. |
| `number` | integer ≥ 1 | yes | Must match the filename and be unique. When it is set to something other than a positive integer, `story validate` errors, the reports and diagrams use the number in the file name, and `story export` and `story build` refuse to run. |
| `author` | string or list of strings | no | The writer of this chapter's story in a collection or anthology. Builds print it under the heading with the `byline` label (`by Ines Calder`), the narration script speaks it after the heading with the `narration-byline` label (`Written by Ines Calder.`), it never counts toward word counts, and the EPUB lists it as a contributor. See [Story authors in collections and anthologies](manuscripts.md#story-authors-in-collections-and-anthologies). |
| `numbered` | boolean | no | `false` builds the chapter under its title alone, for a Prologue, Interlude, or Epilogue, and leaves it out of the printed chapter count, so the next chapter is still `Chapter 1`. It then needs a title. Default `true`. `story import` sets it for Prologue-style and `{.unnumbered}` headings. |
| `verse` | boolean | no | `true` makes the chapter a poem: the EPUB, HTML, print, DOCX, Shunn, and ink builds keep every line break, and the fiction-only checks skip it. Default `true` in a `poetry-collection`, where `false` makes one chapter prose, and `false` in every other form. See [Verse chapters](#verse-chapters). |
| `status` | enum | yes | `outline`, `draft`, `revised`, `final`, or `complete` (default `outline`). |
| `pov` | character id | no | Point-of-view character. |
| `locations` | list of location ids | no | Where the chapter takes place. |
| `characters` | list of character ids | no | Characters present on the page. |
| `mentions` | list of character or artifact ids | no | Characters or artifacts referenced, remembered, recorded, or seen in flashback, but not present. |
| `arcs-advanced` | list of arc ids | no | Arcs the chapter moves forward. |
| `word-count` | integer ≥ 0 | no | Prose word count, maintained by `story wordcount --write`. |
| `character-count` | integer ≥ 0 | no | Prose character count, maintained by `story wordcount --write` in a book [counted in characters](#counting-in-characters). |
| `target-words` | integer ≥ 1 | no | Word target for the chapter; `story progress` reports against it. |
| `target-characters` | integer ≥ 1 | no | Character target for the chapter, in a book counted in characters. |
| `mode` | enum | no | `discovered` marks a discovery-drafted chapter that must go through the [discovery-drafting](../skills/discovery-drafting/SKILL.md) reconcile loop; `outlined` marks one written outline-first. It may also be empty, as `story add chapter` writes it without `--mode`; any other value is a validate error. Set it with `story add chapter --mode discovered`. `story next` counts the loop done only when `## Chapter Notes (post-hoc)` sits above `## Chapter Text`. |
| `date` | `YYYY-MM-DD` | no | Story date; enables clock checks. |
| `time` | string | no | Story time of day (see [Dates and times](#dates-and-times)). |
| `strand` | string | no | Timeline strand, such as `1990` and `2020` in a dual-timeline book. `story continuity` checks clock order and route travel within each strand, so switching strands never runs backward and is not a journey. Chapters without it share one strand. A crossing between strands is not inferred. |
| `episode-question` | string | no | The installment's dramatic question, for serial fiction. |
| `time-skip` | string | no | Free-form `from → to` note of a skipped interval. Not checked. |
| `revision-passes` | list | no | Chapter reviews use the same `pass` and `status` fields as book passes. On completion, `story passes --chapter` adds `reviewed-hash`, the first 12 lowercase hexadecimal digits of the SHA-256 of the normalized title and prose, as for `source-hash`. The `prose-continuity` pass preserves scene breaks and fenced text in the hash, with line endings normalized to LF and outer blank lines removed as in a book build. The displayed status `stale` is never stored. `story merge` joins the lists of the two chapters into one entry for each pass (see [`merge`](cli-reference.md#merge)). |
| `source-hash` | string | no | In a translated edition: the hash of the source chapter this chapter was translated from. `story translation --record` writes it, and `story translation` warns when the source chapter has changed since. Without it, that check is skipped for the chapter. See [Translations](series.md#translations). |
| `hook` | enum | no | How the chapter ending pulls the reader on: `cliffhanger`, `question`, `revelation`, `reversal`, `decision`, `emotional`, or `resolution`. Set it with `story add chapter --hook <name>`. Read by [`story pacing`](#pacing). |
| `beat` | string | no | The beat-sheet beat the chapter carries, as a short label: a name from a [plot-structure](../skills/plot-structure/SKILL.md) beat sheet, such as `Inciting Incident`, `Midpoint`, or `All Is Lost`, or your own. Any text is accepted, since beat sheets name their beats differently and writers adapt them. Quote it if it looks like a number or holds `: ` or `#` (`beat: "Try/Fail #2"`), since an unquoted `#` starts a comment. A line break reads as a space, and a control character as U+FFFD. `story validate` warns (`beat-too-long`) above 60 characters as a reader counts them (grapheme clusters): put the detail in the outline. Set it with `story add chapter --beat <text>`. [`story grid`](continuity.md#story-grid) shows it above the hooks and outcomes, [`story context`](cli-reference.md#context) and a spoiler [codex](manuscripts.md#story-bible-site-codex) show it too, and `story list chapters --where "beat=Break into Two"` finds it however its lines are broken. |
| `release-date` | `YYYY-MM-DD` | no | For a serial: the real-world day this episode releases, overriding the `story.md` cadence for this chapter only. Always a Gregorian date, even with a `calendar`. See [Release schedule](#release-schedule). |
| `collected-from` | string | no | Written by `story collect`: the `stories` entry the chapter was collected from. Only a chapter with it is rewritten or removed by `story collect`. See [`collect`](cli-reference.md#collect). |
| `collected-verse` | boolean | no | `story collect` records the `verse` value it set when the source differs from the collection default. Change `verse` or remove `collected-verse` to keep a manual setting. |
| `collected-hash` | string | no | Written by `story collect`: a SHA-256 hash of the title, author, and prose it wrote, which tells it whether the story changed since and whether the chapter was edited in the collection. |
| `author-note` | string | no | For a serial: a note to readers for this episode, as markdown text (a `\|` block keeps its paragraphs). [`story build --format post`](manuscripts.md#serial-episodes-post) prints it after the episode under the `author-note` label. No other build prints it, and it never counts toward word counts. |
| `choices` | list of mappings | no | For a branching story: the choices that end the chapter, each `text` (what the reader picks) and `to` (the chapter it leads to). See [Branching chapters](#branching-chapters). |

`story continuity` treats `pov` and `characters` as the cast, so a deceased character who appears in a flashback or memory belongs in `mentions`, not `characters`. A `pov` also listed in `mentions` narrates without appearing, as a ghost or posthumous narrator does, so it is not a posthumous appearance. It also warns when the `pov` character is in neither `characters` nor `mentions`, when chapter numbers skip, and when a drafted chapter's prose names a character it lists in none of `pov`, `characters`, or `mentions` (see [`story mentions`](continuity.md#story-mentions)). `story validate` warns when a chapter has no scene records in `scenes/`, and when a chapter has no prose while it is `revised`, `final`, or `complete`, or the story is `complete`, since it would build as a heading-only page. `story export` and `story build` warn about every chapter with no prose. A wordless spread, whose prose is only an [image](manuscripts.md#images) the build prints, gets neither warning.

### Verse chapters

A verse chapter is a poem. Every chapter of a `form: poetry-collection` book is verse, and `verse: true` makes one chapter of any other form verse, such as a ballad between the chapters of a novel. `verse: false` makes one chapter of a poetry collection prose. A `verse` that is not `true` or `false` is a `field-not-boolean` error. In a verse chapter:

- Every line break in the chapter text is kept in the EPUB, HTML, print, and DOCX builds and the Shunn builds, as the [hard line break](manuscripts.md#how-prose-is-converted-for-epub-docx-shunn-html-and-print) a backslash makes, and a blank line is a stanza break, so no backslashes are needed. A backslash at a line end still works and never prints. The ink build keeps the lines too, and the Twee build copies them as written, as Twine shows them. In the other builds a code block is not changed by verse, and its lines join as in any chapter; ink, which has no code blocks, prints every line of a verse chapter on its own, fence and code lines too. The markdown build copies the chapter text as written, and a matter page is never verse.
- `story wordcount` adds the poem's lines after its words (`chapters/chapter-01.md: 62 (11 lines)`) and a `Lines:` total, and `story progress` adds `Lines: 31 in 3 verse chapters`. In `--json`, a verse chapter's `wordcount` entry has `lineCount` and the result has `lines`, and `progress` has `lines` (null in a book without verse) and `verseChapters`. A line is a line the builds print: blank lines (the stanza breaks), scene breaks, comments, fence lines, a lone `>`, and a line that is only an image are not counted, and a code block counts once. `story wordcount --write` still records words only.
- `story split` copies `verse` to the new chapter, so both halves of a poem stay verse. `story merge` keeps the first chapter's `verse` and warns (`merge-conflicts`) when one chapter is verse and the other prose. `story apply` writes an edited stanza back with plain line breaks, not backslashes.
- The fiction-only advisories skip it: `story validate` does not ask for scene records (`no-scene-records`), `story continuity` does not check its `pov` or its scenes' `pov` (`pov-not-in-cast`, `pov-scene-mismatch`), `story next` does not suggest scene files for it, and [`story pacing`](#pacing) leaves it out of its hook, scene outcome, sequel, and length findings. A poetry collection has no word range, so `form-length-range` never fires. A `target-words` you set on a verse chapter is still measured.

`story init 'Title' --form poetry-collection` starts a collection, and [`examples/tide-tables`](../examples/tide-tables/) is a small one. Nonfiction is outside the story project model.

### Branching chapters

An interactive story, such as a choose-your-own-adventure book or a Twine game, is a set of chapters joined by choices. Each chapter is a passage, and its `choices` say where the reader can go next. Start each choice with `- text:` and put `to:` on the next line, aligned with `text:`.

```yaml
---
title: The Landing
number: 1
status: draft
choices:
  - text: Search the rocks for Tobias
    to: chapter-02
  - text: Climb the tower to the lamp
    to: chapter-03
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `choices[].text` | string | yes | The words the reader picks. It becomes a Twine link, so it cannot contain `[`, `]`, `|`, `->`, `<-`, or a line break, or end in `<`. Quote it if it looks like a number. |
| `choices[].to` | chapter id | yes | The chapter the choice leads to. It may be the chapter itself, for a loop, or, while drafting, a `chapter-NN` not written yet. |

The first chapter in reading order is where the story starts. A book where no chapter has choices is linear: each chapter continues to the next. Once any chapter has choices, the links are exactly the choices, so a chapter with none is an ending, and a chapter that only leads on to one place needs a single choice (`text: Continue`). Branches that rejoin point at the same chapter.

`story validate` errors when `choices` is not a list, or an entry has no `text`, text with link syntax in it, or a `to` that is not a kebab-case id. `story links` errors when `to` names a missing chapter (a scheduled `chapter-NN` with no file yet is allowed, as for a promise's payoff, though the Twine and ink builds need it), and warns about every chapter no path of choices from the first chapter reaches. `story move` rewrites `to`, and so do `story split` and `story merge` when they renumber chapters; in a branching book those two work only on chapters with no choices (see [split and merge in a branching book](cli-reference.md#split-and-merge-in-a-branching-book)). `story remove chapter` drops the choices that led to the removed chapter and warns, since a chapter left without choices becomes an ending (and a book with no choices left is linear again). [`story build --format twee`](manuscripts.md#twine-story) writes the chapters and choices as a Twine story, and [`--format ink`](manuscripts.md#ink-story) as an ink story.

Once any chapter has choices, deaths, revivals, knowledge, and progressions follow the paths of choices from the first chapter. A chapter is later than another when some path leads from the second to the first, so a character who dies on one branch may still appear, learn, and change on its sibling branches. A chapter that two branches lead to is checked against both: a character who dies on either branch is dead there, and a revival counts only when every path from the death passes through it. Story dates take precedence on a path. On each path, an undated chapter inherits the latest date read on that path. At a rejoin, a death counts if the character is still dead on any path through that death. A revival shown before the death counts on paths that visited it if its story date follows the death. A flashback before that date also precedes the undated chapter. A flash-forward can show a character alive after a revival told later on the same path. Two chapters in one loop, each leading to the other, compare by date and then by number, as in a linear book, and so does a chapter no path reaches. `story knowledge` and `story context` show only what was learned and drafted on a path to the chapter. `continuity/state.md` is still one snapshot at `current-chapter`: `story context` shows it only for chapters on a path from there, it is checked against the paths that lead there, and `story continuity` warns `state-differs-by-path` when those paths leave an artifact with different owners or locations (a change before the split still holds on a branch that does not change it again). An `object-state` entry whose `since` is after every branch's change, such as the chapter where they rejoin, settles it. A character who learns the same fact on two branches takes one `knowledge-state` entry per branch, with the same `fact` id. For owner and location checks, an `object-state` entry with a `since` chapter on a sibling branch does not count at `current-chapter`.

Promise, question and clue checks follow choices when ordering a setup and its payoff. A payoff on a sibling branch can pass, so check each path by hand. A planned chapter with no file falls back to chapter number. Gap warnings, the clock and route checks still use chapter-number order. The `story series` and `story diagram` lifelines combine the branches into one reading order that follows choices. The [interactive-fiction skill](../skills/interactive-fiction/references/path-continuity.md) has a checklist for the state the checks do not follow.

## Scenes

Files: `scenes/{chapter-id}-scene-{NN}.md`. Scene records carry the machine-readable continuity for each scene. Created with `story add scene 'Title' --chapter chapter-03`, which numbers the scene after the chapter's last one unless you pass `--scene`.

```yaml
---
title: The Musicians' Gallery
chapter: chapter-01
scene: 1
pov: sera-voss
location: ashen-citadel
characters:
  - sera-voss
  - kael-voss
  - lord-maren
  - king-aldric
arcs-advanced:
  - the-coup
status: draft
state-changes:
  - character: sera-voss
    knowledge: Maren has asked the king to arm the ember well
  - character: sera-voss
    knowledge: A tunnel behind the gallery leads to the Whisper Gate
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `title` | string | yes | Scene title. |
| `chapter` | chapter id | yes | Owning chapter; must match the filename. |
| `scene` | integer ≥ 1 | yes | Position in the chapter; must match the filename and be unique within the chapter. |
| `status` | enum | yes | `outline`, `draft`, `revised`, `final`, or `complete` (default `outline`). |
| `pov` | character id | no | Point-of-view character. |
| `location` | location id | no | Where the scene happens. |
| `characters` | list of character ids | no | Characters present in the scene. |
| `mentions` | list of character or artifact ids | no | Referenced but not present. |
| `arcs-advanced` | list of arc ids | no | Arcs the scene moves forward. |
| `state-changes` | list of mappings | no | What the scene changes that must carry forward. See below. |
| `sequel` | boolean | no | `true` for a sequel unit (reaction, dilemma, decision) rather than a scene unit (goal, conflict, outcome). |
| `dilemma` | string | no | The choice the POV character faces in a sequel unit. |
| `outcome` | enum | no | How a scene unit ends for the POV character's goal: `yes`, `no`, `yes-but` (they get it, at a cost), or `no-and` (they fail, and things get worse). Set it with `story add scene --outcome <name>`. Read by [`story pacing`](#pacing), which ignores it on sequel units. |
| `date` | `YYYY-MM-DD` | no | Story date. A scene never inherits its chapter's date. |
| `time` | string | no | Story time (see [Dates and times](#dates-and-times)). |
| `travel-hours` | number | no | Minimum travel time into this scene; `story continuity` errors when the timestamps allow less, and warns when the hours cannot cover the distance from the previous scene (see [Distance travel](#distance-travel)). |
| `travel-mode` | string | no | How the journey into this scene was made, one of the `story.md` [`travel-modes`](#geography), such as `horse`. Without it, the distance check uses the fastest mode. |
| `flashback-to` | string | no | Free-form note of the earlier moment. Distance checks skip the scene. Route errors and backward-time warnings still apply. Use `mentions` for every flashback appearance, even if the character is present in another scene. |
| `setting` | enum | no | `interior`, `exterior`, or `both`, for a scene whose place differs from its location's `setting` (on the harbor wall rather than inside the harbor office). Read only by `story build --format fountain`. |

`state-changes` entries are free-form mappings: each must be a mapping, but the CLI does not require particular keys. Two shapes are in use, and the [scene template](../skills/chapter-writing/references/scene-template.md) shows both. A change to a character names them with `character` and records `knowledge`, `physical`, or `emotional`, mirroring `continuity/state.md`; a change to an object names the artifact with `target` and describes it in `change`:

```yaml
state-changes:
  - character: sera-voss
    physical: Burned palm from the ember well
  - target: moon-blade
    change: Cracked across the hilt in the fall
```

Record what a character learns as `character` + `knowledge`, never under `target`: only those entries are checked against `knowledge-state` (below). Use `target` for artifacts: the prop custody check in `story continuity` looks for `target: <artifact-id>` in scenes after an artifact was destroyed or lost, and also flags the artifact in a later scene's or chapter's `mentions`.

`story continuity` cross-checks these entries with `continuity/state.md` for scenes in chapters up to `current-chapter`. Each `character` + `knowledge` entry needs a `knowledge-state` entry for that character learned by that chapter (matched by an optional `fact` id, then by text, then paired with an entry learned in the same chapter). A `target: <artifact-id>` entry may also set `owner` or `location`; the last change to each field in chapter story time should match the artifact's latest `object-state` entry unless the entry is newer. Within a chapter, changes follow reading order. This comparison skips scenes marked `flashback-to`.

```yaml
state-changes:
  - character: sera-voss
    knowledge: A tunnel behind the gallery leads to the Whisper Gate
  - target: moon-blade
    owner: kael-voss
    change: Sera hands the blade over
```

`story continuity` warns when a scene's cast or location is missing from its chapter's `characters`, `mentions`, or `locations`, and when a POV character is not in `characters`. The [scene-craft skill](../skills/scene-craft/SKILL.md) covers scene and sequel units.

## Continuity

The `continuity/` directory holds durable state and the three trackers for setups and answers. [Continuity and analysis](continuity.md#story-continuity) explains the checks that read them; this section is the field contract.

### State file

`continuity/state.md` records what is true at the current point in the story. The file `story init` writes also has optional note tables in its body; the CLI reads only the frontmatter lists.

```yaml
---
type: continuity-state
story: harbor-of-second-light
current-chapter: 1
character-state:
  - character: mara-quill
    location: port-kestrel
    physical: unharmed after the reef dive
    emotional: shaken but resolved
  - character: ilya-venn
    location: port-kestrel
    physical: unharmed
    emotional: unaware the chamber is open
object-state:
  - artifact: archive-lantern
    owner: mara-quill
    location: port-kestrel
    status: hidden
knowledge-state:
  - character: mara-quill
    knows: the Afterimage Archive was active during the Blackout Night
    learned-in: chapter-01
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `type` | string | yes | Must be `continuity-state`. |
| `story` | string | yes | The story id. |
| `current-chapter` | integer ≥ 0 | yes | Chapter number the state describes. |
| `character-state` | list of mappings | no | Per-character state. |
| `object-state` | list of mappings | no | Per-artifact custody and condition. |
| `knowledge-state` | list of mappings | no | Who knows what, and since when. |

`story continuity` errors when `current-chapter` is higher than the highest chapter number, and warns when it is behind the latest chapter that is past `outline`.

Entry fields:

| List | Field | Meaning |
|------|-------|---------|
| `character-state` | `character` | Required. Character id. |
| | `location` | Location id. |
| | `physical`, `emotional`, `knowledge` | Free-form notes. |
| `object-state` | `artifact` | Required. Artifact id. |
| | `owner` | Character or faction id. |
| | `location` | Location id. |
| | `status` | Artifact status. A value on the artifact's latest entry that differs from the artifact file's `status` is a warning. |
| | `since` | Chapter id in which the artifact reached this state, such as the chapter it was destroyed or lost in. Leave it out when that happened before this story (for example, in an earlier book); for a destroyed or lost artifact `story continuity` then errors on any scene whose `state-changes` use it, and still allows `mentions`. Several entries for one artifact with different `since` chapters record its history: a `lost` entry followed by an `active` one ends the loss. |
| `knowledge-state` | `character` | Required. Character id. |
| | `knows` | Required. The fact, as prose. |
| | `learned-in` | Chapter id. Leave it out when the character knew the fact before the book began. |
| | `fact` | Stable kebab-case id for the knowledge. A character may list each `fact` once, except in a branching book, where they may list it once per branch when neither `learned-in` chapter leads to the other. `story series` matches facts across books by this id. |

`story knowledge <character-id> --at <chapter-id>` and the POV knowledge in `story context` list the `knowledge-state` entries a character knew at that chapter in story time: entries whose `learned-in` is not after it, plus entries with no `learned-in`. When both chapters are dated, "not after" is by date, so knowledge learned in a flash-forward prologue is not known in the chapters set before it, and knowledge learned in a later-read flashback is known. Each line is marked `reader-knowledge` when the learning chapter has already been read (or the fact is pre-existing) and `character-knowledge` with `do not reveal` when the reader has not reached that chapter. See [Story knowledge](continuity.md#story-knowledge).

The body holds human-readable tables of the same state. `story reindex` never rewrites the body; it only corrects the `story` field.

### Questions

Files: `continuity/questions/<question-id>.md`, for open questions the reader or the continuity tracker needs answered. Created with `story add question 'Title'`.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `title` | string | yes | The question. |
| `status` | enum | yes | `open`, `answered`, `resolved`, `dropped`, or `abandoned`. Default `open`. |
| `introduced` | chapter id | no | Chapter that raises the question. |
| `resolved` | chapter id | no | Chapter that answers it. |
| `characters` | list of character ids | no | Characters involved. |

`story continuity` errors when `resolved` comes before `introduced`, when an `answered` or `resolved` question has no `resolved` chapter, and when an `open` question already records one. It warns (`question-unanswered`) when an `open` question with no `resolved` chapter was introduced, in a chapter past `outline`, twelve or more chapter files before the latest chapter past `outline`; see [Unfired setups](continuity.md#unfired-setups-the-chekhov-warning).

### Promises

Files: `continuity/promises/<promise-id>.md`, for setups the story owes the reader a payoff on. Created with `story add promise 'Title'`.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `title` | string | yes | The promise. |
| `status` | enum | yes | `planned`, `planted`, `paid-off`, `dropped`, or `abandoned`. |
| `planted` | chapter id | no | Chapter that plants the setup. |
| `payoff` | chapter id | no | Chapter that pays it off. |
| `arcs` | list of arc ids | no | Arcs the promise belongs to. |
| `characters` | list of character ids | no | Characters involved. |

### Clues

Files: `continuity/clues/<clue-id>.md`, a clue ledger for mysteries and fair-play reveals. Created with `story add clue 'Title' --planted chapter-02 --payoff chapter-05`.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `title` | string | yes | The clue. |
| `status` | enum | yes | `planned`, `planted`, `paid-off`, `dropped`, or `abandoned`. |
| `planted` | chapter id | no | Chapter where the clue appears. |
| `payoff` | chapter id | no | Chapter where its meaning lands. |
| `significance-delayed` | boolean | no | `true` when the clue's meaning only lands later. |
| `red-herring` | boolean | no | `true` for a clue planted to mislead. Its `payoff` is the chapter that debunks it. |
| `arcs` | list of arc ids | no | Arcs the clue belongs to. |
| `characters` | list of character ids | no | Characters involved; for [`story clues`](#clue-grid), the characters who could notice it. |

`story add promise` and `story add clue` set `status: planted` when `--planted` names a chapter that has a file, even an `outline` one, and `status: planned` when it names a chapter with no file yet or is left out; `--status` overrides both. So `--planted` with a chapter that has no file schedules the setup there. To schedule a setup in a chapter that has a file but is not drafted yet, pass `--status planned` with `--planted`. Either way, `story continuity` warns once that chapter has prose and the status is still `planned`. `story add clue --significance-delayed` and `--red-herring` set those flags. `story validate` errors when either flag is not `true` or `false`.

For promises and clues, `story continuity` errors when `payoff` comes before `planted`, when a `paid-off` entry has no `payoff` chapter, and when a `planted` entry has no `planted` chapter. It warns when a `planted` entry's `payoff` chapter is already at or behind the latest chapter past `outline`, or its `payoff` is unset and it was planted at least three chapters before that chapter, and when an entry is still `planned` though its `planted` chapter has prose. When `story.md` has `status: complete`, any `open` question or `planned` or `planted` promise or clue is an error.

`status: abandoned` marks a thread cut during discovery drafting: `story continuity` skips abandoned questions, promises, and clues entirely, and `story links` lets an abandoned promise or clue keep a `planted` or `payoff` chapter, and an abandoned question an `introduced` chapter, that was never written (see [References and backlinks](#references-and-backlinks)). [What the status values mean](#what-the-status-values-mean) sets out how `abandoned` differs from `dropped`.

### Exemptions

`continuity/exemptions.md` is optional. It records findings you have decided are intentional, so `story continuity` reports them as dismissed rather than as errors or warnings. An entry that names a warning's `code` also dismisses it wherever another command reports it.

```yaml
---
type: exemption-log
exemptions:
  - code: posthumous-appearance
    file: chapters/chapter-05.md
    reason: "Chapter 5 is a dream sequence; Theo appears on purpose."
  - pattern: "the-sealed-letter.md was planted in chapter-01"
    reason: "The letter pays off in book two. A pattern matches the finding's text."
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `type` | string | yes | Must be `exemption-log`. |
| `exemptions` | list of mappings | yes | One entry per dismissed finding. An entry matches a finding when every one of `pattern`, `code`, `file`, and `chapter` it sets matches. It needs a `pattern`, or a `code` with a `file`, `chapter`, or `pattern`. |
| `exemptions[].code` | finding code | no | The finding's [code](cli-reference.md#finding-codes): a warning a `severity` entry can name, an error `story continuity` reports, or the `custom-<id>` code of a [project check](#project-checks) that `story.md` defines. An entry with only a `code`, or with a `file` or `chapter` and no `code` or `pattern`, is rejected as too broad. |
| `exemptions[].file` | project-relative path | no | The file the finding is about, as the finding names it (`chapters/chapter-05.md`); either separator matches. No absolute path or `..` segment. |
| `exemptions[].chapter` | chapter id | no | The chapter the finding shows up in. Only some continuity findings carry one; [Exemptions](continuity.md#exemptions) lists them, and a `chapter` with any other `code` is rejected. |
| `exemptions[].pattern` | string, at least 4 characters | no | Matched as a substring of the finding text; a `/` or `\` in a path matches either separator. The minimum length stops a short pattern from dismissing whole classes of findings. |
| `exemptions[].reason` | string | yes | Why the finding is intentional. |

`story validate` rejects an entry with none of the matching keys, one that is too broad, an unknown or non-exemptable `code`, a `file` outside the project, a `chapter` that is not a kebab-case id or that its `code` never carries, or a key other than `pattern`, `code`, `file`, `chapter`, and `reason`, and an entry it rejects never takes effect. It warns when a `file` or `chapter` names nothing in the project. [Exemptions](continuity.md#exemptions) has the full rules.

## Glossary

Files: `glossary/terms/<term-id>.md`, for invented words, names, and concepts that must be used consistently. Created with `story add term "Term"`; the [worldbuilding skill](../skills/worldbuilding/SKILL.md) adds them.

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `term` | string | yes | The term as it should appear. |
| `category` | enum | yes | `person`, `place`, `faction`, `artifact`, `concept`, `term`, or `other`. Default `term`. |
| `aliases` | list of strings | no | Accepted variants. |
| `pronunciation` | string | no | Respelling for the narration build. |

## Optional files

### Style sheet

`style-sheet.md` records house style. `story init` creates it; `story validate` checks it when present, and `story prose` enforces its lists.

```yaml
---
type: style-sheet
dialect: british
preferred:
  - use: toward
    avoid: towards
watch-words:
  - almost
allow-words:
  - quietly
add-words:
  - filter-words: glimpsed, spotted
replace-words:
  - said-bookisms: hissed, snarled, purred
samples:
  - ../book-one
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `type` | string | yes | Must be `style-sheet`. |
| `dialect` | enum | no | `british`, `american`, or `unspecified`. British or American makes `story prose` flag the other dialect's spelling from a built-in list of common pairs and their inflections, such as colour/color, centre/center, grey/gray, defence/defense, towards/toward, and travelled/traveled. `-ise`/`-ize` is not built in; record that choice as a `preferred` entry. |
| `preferred` | list of mappings | no | Each entry has a non-empty `use` (the house form) and `avoid` (the form to flag), which must differ. An entry naming either word of a built-in dialect pair replaces that pair. |
| `watch-words` | list of strings | no | Words or phrases `story prose` counts in every chapter. |
| `allow-words` | list of strings | no | Words `story prose` never flags as filter words, `-ly` adverbs, echoes, said-bookisms, or dialect spellings. Naming either word of a built-in dialect pair here also switches that pair off. |
| `add-words` | list of `list: words` entries | no | Words added to the language pack's word lists, one `- list-name: word, word` entry per line. See [Word lists](#word-lists). |
| `replace-words` | list of `list: words` entries | no | Word lists that replace the language pack's, in the same shape; `[]` empties a list. See [Word lists](#word-lists). |
| `samples` | list of strings | no | Files or folders of your own prose, relative to the project folder (`../book-one`, `research/approved`), or chapter files of this book the author has approved, named one by one (`chapters/chapter-01.md`); a listed chapter is not compared with the profile it is part of. `story prose` builds a profile from them and reports chapters that drift from it, in place of its fixed filter-word and adverb limits (see [`prose`](cli-reference.md#comparing-with-your-own-prose)). An absolute path is an error; an entry that names nothing, names this project or a folder of its chapters, or names the same file or folder as an earlier entry, is a warning. `story move`, `story split`, and `story merge` point a listed chapter file at its new number; `story split` and `story remove` warn when the listed chapter itself is split or removed. |

The body holds the decisions a copyeditor tracks: voice, spelling and usage, capitalisation, hyphenation, numbers, dialogue punctuation, and character voices. See the [voice-style skill](../skills/voice-style/SKILL.md), [Writing workflows](writing-workflows.md#voice-and-house-style), and [Story prose](continuity.md#story-prose).

#### Word lists

`story prose`, `story voices`, `story names`, `story import`, and the sentence splitter take their word lists from the language pack for `story.md` `language` (see [Books not in English](continuity.md#books-not-in-english)). `add-words` and `replace-words` change any of them for one book, and can supply a list a language has no pack for, which turns on the check that needs it. Each entry names a list and gives its words separated by commas, or as a flow list (`[sintió, vio]`); an entry may repeat a list, and words in a list are matched in lower case unless the table says otherwise. An apostrophe in a word matches a straight or curly one, and an abbreviation may be written with or without its full stop (`Sig.` or `Sig`):

```yaml
replace-words:
  - filter-words: sentì, vide, udì, notò
  - plain-tags: disse, chiese
add-words:
  - said-bookisms: ruggì, sibilò
  - title-words: signor, signora
```

`replace-words` is applied first: the pack's list is dropped and the entries' words used instead (`- said-bookisms: []` leaves the list empty, so its check runs and finds nothing). `add-words` then adds to the list, or creates it. `allow-words` still silences single words. Quote a value that contains `: `. `story validate` reports a field that is not a list of `list: words` entries, and an entry whose value is not text or `[]`, as errors, and an entry that names no list as an `unknown-word-list` warning, which the checks ignore.

| List | Used by | Holds |
|------|---------|-------|
| `filter-words` | `prose` | Narration verbs that filter a scene through a character (felt, saw). |
| `said-bookisms` | `prose` | Dialogue tags that replace said with an action or manner. Needs `plain-tags` and `beat-pronouns` too. |
| `plain-tags` | `prose` | The plain tags (said, asked). |
| `beat-pronouns` | `prose` | Pronouns that, capitalised after a quote ending in `?`, `!`, or a dash, start an action beat rather than a tag. |
| `inversion-links` | `prose`, `voices` | What joins an inverted tag's verb and pronoun (`-t-` and `-` in French `demanda-t-elle`, `dit-il`). |
| `adverb-suffixes`, `adverb-exceptions` | `prose` | The endings that mark a manner adverb (`ly`), and the words with those endings that are not adverbs. The check needs both. |
| `adverb-blockers` | `prose` | Words after which an adverb-shaped word is a noun or verb (French `le moment`, `ils aiment`); one ending in an apostrophe is an elision joined to the word (`l'appartement`). |
| `echo-stopwords`, `phrase-stopwords` | `prose` | Common words never counted as echoes or signature words, and function words a repeated phrase cannot be made of alone. |
| `dialect-pairs` | `prose` | `british/american` spelling pairs, such as `kerb/curb`, for `dialect`. |
| `speech-verbs`, `speech-pronouns` | `voices` | Verbs and pronouns that tag speech (`she said`, `said Tom`). |
| `contraction-suffixes`, `contracted-is` | `voices` | Contraction endings after a letter (`n't`), and the words after which `'s` is a contraction rather than a possessive. The count needs both. |
| `dropped-g` | `continuity`, `rename --prose` | Words such as `goin` whose trailing apostrophe can stand for a missing g inside speech. For example, use `add-words` with `- dropped-g: swimmin`. |
| `elisions` | `voices`, `continuity`, `rename --prose` | Words that open with an apostrophe (`'em`), so the apostrophe is not an opening quote. |
| `voice-stopwords` | `voices` | Common words that say nothing about a voice. |
| `title-abbreviations` | sentences | Abbreviations that never end a sentence (`Dr`), as written. |
| `context-abbreviations` | sentences | Abbreviations that end a sentence unless the next word is in lower case, a number, or a calendar word (`etc`), as written. |
| `calendar-words` | sentences, `import` | Days and months, as written, which never count as names. |
| `chapter-words`, `section-words`, `part-words` | `import` | Heading words for a chapter, an unnumbered chapter such as a prologue, and a part. |
| `front-matter-words` | `import` | Names of source files that sort before the numbered chapters. |
| `first-ordinals` | `import` | Complete forms of the first chapter number after the heading word (`Ier`, `1er`). |
| `ordinal-suffixes` | `import` | Endings that can follow any Arabic or Roman chapter number (`.º`, `ª`). |
| `ordinal-words` | `import` | Ordinals that may come before a chapter or part word (`Erstes Kapitel`, `Première partie`); with this list, a number with a full stop may too (`1. Kapitel`). |
| `number-words`, `number-joiners` | `import` | Spelled-out chapter numbers. A numeral is a run of number words joined by a space, a hyphen, nothing, or a joiner (`vingt et un`, `einundzwanzig`). Replacing `number-words` drops a pack's built-in numbers, English's included. |
| `candidate-stopwords` | sentences, `import` | Capitalised words that are never names, as written. A capital alone before one ends a sentence rather than reading as an initial (`plan B. Nobody agreed.`). |
| `determiners`, `relative-words`, `noun-suffixes` | `import` | For a language that capitalises nouns: words after which a capitalised word is a common noun (`die`, `einem`), the determiners that start a relative clause after a comma instead (`die Frau, die Lena kannte`), and endings only nouns have (`ung`). |
| `title-words` | `names`, `voices`, `prose`, sentences | Titles and articles before a name (Lord, Frau), so a name is known by the word after them. Before a capital, one keeps a lone capital an initial (`Ursula K. Le Guin`). |

### Front and back matter

Files: `matter/<matter-id>.md`, for dedication, epigraph, copyright page, acknowledgments, author's note, about the author, and also-by pages. Create them with `story add matter "Dedication"` (front by default) or `story add matter "Acknowledgments" --placement back`. The first page creates `matter/_index.md`.

```yaml
---
title: Epigraph
placement: front
order: 1
heading: false
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `title` | string | yes | Labels the page in the EPUB table of contents and, unless `heading: false`, prints as its heading. Export and builds refuse a page with text and a blank title. |
| `placement` | enum | yes | `front` or `back`. |
| `order` | integer ≥ 0 | no | Sort position within the placement (missing counts as `0`); ties sort by id. `story add matter` numbers new pages after the last one in their placement unless you pass `--order`. |
| `heading` | boolean | no | Defaults to `true`. Set `false` for pages that print no title, such as a dedication. |
| `permission` | enum | no | Rights status of quoted material on the page (an epigraph, song lyrics, a poem): `not-needed`, `pending`, `granted`, or `public-domain`. Export and the builds leave a `pending` page out, and one with any other value but these or a misspelt key, unless given `--include-pending`. |
| `rights-holder` | string | no | Who granted the permission. |
| `credit` | string | no | The credit line the grant requires. |

The body is the page text; a leading `# Heading` line is dropped, as for a chapter. Matter ids become EPUB file names, so builds refuse ids that are not kebab-case. A matter file with no text is left out of export and build, and `story validate` warns about it. A `[TODO` marker in the text or `title`, such as a `[TODO: author to supply]` ISBN line, prints as written, so `story validate`, export, and every build that includes the page warn about it (`matter-todo-markers`); one inside an HTML comment or a link destination does not count. [Import, export, and builds](manuscripts.md) explains where each format places matter.

`story validate` errors on an unsupported `permission` and when `rights-holder` or `credit` is a list or mapping rather than a single value. It warns when `permission` is `pending` and the story `status` is `complete`, and when `permission` is `granted` with no `rights-holder`. Whatever the status, `story export` and every build that prints matter leave a written `pending` page out and warn `permission-pending-left-out`, as they do for a page whose permission is misspelt or not a cleared value; see [Front and back matter](manuscripts.md#front-and-back-matter). The [editorial-review skill](../skills/editorial-review/SKILL.md) covers permissions.

A matter page whose id is `copyright` or whose title contains "Copyright" is the book's copyright page. Builds use it in place of the page generated from the `story.md` `copyright` field (see [Publishing metadata](#publishing-metadata)); EPUB marks it `copyright-page`, and the narration build skips it when it is front matter.

### Research notes

Files: `research/<research-id>.md`, for the real-world facts the story relies on. Create them with `story add research 'Tidal bore timing' --source '...' --used-in chapter-03`. The first note creates `research/_index.md`.

```yaml
---
title: Frost damage in orchards
status: open
sources:
  - RHS guide to frost protection
used-in:
  - chapter-01
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `title` | string | yes | What the note covers. |
| `status` | enum | yes | `open`, `verified`, or `disputed`. Default `open`. |
| `sources` | list of strings | no | Citations or URLs, each kept whole (commas allowed). `--source` is repeatable. |
| `used-in` | list of chapter ids | no | Chapters that rely on the note. May name a chapter not written yet, under the same rules as a scheduled promise payoff. |
| `accuracy` | enum | no | `must-be-accurate` (a knowledgeable reader will check it), `blended` (real facts bent on purpose, with the departure recorded under `## Story Use`), or `invented` (made up for the story). |
| `confidence` | enum | no | `high`, `medium`, or `low`. |
| `method` | enum | no | How the knowledge was gathered: `fact` (desk research), `interview`, `site-visit`, `expert-review`, or `reading`. |
| `risk` | list of enums | no | Areas where getting it wrong could hurt a reader or the author: `legal`, `medical`, `weapons`, `safety`, `cultural`, `defamation`, `technical`. |
| `reviewed-by` | list of strings | no | The qualified people, by name or role, who checked the note. |

`story add research` accepts `--accuracy`, `--confidence`, `--method`, and a repeatable `--risk`, and refuses values outside these lists. `reviewed-by` has no flag.

`story validate` errors on unsupported values. It warns when:

- a `verified` note lists no sources,
- a chapter with status `final` or `complete` relies on an `open` or `disputed` note, and
- a note with any `risk` has no `reviewed-by` while a `final` or `complete` chapter relies on it.

Notes with `accuracy: invented` need no sources and never raise the open-research warning. See the [research skill](../skills/research/SKILL.md).

```text
warning: research/tides.md carries legal, medical risk but has no reviewed-by, and chapter-07 relies on it [research-unreviewed]
```

### Progress log

`progress.md` is written by `story progress --log`. Logging again on the same date replaces that day's entry; other frontmatter and the body are kept.

```yaml
---
type: progress-log
sessions:
  - date: 2026-09-24
    words: 0
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `type` | string | yes | Must be `progress-log`. |
| `sessions` | list of mappings | no | One entry per day, in date order. |
| `sessions[].date` | `YYYY-MM-DD` | yes | Session date; `--date` sets it (default today). Dates must be unique. |
| `sessions[].words` | integer ≥ 0 | yes | Word count of the whole manuscript on that date. |
| `sessions[].characters` | integer ≥ 0 | no | Character count on that date, logged in a book [counted in characters](#counting-in-characters). |

`story progress` measures these against `target-words`, `deadline`, `daily-target-words`, and `writing-days` in `story.md` and against chapter `target-words`, or the `characters` against `target-characters` and `daily-target-characters` in a book counted in characters. Each day's words are the gain since the session logged before it, which is how it works out the streak and the weekly history. See [Continuity and analysis](continuity.md#story-progress).

## Registries

A registry is an `_index.md` file whose table lists the entities in its directory. `story reindex` rebuilds every registry from the entity files; `story add`, `story rename`, `story move`, and `story remove` reindex for you. Run `story reindex .` after you add, rename, or delete entity files by hand.

Every registry has two frontmatter fields: `type` (fixed per file) and `story` (the story id). For the required registries, `story validate` errors when either is missing or wrong; for the optional matter and research registries it checks only `type`. It warns when a registry is missing the link to an entity file:

```text
warning: characters/_index.md does not list characters/sera-voss.md; run story reindex [stale-registry]
```

| File | `type` | Table columns | Hand-written sections kept by reindex |
|------|--------|---------------|----------------------------------------|
| `characters/_index.md` | `character-registry` | Name, Role, Status, File | `## Relationship Map`, `## Family Trees` |
| `worldbuilding/_index.md` | `world-registry` | Locations: Name, Type, Region, File. Systems: Name, Type, File. Factions and Artifacts: Name, Type, Status, File | `## World Overview` |
| `plot/_index.md` | `plot-registry` | Name, Type, Status, File | `## Story Structure`, `## Theme Tracking` |
| `chapters/_index.md` | `chapter-registry` | #, Title, POV, Status, Word Count, File, plus a total | none |
| `scenes/_index.md` | `scene-registry` | Chapter, Scene, Title, POV, Status, File | none |
| `continuity/questions/_index.md` | `question-registry` | Question, Status, Introduced, File | none |
| `continuity/promises/_index.md` | `promise-registry` | Promise, Status, Planted, File | none |
| `continuity/clues/_index.md` | `clue-registry` | Clue, Status, Planted, File | none |
| `glossary/_index.md` | `glossary-registry` | Term, Category, File | none |
| `matter/_index.md` | `matter-registry` | Title, Placement, Order, File | none |
| `research/_index.md` | `research-registry` | Title, Status, Used In, File | none |

`plot/_index.md` also requires `structure` (see [Plot registry and timeline](#plot-registry-and-timeline)). The matter and research registries are optional; `story reindex` keeps each one current once its directory exists.

Reindex regenerates the headings, tables, and totals it writes, and keeps the sections in the last column where they are. Everything else you write in a registry stays where you wrote it: text above the title, the title line itself and the text under it, and text before or after a generated table or under the total, `### ` subsections and further `# ` headings included. The title is the first `# ` heading that reads like the generated one (`# Characters`, in any case), or else the first level 1 heading, `# ` or underlined with `===`. A table with a generated header row is the registry's when it is under the title, above it, or under a heading reindex writes other than the hand-written sections above. Its outer pipes may be missing, and one column name may differ (`Word Count` in a book now counted in characters). Reindex rebuilds all such tables as one, where the first was. Rows that a blank line cut off go with them, and so do the markers of a git conflict that starts and ends among them. A table in an HTML comment or a code fence is kept as written, and so is any other table, including a registry table you added a column to. Reindex also keeps any other `## ` section you add that it does not generate, such as `## Notes`, and appends it after the generated sections; a section written above the title moves there too. Headings match without regard to case. Only a heading reindex writes with a value, `## Total Word Count: N`, is matched without its trailing `: <number>`, so each copy counts as the generated total: extra copies lose their heading, and the text under them moves under the generated total. Other headings must match in full: a hand-written `## Registry: 2`, or a second section with a generated heading such as a second `## Registry`, is kept as your own. Headings inside a closed `` ``` `` code fence or an HTML comment neither start nor end a section. A registry saved with CRLF line endings keeps them. Rows are ordered by filename, except chapters (by number), scenes (by chapter id, then scene number), and matter (by `order`, then id, with front and back pages interleaved). The chapter registry's word counts come from the prose, not from `word-count` frontmatter.

A registry looks like this:

```markdown
---
type: character-registry
story: the-last-ember
---

# Characters

## Registry

| Name | Role | Status | File |
|------|------|--------|------|
| Kael Voss | supporting | alive | [kael-voss](kael-voss.md) |
| Lord Maren | antagonist | alive | [lord-maren](lord-maren.md) |
| Sera Voss | protagonist | alive | [sera-voss](sera-voss.md) |

## Relationship Map

...
```

`plot/timeline.md` (`type: timeline`) and `continuity/state.md` (`type: continuity-state`) are not registries, but `story validate` checks their `type` and `story` fields the same way, and `story reindex` corrects `story` there too without touching the rest of the file. So after you change the book's `title`, `story reindex .` updates the story id everywhere.

## References and backlinks

Fields that name another entity hold its id. `story links` checks that each id is kebab-case and that the entity exists, and checks the backlinks the format requires. It also runs as part of `story report` and `story doctor`.

| File | Field | Must name |
|------|-------|-----------|
| `story.md` | `follows`, `precedes` | Another story project, with the matching backlink and `series` |
| `story.md` | `translation-of` | Another story project, by a relative path with `/` |
| Character | `relationships[].character` | Character, with a backlink (see [Relationship types](#relationship-types)) |
| Character | `locations` | Location that lists the character in `notable-characters` |
| Character | `died-in`, `revived-in` | Chapter |
| Character, location, faction | `progressions[].from` | Chapter; may be a scheduled `chapter-NN` with no chapter file yet (see [Progressions](#progressions)) |
| Location | `notable-characters` | Character that lists the location in `locations` |
| Location | `routes[].to` | Another location (not the location itself) |
| Location | `distances[].to` | Another location (not the location itself) |
| Chapter | `choices[].to` | Chapter (the chapter itself is allowed); may be a scheduled `chapter-NN` with no chapter file yet |
| Faction | `members` | Character |
| Faction | `locations` | Location |
| Artifact | `owner` | Character or faction |
| Artifact | `location` | Location |
| Arc | `characters` | Character |
| Chapter, scene | `pov`, `characters` | Character |
| Chapter, scene | `mentions` | Character or artifact |
| Chapter | `locations` | Location |
| Scene | `chapter` | Chapter |
| Scene | `location` | Location |
| Chapter, scene | `arcs-advanced` | Arc |
| Question | `introduced`, `resolved` | Chapter; `introduced` may be a scheduled `chapter-NN` while `status` is `open` or `abandoned` (see below) |
| Promise, clue | `planted`, `payoff` | Chapter; may be a scheduled `chapter-NN` with no chapter file yet (see below) |
| Question, promise, clue | `characters` | Character |
| Promise, clue | `arcs` | Arc |
| Research note | `used-in` | Chapter; may be a scheduled `chapter-NN` with no chapter file yet (see below) |
| `plot/timeline.md` | any `chapter-NN` token | Chapter |
| Arc bodies | any `chapter-NN` token | Chapter; may be a scheduled `chapter-NN` with no chapter file yet (see below) |
| `plot/timeline.md`, arc bodies, matter bodies | relative links to `.md` files, except `_index.md` and `*` wildcard targets (links to non-entity files such as `story.md` are reported missing) | Existing entity file, named by its kebab-case id, inside the project |

A promise or clue can schedule its setup and payoff ahead of the drafted book: `payoff`, and `planted` while `status: planned`, may name a `chapter-NN` that has no file yet. So may an `open` question's `introduced` and a research note's `used-in`, since research often comes before the chapter that needs it. So may any `chapter-NN` in an arc body, where Plot Points and Foreshadowing rows plan chapters not yet written. The number must be 1 or more and the id must use the spelling `story add chapter` writes: `chapter-1` and `chapter-003` are reported as missing, since they would never match `chapter-01` or `chapter-03` once that chapter is added, and `chapter-00` is never a chapter. Once the status is `planted`, `paid-off`, or `dropped`, the `planted` chapter must exist, and once it is `paid-off`, so must the `payoff` chapter. A question's `introduced` chapter must exist once it is no longer `open`, and its `resolved` chapter must always exist. An `abandoned` thread may have been cut before its setup reached the page, so it schedules like a `planned` promise or clue or an `open` question: its `planted` or `introduced` chapter, and a promise's or clue's `payoff`, may still name the `chapter-NN` it was planned for, and cutting a planned thread needs only the status change. A question's `resolved` chapter still must exist, since an `open` question never records one. A chapter added later with that number takes over the reference: `story add chapter` and `story split` warn (`adopted-references`), so you can clear the field if the cut thread does not belong there. A scheduled id names a number, not a chapter, so `story split` refuses to give a chapter a `chapter-NN` that a file already names until you point those references at the chapter they mean: an existing chapter it renumbers, whatever names the id, and its new chapter, unless only abandoned threads name it. `story move` onto such a number warns (`adopted-references`).

`story continuity`, not `story links`, checks the ids in `continuity/state.md`: `character`, `location`, `artifact`, `owner`, `learned-in`, and `since` must name existing entities, and `fact` must be kebab-case.

When you add a character with `--location`, or a location with `--character`, `story add` writes the backlink into the other file.

`story rename` and `story remove` update id references in the frontmatter of project Markdown files. They rewrite the entity-reference fields in the table above (including a location's `routes[].to` and `distances[].to` and a chapter's `choices[].to`), plus `controlled-by`, the state-file fields (`character`, `location`, `artifact`, `owner`, `learned-in`, `since`), the `character` and `target` (an artifact) keys inside a scene's `state-changes`, and a progression's `value` when its `field` is one of these reference fields. A field that can name more than one kind (`owner`, `controlled-by`, `mentions`) is left alone when another kind has an entity with the same id, since the reference could mean either: both commands list those references in an `ambiguous-references` warning, and `story validate` warns about the shared id (`shared-id`). Beyond that:

- `story rename` updates ids in `story.md` filters for `queries` and `checks`. It also rewrites markdown links, inline or reference-style definitions, in any project file, that point at the renamed file. `rename` and `add` refuse an id that another kind sharing one of those fields already uses, since the references could not tell them apart.
- `story remove` leaves those filters in place and reports references to the removed id as `stale-query`. It clears a scalar reference (except that `remove chapter` refuses while `died-in`, `since`, `learned-in`, or a progression's `from` names the chapter, since an empty value there means "before the story" and a progression needs its chapter), drops the id from a list, and drops a whole `relationships`, `character-state`, `knowledge-state`, `object-state`, `routes`, `distances`, or `choices` entry whose identifying `character`, `artifact`, or `to` was removed. A progression's `value` that named the removed entity is cleared like any other scalar reference. It does not edit bodies, so bare `chapter-NN` tokens and links to a removed file remain. `story links` reports them only in `plot/timeline.md` and arc bodies; find leftovers elsewhere (hand-written registry sections, `style-sheet.md`, other entity bodies) by hand.
- Check saved filters by hand when two kinds share an id. For an ambiguous filter such as `mentions=crown`, `rename` leaves the id unchanged and `remove` gives no `stale-query` warning.
- Neither command edits `follows` or `precedes`, which name other projects rather than entities.

When `story move` renumbers a chapter or moves a scene, it rewrites the old chapter or scene id in these fields, in `progressions[].from`, and in `current-chapter`, rewrites markdown links to the moved files, and updates bare chapter and scene ids in `plot/timeline.md`, arc bodies, and `plot/_index.md`. It also follows a moved chapter in `continuity/exemptions.md`, the filters of `story.md` `queries` and `checks`, and `style-sheet.md` `samples`.

The CLI reference covers [`rename`](cli-reference.md#rename), [`move`](cli-reference.md#move), and [`remove`](cli-reference.md#remove).

A failed check names the file and the broken reference, and exits with status 1:

```text
Link check failed: 3 errors, 0 warnings, 0 dismissed
error: characters/ilya-venn.md relationship mentor to theo-quill expects backlink type student, got former-subordinate
error: characters/mara-quill.md relationship to theo-quill is missing backlink
error: characters/theo-quill.md relationship former-subordinate to ilya-venn expects backlink type former-supervisor, got mentor
```

## Dates and times

Chapters and scenes can carry a story `date` and `time`; `story continuity` and `story timeline` use them. With no dates anywhere, there are no clock findings.

| Field | Format |
|-------|--------|
| `date` | `YYYY-MM-DD`, and it must be a real calendar day (`2026-02-30` is rejected). A book with a [custom calendar](#custom-calendars) writes dates in that calendar instead. |
| `time` | `HH:MM` on a 24-hour clock (or the day of a [custom calendar](#custom-calendars) with `hours-per-day`), or one of `dawn`, `morning`, `midday`, `afternoon`, `evening`, `night`. |
| `travel-hours` | A number of hours, zero or more. Scenes only. |

`story timeline` sorts named times as 05:00 (`dawn`), 07:00 (`morning`), 12:00 (`midday`), 15:00 (`afternoon`), 19:00 (`evening`), and 23:00 (`night`), or the same share of a calendar's [`hours-per-day`](#hours-per-day). `story continuity` reads each as the span listed under [Route travel](#route-travel), for clock order and `travel-hours` as well as routes, so it reports only what is impossible on every reading. `story add chapter` and `story add scene` reject a malformed `--date` or `--time`. In hand-edited files, `story validate` errors (`invalid-date`) on a `YYYY-MM-DD` date that is not a real calendar day, such as `2024-13-45` or `2023-02-29`, and `story continuity` reports any malformed value as a warning. The same date format applies to `deadline` and `publication-date` in `story.md` and to `sessions[].date` in `progress.md`.

### Custom calendars

A secondary world can keep its own calendar. Add a `calendar` list to `story.md`: one entry per month in order, an optional `weekdays` entry, optional `era` entries in order, and an optional `hours-per-day` entry. Chapter and scene `date` values are then read in that calendar, and `story timeline`, the clock and `travel-hours` checks, route travel, `story knowledge`, and progression and death order compare them as they compare `YYYY-MM-DD` dates. Without `calendar`, nothing changes.

```yaml
calendar:
  - month: Frostwane
    days: 30
  - month: Thaw
    days: 30
  # ...one entry per month, in order
  - month: Embertide
    days: 6
  - weekdays: [Hearthday, Stoneday, Rootday, Windday, Flameday, Ashday]
  - era: Before the Wells
    abbrev: BW
    direction: backward
  - era: Age of Embers
    abbrev: AE
```

| Entry | Keys | Meaning |
|-------|------|---------|
| month | `month` (name), `days` (integer ≥ 1) | A month, in calendar order. At least one is required. A festival or other days outside the months can be a short month of their own. |
| weekdays | `weekdays` (list of names), `first-weekday` (optional) | The days of the week, in order, once. `first-weekday` is the weekday of the first day of year 1 of the first forward era; it defaults to the first weekday listed. |
| era | `era` (name), `abbrev`, `direction`, `years` (all optional) | An era, in order. `direction: backward` counts years down toward the next era, as BC does, and only the first era may. Every forward era except the last needs `years`, how long it lasted, so the next era knows where it starts; on the last, `years` caps the dates. |
| hours-per-day | `hours-per-day` (integer from 1 to 100) | The hours in a day, once. Without it a day has 24. |

Names start with something other than a digit and have no commas, and the months, the weekdays, and the era names and abbreviations must each be unique, ignoring case. Every year has the same length, the sum of the months, so there are no leap days.

Dates take a day, a month name, and a year, then an era name or abbreviation, in any letter case. These all name the same day:

- `3 Thaw 302 AE`
- `3rd of Thaw, 302 Age of Embers`
- `302-02-03 AE` (year, month number, day)
- `3 Thaw 302` (no era: the last era, the present one)
- `Rootday, 3 Thaw 302 AE` (a leading weekday, which must be the right one)

Year 1 of a backward era is the year just before year 1 of the era after it, so the day after `6 Embertide 1 BW` is `1 Frostwane 1 AE`.

`story validate` errors (`invalid-calendar`) on a calendar it cannot read, including an `hours-per-day` that is not a whole number from 1 to 100 or is given twice, and then reads no dates against it. Under a valid calendar, a chapter or scene `date` that starts with a digit or a weekday must be a day of the calendar: `31 Thaw 302 AE` in a 30-day month, an unknown month or era, a year past an era's `years`, a wrong ordinal (`3nd`), or the wrong weekday is an `invalid-date` error that says why. Other text, such as `the night of the fire`, is free text, which `story continuity` warns about (`malformed-date`) as before. `story add chapter` and `story add scene` take `--date` in the calendar. A `YYYY-MM-DD` value is read as year, month number, and day of the calendar. `deadline`, `publication-date`, progress sessions, and the [release schedule](#release-schedule) are real-world dates, and stay `YYYY-MM-DD`.

#### Hours per day

A world whose day is not 24 hours long can say so with an `hours-per-day` entry:

```yaml
calendar:
  - month: Thaw
    days: 30
  # ...the other months
  - hours-per-day: 30
```

Chapter and scene `time` values then run from `00:00` to the last minute of that day (`29:59` for 30 hours), and an hour still has 60 minutes. `HH:MM` has two hour digits, so the limit is 100 hours. The clock order, `travel-hours`, and route checks count a day as that many hours, so the hours from `08:00` one day to `09:00` the next are 31 on a 30-hour day. The named times keep their share of the day: on a 30-hour day `dawn` covers 05:00 to 08:44 and `night` 25:00 to 29:59, and `story timeline` sorts `night` at 28:45. A `--time` past the end of the day is refused by `story add`, and `story continuity` reports one in a file as `malformed-time`, saying how long the story calendar's day is. While `hours-per-day` cannot be read (a `story validate` error), `story continuity` does not report `HH:MM` times as malformed, and `story add` refuses an `HH:MM` `--time` until it is fixed. A `story build --format fountain` heading reads an `HH:MM` time as `DAY` in the middle half of the day. Without `hours-per-day`, every time reads as before.

### Route travel

When locations declare [`routes`](#routes), `story continuity` follows each character through the dated scenes they are in (the scene's `characters` plus its `pov`), within one chapter [`strand`](#chapters), in story-time order rather than reading order. Chapters without `strand` share one strand. When two sightings in that strand are at different locations joined by routes, the story time between them must be at least the fastest route, which may pass through other locations. Otherwise it is an error:

```text
error: scenes/chapter-01-scene-02.md puts mara-quill at town-b 2h after scenes/chapter-01-scene-01.md at port-a, but the fastest route takes 6h
```

A sighting in another strand is not the other end of a journey, and a crossing between strands is not inferred.

Only scene `date`, `time`, and `location` count; chapter dates and undated scenes are not used. The gap is always read as generously as the times allow, so only journeys impossible on any reading are reported. An exact `HH:MM` is a single moment. A named time covers a span: `dawn` 04:00 to 06:59, `morning` 05:00 to 11:59, `midday` 11:00 to 13:59, `afternoon` 12:00 to 17:59, `evening` 17:00 to 21:59, and `night` 20:00 to 23:59, each the same share of a longer or shorter day under a calendar's [`hours-per-day`](#hours-per-day). A scene with no time covers the whole day.

A character in two scenes of the same strand at different places at the same exact `HH:MM` on the same day is an error even without a route between the places:

```text
error: scenes/chapter-01-scene-02.md puts ann at gamma at the same time as scenes/chapter-01-scene-01.md at alpha
```

### Distance travel

When `story.md` lists [`travel-modes`](#geography), `story continuity` compares each scene that has `travel-hours` above 0 with the previous scene in reading order, within one chapter [`strand`](#chapters). `travel-hours` says how long the journey since that scene took. The characters in both scenes (each scene's `characters` plus its `pov`, or the chapter's POV) made that journey, from the previous scene's location to this one. When the geography gives the distance between the two places, and the hours are too short to cover it by the scene's `travel-mode`, it is a warning:

```text
warning: scenes/chapter-02-scene-01.md gives mara-quill 2h to travel 30 leagues from greyhaven to stonebridge, but the horse mode (3 leagues an hour and 15 leagues a day) needs at least 29h [travel-too-far]
```

Without `travel-mode`, or with a mode `story.md` does not list, the check uses the fastest mode for that distance, so the warning means no listed mode could make the journey:

```text
warning: scenes/chapter-03-scene-02.md gives ivo 1h to travel 48 leagues in a straight line on the map from stonebridge to the-barrow, but even the fastest travel mode, wyvern (12 leagues an hour), needs at least 4h [travel-too-far]
```

Undated scenes count, since `travel-hours` alone says how long the journey took (the clock check still warns `travel-hours-undated`, because it cannot place them). A scene with no `travel-hours` is not judged here; [Route travel](#route-travel) and the clock check judge the time between dated scenes instead. A character who was not in the previous scene may have had longer, so is not judged. A flashback scene (one with `flashback-to`) is not part of the journey and is not a previous scene. After a scene with no `location`, or a chapter with no scene records, the next scene has no place to start from. The characters who made the journey together get one warning for the scene.

The checks join up: the clock check (`travel-too-fast`) makes sure the dated scenes leave at least `travel-hours` for the journey, and this check makes sure `travel-hours` is long enough for the distance.

## Analysis views

Several read-only commands turn the fields above into views and advisory findings. They never write project files (except `story diagram --out`), and apart from `story names` they exit 0 on a readable project. This section records which fields each one reads and the rules it applies; [Continuity and analysis](continuity.md) shows them in use.

### Pacing

`story pacing` reads chapter `hook`, `status`, and prose word counts, and each scene record's `sequel` and `outcome`. Per chapter it shows prose words, scene units, sequel units, the count of each `outcome`, and the `hook`; overall it shows the median chapter length and the share of recorded outcomes that are setbacks (`no`, `yes-but`, `no-and`). It warns when:

- a chapter at `draft` or later has no `hook`,
- three or more scene units in a row, in reading order and skipping sequels, end in `yes`,
- four or more scene units in a row have no sequel between them,
- three or more chapters in a row end on `resolution`, and
- once three chapters have prose, a chapter is over twice or under half the median length.

A [verse chapter](#verse-chapters) is listed with `(verse)` in the hook column and `verse: true` in `--json`, but it is left out of every finding and of the median: its scenes, hook, and length are fiction measures. It still ends a run, so scenes or chapters on its two sides are not "in a row". The first line then counts hooks among the prose chapters and says how many verse chapters it left out, and a book that is all verse prints `Median chapter: none (no prose chapters)`.

The [scene-craft](../skills/scene-craft/SKILL.md) and [chapter-writing](../skills/chapter-writing/SKILL.md) skills set `outcome` and `hook`.

### Clue grid

`story clues` is the fair-play view of the clue registry: a grid of clues by chapter (`P` planted, `R` revealed, `x` both), with `~` after the name of a red herring, sorted by planting chapter. For clues that are `planned`, `planted`, or `paid-off`, it warns when a clue:

- is revealed but never planted,
- is planted in the same chapter as its reveal or the chapter before it,
- lists no `characters` who could notice it, or
- is a red herring with no `payoff`.

It also warns when three or more genuine (non-red-herring) clues include none that is `significance-delayed`. `story continuity` still owns the hard ordering errors described under [Clues](#clues).

### Dialogue voices

`story voices` fingerprints each character's dialogue from the chapter prose. A quoted line (straight `"..."`, curly `“...”`, or British `‘...’`) is attributed when the paragraph's narration names the speaker next to a speech verb (`"...," Mara said`, `said Mara`, `Mara asked`) by full name, given name, or alias. A name-before-verb tag wins over verb-before-name, so `Sera told Kael` gives the line to Sera. Otherwise, when the narration names exactly one character (an action beat), the line is theirs. Names match case-sensitively as proper nouns, and titles are skipped for the given name (`Lord Maren` also matches `Maren`). Pronoun tags (`she said`, `said he`) are never attributed, and a paragraph with one is left unattributed; a pronoun and speech verb count as a tag only within about 40 characters after a closing quote or before an opening one, so `She said nothing more` elsewhere in the narration does not block an action beat. In close third person the POV character is often under-counted. Any other quoted line is counted as unattributed and never guessed. Cut characters are skipped.

For each speaking character it reports lines, words, mean sentence length, contractions per 100 words, the share of sentences that are questions and exclamations, and up to five signature words: words of four or more letters, used at least twice, and used more than twice as often per word spoken as in everyone else's dialogue. It warns when:

- a character says a `voice-avoid` word,
- a character with five or more attributed lines never says one of their `voice-words`, and
- two characters with five or more lines each have sentence lengths within 1.5 words, contraction rates within 1.5 per 100 words, and question and exclamation shares within 10 points.

### Name checks

`story names <name...>` checks candidate names before you use them, one name per argument (quote multi-word names). The existing names are character names, given names, and aliases (cut characters excepted); location, faction, artifact, and system names; and glossary terms and aliases. Names are compared ignoring case, Latin accents, and punctuation. Vowel signs in names such as रीमा and กี้ are significant. `Łukasz` matches `Lukasz` the same way `Zoë` matches `Zoe`.

A character's given name is the first word of the name that is not a title or article (`the`, `a`, `lord`, `lady`, `sir`, `captain`, `king`, `queen`, `dr`, and similar), so `Lord Maren Vell` is known as Maren. A name in Chinese, Japanese, Thai, Lao, Khmer, or Burmese is one word unless a space or an interpunct (`・` or `·`) parts it, so `大島源治` has no shorter given name, `大島 源治` is known as `大島`, and `ジョン・スミス` as `ジョン`. A single letter from a script with upper and lower case counts as an initial. For example, `J. Smith` and `J. R. Dunn` share an initial and can trigger a warning. Their full names still count for exact clashes. A single Hangul syllable such as `김` counts as a given name. The candidate's given name is found the same way and compared with each character's given name; everything else is compared as a whole name.

- A candidate equal to a whole name, or whose given name equals a character's given name, is a clash: an error, and the command exits 1.
- Warnings flag look-alikes: words sharing their first four letters, or sharing an initial within an edit distance of 1 (2 when both words have five letters or more), and a given name sharing an initial with a protagonist, antagonist, deuteragonist, or narrator.
- Multi-word whole names are only checked for exact clashes, so pass the distinctive word of a multi-word name as well (`story names "Ashen Reach" Ashen`) to check it for look-alikes.

Each name prints as `clear`, `check`, or `taken`:

```text
Sera Blythe: taken
Kaela: check
Orrin: clear
Name check failed: 1 errors, 1 warnings, 0 dismissed
error: "Sera Blythe" clashes with character sera-voss (Sera)
warning: "Kaela" looks like character kael-voss (Kael Voss) [name-look-alike]
```

### Diagrams

`story diagram <kind>` prints [Mermaid](https://mermaid.js.org) source built from frontmatter, or writes it with `--out` (for example `--out dist/family.mmd`). GitHub, most markdown editors, and mermaid.live render it. It reads the same fields the checks trust, so rebuild the diagram after editing rather than hand-editing the output. Nothing is written while a project file fails to parse.

| Kind | Reads | Draws |
|------|-------|-------|
| `relationships` | character `relationships` and `status` | Every character, with one edge per related pair. Parent, grandparent, aunt, and uncle links are heavy arrows from the elder side; other family links (sibling, spouse, partner, cousin) are heavy lines; everything else is dotted. For multiple links, arrows take priority over heavy lines, then dotted lines. Ties use the first link in character id order, then list order. Deceased characters are dashed. This is the family tree. |
| `locations` | location `region` and `routes` | Every location with its region, joined by routes labelled with hours and mode. A two-way route is a line; a pair that declares a route each way is two arrows. |
| `timeline` | chapter and scene `date` and `time` | Dated scenes and chapters in story-time order, grouped by day, noting entries told out of order (the same data as `story timeline`). |
| `clues` | clue `planted`, `payoff`, `red-herring`, and `status` | Chapters in reading order, with an arrow from each clue's planting chapter to its reveal. Red herrings are dotted, and unrevealed clues point at a "not yet revealed" node. Dropped and abandoned clues are left out. |
| `arcs` | chapter and scene `arcs-advanced` | Each arc joined to the chapters whose chapter or scene records advance it. |

## Allowed values

These enumerations are shared by `story validate` and by the flags that set them: `--role`, `--type`, `--status`, `--category`, `--placement`, `--hook`, `--outcome`, `--mode`, `--accuracy`, `--confidence`, `--method`, and `--risk` on `story add`, `--tense` on `story init` and `story import`, and `--form` on `story init`. A flag refuses any other value, with the accepted list, before writing a file.

| Field | Values |
|-------|--------|
| Story `status` | `planning`, `drafting`, `in-progress`, `revising`, `complete`, `abandoned` |
| Story `tense` | `past`, `present`, `future`, `mixed` |
| Story `form` | `flash`, `short-story`, `novelette`, `novella`, `novel`, `serial`, `picture-book`, `chapter-book`, `poetry-collection` |
| Story `count-unit` | `words`, `characters` |
| Story `draft-mode` | `discovered`, `outlined` |
| Story `writing-mode` | `horizontal`, `vertical` |
| Story `chapter-numerals` | `western`, `native` |
| Story `writing-days` (list) | `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`, or the full names, in any letter case |
| Story `build-style` `preset` | `classic`, `modern`, `elegant` |
| Story `build-style` `heading-style` | `centered`, `small-caps`, `left` |
| Story `build-style` `paragraphs` | `indented`, `block` |
| Story `severity` `level` | `error`, `warning`, `off` |
| Story `calendar` era `direction` | `forward`, `backward` |
| Revision pass `status` | `pending`, `in-progress`, `done` |
| Character `role` | `protagonist`, `antagonist`, `supporting`, `minor`, `narrator`, `deuteragonist` |
| Character `status` | `alive`, `deceased`, `unknown`, `missing`, `cut` |
| Character `arc-type` | `change-positive`, `change-negative`, `flat` |
| Location and scene `setting` | `interior`, `exterior`, `both` |
| Faction `type` | `family`, `guild`, `government`, `military`, `religion`, `company`, `community`, `criminal`, `other` |
| Faction `status` | `active`, `hidden`, `declining`, `defeated`, `disbanded`, `unknown` |
| Artifact `type` | `object`, `weapon`, `document`, `technology`, `relic`, `symbol`, `resource`, `other` |
| Artifact `status` | `active`, `lost`, `destroyed`, `hidden`, `transferred`, `unknown` |
| State file `object-state` `status` | `active`, `lost`, `destroyed`, `hidden`, `transferred`, `unknown` |
| Arc `type` | `main`, `subplot`, `character`, `thematic` |
| Arc `status` | `planned`, `in-progress`, `resolved` |
| Chapter and scene `status` | `outline`, `draft`, `revised`, `final`, `complete` |
| Chapter `mode` | `discovered`, `outlined`, or empty |
| Chapter `hook` | `cliffhanger`, `question`, `revelation`, `reversal`, `decision`, `emotional`, `resolution` |
| Scene `outcome` | `yes`, `no`, `yes-but`, `no-and` |
| Question `status` | `open`, `answered`, `resolved`, `dropped`, `abandoned` |
| Promise and clue `status` | `planned`, `planted`, `paid-off`, `dropped`, `abandoned` |
| Glossary `category` | `person`, `place`, `faction`, `artifact`, `concept`, `term`, `other` |
| Matter `placement` | `front`, `back` |
| Matter `permission` | `not-needed`, `pending`, `granted`, `public-domain` |
| Research `status` | `open`, `verified`, `disputed` |
| Research `accuracy` | `must-be-accurate`, `blended`, `invented` |
| Research `confidence` | `high`, `medium`, `low` |
| Research `method` | `fact`, `interview`, `site-visit`, `expert-review`, `reading` |
| Research `risk` (list) | `legal`, `medical`, `weapons`, `safety`, `cultural`, `defamation`, `technical` |
| Style sheet `dialect` | `british`, `american`, `unspecified` |

Location and system `type`, a location's `status`, and a system's `prevalence` are free text, and so is a location's `population`, which may also be a whole number. `language` in `story.md` has no fixed list, but must be a BCP 47 tag, and `subjects` must be BISAC codes (see [Publishing metadata](#publishing-metadata)). The print build's `--trim` takes `5x8`, `5.25x8`, `5.5x8.5` (the default), `6x9`, or `a5`. An unsupported value fails validation with the file and field:

```text
Project validation failed: 1 errors, 0 warnings, 0 dismissed
error: characters/kael-voss.md frontmatter field status has unsupported value dead
```

A YAML list where a single value belongs reads `<file> frontmatter field <field> must be a single value, not a list`, for example `status:` followed by `- alive` and `- missing`. A value outside the list inside `build-style`, `severity`, or `calendar` is reported as `invalid-build-style`, `invalid-cli-config`, or `invalid-calendar` instead.

### What the status values mean

Most status values are labels for you and the skills; the CLI only checks that they are allowed. The tables below define each workflow status and note where the CLI treats it specially. Where two values behave identically, pick one and use it consistently across the project.

**Story status** (`story.md`):

| Value | Meaning | CLI behaviour |
|-------|---------|---------------|
| `planning` | Building the bible, cast, and outline; little or no prose yet. | `story init` default. |
| `drafting`, `in-progress` | The first draft is being written. | None; the CLI treats the two the same. |
| `revising` | The draft is finished and under revision. | `story next` recommends the current [revision pass](#revision-passes), or `story passes --init` when none are recorded. The [submission skill](../skills/submission/SKILL.md) accepts `revising` or `complete`. |
| `complete` | The book is finished. | `story continuity` errors on any `open` question and any `planned` or `planted` promise or clue. `story validate` warns when the manuscript length is outside the `form` range and when a matter page's `permission` is still `pending`. |
| `abandoned` | The project is shelved. | None. |

**Chapter and scene status:**

| Value | Meaning | CLI behaviour |
|-------|---------|---------------|
| `outline` | Planned, with no prose yet. | `story add` default. `story continuity` measures promise and clue gaps and the staleness of `continuity/state.md` against the latest chapter past `outline`, so outline-only chapters do not count as drafted. |
| `draft` | Prose exists but has not been revised. | `story import` gives imported chapters this status. From `draft` on, `story pacing` warns about a chapter with no `hook`. |
| `revised` | Revised at least once. | None. |
| `final`, `complete` | The prose is settled. | For chapters, `story validate` warns when the chapter relies on an `open` or `disputed` research note, or on a note with a `risk` and no `reviewed-by`. The CLI treats the two the same. |

Scene status is not read by any check beyond validation; chapter status drives the behaviour above.

**Question status:**

| Value | Meaning | CLI behaviour |
|-------|---------|---------------|
| `open` | Raised and not yet answered. | `story add question` default without `--resolved`. Error if `resolved` is set, and when `story.md` is `complete`. Warns `question-unanswered` once twelve drafted chapters follow `introduced` with no `resolved` chapter. Counted by `story next`. |
| `answered`, `resolved` | Answered on the page. | `story add question --resolved` defaults to `answered`. Error if no `resolved` chapter is recorded. The CLI treats the two the same. |
| `dropped` | Deliberately left unanswered, but still part of the book. | Still checked: `resolved` must not come before `introduced`. |
| `abandoned` | Cut from the book, kept on record. | Skipped entirely by `story continuity`. `introduced` may name a scheduled `chapter-NN` with no file yet; `resolved` must exist. |

**Promise and clue status:**

| Value | Meaning | CLI behaviour |
|-------|---------|---------------|
| `planned` | Intended, not yet on the page. | `story add` default without `--planted`, or with `--planted` naming a chapter with no file yet. Warning once the recorded `planted` chapter has prose. Error when `story.md` is `complete`. Counted by `story next`. |
| `planted` | On the page, awaiting payoff. | `story add` default with `--planted` naming a chapter that has a file, even an `outline` one. Error if no `planted` chapter; gap warning when the payoff is overdue; error when `story.md` is `complete`. Counted by `story next`. |
| `paid-off` | The payoff has landed. | Error if no `payoff` chapter is recorded. |
| `dropped` | The setup stays in the book but will not be paid off. | No gap warning and no completion error, but still checked: `payoff` must not come before `planted`, and the `planted` chapter must exist. |
| `abandoned` | The thread was cut, usually during discovery drafting, and kept on record. | Skipped entirely by `story continuity`. `planted` and `payoff` may name a scheduled `chapter-NN` with no file yet. |

So `dropped` and `abandoned` differ only in how much checking remains: a dropped entry is still in the book, so its chapter order is checked and its `planted` or `introduced` chapter must exist, while an abandoned one is ignored by `story continuity` altogether and may keep the chapters it was planned for, even ones never written. The [discovery-drafting skill](../skills/discovery-drafting/references/dead-ends.md) uses `abandoned` for cut threads.

## Scanning limits and safety

The CLI refuses to read or write project files outside the project root. The exceptions are deliberate: an absolute `--out` path typed on the command line for `story export`, `story build`, `story synopsis`, or `story diagram` (a `cli-defaults` `out` must stay inside the project), and the linked books that `follows` and `precedes` name, and the source project that `translation-of` names, which is only read. It applies these limits while scanning:

- Every project text file the CLI reads, including `story.md` (which every command reads first for `cli-defaults` and `severity`), `continuity/exemptions.md`, `plot/timeline.md`, and a linked book's `story.md`, must be a regular file of at most 5 MiB. A symlink (`<path>: Refusing to read through symlink`), a device or FIFO (`<path>: Refusing to read: not a regular file`), or a larger file (`<path>: Refusing to read oversized file: <size> bytes exceeds the 5242880 byte limit`) is refused with an error, so a cloned project cannot point a read at `/dev/zero` or at a file outside itself. A file the CLI has no permission to read is reported as `<path>: Cannot read: permission denied`. Each of these errors names the file once, by its path inside the project. The file is checked again as it is opened and read, so on Linux and macOS a file swapped for a symlink, a FIFO, or a larger file while a command runs is refused too (`<path>: Refusing to read oversized file: it grew past the 5242880 byte limit while story was reading it`). Two limits remain. The second check covers the file's own name, not the folders above it: those are checked for a path outside the project just before the read, and a folder swapped for a symlink in between is not caught. On Windows, which has no FIFOs, only the check before the read applies. `story doctor` skips a workflow file it refuses, with no error, and a refused `.story.lock` counts as held. `story continuity` reports a refused `continuity/exemptions.md` as an error; commands that only rebuild registries or assemble chapters are not blocked by it.
- Every project text file must be valid UTF-8. A file saved in another encoding, such as Windows-1252, is reported as an error (`chapters/chapter-01.md: is not valid UTF-8 (byte 0x93 at offset 9554): re-save it as UTF-8`), and commands that rewrite files refuse to run until it is fixed, so its characters are never replaced with `�`.
- More than 5,000 entity files in one directory, or more than 5,000 markdown files found in one recursive scan, stops the command with an error. `story rename`, `story move`, and `story remove` instead skip notes outside the project model past the first 5,000, or over 5 MiB, and only rewrite the body links of a note whose frontmatter they cannot parse, so a stray notes folder never blocks them.
- Recursive scans do not descend more than 10 directory levels. Deeper folders are skipped without an error or warning.
- A symlinked entity directory, or any path that resolves outside the project, is refused with an error. A symlinked `.md` file inside an entity directory is not an entity: the scan skips it, and `story validate` warns so a chapter cannot drop out of counts and builds unnoticed (`chapters/chapter-01.md is a symlink and is ignored: replace it with the file itself`). The CLI never writes through a symlink, and `story init` refuses a symlinked project directory.
- Recursive scans (stray-file checks, `story rename`, `story remove`) skip `dist/`, `node_modules/`, and directories whose names start with `.`.
- Files whose names start with `.` are skipped everywhere, including entity folders, so the `._chapter-01.md` metadata files macOS writes on exFAT drives and network shares are ignored.

A file that fails to parse is reported as an error against its path. The rest of the project is still checked.

## JSON schema

[`schemas/story.schema.json`](../schemas/story.schema.json) describes the same contract in JSON Schema (draft 2020-12), for editors and external tooling. It validates one aggregate document rather than individual files:

- `story` holds the `story.md` frontmatter.
- Each entity directory becomes an array of frontmatter objects, each with its filename-derived `id` added: `characters`, `worldbuilding.locations`, `plot.arcs`, `chapters`, `scenes`, `continuity.questions`, `glossary`, `matter`, `research`, and so on.
- `continuity` also holds the `continuity/state.md` fields and the `exemptions` list.
- `styleSheet` and `progressLog` hold the optional root files.

`test/validate-schema-property.test.js` keeps the schema and `story validate` accepting the same values, apart from the rules below. The schema rejects nothing that `story check` (validate, links, and continuity together) accepts before [exemptions](continuity.md#exemptions), with one exception: in a route, progression, or `continuity/state.md` entry, it asks for quotes around an id or other text that YAML reads as a number or boolean, such as `to: "1066"`, which the CLI reads as the text it spells. An exemption in `continuity/exemptions.md` can dismiss a `story check` error that the schema still reports, such as a state entry with no `character`, since the schema does not read exemptions. Where the schema checks more than `story validate` alone, another command has the rule: an id in such an entry must be kebab-case, which `story links` or `story continuity` checks as a reference, and a state entry needs its `character`, `artifact`, or `knows`, which `story continuity` reports (`state-missing-character`, `state-missing-artifact`, `state-missing-knows`). Otherwise the schema is looser where a rule needs more than a pattern: it checks the shape of `isbn` and `language`, but not ISBN checksums, a chapter or scene `date` under a story `calendar`, or whether a referenced id exists. Its date patterns and the languages it allows for `writing-mode: vertical` and `chapter-numerals: native` are generated from the code `story validate` runs (`node scripts/schema-patterns.js`), so they accept exactly what validate does: a real `YYYY-MM-DD` day for `deadline`, `publication-date`, `release-start`, `release-date`, a progress session, and a chapter or scene `date` shaped `YYYY-MM-DD` in a book without a calendar (not `2024-13-45` or `2023-02-29`); for `writing-mode: vertical`, a language set in vertical columns, such as `ja`, `zh-Hant`, or `ko`; and for `chapter-numerals: native`, a language with its own numerals, such as `ja`, `zh`, `ar`, `fa`, `hi`, or `th`. Without `language` the book is English, which has neither, so both settings also need it set. Both accept a `[TODO]` placeholder in `language`, `publication-date`, and `subjects`, which `story validate` reports as a `todo-placeholder` warning. Both require text fields such as `title`, `name`, `term`, and `region` to be strings: an unquoted `title: 1984` parses as a number, so `story validate` reports `frontmatter field title must be text: quote it as title: "1984"`. A location's `population` may be a string or a whole number. In this repository, `bun run test:examples` builds that document for every project in [`examples/`](../examples/) and checks it against the schema with the dependency-free validator in [`scripts/check-schema.js`](https://github.com/danjdewhurst/story-skills/blob/main/scripts/check-schema.js), so change the schema, the CLI, and the examples together. The [Development guide](development.md#schema) covers the checks.

## Migrating older projects

Projects created before schema v2 lack the scenes, continuity, and glossary layers, and declare an older `schema-version`. `story migrate` upgrades them in place:

```shell
story migrate .
story reindex .
story wordcount . --write
story check .
```

Migration:

1. creates every folder `story init` creates (`characters`, the four `worldbuilding` entity folders, `plot/arcs`, `chapters`, `scenes`, the three `continuity` ledgers, and `glossary/terms`) when it is missing,
2. creates `plot/timeline.md`, `scenes/_index.md`, `continuity/state.md`, and the question, promise, clue, and glossary registries when they are missing,
3. sets `schema-version: 2` in `story.md` when it is missing or has an older or unrecognised value, leaving the rest of the file as it was, and
4. runs `story reindex`, which also rebuilds (or creates) the character, world, plot, and chapter registries.

Step 1 runs only when step 3 has a `schema-version` to set. On a project already at version 2, migrate leaves a missing empty folder alone: git does not keep empty folders, so a clone of a current project has none of them, and `story add` makes the folder it writes into. Apart from that `schema-version` edit and the reindex, it leaves existing files alone, and it never invents creative content. It reports the number of files and directories it created or changed. Running it again is safe:

```text
$ story migrate .
Migrated project to current schema: 15 changes
$ story migrate .
Project already uses the current schema
```

A `schema-version` above 2 comes from a newer story-skills, so migrate refuses it rather than downgrading the project: `story.md uses schema-version 3, newer than this CLI (2); upgrade story-skills`. `story validate` reports the same error.

If `story check` still reports a missing required path, fill the gaps with `story init --force`, which adds missing starter files and never overwrites existing ones (it also adds `style-sheet.md` if you have none). Use the book's exact title, then run the maintenance block again:

```shell
story init "Harbor of Second Light" --dir . --force
story reindex .
story wordcount . --write
story check .
```

After migrating, `story check` warns about each chapter that has no scene records. Add scenes with `story add scene` when you next work on those chapters; the [chapter-writing skill](../skills/chapter-writing/SKILL.md) and [Writing workflows](writing-workflows.md) describe how scene records fit into drafting.

## See also

- [Core concepts](concepts.md): the ideas behind the format
- [CLI reference](cli-reference.md): the commands that read and write these files
- [Continuity and analysis](continuity.md): what `story continuity` does with the continuity fields
- [Series](series.md): the series fields in use across linked books
- [Documentation index](README.md): every page, by audience and task
