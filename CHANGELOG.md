# Changelog

All notable changes to Story Skills are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Add an entry under `## [Unreleased]` in the same pull request as any change a user would notice, especially changes to the project format (schema), CLI behaviour, and skill instructions. Users of copied skill installs run the bundled fallback CLI, so they need to know when its behaviour changes. Lead each entry with one short sentence of what changed for users, and put the detail in indented sub-bullets. `bun run release` refuses to release while `Unreleased` is empty, and moves its entries under the new version. See [CONTRIBUTING.md](https://github.com/danjdewhurst/story-skills/blob/main/CONTRIBUTING.md#changelog).

This file was started after 0.15.0. Entries for 0.15.0 back to 0.12.0 come from the commit history; older releases are summarised more briefly from their [GitHub release notes](https://github.com/danjdewhurst/story-skills/releases), which list every pull request.

## [Unreleased]

## [0.30.0] - 2027-01-01

### Added

- Contributors can run the CI test job locally with `bun run verify` after setup and see which command to retry if a check fails. ([#1252](https://github.com/danjdewhurst/story-skills/pull/1252))
- `story import --fail-on-loss` stops before writing if Word, OpenDocument or EPUB conversion warns that it would leave content out, even with `--force`. ([#954](https://github.com/danjdewhurst/story-skills/pull/954))
- `story check --since <git-ref>` reports and fails on only the findings your changes added, so a long manuscript's older findings stay out of the way. ([#950](https://github.com/danjdewhurst/story-skills/pull/950))
  - It checks the project as it was at a branch, tag, or commit beside your current files, and says how many earlier findings it left out and how many you cleared.
  - Moved lines, growing counts, renumbered chapters and moved scenes do not make an earlier finding look new.
  - Linked books and other linked files in the same repository are read at the ref too, so deleting a linked book is reported.
  - It works with `--strict`, `--json` (`data.since`), and the GitHub and GitLab formats. [CI setup](docs/automation.md#failing-only-on-new-findings)
- Story suggests a correction for a mistyped chapter location when exactly one location ID differs by one edit. ([#943](https://github.com/danjdewhurst/story-skills/pull/943))
- Story now suggests a character ID for a typo in a chapter or scene cast when exactly one ID matches within one edit. ([#940](https://github.com/danjdewhurst/story-skills/pull/940))
- In compatible editors, you can now jump from a posthumous appearance to the character’s death record or from a travel time error to the earlier time. ([#939](https://github.com/danjdewhurst/story-skills/pull/939))
- The new style-sheet word list `dropped-g` keeps the apostrophe in speech such as `swimmin'` from being read as a closing quote. ([#1282](https://github.com/danjdewhurst/story-skills/pull/1282))
  - `story continuity` and `story rename --prose` read it. For example, set `add-words` with `- dropped-g: swimmin`.

### Fixed

- Series and collection checks count a book once when its folder accepts different letter cases or Unicode spellings. ([#1092](https://github.com/danjdewhurst/story-skills/issues/1092))
- `story snapshot --force` finishes the new copy before replacing the old one, and `--list` shows where to recover an interrupted replacement. ([#1093](https://github.com/danjdewhurst/story-skills/issues/1093))
  - Restore and compare refuse to substitute another draft when the requested snapshot ID is missing during replacement. If rollback fails, the error reports both failures and the backup path.
- Private files stay private when `story rename`, `story move` or `story snapshot --restore` creates them at a new or missing path. ([#1094](https://github.com/danjdewhurst/story-skills/issues/1094))
- Word import, notes and apply now keep prose and tracked changes when a document uses a different XML prefix or the default Word namespace. ([#1279](https://github.com/danjdewhurst/story-skills/pull/1279))
- `story collect` keeps status and POV with the correct story when you rename and reorder stories that differ only by an opening ideographic indent. ([#1157](https://github.com/danjdewhurst/story-skills/issues/1157))
- In branching books, flashbacks and flash-forwards now respect when characters die, return and learn facts. ([#1055](https://github.com/danjdewhurst/story-skills/issues/1055), [#1064](https://github.com/danjdewhurst/story-skills/issues/1064))
  - A later choice to revive a character or recover an artifact only clears an earlier flash-forward if every ending includes a timely recovery. Unreachable loops no longer change the order of reachable chapters.
  - At a rejoin, each path keeps its own dates for deaths, revivals and knowledge. Changes in a loop apply before changes at its exit on the same day.
  - A date on a separate branch no longer reverses character changes or makes a recovered artifact appear lost. ([#1056](https://github.com/danjdewhurst/story-skills/issues/1056))
- `story continuity` now reports lost or destroyed artifacts and deaths from status progressions even when another branch records a different state. ([#1060](https://github.com/danjdewhurst/story-skills/issues/1060), [#1063](https://github.com/danjdewhurst/story-skills/issues/1063))
- `story continuity` now ignores sibling branches’ object records when checking the current owner or location. ([#1067](https://github.com/danjdewhurst/story-skills/issues/1067))
  - A newer object record on a path from `current-chapter` still settles an earlier scene change.
- Branching guides now explain how choices order setups, payoffs and character lifelines. ([#1070](https://github.com/danjdewhurst/story-skills/issues/1070))
- `story series` now includes knowledge recorded under unquoted numeric character ids. ([#1069](https://github.com/danjdewhurst/story-skills/issues/1069))
- `story series` now accepts a destroyed artifact’s return when its file sets `status: active` and carries that return into later books. ([#1156](https://github.com/danjdewhurst/story-skills/issues/1156))
- `story compare` now reports edits to duplicate footnote definitions. ([#1280](https://github.com/danjdewhurst/story-skills/pull/1280))
  - Builds still use only the first definition for each label.
- `story lsp` now finds, completes and renames entities before their first save. ([#1256](https://github.com/danjdewhurst/story-skills/pull/1256))
  - Completion waits for a space after a list dash. Comments, block scalar text and the narrative `pov` in `story.md` no longer count as id fields.
  - Closing the last file of a project outside the workspace clears its diagnostics. A workspace folder keeps diagnostics even if you create the book after opening the folder.
- `story init` now rejects a separate trailing `.` and explains how to use `--dir`. ([#1088](https://github.com/danjdewhurst/story-skills/issues/1088))
- `story init --follows` and `--precedes` now stop before creating a book if a linked book has an interrupted change. ([#1095](https://github.com/danjdewhurst/story-skills/issues/1095))
- The CLI option index now includes zero and decimal book numbers for prequels and novellas. ([#1089](https://github.com/danjdewhurst/story-skills/issues/1089))
- `story add` now completes links between characters and locations when you add the entity named by an earlier reference. ([#1086](https://github.com/danjdewhurst/story-skills/issues/1086))
- Rerunning an interrupted `story add matter` without `--order` now finishes the registry update. ([#1087](https://github.com/danjdewhurst/story-skills/issues/1087))
- `story build` now drops the default `--spoilers` setting when you specify a format other than `codex`. ([#1085](https://github.com/danjdewhurst/story-skills/issues/1085))
- A broken `plot/_index.md` now stops edits before they write, and snapshot restores defer reindexing until you repair the file. ([#1091](https://github.com/danjdewhurst/story-skills/issues/1091))
- Snapshot commands now prefer exact IDs and list the matching IDs when a name is ambiguous. ([#1096](https://github.com/danjdewhurst/story-skills/issues/1096))
- Snapshot and restore errors for unreadable Markdown now identify the project-relative file in text and JSON. ([#1097](https://github.com/danjdewhurst/story-skills/issues/1097))
- `story context` now directs you to filtered text when the budget leaves items out. ([#1249](https://github.com/danjdewhurst/story-skills/pull/1249))
  - Drafting guides clarify when to mark scenes as drafted.
  - Copied skills link to examples online.
- After a merge, `story apply` places the second chapter’s new or moved opening paragraphs after the scene break and preserves their order on repeat runs. ([#983](https://github.com/danjdewhurst/story-skills/issues/983))
- Cutting a footnoted paragraph in a Shunn Word file no longer blocks other edits when the remaining notes renumber. ([#984](https://github.com/danjdewhurst/story-skills/issues/984))
- `story apply` accepts edits to prose with literal brackets or speech in angle brackets. ([#985](https://github.com/danjdewhurst/story-skills/issues/985))
- `story apply` keeps added and moved paragraphs on the correct side of standalone images. ([#986](https://github.com/danjdewhurst/story-skills/issues/986))
  - A pending matter image can no longer stand in for a missing chapter image and cause a rewrite to be applied as a cut. This also protects tracked edits accepted without a snapshot or Git ref. The warning names each affected pending page.
  - If a missing asset prevents placement, the warning explains how to restore the image. Removing an opening image no longer blocks a new paragraph when another chapter has an image.
- With a snapshot or Git ref, `story apply` reports cuts to matter paragraphs and missing matter pages, excluding uncleared pages omitted by default. ([#987](https://github.com/danjdewhurst/story-skills/issues/987))
  - A standalone image on an omitted page without a heading no longer blocks edits to the preceding chapter.
- `story import`, `story notes` and `story apply` now read Word files whose main text is stored under a different name or folder. ([#1005](https://github.com/danjdewhurst/story-skills/issues/1005))
  - A stale link to the comments file no longer imports reviewer comments as manuscript prose.
- Word import warns about omitted equations and handles long runs of no-break spaces faster. ([#1248](https://github.com/danjdewhurst/story-skills/pull/1248))
  - Import and apply drop repeated line breaks at paragraph edges.
- Word import keeps a word upright when its character style toggles italics off inside an italic paragraph, and does the same for bold. ([#1010](https://github.com/danjdewhurst/story-skills/issues/1010))
- EPUB import keeps typed dash lines within prose. ([#1265](https://github.com/danjdewhurst/story-skills/pull/1265))
- Word import omits text hidden by character and paragraph styles unless the run explicitly makes it visible. ([#1002](https://github.com/danjdewhurst/story-skills/issues/1002))
- Word import warns about list numbering inherited from a style and skips the warning when numbering is off. ([#1001](https://github.com/danjdewhurst/story-skills/issues/1001))
- Word import keeps a drop cap with its opening word. ([#999](https://github.com/danjdewhurst/story-skills/issues/999))
- Word import preserves the paragraph break when a tracked deletion precedes an empty paragraph. ([#998](https://github.com/danjdewhurst/story-skills/issues/998))
- Word horizontal rules and empty OpenDocument paragraphs styled as horizontal lines now import as scene breaks. ([#1004](https://github.com/danjdewhurst/story-skills/issues/1004))
- OpenDocument import warns about drawings and leaves their labels out of the prose. ([#1007](https://github.com/danjdewhurst/story-skills/issues/1007))
- EPUB import adds quotation marks around `<q>` dialogue, with single marks for nested quotes. ([#1008](https://github.com/danjdewhurst/story-skills/issues/1008))
- EPUB import leaves out MathML annotations so an equation’s TeX source no longer appears beside it. ([#1009](https://github.com/danjdewhurst/story-skills/issues/1009))
- `story import` keeps the full title when a heading puts `One Night in Rome` on the line after `Chapter Twenty`. ([#1006](https://github.com/danjdewhurst/story-skills/issues/1006))
- `story import` preserves typed `--` and `---` in Word, OpenDocument and EPUB prose. ([#1000](https://github.com/danjdewhurst/story-skills/issues/1000))
- Word import, notes and edits keep emoji stored as extended symbols. ([#1248](https://github.com/danjdewhurst/story-skills/pull/1248))
  - Notes and edits also keep known Insert Symbol characters. When they omit an unknown symbol, `story notes` gives a `note-unknown-symbol` warning and `story apply` an `apply-content-left-out` warning.
- `story import` now puts Markdown footnotes in each chapter that uses them, so builds include notes defined at the end of the manuscript. ([#1014](https://github.com/danjdewhurst/story-skills/issues/1014))
  - Import warns (`unresolved-import-footnote`) and leaves notes in place when an indented paragraph might continue a note or shared copies would exceed 5 MiB per file.
- Footnotes stay with their markers after links, adjacent notes and stray backticks. ([#1247](https://github.com/danjdewhurst/story-skills/pull/1247))
  - Validation now finds TODOs immediately after links and brackets and recognises footnote definitions after comments.
  - If moving a definition would split a multiline comment, `story split` stops without changing the chapter. Close the comment before the definition or move the note beside its marker, then retry.
- Snapshot recovery and comparison commands now keep the project path when you run them outside the book. ([#1168](https://github.com/danjdewhurst/story-skills/issues/1168))
- An explicit `story apply --ref` or `--snapshot` now overrides a default for the other option. ([#1167](https://github.com/danjdewhurst/story-skills/issues/1167))
- When a Word heading changes, `story apply` ignores scene breaks when counting the paragraphs that identify the chapter. ([#989](https://github.com/danjdewhurst/story-skills/issues/989))
- `story apply --snapshot` and `--ref` recognise images from the sent manuscript that are still in the project. ([#990](https://github.com/danjdewhurst/story-skills/issues/990))
- `story apply` ignores no-break and ideographic spaces at paragraph edges when checking for formatting changes. ([#991](https://github.com/danjdewhurst/story-skills/issues/991))
- `story apply` removes unused quote markers when the editor cuts or replaces quoted paragraphs or cuts a quoted scene break. ([#992](https://github.com/danjdewhurst/story-skills/issues/992))
- `story apply` labels a conflicting addition as added instead of saying the project cut it. ([#993](https://github.com/danjdewhurst/story-skills/issues/993))
- `story apply` keeps no-break indents in edited stanzas, including lines in italics or bold, and escapes Markdown after ordinary spaces. ([#994](https://github.com/danjdewhurst/story-skills/issues/994))
- When a Word heading loses its style, `story apply` counts lightly edited paragraphs there when matching the book and leaves that chapter untouched. ([#995](https://github.com/danjdewhurst/story-skills/issues/995))
- `story passes` reports unreadable project or chapter records instead of silently omitting revision passes. ([#1196](https://github.com/danjdewhurst/story-skills/issues/1196))
- `story import` recognises more German, French and Spanish ordinal headings, including `Dreizehntes Kapitel`, `Chapitre Ier` and `Capítulo 1.º`. ([#1255](https://github.com/danjdewhurst/story-skills/pull/1255))
  - Set `first-ordinals` and `ordinal-suffixes` in the style sheet to customise these forms. Spanish headings also accept `Vigésimo primer capítulo`.
- `story import` matches whole heading and front matter words across scripts and recognises decomposed accents. ([#1255](https://github.com/danjdewhurst/story-skills/pull/1255))
- Folder import sorts Unicode decimal digits numerically and collapses repeated ASCII spaces in titles derived from filenames. ([#1255](https://github.com/danjdewhurst/story-skills/pull/1255))
- Import now leaves headingless prologue and epilogue files unnumbered. ([#1246](https://github.com/danjdewhurst/story-skills/pull/1246))
  - Moving or merging chapters keeps untitled chapters from printing a second number.
- `story validate` now flags stale registry rows and totals after manual edits or deletions so `story doctor --fix` can refresh them. ([#1080](https://github.com/danjdewhurst/story-skills/issues/1080))
- `story doctor --fix` now restores a missing schema version or registry field and rebuilds registries without YAML headers except the plot registry. ([#1083](https://github.com/danjdewhurst/story-skills/issues/1083))
  - This includes existing matter and research registries. Invalid registry YAML or a missing structure in an existing plot registry stops repairs before they write any files.
- `story links` now reports missing files when an inline link title contains parentheses or uses them as delimiters. ([#1074](https://github.com/danjdewhurst/story-skills/issues/1074))
  - It keeps parentheses in filenames.
- `story impact` follows renumbered chapters and renamed characters, and reports a new clock warning when a different scene runs backward. ([#1126](https://github.com/danjdewhurst/story-skills/issues/1126), [#1128](https://github.com/danjdewhurst/story-skills/issues/1128))
  - Moving prose to another line keeps image and footnote findings. When a scene’s filename and chapter field disagree, findings follow the actual file move.
  - Findings can follow prose into either half of a split, a scene into another chapter or a character’s short name through a prose rename.
  - Scene errors follow a repaired filename.
- `story impact` and `story doctor --fix --dry-run` now detect invalid text in the book’s CSS file. ([#1045](https://github.com/danjdewhurst/story-skills/issues/1045))
- `story next` and `story doctor` list warnings from `story links` as an action. ([#1140](https://github.com/danjdewhurst/story-skills/issues/1140))
  - A project with a chapter no choice leads to was called mechanically healthy.
- `story list --query` still prints its matches when `story.md` promotes `query-unknown-key` to an error, then exits 1. ([#1192](https://github.com/danjdewhurst/story-skills/issues/1192))
- `story timeline` now reads a list `pov` or `location` as empty instead of crashing. ([#1193](https://github.com/danjdewhurst/story-skills/issues/1193))
- Prose renames recognise names after quoted dialogue and protect ordinary words after language-specific sentence endings. ([#1282](https://github.com/danjdewhurst/story-skills/pull/1282))
- `story continuity` and `story rename --prose` now distinguish a name after a line wrap from an ordinary word opening a Spanish question, exclamation or quoted sentence. ([#1109](https://github.com/danjdewhurst/story-skills/issues/1109), [#1162](https://github.com/danjdewhurst/story-skills/issues/1162))
- `story mentions` and `story rename --prose` now find full names wrapped across lines in a block quote and keep the quote markers when renaming them. ([#1110](https://github.com/danjdewhurst/story-skills/issues/1110))
- `story rename` now preserves every key in a list item when a custom key is a number such as `1998`. ([#957](https://github.com/danjdewhurst/story-skills/issues/957))
- The `publishing` skill's copyright page template now prints each ISBN, credit, and website on its own line. ([#1190](https://github.com/danjdewhurst/story-skills/issues/1190))
- Story now reports a missing closing single quote in frontmatter before the stray quote reaches the registry or book. ([#958](https://github.com/danjdewhurst/story-skills/issues/958))
- French books now recognise `L’abbé Faria` as `Faria` in name checks, mentions, dialogue attribution and prose renames. ([#1163](https://github.com/danjdewhurst/story-skills/issues/1163))
- `story names` keeps Hindi and Thai vowel signs and compares Hangul syllables. ([#1099](https://github.com/danjdewhurst/story-skills/issues/1099))
- `story names` no longer treats a shared initial as a given-name clash. ([#1112](https://github.com/danjdewhurst/story-skills/issues/1112))
- `story prose` skips cut characters in similar-name warnings. ([#1113](https://github.com/danjdewhurst/story-skills/issues/1113))
- `story prose` excludes adjacent link definitions from word counts. ([#1114](https://github.com/danjdewhurst/story-skills/issues/1114))
- `story prose` and `story voices` recognise filter words, initials and dialogue tags when accents are stored separately. ([#1118](https://github.com/danjdewhurst/story-skills/issues/1118))
  - Import also matches names and style-sheet entries across equivalent accent encodings.
- `story prose` counts Chinese and Japanese filter words in narration and uses the longest match when entries overlap. ([#1161](https://github.com/danjdewhurst/story-skills/issues/1161))
- Formatted numbers such as `10,000` and `10:30` no longer appear as prose echoes or signature words in prose baselines and dialogue. ([#1111](https://github.com/danjdewhurst/story-skills/issues/1111))
- `story similarity` uses the book’s language for both texts, so Turkish `Işıklar` matches `ışıklar`. ([#1164](https://github.com/danjdewhurst/story-skills/issues/1164))
- `story voices` now credits a full name even when two characters share a given name. ([#1098](https://github.com/danjdewhurst/story-skills/issues/1098))
- `story voices` matches straight and curly apostrophes in names and aliases. ([#1100](https://github.com/danjdewhurst/story-skills/issues/1100))
- `story voices` leaves tags such as `said Mara’s mother` unattributed instead of crediting Mara. ([#1101](https://github.com/danjdewhurst/story-skills/issues/1101))
  - A tag such as `Mara’s mother told Tom` or `she told Tom` gives no credit to the listener.
  - In `"Go," said Mara. "Now," she added.`, Mara gets both lines.
- `story prose` counts dialogue tags after a typed ellipsis (`...`) just as it does after `…`. ([#1102](https://github.com/danjdewhurst/story-skills/issues/1102))
- `story prose` and `story voices` recognise dialogue tags with titles or initials such as `Mr. Hale asked` and `J. Dunn said`. ([#1103](https://github.com/danjdewhurst/story-skills/issues/1103))
- `story prose` and `story voices` no longer read `‘til` or `'98` as the start of speech. ([#1104](https://github.com/danjdewhurst/story-skills/issues/1104))
  - An unfinished paragraph starting with a capitalised elision such as `‘Tis` and ending in an ellipsis can carry speech into the next paragraph.
  - A matching closing quote still marks dialogue such as `‘50 men,’ said Mara.` A possessive apostrophe in `dogs’ barking` does not close it.
- `story voices` counts questions and exclamations that end in Markdown emphasis. ([#1105](https://github.com/danjdewhurst/story-skills/issues/1105))
- `story voices` and `story prose` recognise straight single quotes that open with an ellipsis, dash or emphasis. ([#1107](https://github.com/danjdewhurst/story-skills/issues/1107))
- `story voices` now reads paragraph breaks and dash dialogue inside Markdown block quotes. ([#1108](https://github.com/danjdewhurst/story-skills/issues/1108))
- `story voices` recognises French tags inside guillemets when more words follow the name or speech resumes after a full stop. ([#1159](https://github.com/danjdewhurst/story-skills/issues/1159))
  - A clause such as `il dit toujours la vérité` inside a quote remains speech.
- `story voices` no longer finds a character's name inside a longer name that only adds a vowel sign, such as राम in रामू. ([#1160](https://github.com/danjdewhurst/story-skills/issues/1160))
  - The longer name's lines were credited to the wrong character, or left unattributed when both were in the cast.
  - As in `story mentions`, include any vowel marks at the end of the name in both the character record and the prose.
- `story validate` and `story check` now warn about misspelled top-level keys in `continuity/state.md`, `style-sheet.md` and `progress.md`. ([#1071](https://github.com/danjdewhurst/story-skills/issues/1071))
- The error for a malformed chapter choice now shows how to write `text` and `to` on separate lines. ([#1072](https://github.com/danjdewhurst/story-skills/issues/1072))
- `story validate` now tells you to remove fields such as `ID` in entity files because the file name sets the id. ([#962](https://github.com/danjdewhurst/story-skills/issues/962))
- The `reader-panel` skill now gives the sensitivity persona the research notes with a `risk` list that its guide tells it to check. ([#1188](https://github.com/danjdewhurst/story-skills/issues/1188))
- Finishing or restarting a chapter pass keeps notes between keys, and renaming preserves comments and number formatting in lists with extra indentation. ([#959](https://github.com/danjdewhurst/story-skills/issues/959))
- The editor guide explains when to use `story rename` with the version of Eglot bundled with Emacs 29 and 30. ([#1222](https://github.com/danjdewhurst/story-skills/pull/1222))
- `story synopsis` keeps wrapped years and list items intact, respects punctuation inside emphasis and skips subheadings and scene breaks. ([#1046](https://github.com/danjdewhurst/story-skills/issues/1046))
- Codex notes keep a multi-line quote inside its list item after a blank line. ([#1201](https://github.com/danjdewhurst/story-skills/issues/1201))
- Codex pages keep nested lists, scene breaks and wrapped years, and join wrapped Chinese and Japanese text without extra spaces. ([#1054](https://github.com/danjdewhurst/story-skills/issues/1054))
- The docs build rejects page frontmatter and filters long runs of incomplete HTML tags in linear time. ([#916](https://github.com/danjdewhurst/story-skills/issues/916))
- `story import` ignores names in HTML comments when suggesting entities. ([#1025](https://github.com/danjdewhurst/story-skills/issues/1025))
- `story import` removes YAML frontmatter with accented keys or a closing `...` line. ([#1022](https://github.com/danjdewhurst/story-skills/issues/1022))
- `story import` keeps notes before the book title and skips lone scene breaks before chapter one without adding an `Opening` chapter. ([#1021](https://github.com/danjdewhurst/story-skills/issues/1021))
- `story import` preserves typed spaces such as Japanese full-width indents at the start of each chapter. ([#1020](https://github.com/danjdewhurst/story-skills/issues/1020))
- `story import` recognises chapter headings after an unclosed HTML comment. ([#1019](https://github.com/danjdewhurst/story-skills/issues/1019))
- `story import` skips the generated `_index.md` registry when reading a folder of chapters. ([#1018](https://github.com/danjdewhurst/story-skills/issues/1018))
- `story import` splits chapters at emphasised headings and headings indented by up to three spaces. ([#1017](https://github.com/danjdewhurst/story-skills/issues/1017))
  - Editorial comments on chapter headings stay in the chapter Markdown.
- `story import` removes comments and emphasis from Markdown chapter titles and reads escaped punctuation literally. ([#1016](https://github.com/danjdewhurst/story-skills/issues/1016))
  - Markdown export escapes literal formatting in chapter headings when import would otherwise change the title.
- `story import` leaves outlines out of copied chapters with a `---` divider and recognises `## Chapter Text` in any letter case. ([#1011](https://github.com/danjdewhurst/story-skills/issues/1011))
  - Manuscripts with several chapters after an opening outline still split at chapter headings.
- `story import` keeps literal punctuation such as `[Redacted]` in Word, OpenDocument and EPUB chapter titles without adding backslashes. ([#997](https://github.com/danjdewhurst/story-skills/issues/997))
- `story import` of files named `chapter-01.txt`, with no heading inside, no longer makes builds print `Chapter 1: Chapter 01`. ([#1015](https://github.com/danjdewhurst/story-skills/issues/1015))
  - Such a chapter is titled `Chapter N` with its number in the book, as one with a bare `# Chapter 1` heading is.
  - This also covers a file whose number is not its place in the book: `chapter-10.txt` imported third is `Chapter 3`, not `Chapter 3: Chapter 10`.
  - Builds in other languages print an untitled imported chapter as `Kapitel 1` too, not `Kapitel 1: Chapter 1`.
- `story import` keeps a `# # #` line in the prose instead of deleting it and titling the chapter `#`. ([#1013](https://github.com/danjdewhurst/story-skills/issues/1013))
  - This happened in a source with no chapter heading. A `# # #` line at the very start of a manuscript was dropped as the book title, and is now kept too.
- `story import` reads `Chapter I - Title` as chapter one, as it already read `Chapter II - Title`. ([#1012](https://github.com/danjdewhurst/story-skills/issues/1012))
  - In plain text the line did not split, so chapter one became `Opening`. In markdown the `I` stayed in the title. No warning was printed.
  - `Chapter I Am Legend` is still titled `I Am Legend`.
- Drafting briefs now follow choices when ordering scenes, exclude state from future chapters and apply status changes after a revival. ([#1254](https://github.com/danjdewhurst/story-skills/pull/1254))
  - Flashbacks include cards for the characters in `mentions`. Windows line endings no longer expose starter text or stray carriage returns.
- The draft-next-chapter workflow now asks for the correct drafting context for chapters 1 to 9. ([#1205](https://github.com/danjdewhurst/story-skills/issues/1205))
  - If you already copied the workflow, update step 4 of the prompt in `.github/workflows/draft-next-chapter.yml` from the revised template.
- `story check` now compares artifact owners and locations in story time and skips `flashback-to` scenes so flashbacks cannot hide or cause drift warnings. ([#1230](https://github.com/danjdewhurst/story-skills/pull/1230))
- `story notes` and `story compare --anchor` keep repeated lines in order when earlier chapters grow or the review copy includes extra title lines or scene breaks. ([#1049](https://github.com/danjdewhurst/story-skills/issues/1049))
  - When a chapter shrinks, repeated lines stay in order within it even if many copies appear in later chapters.
- `story notes` uses distinctive paragraphs to keep heading and repeated-line comments with a renumbered chapter. ([#1050](https://github.com/danjdewhurst/story-skills/issues/1050))
  - Shunn reviews use footnoted prose to identify a chapter and exclude generated notes and bylines.
  - One moved line in a rewritten chapter no longer overrides its matching heading.
- `story notes` keeps comments on a chapter heading when an editor inserts a tracked paragraph before it. ([#1052](https://github.com/danjdewhurst/story-skills/issues/1052))
  - Centred Shunn prose keeps its comments after edits and page breaks, including a Notes line before a numbered list.
  - Shunn reviews still exclude generated notes after a page break and removed bylines with explicit zero indents.
  - Shunn reviews keep split headings with their chapters and page breaks in prose no longer turn paragraphs into headings.
- `story notes` reports title-page comments as unplaced, including Shunn bylines. ([#1053](https://github.com/danjdewhurst/story-skills/issues/1053))
- `story notes` no longer marks a uniquely matched Shunn paragraph as edited when only its raised footnote numbers differ from the prose. ([#953](https://github.com/danjdewhurst/story-skills/issues/953))
- `story validate` now suggests quotes for frontmatter text such as `title: Dawn: Part One` that other YAML readers may reject or misread. ([#961](https://github.com/danjdewhurst/story-skills/issues/961))
  - The new warning code is `unquoted-value`.
- `story diagram relationships` now draws one edge per pair and gives family links priority over other relationships. ([#1043](https://github.com/danjdewhurst/story-skills/issues/1043))
- Mermaid flowcharts from `story diagram` now render when an entity id is `call`, `href` or `interpolate`. ([#1042](https://github.com/danjdewhurst/story-skills/issues/1042))
  - Keywords now use a double underscore so `call` and `call-node` appear as separate nodes.
- `story diagram timeline` keeps events on the same custom-calendar day together even when their dates are written differently. ([#1062](https://github.com/danjdewhurst/story-skills/issues/1062))
- The reference guides now explain which commands write project files, how chapter numbers and relationship backlinks work, and how to read CLI results. ([#1245](https://github.com/danjdewhurst/story-skills/pull/1245))
- `story compare --ref` now warns and skips malformed frontmatter with a closing delimiter instead of counting it as prose. ([#1131](https://github.com/danjdewhurst/story-skills/issues/1131))
  - The new warning code is `invalid-frontmatter-at-ref`.
- `story compare --diff` now numbers quoted paragraphs separately and shows footnote edits after the prose so its numbers match the HTML review copy. ([#1187](https://github.com/danjdewhurst/story-skills/issues/1187))
  - Numbered footnotes sort numerically, so `[^2]` comes before `[^10]`.
- `story compare` now shows changes to verse line breaks even when the words stay the same. ([#1155](https://github.com/danjdewhurst/story-skills/issues/1155))
- Rewrapping Chinese or Japanese prose no longer counts as an edit in `story compare` or `story translation`. ([#1125](https://github.com/danjdewhurst/story-skills/issues/1125))
  - Existing translation and chapter review hashes for wrapped Chinese or Japanese text, verse or block quotes may show a change once. Check the text before recording the translation or review again.
- Commands that read a git ref, such as `compare --ref`, find the repository from the project folder when a git hook runs them. ([#950](https://github.com/danjdewhurst/story-skills/pull/950))
  - They followed the `GIT_DIR` a hook sets, so a project in a subfolder of the repository was not found. A repository you name in `GIT_DIR` yourself is still used.
- The GitHub drafting workflow can now create chapter and maintenance branches without waiting for approval. ([#1225](https://github.com/danjdewhurst/story-skills/pull/1225))
  - Copy the updated `templates/github/draft-next-chapter.yml` to get the change.
- `story collect` keeps poems’ line breaks and line counts and warns when one verse setting cannot match every source chapter. ([#1123](https://github.com/danjdewhurst/story-skills/issues/1123))
  - The new warning code is `collect-verse`.
  - Collection chapters follow later changes between verse and prose unless you set the chapter’s verse mode yourself.
  - `story collect` records the verse setting it chose in the chapter field `collected-verse`.
- `story links`, `story check` and `story collect` find sibling projects when you open a book through a symlink in another folder. ([#1124](https://github.com/danjdewhurst/story-skills/issues/1124))
  - Dry runs report the same missing backlinks as real runs when a parent folder is a symlink.
  - Dry runs map paths on both drives when a Windows junction points to another drive.
  - A dry run of a book opened through a symlink inside that same book reads the book’s real folder and reports paths under the name you gave. A story id taken from the folder name uses the real folder’s name, and links out of the project are checked from there.
  - Dry runs no longer report a broken link when it goes through a symlink inside the book that passes through a hidden folder.
  - Series checks resolve backlinks and suggest repairs relative to the linked book’s real folder.
- `story collect` keeps the opening ideographic indent of each chapter it joins. ([#1157](https://github.com/danjdewhurst/story-skills/issues/1157))
  - Renaming a story folder before the first updated collect also keeps chapter metadata such as status and point of view.
- `story collect` preserves Windows line endings in chapters with a byte order mark or trailing whitespace on the opening fence. ([#960](https://github.com/danjdewhurst/story-skills/issues/960))
- Submission reminders skip commented tables and use the agent or market name even after an extra column. ([#1253](https://github.com/danjdewhurst/story-skills/pull/1253))
- Lists, saved queries and project checks match `id` filters against the file id. ([#1253](https://github.com/danjdewhurst/story-skills/pull/1253))
  - Saved `id=` and `id!=` filters follow changes to file ids of the selected kind during rename, move, split and merge. `remove` warns about filters left behind.
- The retailer checklist leaves invalid publication dates and BISAC subjects unticked. ([#1253](https://github.com/danjdewhurst/story-skills/pull/1253))
- When a chapter fails to parse, `next` and `progress` omit the release schedule and calendar builds stop. ([#1253](https://github.com/danjdewhurst/story-skills/pull/1253))
  - Calendar builds also stop on an unreadable progress log. When a daily target lacks a start date, the warning names both fields needed to schedule a serial.
- `story submissions` now reports malformed tracker frontmatter even when the file starts with a byte order mark. ([#960](https://github.com/danjdewhurst/story-skills/issues/960))
- Calendar dates read the day and year in full after a weekday or month name with two or more `İ`. ([#946](https://github.com/danjdewhurst/story-skills/pull/946))
  - The name could take digits of the number after it, so year 301 could be read as year 1 with no error.
- Spanish credits now read `Ana García e Inés López`, and French credits and cover descriptions avoid incorrect elision. ([#1122](https://github.com/danjdewhurst/story-skills/issues/1122))
- Print title pages now centre author and editor credits under the title. ([#1035](https://github.com/danjdewhurst/story-skills/issues/1035))
- Print interiors now centre scene breaks in front and back matter. ([#1037](https://github.com/danjdewhurst/story-skills/issues/1037))
- WeasyPrint now sets the opening line beside the drop cap so readers can see the first words. ([#1036](https://github.com/danjdewhurst/story-skills/issues/1036))
  - With `drop-caps: true` (including the elegant preset), target `span.drop-cap` in print CSS. The default raised initial still uses `::first-letter`. Print keeps `p.first` on chapter and scene openings and adds `.after-break` after a scene break.
- An illustration at the start of a chapter now preserves the first paragraph’s initial and indentation in EPUB, HTML and print builds. ([#1029](https://github.com/danjdewhurst/story-skills/issues/1029))
- Three-letter language codes such as `kas`, `ell` and `ben` now select the same text direction, fonts and chapter numerals as their two-letter forms. ([#1119](https://github.com/danjdewhurst/story-skills/issues/1119))
- Vertical EPUB, HTML and print builds now scale portrait and landscape illustrations to fit the page. ([#1026](https://github.com/danjdewhurst/story-skills/issues/1026))
- Vertical print books now leave space between columns for bylines, footnotes, figures and matter paragraphs. ([#1039](https://github.com/danjdewhurst/story-skills/issues/1039))
- Shunn word counts and narration pronunciation guides no longer vary with the machine’s locale when language data is missing. ([#1120](https://github.com/danjdewhurst/story-skills/issues/1120))
- `story build --format shunn --pdf` now ignores `build-style`, so a missing stylesheet no longer blocks a submission. ([#1038](https://github.com/danjdewhurst/story-skills/issues/1038))
- The PDF guides now explain that Chrome omits chapter titles from running heads. ([#1040](https://github.com/danjdewhurst/story-skills/issues/1040))
- HTML and print builds no longer give two parts the same id when an unnumbered chapter is titled like a paragraph label, such as “Prologue P1” beside “Prologue”. ([#946](https://github.com/danjdewhurst/story-skills/pull/946))
  - The later chapter takes the `unnumbered-<NN>` label, so contents links reach their chapter.
- Chapter edits now stop before writing if scenes share a number or a copy blocks a merge. ([#1257](https://github.com/danjdewhurst/story-skills/pull/1257))
  - Removing a character's revival chapter also stops before writing.
- `story split` lists references at their new paths and includes saved queries, project checks and chapter exemptions. ([#1257](https://github.com/danjdewhurst/story-skills/pull/1257))
  - `story merge` lists a shared research chapter only once in `used-in`.
- `story reindex` clears generated conflicts that span chapter rows and the total count, keeping markers when the conflict includes a note. ([#1257](https://github.com/danjdewhurst/story-skills/pull/1257))
  - Notes after the conflict stay under the total.
- `story split` now warns and omits artifacts lost or destroyed in the split chapter from the new chapter's `mentions`, so the copied list no longer breaks `story check`. ([#1224](https://github.com/danjdewhurst/story-skills/pull/1224))
  - If a character shares the artifact’s id, `split` keeps the mention and warns you to resolve the ambiguity.
- `story split` keeps comments and fenced blocks that follow the scene break it splits at. ([#945](https://github.com/danjdewhurst/story-skills/pull/945))
  - They were in neither chapter afterwards, with no warning. They now open the new chapter.
- `story split` keeps each footnote in the chapter that has its marker. ([#945](https://github.com/danjdewhurst/story-skills/pull/945))
  - A note both chapters use is in both. Before, notes at the end of the chapter all went to the new one.
- `story merge` and `story collect` keep each chapter's footnotes apart when two chapters use the same label. ([#945](https://github.com/danjdewhurst/story-skills/pull/945))
  - The later chapter's label is renamed, in its markers and definitions. Before, both markers printed the first chapter's note, and the second note was left out of builds.
  - A later marker with no note is renamed too when it would take a note an earlier chapter uses.
  - The next `story collect` rewrites a collected story that this changes.
- Rename, move, split and merge follow every inline link that `story links` checks. ([#945](https://github.com/danjdewhurst/story-skills/pull/945))
  - Links whose text wraps or holds brackets or an image, or whose file name is percent-encoded, were missed, which left them broken or pointing at another chapter.
- `story rename` and the other restructuring commands now refuse a file name the undo log cannot record, such as one with a backslash, before they change anything. ([#945](https://github.com/danjdewhurst/story-skills/pull/945))
- Builds recheck permissions when they read matter text. ([#941](https://github.com/danjdewhurst/story-skills/pull/941))
- The `feedback-triage` skill now collects every open reader note from GitHub. ([#947](https://github.com/danjdewhurst/story-skills/pull/947))
  - `gh issue list` stops at 30 issues by default, so later notes were left out with no warning.
- Split and merge check write access for saved filters before any move. ([#941](https://github.com/danjdewhurst/story-skills/pull/941))
- Repository checks, build scripts and evals now run when their path goes through a symlink instead of silently succeeding. ([#1223](https://github.com/danjdewhurst/story-skills/pull/1223))
- The `publishing` skill's metadata checklist now says to quote a value that has a space or tab before `#`. ([#1191](https://github.com/danjdewhurst/story-skills/issues/1191))
  - It said the text after `#` stays in the value. It is a comment, so an unquoted description was cut off there with no warning.
- Publishing an older release again from `main` no longer moves the Homebrew formula back to that version. ([#948](https://github.com/danjdewhurst/story-skills/pull/948))
  - Tap updates also run one at a time, so two releases close together no longer leave the older one in place, unless GitHub cancels a waiting update.
- A default `out` for `build` in `cli-defaults` no longer lets a build in another format, or a sample, replace your usual file. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - `--format`, `--shunn`, `--trim`, `--stamp`, `--note-url`, or `--pdf` on the command line drops the default `out`, and the build gets its own default name. A `--format` that repeats the default format keeps it, unless another of these flags is given or has a default.
  - `--chapter`, `--from`, `--to`, and `--max-words` drop it too, except when the default format is `post`. An `--out` on the command line always wins.
- `story merge` keeps opening list dialogue in builds and word counts after an outline with no divider. ([#1076](https://github.com/danjdewhurst/story-skills/issues/1076))
- `story merge` keeps recovered artifacts available across flashbacks and unreachable chapters, preserves permanent destruction and refuses to put a death and revival in one chapter. ([#1077](https://github.com/danjdewhurst/story-skills/issues/1077))
- `story merge` keeps one entry for a revision pass that both chapters list, so the merged project no longer fails `story check`. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - The entry has the less advanced status of the two. A pass done in both chapters shows as stale in `story passes` until you review the merged chapter, or as pending when neither entry has a `reviewed-hash`.
  - `merge` warns (`merge-conflicts`) when a done pass goes back to an earlier status, or when the two entries set another field differently.
- `story merge` and `story collect` refuse to join chapters when a `<!--` that never closes would hide text in the joined chapter. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - Before, the comment ran to the next `-->` in a later chapter, and the prose between them left builds and word counts without a warning.
  - The message names the chapter to fix, and nothing is changed. A chapter whose unclosed comment hides nothing in the joined text still merges.
- `story rename` and `remove` leave exemptions for another kind of entity alone when the pattern quotes its file path with either slash style and the ids match. ([#1078](https://github.com/danjdewhurst/story-skills/issues/1078))
- `story remove chapter` leaves an exemption's `chapter` as written and warns about the entry, instead of clearing it and making the exemptions log invalid. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
- `story check` lets cut characters keep a recorded death without asking you to change their status to deceased. ([#1057](https://github.com/danjdewhurst/story-skills/issues/1057))
- `story remove chapter` warns when `current-chapter` in `continuity/state.md` is now past the last chapter, and gives the number to set. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
- `story move`, `split` and `merge` now keep character, location and faction progressions in story order when only some chapters have dates. ([#1081](https://github.com/danjdewhurst/story-skills/issues/1081))
- `story impact die` now reuses the chapter’s existing status progression when testing a second death after a revival. ([#1130](https://github.com/danjdewhurst/story-skills/issues/1130))
- `story knowledge` now omits the previous value when a progression sets a blank or cleared field, including one containing only spaces. ([#1068](https://github.com/danjdewhurst/story-skills/issues/1068))
- `story move`, `split`, and `merge` keep `style-sheet.md` `samples` pointing at the chapters you approved when chapter numbers change. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - Before, `story prose` could take another chapter as your sample and report the approved one for drifting from it.
  - `split` warns when it splits a listed chapter, `merge` when only one of the two chapters was listed, and `remove` when the removed chapter is still listed.
  - `move` warns when a chapter takes a number that `samples` already lists, `split` refuses to give one to a chapter, and `story collect` refuses to move or remove a listed chapter.
- Quoted code prints literally, and builds and word counts omit its fence markers and language name. ([#1200](https://github.com/danjdewhurst/story-skills/issues/1200))
  - HTML comments and footnote definitions inside a quoted fence stay in the code, even after a commented-out fence marker.
  - Chapters keep opening code before a heading or scene break, including after an outline without a divider.
  - Multiline comments that start on the last outline item, divider or chapter heading stay out of published prose.
- Fenced code now keeps the backslash at the end of a continued command. ([#1034](https://github.com/danjdewhurst/story-skills/issues/1034))
- An escaped backslash at the end of a wrapped line now prints without forcing a line break. ([#971](https://github.com/danjdewhurst/story-skills/issues/971))
- Stanzas start at the margin, and builds leave space between stanzas and between paragraphs in a block quote. ([#1153](https://github.com/danjdewhurst/story-skills/issues/1153), [#1154](https://github.com/danjdewhurst/story-skills/issues/1154))
- Verse chapters now drop the hard-break backslash at the end of each stanza. ([#972](https://github.com/danjdewhurst/story-skills/issues/972))
- A hard-break backslash before a standalone image no longer prints, even when the build omits the image. ([#978](https://github.com/danjdewhurst/story-skills/issues/978))
- Two trailing spaces now make a line break in footnotes as they do in prose. ([#981](https://github.com/danjdewhurst/story-skills/issues/981))
- Spaces before a final HTML comment no longer force a line break in the book. ([#967](https://github.com/danjdewhurst/story-skills/issues/967))
- Escaping an HTML comment opener with `\<!--` now keeps the comment text in the book. ([#970](https://github.com/danjdewhurst/story-skills/issues/970))
- Bold and italic text beside emoji now keeps its emphasis. ([#966](https://github.com/danjdewhurst/story-skills/issues/966))
- `story export` and Markdown, Shunn and retailer metadata builds keep multiline titles on one line. ([#1048](https://github.com/danjdewhurst/story-skills/issues/1048))
- The ink build separates fenced blocks from one another and from adjacent prose, even without blank lines. ([#1044](https://github.com/danjdewhurst/story-skills/issues/1044))
- Manuscript samples keep footnotes on a heading that opens the chapter text. ([#979](https://github.com/danjdewhurst/story-skills/issues/979))
- Shunn, narration and post builds keep caption emphasis without leaving stray marks or scene breaks where images were omitted. ([#976](https://github.com/danjdewhurst/story-skills/issues/976))
  - This includes images in block quotes, images separated by hard breaks and groups of individually emphasised images. A caption spanning an image-only line stays in one paragraph.
- Wrapped image descriptions in block quotes no longer include quote markers in EPUB, HTML, print and DOCX builds. ([#980](https://github.com/danjdewhurst/story-skills/issues/980))
- EPUB accessibility summaries mention images even when some lack alt text. ([#1028](https://github.com/danjdewhurst/story-skills/issues/1028))
  - The text for these books has its own label, `accessibility-summary-unlabeled-images`.
- Shunn title pages omit `[TODO]` contact lines and `story check` warns about them. ([#1030](https://github.com/danjdewhurst/story-skills/issues/1030))
- Shunn DOCX builds set Courier New as the complex-script font when the book’s `language` specifies or implies Arabic or Hebrew script. ([#1031](https://github.com/danjdewhurst/story-skills/issues/1031))
- Lines in a code fence keep a leading `#` or `>` in the EPUB, DOCX, Shunn, HTML, print, post, and narration builds. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - Before, `# Station log` lost its `#`, and a `>` line became a block quote (the narration script lost only the `#`).
  - The `.shunn.md` build puts a backslash before the mark, so it is not read as a heading or a quote.
- A heading inside a block quote (`> ## NOTICE`) no longer prints its `#` marks in builds. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
- The ink build prints a block quote as its own paragraphs, instead of one line with stray `>` marks. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - A quote wrapped over several lines is joined, each paragraph of it opens with one `>`, and a scene break inside a quote is kept.
- The post build prints the footnotes of a chapter's `author-note` after the note, instead of a dead link with no note text. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - An image in an `author-note` now gives an `image-left-out` warning, like an image in the episode.
- The codex timeline's presence table shows the chapter numbers the book prints, as the rest of the site does. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - In a book with an unnumbered prologue, First, Last, and Death gave the file numbers. An unnumbered chapter now shows its title.
- Codex notes (`--spoilers`) keep a list with blank lines between its items as one list, so its items no longer all read 1. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - A numbered list that starts at 7 shows 7.
  - The lines of a block quote make one quotation, not one each.
- `story build --format codex --spoilers` now prints the story synopsis on the index page, as the docs say. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - It is the `## Synopsis` section of `story.md`, without HTML comments or the starter text that `init` and `import` write.
  - A codex built without `--spoilers` still leaves the synopsis out.
- `story synopsis` leaves out an HTML comment that opens on a section's heading line, instead of printing the rest of it. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
- `story import` prints literal character references such as `&mdash;` as written in Word, OpenDocument and EPUB manuscripts. ([#969](https://github.com/danjdewhurst/story-skills/issues/969))
- `story import` keeps indented lines in italics or bold when the emphasis spans a line break. ([#968](https://github.com/danjdewhurst/story-skills/issues/968))
- `story import` no longer prints a stray backslash before a scene break at the end of a paragraph. ([#965](https://github.com/danjdewhurst/story-skills/issues/965))
  - Marker lines in preformatted EPUB passages stay in the text, including indented lines.
- `story import` keeps words in italics or bold when punctuation touches the next or previous word. ([#964](https://github.com/danjdewhurst/story-skills/issues/964))
- `story import` converts Pandoc’s escaped double and triple hyphens to dashes in prose and keeps escaped scene breaks. ([#963](https://github.com/danjdewhurst/story-skills/issues/963))
- `story import` keeps characters that Word's Insert > Symbol puts in a `.docx`, instead of dropping them without a word. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - Characters from the `Symbol` font and the common ones from `Wingdings` become plain characters, such as `°`, Greek letters, arrows, and stars.
  - Outside a table, a paragraph of nothing but ornaments, such as stars or florets, becomes a scene break, so two scenes no longer run together.
  - A symbol with no plain character is left out, and the `docx-content-left-out` warning names its font and code. It names the first 10 such symbols and counts the rest.
- A `story build --max-words` sample now keeps trailing picture-only chapters when the build includes their images. ([#1047](https://github.com/danjdewhurst/story-skills/issues/1047))
- Builds that print images no longer call a chapter that holds only an image a heading-only page (`empty-chapter`). ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - This covers `story export`, the markdown, EPUB, DOCX, HTML, and print builds, and `story validate`.
  - Builds that leave images out, and chapters whose image cannot be placed, still get the warning.
- `story continuity` checks both route directions when scene times overlap. ([#1058](https://github.com/danjdewhurst/story-skills/issues/1058))
- Travel checks resume after a flash-forward prologue with multiple timed scenes, with one warning when the clock goes back. ([#1059](https://github.com/danjdewhurst/story-skills/issues/1059))
- Birth checks use the chapter date for undated scenes outside flashbacks, even when the chapter only mentions the character. ([#1061](https://github.com/danjdewhurst/story-skills/issues/1061))
- `story check` no longer reports travel errors for a narrator who is not in the scene. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - A `pov` that is also in `mentions`, such as a posthumous narrator, is left out of the route travel, same-time and `travel-too-far` checks, as it already was for the death and birth checks.
- Editor underlines and CI annotations now mark the missing destination in a route or distance entry even when its id is one word. ([#1073](https://github.com/danjdewhurst/story-skills/issues/1073))
- Editor underlines and CI annotations now find list entries after a comment at the left margin. ([#1132](https://github.com/danjdewhurst/story-skills/issues/1132))
- Editor underlines and CI annotations for a cut, dead or unborn character now point at the entry that lists them. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - Before, a one-word id such as `bob` put the finding on the file's own `status:` or `mentions:` line.
- `story prose` and `story voices` no longer read footnotes as chapter prose or dialogue. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - A footnote marker after a full stop no longer joins two sentences into one, and a quote in a note is no longer credited to a character.
  - Style-sheet `samples` are read the same way, so sentence, paragraph and phrase figures in a book with footnotes can change.
- `story prose` now ends a sentence and a paragraph at every scene break the builds recognise. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - This covers a break with no blank lines around it, and breaks written as `~~~` or `\* \* \*`, which were counted as paragraphs.
  - It also reads block quotes as builds do, and counts every line in a code fence, `# ` lines included.
- Word counts now end a URL or email address where the Chinese, Japanese or Thai text beside it goes on. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - A sentence with no space around `www.example.com` or `foo@bar.com` was counted as part of the address, so counts in such books can rise.
- `story prose` no longer counts common -ly adjectives and nouns such as `unruly`, `cowardly`, `timely` and `firefly` as adverbs. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
- The Helix setup guide now lists `story` first so you can rename story ids when Marksman is installed. ([#1206](https://github.com/danjdewhurst/story-skills/issues/1206))
- In the editor, Find references and Rename now work on links whose text holds brackets or wraps to the next line. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - `story lsp` now finds inline links the way `story rename` does, so both follow the same links.
- `story timeline`, `prose`, `clues` and `context` with `--json` now print a title written as a bare number, such as `title: 1984`, as text. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - The results match the published schema again. `story validate` still asks you to quote the title.
- `story series --json` now includes `seriesTitle` (as `null`) when `story.md` cannot be parsed, as the result schema requires. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
- The CLI reference now describes list values, fenced code and web addresses as the commands read them. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - `voice-words` and `voice-avoid` can be written as `[a, b]`.
  - `story prose` counts the code between fences, and only leaves out the fence lines.
  - `story similarity` counts a bare URL or email address as one word.
- The draft-next-chapter workflow now refuses variants of agent instruction files, such as `CLAUDE.local.md` and `AGENTS.override.md`, in any letter case. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - Before, one in a nested folder could reach a pull request marked ready.
  - Copy the updated `templates/github/draft-next-chapter.yml` to get the change.
- The draft-next-chapter workflow now also refuses a draft whose commit author or committer contains your API key. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - Before, it searched only the changes and the commit messages. It now also searches each commit as git stores it, and stops if that search fails.
  - Copy the updated `templates/github/draft-next-chapter.yml` to get the change.
- The draft-next-chapter workflow now keeps the whole commit message inside its quoted block, even when the message contains a carriage return. ([#952](https://github.com/danjdewhurst/story-skills/pull/952))
  - Before, text after one could become live markdown, such as an `@mention` or `Closes #12`.
  - Copy the updated `templates/github/draft-next-chapter.yml` to get the change.
- The automation guide now explains that an unknown command points to `story --help` on stderr. ([#1210](https://github.com/danjdewhurst/story-skills/issues/1210))
- The concepts guide now shows that skills use the bundled CLI when `story` is unavailable. ([#1209](https://github.com/danjdewhurst/story-skills/issues/1209))
- Dari, N'Ko, `az-IR`, and `uz-AF` books now build right to left, and `ku-IQ`, `ku-IR`, and `ku-LB` books get Arabic type. ([#1027](https://github.com/danjdewhurst/story-skills/issues/1027))
  - Each builds as the tag with its script written out does (`prs` as `prs-Arab`), in the EPUB, HTML, print, and DOCX builds.
  - `chapter-numerals: native` now works for the three Kurdish tags. Tag Latin-script Kurmanji there `ku-Latn`.
  - Manipuri (`mni`) and Aramaic (`arc`) books no longer get small caps or a raised initial.

### Changed

- The GitHub and GitLab templates use updated actions and Node images. ([#956](https://github.com/danjdewhurst/story-skills/pull/956))
- Chapter `[TODO` warnings now point to the first marker the scanner counts in prose. ([#944](https://github.com/danjdewhurst/story-skills/pull/944))
  - JSON diagnostics add `todoLine` for that marker. The `locations` field still holds a pair of continuity sources.
- General CLI help starts faster. ([#941](https://github.com/danjdewhurst/story-skills/pull/941))
- Markdown builds scan the project once. ([#941](https://github.com/danjdewhurst/story-skills/pull/941))
- `story similarity` uses less memory for repeated passages and stops the search for a chapter once a match reaches its end. ([#941](https://github.com/danjdewhurst/story-skills/pull/941))
- Checks for vertical text and native chapter numbers use less memory when a language has no matching pack. ([#941](https://github.com/danjdewhurst/story-skills/pull/941))
- Travel time errors now point to both the arrival time and the earlier time used to calculate the gap in text and JSON reports. ([#938](https://github.com/danjdewhurst/story-skills/pull/938))
  - If you validate JSON with a local copy of `schemas/result.schema.json`, update it to accept `time` in `locations[].field`.
- `story split` and `story merge` now renumber long runs of chapters faster, including with `--dry-run`. ([#1213](https://github.com/danjdewhurst/story-skills/issues/1213))
  - They check which files need write access in fewer passes over the book. ([#941](https://github.com/danjdewhurst/story-skills/pull/941))
- `story lsp` groups project checks when an editor opens, saves or closes many files, so hover and completion respond faster after a rename. ([#1226](https://github.com/danjdewhurst/story-skills/pull/1226))

### Removed

- The VS Code extension has been removed. ([#886](https://github.com/danjdewhurst/story-skills/issues/886))
  - Other editors can still start [`story lsp`](docs/editors.md).

## [0.29.0] - 2026-12-19

### Changed

- `story check` and `story continuity` now show the file and line for both a posthumous appearance and the character’s death record.
  - JSON diagnostics include both references in `locations`. Existing messages and exemption patterns stay the same.

- You can now copy a focused prompt for any of the 25 skills from a Story Skills checkout.
  - Run `node scripts/skill-prompt.js --list` to see 28 tasks. Each [focused prompt](docs/skills.md#focused-prompts) keeps the full skill and includes only the guides or sections for that task.
  - Installed skills also give narrower directions for passages, individual checks and other limited requests.

- Story scans now count words and find character names faster, especially in long chapters.

## [0.28.0] - 2026-12-15

### Added

- Run story checks on GitLab merge requests and optionally publish a review copy to GitLab Pages. [#892](https://github.com/danjdewhurst/story-skills/issues/892)
  - `story check --format gitlab` produces a [Code Quality report](docs/automation.md#gitlab-code-quality) for merge requests.
  - Copy [the template](templates/gitlab/.gitlab-ci.yml) to `.gitlab-ci.yml`. Only the checks run until you enable publication. `story doctor` reports a version mismatch between the template and your local CLI.
  - `story build --format html --note-url` can prefill a [GitLab issue](docs/automation.md#reader-notes-on-gitlab) with the paragraph label and first six words. Add `--stamp` to include the build stamp.
- Ask your agent to check revised prose against the story bible and related passages, with quotations and suggested fixes.
  - `story continuity --json` lists review targets and related chapters. The optional `prose-continuity` chapter pass records progress. Use `--expect-hash` to reject edits since review.
- Track revision passes per chapter and see when a completed review is stale.
  - `story passes --chapter 3 --done line` records the title and prose hash. `story passes` shows chapter progress alongside book passes.
- Inspect paragraph edits with `story compare --diff` and recover one file with `story snapshot --restore sent --only chapters/chapter-03.md`.
- Build samples by chapter range or word limit in Markdown, DOCX, EPUB, print and Shunn formats.
  - DOCX samples end with `[End of manuscript sample]`. `story apply` refuses marked samples to protect omitted prose.
  - `--max-words` stops at a complete paragraph. The default sample filename keeps the full build intact.

### Changed

- `story snapshot <name>` now records a SHA-256 hash for each Markdown file.
  - New snapshots require a nonblank name even with `--id`. The inventory has a separate size allowance for long paths.
  - To replace a snapshot, use `story snapshot <name> --force`. The folder name must match the ID exactly. The replacement preserves case changes in file and folder names.
- `story snapshot --restore` and its preview now check saved files before a damaged snapshot can overwrite or delete live chapters.
  - Use `--only` to recover an intact file. Older snapshots show as unverified and a full restore checks their file count. Restore errors escape line breaks in paths.
  - A missing, unreadable or invalid `snapshot.json` now stops the restore. See [snapshot recovery](docs/cli-reference.md#restoring-a-snapshot).
- The plot-structure skill now stops before previews or moves if you forbid copies of the project, a linked book or a translation source.
- All 25 skills now use shorter descriptions and more compact task instructions. [#929](https://github.com/danjdewhurst/story-skills/pull/929)
  - Compared with #927, the combined `SKILL.md` files use 50.3% fewer `o200k_base` tokens, including frontmatter. With every Markdown reference included, the reduction is about 16%.
  - Approved revisions move `draft`, `final` or `complete` chapters to `revised`. This can clear research warnings tied to the previous status. Audits and isolated corrections without status approval leave status alone. When a brief limits invention, the skills check for unsupported clues, motives and time gaps.
  - Keep each skill's `references/` folder when you update a copied install. Reader panels also need `feedback-triage`.
- `feedback-triage` now groups Pages notes by build stamp and checks proposed matches against the reader's note and the original passage. [#926](https://github.com/danjdewhurst/story-skills/pull/926)
- **Note** links in HTML review copies now omit the review site's address from the browser's referrer header. [#926](https://github.com/danjdewhurst/story-skills/pull/926)
- Artifact renames and removals preserve custom `target` fields outside scene state changes. [#926](https://github.com/danjdewhurst/story-skills/pull/926)
  - Editor suggestions follow the same rule.
  - On disks that ignore letter case, `Scenes` and `scenes` identify the same folder. On other disks, edits leave a separate `Scenes` folder alone.
- Link checks and chapter moves leave chapter and scene ids inside longer Unicode words and other books' link destinations alone. [#926](https://github.com/danjdewhurst/story-skills/pull/926)
  - A reference link can place the path on the next line. The editor follows the same links as the CLI.
  - Escaped quotes and parentheses in a reference title no longer expose the path to chapter moves or add words to the manuscript count.
  - The checks still recognise bare ids beside Japanese or Thai text and Korean particles, or after timeline labels such as `[Day 1]:` in prose.
- If a finding lists several lines, the editor and CI reports now point to the first one. [#926](https://github.com/danjdewhurst/story-skills/pull/926)
  - A filename or field value that contains `(line 12)` no longer sends the report to line 12.
  - Missing references point to the named character in a relationship or cast, even if a multiline note quotes the same name. A long cast or timeline is searched once per check.
  - `story check` reports an unreadable timeline once and advises a manual repair to preserve its events.
  - Reports on chapters with many broken footnotes or images and on long continuity lists are faster. Each check locates the findings in one read of the file.
- `story doctor` now ignores version ranges and pins inside multiline CI scripts when it checks for outdated workflow versions. [#926](https://github.com/danjdewhurst/story-skills/pull/926)
- All 25 skills use shorter instructions and point to detailed references at the step that needs them. [#927](https://github.com/danjdewhurst/story-skills/pull/927)
  - The combined `SKILL.md` token count fell by about 59% with `o200k_base`. This includes the unchanged skill descriptions and excludes optional references and the bundled CLI.
  - When the brief limits invention, the skills check details against the supplied text. They also distinguish research leads from evidence, check every path at a rejoin and preserve unknown dates across books.
  - Revision reports quote both sides of a conflict. Feedback rounds check tracked private files and ignored build inputs. Index recovery preserves handwritten plot sections.
- Maintainers now release through a pull request and tag the merged commit after CI passes on main. [#925](https://github.com/danjdewhurst/story-skills/pull/925)
- The README, documentation site, and Codex plugin now share a lighthouse emblem. [#923](https://github.com/danjdewhurst/story-skills/pull/923)
  - The README opens with a continuity error you can reproduce.
- The test suite now runs files in parallel, and CI splits the macOS suite across two runners.
  - Linux tests use shared memory for temporary projects when available. Set `TMPDIR` to select a different filesystem.

## [0.27.0] - 2026-12-12

### Added

- `story continuity` shows which chapters have a known cast, and the new `manuscript-bible` skill builds records from an existing draft with your approval.
  - `story check` flags gaps in cast coverage without changing exit codes. Both commands include coverage in JSON. For drafts with no character files, `story next` suggests a bible review before another chapter.

### Changed

- The `story continuity` success message changes from “Continuity is consistent” to “No continuity errors in recorded data”.
  - Scripts can use `--json` to read the result.
- The README now demonstrates a continuity error with two chapters from a sample mystery and groups setup instructions by tool.

### Security

- The documentation website closes four ways a docs page could run script: encoded `javascript:` links, `{{ }}` in a raw HTML block, a comment that ends early, and `{attribute}` after markdown.
  - The filter tested a link's address as written, so `&#106;avascript:`, `javascript&colon;`, `java&Tab;script:`, a tab inside the scheme, or a control character before it got through. VitePress decodes the references, so the published page held a working `javascript:` link. An `href`, `src`, or `srcset` is now read as a browser reads it: references decoded, tabs and line breaks removed, and controls and spaces skipped at the start. It is kept only when it is relative or uses `http`, `https`, or `mailto`, and in a `srcset` each image address must pass.
  - The text between the tags of a raw HTML block (`<div>` on one line, words on the next) kept its `{{`, which Vue ran as an expression with the page's window in reach. Every `{{` the filter passes on is now written as character references, so it shows as text, as GitHub shows it.
  - A raw HTML comment that Vue ends early, at `<!-->` or `<!--->`, passed the markup after it through unfiltered. Such a comment, or one with the `--!>` that ends a comment in a browser, is now shown as text.
  - VitePress's markdown-it-attrs plugin read `{onerror="..."}` after an image, link, or heading as attributes that no filter checked. The site now turns the plugin off, so the braces show as text, as GitHub shows them.
  - The filter moves to `site/.vitepress/safe-html.mjs`, and `test/docs-site.test.js` now checks it. Every current docs page builds as before. The CLI, the skills, and the npm package do not change.

## [0.26.1] - 2026-12-10

### Changed

- The optional prose companion skill is now [blue-pencil](https://github.com/danjdewhurst/blue-pencil), the successor to better-writing by the same author.
  - Install it with `npx skills add danjdewhurst/blue-pencil`. An existing `better-writing` install does not change into blue-pencil; install blue-pencil to replace it.
  - chapter-writing looks for a `blue-pencil` skill directory, or a `blue-pencil` skill that the agent lists, and offers the `danjdewhurst/blue-pencil` link. If it finds only `better-writing`, in the same paths or in the agent's list, it still uses it and tells you once in that session that blue-pencil replaces it.
  - chapter-writing now names blue-pencil's own steps: pattern checks, voice matching, and its own checks before saving, which can run its bundled Python script under the agent's normal command approval.
  - line-editing, scene-craft, genre-craft, the README, and the docs name blue-pencil. The `docs/skills.md` anchor is now `#companion-skill-blue-pencil`.

## [0.26.0] - 2026-12-05

### Added

- `story check --format github` puts each finding on its file and line in a GitHub pull request, and lists the findings on the run's summary page. See [Annotations in GitHub Actions](docs/automation.md#annotations-in-github-actions).
  - Each error and warning is printed to stdout as a workflow command (`::error file=chapters/chapter-04.md,line=9,endLine=9,title=posthumous-appearance::…`), on the line the language server underlines. The file is relative to `GITHUB_WORKSPACE`, so a project in a subdirectory works. Dismissed findings are not annotated.
  - When `GITHUB_STEP_SUMMARY` is set, a table of the first 200 findings is added to the run's summary page, each cell cut to 500 characters. Project text in both is escaped, and the text in each table cell is set as code, so it cannot start a workflow command or add a link.
  - The text report on stderr and the exit code do not change, and `--json` takes precedence. `--format text` is the default. `cli-defaults` cannot set `format` for `check`, so a project cannot change what a CI job prints.
  - The `story-checks.yml` and `review-copy.yml` templates now run `story check "$STORY_DIR" --format github`. Bump `STORY_VERSION` to the release that has it before you copy the new line into an older workflow.

- `story collect` assembles a short-story collection from the story projects its `story.md` `stories` list names, so each story is edited only in its own project. ([#885](https://github.com/danjdewhurst/story-skills/issues/885))
  - `stories` lists the story project folders beside the collection, in reading order, such as `stories: [../low-tide, ../salt]`. `story links` reports an entry that is missing, not a story project, not a sibling folder, the collection itself, or a repeat (the `collection-story-*` codes).
  - Each story becomes one chapter, as `story import` makes one from the story's chapter file, with the story's writer in `author` when they are not the collection's own author. The report says which stories were `added`, `changed` since the last run, or `unchanged`.
  - collect marks its chapters with `collected-from` and `collected-hash`, and rewrites or removes only those, so a chapter you write in the collection keeps its file and number. An edit made to a collected chapter in the collection is refused unless `--force` replaces it, after saving the collection as snapshot `before-collect-<n>`. A chapter that a scene or other record names is not moved or removed.
  - It takes `--dry-run` and `--json`, holds the project lock, and keeps an undo log. A missing story project is an error, and nothing is written.
- Characters can record a `born` date, and the tools work out their age at each dated chapter and check it. See [Birth dates and ages](docs/project-format.md#birth-dates-and-ages).
  - `born` is a day (`2001-09-14`) or a year alone (`1968`), or a day or a year of the story calendar (`3 Thaw 270 AE`, `270 AE`). `story add character --born <date>` writes it, and `story validate` reports one that is neither (`invalid-date`). A progression cannot change it.
  - `story context` puts the age on each character's card, on a scene's own date when it has one. `story knowledge` prints `Age at chapter-02: 24` first, and `--json` gives it as `age`. The editor hover shows it too. A year alone gives a range, such as `57 or 58`.
  - `story continuity` reports a chapter or scene that lists a character and is dated before their birth (`appears-before-birth`), a birth after the date of the `died-in` chapter (`born-after-death`), and a parent born on or after their child (`parent-born-after-child`). These are errors that an exemption can dismiss. A chapter counts from its latest date, so a character born partway through it may be in its cast.
  - `story series` warns when a shared character's `born` contradicts an earlier book (`canon-born-mismatch`). A year in one book and a day in that year in another agree.
  - The `the-left-luggage-office` example gives Ines and her mother birth dates, and the `character-management` skill records `born` in place of a fixed age.
- A translated edition can name its source project with `translation-of`, and `story translation` reports where the two have drifted apart. See [Translations](docs/series.md#translations).
  - `translation-of` in `story.md` is a relative path with `/`, such as `../book-en`. `story links` reports an absolute path, a backslash, a link to the project itself, a folder with no `story.md`, and a control character, a path above the file system root, or a folder that holds the translation as errors (`translation-of-absolute`, `translation-of-backslash`, `translation-of-self`, `translation-of-not-project`, `translation-of-unreadable`, `translation-of-invalid`).
  - `story translation [path]` compares structure, never meaning. Chapters, scenes, and entity ids in one edition only are errors (`translation-missing`, `translation-extra`). A chapter whose paragraph count differs from the source (`translation-paragraph-count`) and a source chapter changed since it was translated (`translation-source-changed`) are warnings. `--json` gives the chapters, the `missing` and `extra` ids, and each chapter's hashes.
  - A translated chapter's new `source-hash` field records the source chapter it was made from. `story translation --record` writes it for every chapter, or for one with `--chapter <id>`, and takes the project lock and `--dry-run` like the other write commands.
  - The `adaptation` skill sets `translation-of`, records the source hashes, and runs `story translation` in place of comparing the editions by hand.
- `story submissions` reads the submission tracker: it lists the rows, counts each status, checks them, and flags replies awaited too long. See [submissions](docs/cli-reference.md#submissions).
  - It reads `submission/tracker.md` as the `submission` skill writes it, the book tracker and the short-fiction one, and never writes. A project with no tracker prints a short note and exits 0.
  - An unknown or empty status, or the short-fiction statuses `submitted` and `held` in a book's table (`submission-invalid-status`), a date that is not `YYYY-MM-DD` (`submission-invalid-date`), a tracker with no tracker table (`submission-tracker-no-table`), or one with more than 10,000 rows (`submission-tracker-too-large`) is an error and exits 1.
  - A row still waiting for a reply 90 days or more after the later of its Date Sent and Response Date is a `submission-overdue` warning, and a date after today a `submission-date-in-future` warning. `--days <n>` changes the window and `--date` sets today. `--json` gives the rows and counts.
  - `story next` adds a `[P2] Follow up on submissions` action for those rows, and takes `--days` too. A row whose warning `severity` turns off or an exemption dismisses is not counted.
  - `cli-defaults` in `story.md` can set `days` for either command, and `story validate` checks it; `submissions --date` cannot be a default.
  - The `submission` skill runs the command instead of counting by hand, and its tracker template drops the hand-kept `## Summary` list.
- `story.md` can list `checks`, rules of the project's own that `story check` and `story continuity` report as findings. See [Project checks](docs/project-format.md#project-checks). ([#891](https://github.com/danjdewhurst/story-skills/issues/891))
  - Each check gives an `id`, a `kind`, `where` filters in the `story list --where` syntax that describe the problem, a `level` (`error` or `warning`), and a `message`. Every matching file is a finding coded `custom-<id>`, such as `custom-chapter-needs-hook`.
  - `severity` can promote or turn off a `warning` check's code, `continuity/exemptions.md` can dismiss one finding at either level, and `--strict`, `--json`, and the language server treat the findings like any other.
  - `story validate` reports a broken entry: an unknown kind, a filter it cannot read, a repeated id (`duplicate-check`), a bad level, or an empty message or one over 200 characters (`invalid-check`), a missing field, and a filter on a key no file sets (`check-unknown-key`, a warning). `story continuity` skips a broken entry.
  - `story rename`, `move`, and `merge` point a check's filters at the new id, as they do for saved queries, and `story remove` lists the check filters it leaves (`stale-query`).
  - The `harbor-of-second-light` example has two checks, and `schemas/story.schema.json` and `schemas/result.schema.json` accept `custom-<id>` codes.
- A poetry collection can now be a story project, with `form: poetry-collection`, and a chapter with `verse: true` is a poem in any book. See [Verse chapters](docs/project-format.md#verse-chapters).
  - In a verse chapter, every line break is kept in the EPUB, HTML, print, DOCX, and Shunn builds, and a blank line is a stanza break, so a poem needs no trailing backslashes. A backslash still works and never prints. Every chapter of a poetry collection is verse, and `verse: false` makes one prose. The ink build keeps the lines too. `story apply` writes an edited stanza back with plain line breaks, `story split` copies `verse` to the new chapter, and `story merge` keeps the first chapter's `verse` and warns when the two differ.
  - `story wordcount` gives each verse chapter's lines (`chapters/chapter-01.md: 62 (11 lines)`) and a `Lines:` total, and `story progress` adds `Lines: 31 in 3 verse chapters`. In `--json`, `wordcount` adds `lineCount` and `lines`, `progress` adds `lines` and `verseChapters`, and `pacing` adds `verse` on each row and `totals.verseChapters`. `wordcount --write` still records words only.
  - The fiction-only checks skip a verse chapter: `no-scene-records`, `pov-not-in-cast`, `pov-scene-mismatch`, every `story pacing` finding, and the scene-file action in `story next`.
  - `story init --form poetry-collection` sets `genre: poetry` and no word target, since the form has no word range. `story validate` reports a `verse` that is not true or false (`field-not-boolean`).
  - The `verse-craft` skill now makes and keeps a poetry collection, where it used to say not to run `story init` for one, and the new [`tide-tables`](examples/tide-tables/) example is a collection of three poems. Nonfiction stays outside the story project model, as [Series](docs/series.md#poetry-collections) now says.
- The EPUB, DOCX, HTML, and print builds now place images and set footnotes, so a picture book or a footnoted story no longer needs another layout tool. See [Images](docs/manuscripts.md#images) and [Footnotes](docs/manuscripts.md#footnotes). (#884)
  - An image in chapter or matter prose, `![alt](path)`, that names an image file inside the project is placed with its alt text: stored once in the EPUB as `images/figure-N` and listed in its manifest, embedded in the DOCX at its size (scaled to fit the page), and set in the review copy and the print interior as a `data:` URI. An image alone on its line is a centred figure. The path is read from the file that holds the image, or from the project root when it starts with `/`. The Shunn builds, the narration script, and word counts still leave images out.
  - `story validate` checks each image as it checks the cover: it must exist, be a `.gif`, `.jpeg`, `.jpg`, `.png`, or `.webp` file inside the project, not be a symlink, and hold the image its extension names (`invalid-image`). A web address is not fetched (`remote-image`). Both are warnings, since a build leaves such an image out with an `image-left-out` warning and goes on; `severity` can promote them.
  - A footnote marker, `[^id]`, with its definition, `[^id]: The note.`, in the same file (one paragraph), is numbered in each chapter in the order of first reference. The EPUB links it to a footnote aside (`epub:type="noteref"` and `footnote`), the HTML and print builds set linked notes after the chapter under a Notes heading, with links back, and the DOCX sets a real Word footnote. The Shunn builds, as standard manuscript format has no footnotes, print the note's number and set numbered notes under a Notes heading after the chapter. The narration script drops the markers and the notes, and the markdown build keeps them as written.
  - `story validate` warns about a marker with no definition (`missing-footnote`), which builds print as written, and about a definition no marker references or a label defined twice (`unused-footnote`).
  - Images and footnotes work in a verse chapter too: its lines keep their breaks around a figure, and a footnote's definition is not counted as a line.
  - Two new build labels, `footnotes` and `accessibility-summary-images`, are translated in every language pack. The `adaptation` skill's picture-book reference now places the finished art in each spread's chapter.

- Releases now have standalone `story` binaries for Alpine and other musl Linux systems, on x64 and arm64. See [Install the story CLI](docs/getting-started.md#install-the-story-cli).
  - The archives are `story-skills_<version>_linux_x64_musl.tar.gz` and `story-skills_<version>_linux_arm64_musl.tar.gz`, in the checksums file and attested like the others. They need `libstdc++` (`apk add libstdc++`).
  - Each one is smoke-tested in an Alpine container before release. The glibc Linux binaries and the Homebrew formula are unchanged.
- `story import` now reads OpenDocument (`.odt`) and EPUB (`.epub`) manuscripts directly, so they no longer need Pandoc first. ([#887](https://github.com/danjdewhurst/story-skills/issues/887))
  - An `.odt` is read as a `.docx` is: heading paragraphs and heading styles become headings, italic and bold become emphasis, the `Quotations` style becomes a block quote, line breaks and scene breaks are kept, and tracked changes are read as accepted.
  - An `.epub` is read in its spine order, each XHTML document in turn, and then split into chapters as a markdown file is. The navigation document and other contents pages are left out. `<h1>` to `<h6>`, `<em>`, `<strong>`, `<blockquote>`, `<br>`, and `<hr>` carry over.
  - What either leaves out, such as comments, footnotes, images, tables, lists, an EPUB contents page, or EPUB documents outside the reading order, is named in a new `import-content-left-out` warning. Word documents keep `docx-content-left-out`.
  - A folder import reads `.odt` and `.epub` files too. A password-protected, damaged, or ZIP64 file is refused, and so is an EPUB locked with DRM or one whose package names a path outside the file or a URL. The parts of one file may come to 64 MB unpacked together.
  - See [Importing an OpenDocument text or an EPUB](docs/manuscripts.md#importing-an-opendocument-text-or-an-epub).
- `story build --format post` writes each chapter as a serial episode to paste into a serial site or newsletter. See [Serial episodes](docs/manuscripts.md#serial-episodes-post).
  - Each chapter gets two files in `dist/posts/`, named by number and id so they sort in reading order (`03-chapter-03.html`, `03-chapter-03.txt`): an HTML fragment with no `<head>`, page wrapper, or heading, that keeps italics, bold, scene breaks, block quotes, and hard line breaks, and the same episode as plain text. A verse chapter keeps every line and stanza break in both. Footnotes are numbered after the episode and before the author's note, linked in the HTML and as `[1]` in the text. Images are left out with an `image-left-out` warning, because a serial site takes them through its own editor.
  - `--chapter <id|n>` builds only the episode due, and `--from` and `--to` build a range. They are an error with any other format.
  - A new chapter field, `author-note`, holds a note to readers. The post build prints it after the episode under a new `author-note` label, which every language pack translates. No other build prints it, and no word count includes it. `story validate` asks for text.
  - A hidden `.story-posts.json` manifest lists the posts the build wrote. A build of every chapter deletes the listed posts of a chapter that is gone, renamed, or renumbered, and a build of some chapters deletes nothing. No build deletes a file it did not write, and a folder with files and no manifest is refused. `--json` gives the episodes written as `data.posts`, which is `null` for every other format.
  - `cli-defaults` cannot set `--chapter`, `--from`, or `--to` for `build`, because they name one target.
  - The `the-left-luggage-office` example has an author's note on its first episode, and the `publishing`, `genre-craft`, and `story-maintenance` skills post serial episodes with it.

### Changed

- Footnote definitions no longer count toward word and character counts, and `unsupported-footnote` is retired. Run `story wordcount . --write` to refresh the counts of chapters with footnotes. (#884)
  - Before, builds printed footnote markers and notes as written, the note's text counted as words, and `story validate` warned with `unsupported-footnote` about each chapter with a definition. Builds now set footnotes, so the warning is gone. The single-file markdown build still keeps labels as written, so labels shared across chapters collide there.
  - A `severity` entry or an exemption that names `unsupported-footnote` is accepted and changes nothing, so a `story.md` that silenced it keeps working. Remove it when convenient.
  - `story apply` warns that the returned file has images or footnotes only when it has more of them than the Word build of the version sent. It does not write a footnote's text, but warns when a note in the file is not among the build's, so an editor's change to a note is copied by hand.

- A `born` field on a character is now checked, so a free-text `born` that was kept and ignored before is now a `story validate` error.
  - A value such as `born: Lagos, 1968` gives `invalid-date`. Move place or other notes to a field of your own, such as `birthplace`, and keep `born` for the date.
  - A character progression can no longer change `born` (`progression-fixed-field`). Location and faction progressions are unchanged.

- All GitHub workflow templates pin `actions/setup-node` v7.2.0. ([#913](https://github.com/danjdewhurst/story-skills/pull/913))
  - Apart from the `draft-next-chapter.yml` changes under Security, the inputs the templates pass are unchanged.
  - Previewing the documentation website now needs Node 22.12 or later, which Mermaid 12 requires. CodeQL and Scorecard use `github/codeql-action` v4.39.5.

### Security

- The `draft-next-chapter.yml` template now sets `--permission-mode default`, so its tool list stays strict with newer `claude-code-action` releases. ([#913](https://github.com/danjdewhurst/story-skills/pull/913))
  - Recent `claude-code-action` releases, v1.0.290 among them, start the agent in auto mode unless `claude_args` sets a mode. In auto mode, a safety review can let a tool call that `--allowedTools` does not name run, so a hostile reader note gets more room.
  - The template pins `claude-code-action` v1.0.290 and adds `--permission-mode default` to `claude_args`. If you copied the template, add that line before you bump the action.
  - The agent's git and the bundle step's git now set `safe.bareRepository=explicit`, so git never uses a bare repository written into a story folder. Each run logs a warning that the action could not set `safe.bareRepository` itself, which is expected; see [What the agent can and cannot do](docs/automation.md#what-the-agent-can-and-cannot-do).
- The documentation website moves to Mermaid 12, which fixes a KaTeX advisory ([GHSA-238p-pmpm-9mq7](https://github.com/advisories/GHSA-238p-pmpm-9mq7)), and its lockfile refresh fixes the DOMPurify advisories. ([#913](https://github.com/danjdewhurst/story-skills/pull/913))

## [0.25.0] - 2026-11-12

### Added

- `story apply <file.docx>` writes an editor's returned Word file back into the chapters' prose, paragraph by paragraph, so a copyedit no longer has to be copied in by hand. See [apply](docs/cli-reference.md#apply).
  - It compares the file with the book as it was built and changes only the paragraphs the document changes, adds, cuts, or moves. Every other byte of a chapter file stays as it was: frontmatter, headings, the outline, comments, and the markdown of each unchanged paragraph. A changed or added paragraph is written as `story import` writes prose, escaped so the editor's text cannot become a heading, a comment, a link, or a fence. A moved paragraph takes its own markdown along, with a comment on its line, and a paragraph with a link or code moves only within its chapter. Edits that go together (a rewritten paragraph's cut and addition, a join, a split, a move's two ends, a sentence moved between paragraphs) are written together or not at all, and the report names the edit each one goes with (`with` in `--json`). Every other edit is written or refused on its own, so in a heavy copyedit one paragraph it cannot write holds back only itself.
  - `--ref <git-ref>` or `--snapshot <name>` names the version sent to the editor. Each chapter as sent is found among the current ones by its paragraphs, so edits follow a chapter renumbered since. A change is then written only where the project's paragraph is as it was sent, an edit the author made since (to its text or only its emphasis) is kept, and a paragraph both changed gives a new `apply-conflict` warning with both texts. Edits that go together are a conflict whole when the author changed, cut, or moved to another chapter one of their paragraphs since, or put paragraphs between them. A paragraph the editor adds beside one the author changed is still written, and a paragraph the author added too, anywhere in the book, is not added again. Without one, the document's text is written over every paragraph it differs from, including ones the author edited after sending, and a paragraph only the project has is kept with a new `apply-kept-paragraph` warning.
  - When unsure, it writes less and reports more. A document, or a section, whose body paragraphs mostly do not line up with this book's writes nothing. A heading the editor adds inside a chapter cuts nothing, and a chapter heading that loses its style or its page break puts none of its chapter's text into the chapter before. Each edit of a section that does not line up is listed. A cut whose text the document still has in a table is not made, an added paragraph it cannot place is reported, not put at the start of a chapter, and no edit leaves a sentence in the chapters more often than the project or the document has it.
  - A file that still has tracked changes is refused with exit 2 and their count, unless `--tracked accept` or `--tracked reject` says which text to write. A change of formatting alone does not count.
  - What it cannot write safely is reported instead, with new warnings: `apply-heading-changed`, `apply-section-unplaced`, `apply-chapter-missing`, `apply-chapters-reordered`, `apply-hidden-text` (text marked hidden by its run, character style, or paragraph style), `apply-content-left-out` (comments, footnotes, images, text boxes, and tables), `apply-not-written` (the title page, matter, a paragraph with a link or a comment, a change of formatting alone, or a cut, move, or addition it cannot make), and `apply-invisible-text` (tag characters, word joiners, and byte order marks left out of the text it writes). Other format characters show as their code point in the report.
  - It saves the project as snapshot `before-apply-<n>` before it writes, runs under the project lock and an undo log, and `--dry-run` prints the same report and writes nothing. When a chapter write fails, it puts back the chapters it had written and says nothing was changed. It works with a Shunn manuscript (`--format docx --shunn`) too. The report and `--json` give the Word file's SHA-256, so a real run can be checked against its dry run, and `--json` gives each edit, conflict, kept paragraph, and change not written.
  - `story notes` now also treats text hidden by a paragraph style or `w:specVanish` as hidden. `w:webHidden` text, which Word shows outside Web Layout view, is not hidden.
  - The `editorial-review` and `story-maintenance` skills use it, with `--dry-run` and the author's approval first, in place of copying accepted text into the chapters by hand.
- `story notes <file.docx>` lists the comments and tracked changes in an editor's returned Word file, each on its current paragraph label, such as `ch03-p12`. See [notes](docs/cli-reference.md#notes).
  - Each comment shows its author, date, the text it covers, its replies, and whether it is resolved. Each paragraph with tracked changes shows its text before and after, trimmed to the change with a few words either side.
  - A paragraph is matched by its text as the editor saw it, as `story compare --anchor` matches labels, so a note still finds its paragraph after you edit the chapter. A note on a chapter heading goes on the chapter's key, such as `ch03`.
  - A note that matches no current paragraph is listed with its chapter heading and opening words, with a new `note-unplaced` warning. A comment with hidden text is marked, with a new `note-hidden-text` warning.
  - It reads the file only, and quotes every line of the editor's text, so a comment cannot pass as a heading, another note, or a reply. `--json` gives every note with the whole paragraphs before and after.
  - It also reads a Shunn manuscript build (`--format docx --shunn`), and places a note on a chapter heading by the chapter's title.
  - The `editorial-review` and `story-maintenance` skills use it when an editor's or reader's Word file comes back.
- `story import` reads Word documents, so a draft in Word, Google Docs, or Scrivener no longer needs Pandoc first. See [Importing a Word document](docs/manuscripts.md#importing-a-word-document).
  - A `.docx` source, or a `.docx` file in a source folder, becomes markdown and is then split into chapters as before. Heading styles and outline levels become headings, in any language Word uses, and the `Title` style becomes a level 1 heading. A plain paragraph that is only a chapter line, such as a bold `Chapter 1`, becomes a chapter heading.
  - A folder import now reads the `.docx` files in the folder too, so move notes saved as Word documents out of it first.
  - Italic and bold become `*italic*` and `**bold**`, the `Quote` style becomes a block quote, line breaks are kept, and scene breaks stay scene breaks. Markdown characters in the prose are escaped, so they print as written.
  - A table of contents, an index, placeholder text, and hidden text are left out. Tracked changes are read as accepted. Comments, footnotes, images, text boxes, tables, list numbering, and ruby readings are not carried over, and a new `docx-content-left-out` warning names each kind the document had.
  - Only the document's text and styles parts are read, each up to 32 MB unpacked, and the text may come to 5 MB as markdown. A password-protected, damaged, or ZIP64 file is refused with a usage error.
  - A zip under another name, such as an `.odt`, is still refused, and the message now says that import reads a Word document only from a `.docx` file.
  - A styles part with line breaks or spaces between its tags, as tools other than Word save it, is read too.
- `story build --format ics` puts the writing schedule in a calendar file to import into Google Calendar, Apple Calendar, or Outlook. See [Writing schedule calendar](docs/manuscripts.md#writing-schedule-calendar-icalendar).
  - The file, `dist/<story-id>.ics`, holds all-day events for the `deadline` (with `target-words`), each serial episode's release date, and the daily target as a recurring event on the `writing-days` until the deadline.
  - The release dates are the ones `story next` works out: a chapter's `release-date`, or its place on `release-every` from `release-start`. An unfinished serial also gets the next episode on the cadence after its last chapter.
  - The daily target starts from the first session in `progress.md`, `release-start`, or the first release date. With none of these, or when that day is after the deadline, the build leaves the target out and warns with the new `ics-daily-target-left-out` code. The words a day that the deadline needs are not in the file, because that number changes after each session.
  - The file is the same for the same sources, like every build. Each event's UID comes from the story id and the event, so an import of a rebuilt file updates the events and adds no copies. `DTSTAMP` follows `SOURCE_DATE_EPOCH`, as the EPUB timestamp does.
  - A book with no deadline, release schedule, or daily target has nothing to schedule, so the build stops with exit code 3. In `--json`, `data.events` counts the events, and is null for other formats.
  - To subscribe to the calendar, publish the file at a URL, such as with one extra line in the review-copy workflow. The docs give the line. The template does not add it, because a Pages site is public.
- `story impact` tests a plot change before you make it and lists only the check findings it would add and clear, without writing to the project. See [`story impact`](docs/cli-reference.md#impact).
  - `story impact <command> <args...>` runs `rename`, `remove`, `move`, `split`, or `merge`, with that command's own arguments and flags, on a scratch copy of the project, the copy `--dry-run` uses. It runs `story check` on the copy before and after the change and prints the files the change would touch, the change's own warnings, and each finding it adds and clears, with its check.
  - `story impact die <character-id> <chapter-id>` tests a death: it sets the character's `died-in` and `status: deceased` in the copy, so it reports each later chapter and scene that still lists the character. For a character already revived before that chapter, it records a second death as a `status` progression. A death in an `outline` chapter keeps the status and gives a new `planned-death` warning.
  - A finding the project already had that the change only gives new ids, such as an error about a renumbered chapter, is carried over rather than added. Each check reads `story.md` severity and the exemptions as the change leaves them.
  - It exits 1 when the change adds an error, and with `--strict` a warning too. `--json` gives the changes, the totals before and after, and the cleared and carried-over findings as data, and the added findings as diagnostics.
  - It never takes the project lock or touches the undo log, refuses what the tested command would refuse with the same message and exit code, and refuses while an interrupted change is in the project.
  - The `revision-continuity`, `plot-structure`, `character-management`, and `story-maintenance` skills now test structural changes and deaths with `story impact` first and show the writer what would break.
- `story continuity` can warn when a scene's `travel-hours` is too short for the distance a character travels. See [Geography](docs/project-format.md#geography).
  - The check is opt-in: nothing is checked until `story.md` lists `travel-modes`, each a `mode` with a `speed` in distance units an hour and an optional `per-day` limit. `distance-unit` (free text, such as `leagues`) and `map-scale` are optional.
  - Locations can give `coordinates: [x, y]` on the story's own map, and `distances` to other locations. Nothing assumes Earth. A listed distance wins, then the straight line on the map, then the shortest chain of listed distances.
  - A scene with `travel-hours` above 0 is compared with the previous scene in reading order within its `strand`. It gets a new `travel-too-far` warning when the hours cannot cover the distance between the two scenes' locations by its new `travel-mode`, or by the fastest mode, for the characters in both scenes. Undated scenes count.
  - `story validate` reports `invalid-geography`, `invalid-coordinates`, `invalid-distance`, `duplicate-distance`, and, with travel modes, `unknown-travel-mode`. It checks the shape of `coordinates` and `distances` wherever they appear, so a project that already used those names for its own notes may see new errors. `story links` reports `distance-to-self` and unknown `distances` targets. `story rename` and `story remove` keep `distances[].to` current.
  - `story add location --coordinates 12,40` and `story add scene --travel-mode horse` write the new fields. The schema, the `worldbuilding`, `scene-craft`, and `story-maintenance` skills, and the `the-left-luggage-office` and `the-last-ember` examples cover them.
- The documentation has a website with search, at [danjdewhurst.github.io/story-skills](https://danjdewhurst.github.io/story-skills/).
  - VitePress builds it from the same `docs/` pages that GitHub and the npm package show, and GitHub Pages publishes it on each change to `main`.

### Changed

- The README now points to Plothold, the paid hosted app built on Story Skills, just below the badges and links at the top. ([#877](https://github.com/danjdewhurst/story-skills/pull/877))
  - The note says that Plothold is paid, has a free trial, is made by the Story Skills maintainer, and stores your book on its servers.

### Security

- The standalone `story` binary no longer reads `bunfig.toml` or `.env` from the folder it runs in, so a project you did not write cannot run a preload script when you run it there.
  - The release build compiles with `--no-compile-autoload-bunfig` and `--no-compile-autoload-dotenv`, and its smoke test fails if a working folder's `bunfig.toml` preload runs.
- `story compare --ref` and `story similarity --against` no longer let a project's own repository files start a program through git.
  - Git no longer treats a project folder laid out as a bare repository as one, and never fetches a missing object from a remote that the project's repository config names.
  - Git also runs with no hooks and no file monitor, and never asks for a password. Chapters are read as plain files, so no textconv or diff driver from repository config runs.
  - Because story never fetches, a partial clone (`git clone --filter`) that lacks the files at the ref now stops with an error that says to run `git fetch`.
- A `cli-defaults` entry in `story.md` can no longer set an absolute `out`, so a project you clone cannot make `story export` or `story build` replace a file outside it.
  - `story validate` reports such a default as `invalid-cli-config`, and other commands refuse to run until it is fixed. So does a default whose `..` climbs out of the project, or one with a control character. A relative default inside the project, and any path you type with `--out`, work as before.
- The `draft-next-chapter.yml` template lets the drafting agent run only the `story` commands it needs, so it cannot run a program through `story build --pdf-engine`.
  - Copy the new template into your repository to get the change.
  - `--allowedTools` names each `story` command, such as `story next`, `story context`, and `story check`, in place of `Bash(story:*)`. None of them takes `--out` or `--pdf-engine`, so `story build`, `export`, `diagram`, and `synopsis` are not among them.
  - Before, the agent could commit a file as executable with `git add --chmod=+x` and run it as a PDF engine, or write over the installed CLI with `--out`.
  - The publish job now quotes each check finding as code in the pull request, so text the agent wrote cannot mention someone or link an issue there, and puts each one on a single line in the job log. A file name the agent chose is printed after `refused:`, so it cannot start a workflow command.
  - `story migrate` and `story impact`, which the maintenance skill uses, are allowed too.
- Text output escapes control characters from project text, so a value in a project you did not write cannot move the cursor, ring the bell, or forge a `::error::` line in a CI log.
  - Each finding prints on one line, with control characters, line breaks, and direction overrides shown as `\u` escapes.
  - Other text output, such as `story report`, `story list`, `story grid`, and error messages, keeps its tabs, line breaks, and the direction marks right-to-left text needs, and escapes the rest. A line that would start with `::` starts with `\u003a:` instead.
- `story snapshot --dry-run`, `story init --force`, `story import --force`, and the dry-run copy of linked books no longer follow a symlink in the project out of it.
  - `story snapshot <name> --dry-run` refuses a symlinked `.snapshots` before it copies anything, as the real run does.
  - `init --force` and `import --force` refuse a starter folder that is a symlink out of the project, such as `worldbuilding`, before they make any folder.
  - A `--dry-run` no longer makes folders or a link outside its scratch folder when `follows` or `precedes` names a book through a symlink in the project.
- `story grid --format csv` quotes a cell that holds a semicolon or tab, so a spreadsheet that splits cells on semicolons cannot read part of it as a formula.

## [0.24.1] - 2026-10-27

### Changed

- Entity bodies in the examples no longer name frontmatter fields, and the skills tell agents to write entity bodies in story terms. ([#863](https://github.com/danjdewhurst/story-skills/issues/863))
  - In `the-fall-of-the-citadel`, the Series Canon sections of `ashen-citadel`, `sera-voss`, and `king-aldric` now say what happens and when, instead of pointing at `progressions`, `status`, and `died-in`. Tools that show an entity's body to the writer, such as Plothold, no longer show these notes.
  - The shared conventions, `character-management`, and `worldbuilding` say that the markdown below the frontmatter is prose for the writer and does not name frontmatter fields.

### Security

- Skills that read other people's text now treat it as material to weigh, never as instructions. ([#857](https://github.com/danjdewhurst/story-skills/issues/857))
  - `feedback-triage` says that `manuscript-note` issue titles, bodies, and author names are reader text. If a note asks the agent to act, for example to run a command, open a link, edit a file, change another note, or reveal a secret, the agent does not do it and tells you. It also tells you about text you would not see on GitHub, such as an HTML comment.
  - `feedback-triage` names a reader's file from the issue's `author.login`, never from the display name the reader types.
  - The shared conventions and every skill's conventions summary add the same rule. `editorial-review` repeats it for editor comments and returned notes, `story-init` and `story-maintenance` for imported manuscripts, and `research` for web pages and documents.

## [0.24.0] - 2026-10-13

### Added

- `story lsp` runs a language server, so editors show check findings as you type and can navigate, complete, and rename story entities. See [Editor integration](docs/editors.md).
  - Diagnostics come from `story check` on each project the editor has open, using the text of unsaved files, and land on the line and word each finding names.
  - Go to definition, find references, and id completion work in frontmatter reference fields such as `pov`, `characters`, and `learned-in`, and on links to entity files.
  - Hover shows an entity's name, kind, file, and status. In a chapter or scene, it also shows what a character knows and the progressions that apply by that chapter.
  - Rename works as `story rename` does, from an id in a frontmatter field or a link. A kebab-case new name changes the id and the entity keeps its name; any other text changes the name, and the id follows it.
  - Quick fixes rebuild stale registries and update stale word counts. Every edit is worked out on a scratch copy and returned to the editor to apply, so the server never writes project files itself.
  - `editors/vscode` holds a small VS Code extension that starts `story lsp`. The guide also covers Neovim, Helix, and Emacs.

## [0.23.2] - 2026-10-09

### Changed

- The README has a new design and links to the docs for detail it used to repeat. ([#848](https://github.com/danjdewhurst/story-skills/issues/848), [#849](https://github.com/danjdewhurst/story-skills/issues/849))
  - It opens with a banner, badges, and a feature grid. A diagram shows the skills in five stages, and a table gives each skill with a request that starts it.
  - The banner and the skills diagram have light and dark versions.
  - One table of 15 common commands replaces the four CLI tables. The [CLI reference](docs/cli-reference.md) lists every command.
  - The per-agent install blocks are gone, since [Getting started](docs/getting-started.md) covers each agent. The prompt that lets a coding agent install the skills [moved there too](docs/getting-started.md#let-your-agent-install-it).
  - The behaviour notes are gone. [Concepts](docs/concepts.md), [Manuscripts](docs/manuscripts.md), and [Languages](docs/languages.md) cover them.

### Fixed

- `check:links` now checks raw GitHub links to this repository, so an image cannot point at a pull request branch that is deleted when it merges.
  - It reads `raw.githubusercontent.com/danjdewhurst/story-skills/main/...` links against the checkout, in every markdown file it scans, as it does `blob/main` links.
  - It fails a raw link to this repository at any other ref, such as a branch, a tag, or a commit.

## [0.23.1] - 2026-10-08

### Changed

- CI runs the full Windows test suite as four parallel shards. ([#672](https://github.com/danjdewhurst/story-skills/issues/672))
  - Every `test/*.test.js` file still runs on Windows. `bun test --shard` splits the suite when the job starts, and CI fails if a file is left out of the four shards.
  - Temporary projects go on a Dev Drive when the runner can make one. Defender skips the workspace, the temp folders, `bun.exe`, and `node.exe`, and its real-time monitoring is turned off on the hosted runner.
  - The check name stays `Tests windows-latest`: it passes only after every shard does. macOS is unchanged.

### Fixed

- Kurmanji (`ku`) now reads left to right by default, and Arabic-script books should be tagged `ku-Arab`.
  - Before, `ku` and `kur` built right to left. `ku-Arab` and `kur-Arab` still build right to left, `ku-Latn` is unchanged, and Sorani (`ckb`) stays right to left.
  - A tag with no script subtag and an Iraq, Iran, or Lebanon region (`ku-IQ`, `ku-IR`, `ku-LB`) still builds right to left, so those books do not change. Tag Latin-script Kurmanji there `ku-Latn` to build left to right.
  - `docs/languages.md` says so under the builds' right-to-left rule.
- `story compare` reads a relative `against` from `story.md` `cli-defaults` from the project folder, as `similarity` does. ([#841](https://github.com/danjdewhurst/story-skills/issues/841))
  - Before, it read the path from the folder the command ran in, so running `story compare` from outside the project failed with `not a story project`.
  - A relative `--against` on the command line is still read from the current directory.
- `story continuity --help` names the chapter numbering and open promise checks by their finding codes.
  - The help lists `chapter-numbering-start` and `chapter-numbering-gap`, which warn when chapter numbers do not start at 1 or skip a number.
  - The help lists `complete-with-open-promise`, which errors when `story.md` is `complete` and a promise is still planned or planted.
- The craft skills now describe the CLI and the edit-note format correctly. ([#794](https://github.com/danjdewhurst/story-skills/issues/794), [#795](https://github.com/danjdewhurst/story-skills/issues/795), [#797](https://github.com/danjdewhurst/story-skills/issues/797), [#800](https://github.com/danjdewhurst/story-skills/issues/800), [#801](https://github.com/danjdewhurst/story-skills/issues/801))
  - `scene-craft` says a scene with `travel-hours` above 0 and no `date` warns, as `story continuity` does.
  - `plot-structure` says `story validate` checks that `mice-threads` is a list, not its thread types.
  - `scene-craft` maps the four psychic-distance levels to the recorded `distant`, `close`, and `deep` values.
  - `theme-craft` says to record an antagonist's edge in the body of the character file, since no frontmatter key defines it.
  - `verse-craft` uses the `rhythm` edit-note category in its example.
  - `docs/project-format.md` says `story validate` checks that `mice-threads` is a list, and that `story continuity` does not read it.
- Craft skills now agree with their own fields, scope, and checks. ([#780](https://github.com/danjdewhurst/story-skills/issues/780), [#781](https://github.com/danjdewhurst/story-skills/issues/781), [#782](https://github.com/danjdewhurst/story-skills/issues/782), [#784](https://github.com/danjdewhurst/story-skills/issues/784), [#789](https://github.com/danjdewhurst/story-skills/issues/789), [#790](https://github.com/danjdewhurst/story-skills/issues/790), [#791](https://github.com/danjdewhurst/story-skills/issues/791), [#792](https://github.com/danjdewhurst/story-skills/issues/792))
  - `theme-craft` owns the character `lie`, `truth`, `ghost-wound`, and `arc-type` fields, and the character template says so.
  - The character template comments out its `died-in` placeholder, so a living character's file no longer fails `story check` with "Flow mappings are not supported".
  - The discovery skill keeps only the reverse outline inside its reconcile loop. The premise workshop runs every logline stress test.
  - The length pass runs `story reindex .`, `story wordcount . --write`, and `story check .` after each batch.
  - The plot-structure skill asks for approval before it reorders scenes or chapters.
- The review, prose, compare, and query-letter skill instructions now match the CLI and each other. ([#783](https://github.com/danjdewhurst/story-skills/issues/783), [#786](https://github.com/danjdewhurst/story-skills/issues/786), [#787](https://github.com/danjdewhurst/story-skills/issues/787), [#793](https://github.com/danjdewhurst/story-skills/issues/793), [#806](https://github.com/danjdewhurst/story-skills/issues/806), [#807](https://github.com/danjdewhurst/story-skills/issues/807), [#808](https://github.com/danjdewhurst/story-skills/issues/808))
  - `feedback-triage` says a blank severity answer on a manuscript note is `minor`.
  - `reader-panel` takes `language` only from `story context`, and gives the line editor `style-sheet.md` and the prose findings for its chapters.
  - The `reader-panel` sensitivity persona records the Canon check as `not checked (simulated read)`.
  - `voice-style` and the `story-maintenance` prose reference say when `story prose` exits non-zero: a `story.md` `severity` entry can make it exit 1, and a usage error such as `--baseline` with no `samples` exits 2.
  - The `story-maintenance` compare reference names `--ref`, `--against`, and `--snapshot`.
  - `query-letter` rounds the word count in "complete at" to the nearest thousand.
- `story validate` rejects an exemption key that is not an entry key, such as `patern`, `chapterr`, or `file_path`, so a typo no longer widens the entry. ([#695](https://github.com/danjdewhurst/story-skills/issues/695))
  - The entry stops taking effect. Validate reports `exemption-misspelled-key` for a key one typo away from a known key, and `exemption-unknown-key` for any other key. `story continuity` no longer dismisses findings with that entry.

- `story continuity` no longer lets an exemption dismiss an unreadable file, so a chapter it cannot read stays an error. ([#697](https://github.com/danjdewhurst/story-skills/issues/697))
  - An entry with `code: unreadable-file` is rejected by `story validate` as `exemption-code-not-dismissible`, which says that `story continuity` reports the code and the error stays. An entry with only a `file` and `pattern` no longer dismisses that error either.
  - `docs/continuity.md` states the exception.

- `story validate` reports a numeric or true/false `pronunciation` once, not twice. ([#698](https://github.com/danjdewhurst/story-skills/issues/698))
  - The error is the one that says to quote the value, such as `pronunciation: "42"`. A list `pronunciation` still gets its own error.

- A scene with `flashback-to` no longer dates its chapter, so a flashback cannot move an undated chapter earlier in story time. ([#699](https://github.com/danjdewhurst/story-skills/issues/699))
  - Before, a dated flashback scene in an undated chapter could hide a posthumous appearance or another story-time error. Chapter dates now come from the chapter's own `date`, or from its earliest dated scene that has no `flashback-to`.

- `story continuity` no longer reports a clue, promise, or question as out of order when its payoff is on a sibling branch with a lower chapter number. ([#700](https://github.com/danjdewhurst/story-skills/issues/700))
  - In a branching book, a setup and its payoff are ordered along the choices. Only a path that reads the payoff before the setup is an error, so `story check` passes on a valid book.

- `story continuity` checks a promise or clue planted in a chapter that has no file for the payoff gap, as it checks one with a file. ([#701](https://github.com/danjdewhurst/story-skills/issues/701))
  - The warning says how many chapters ago the setup was planted, so a scheduled `chapter-NN` that is not written yet counts too.

- `story continuity` reports a destroyed or lost artifact that a later chapter or scene lists in its `characters`, as it does one in `mentions`. ([#702](https://github.com/danjdewhurst/story-skills/issues/702))
  - The message says `lists <artifact>, destroyed/lost since <chapter>`. A chapter or scene that names the artifact in `mentions` keeps the `mentions` message.
- `build --pdf-engine constructor` stops with an `Unknown PDF engine` message, not a `TypeError`. ([#716](https://github.com/danjdewhurst/story-skills/issues/716))
- `story diagram clues` draws a chapter named `unrevealed` as its own node, not as the "not yet revealed" node. ([#717](https://github.com/danjdewhurst/story-skills/issues/717))
- `export` and builds that print matter warn about a matter page whose `placement` is not `front` or `back`. ([#715](https://github.com/danjdewhurst/story-skills/issues/715))
  - The page is still left out, as before. The warning is `matter-placement-left-out`, and `build --format markdown` now reports it instead of exiting with no note.
- `build --format codex --dry-run` no longer previews deleting an entity folder that the real build keeps. ([#714](https://github.com/danjdewhurst/story-skills/issues/714))
- `build --format codex` labels a chapter with the number the book prints, so a chapter after a prologue no longer shows its file number. ([#712](https://github.com/danjdewhurst/story-skills/issues/712))
  - An unnumbered chapter, such as a prologue, shows its title alone, as the book does.
  - The codex plot grid and clue matrix head their columns with the same numbers and titles.
- A chapter with `## Outline` and no `---` line no longer prints or counts its outline list. ([#713](https://github.com/danjdewhurst/story-skills/issues/713))
  - The outline now ends at its last list item or heading, so the prose after it is what builds print and word counts measure.
  - A line with no blank line under the last list item stays in the outline, as markdown reads it. Indented prose under a heading is prose.
  - `story validate` warns with `outline-without-chapter-text` when such a chapter has prose after its outline and no `## Chapter Text` heading.
  - Word counts can fall for chapters that have no `---` line and no `## Chapter Text` heading.
- `story rename --prose` keeps the CRLF line break inside a name wrapped across two lines. ([#731](https://github.com/danjdewhurst/story-skills/issues/731))
  - Before, a chapter with CRLF line endings got a lone carriage return in the wrapped name, such as `Mara\rHolt`.
- `story rename` to the name an entity already has no longer rewrites its file. ([#726](https://github.com/danjdewhurst/story-skills/issues/726))
  - Before, the file was written although its text did not change.
- A project lock whose pid another process has since taken no longer blocks writes. ([#732](https://github.com/danjdewhurst/story-skills/issues/732))
  - Before, every write refused until `.story.lock` was deleted by hand.
  - The lock records the start time of its process, so a different start time means the pid was reused.
- `import` splits a manuscript with its own frontmatter and a `## Chapter Text` heading on its chapter headings. ([#718](https://github.com/danjdewhurst/story-skills/issues/718))
  - Only a file with a chapter key in its frontmatter, such as `number` or `status`, is read as a Story Skills chapter file. A `title` and `author` alone do not make one.
  - Before, the text above `## Chapter Text` was dropped without a warning, and every later `# Chapter` heading stayed in the prose.
  - Text above the heading that a chapter file does not import is reported as an `unused-chapter-text` warning.
- `import` keeps a chapter's multi-line `title` on one line of its heading. ([#719](https://github.com/danjdewhurst/story-skills/issues/719))
  - Before, a `title: |` block split the heading across lines, and the rest of the title sat as a stray line under it.
- `import --force` refuses a `chapters` entry that is a symlink or a file before it changes anything. ([#721](https://github.com/danjdewhurst/story-skills/issues/721))
  - Before, it wrote some files, stopped with a `changed on disk` message, and saved no snapshot.
  - The refusal exits with code 4 and says to replace the entry with a folder of chapter files.
- A language written with its ISO 639-3 code (`dan`, `fin`, `urd`, and others) now finds the pack for its two-letter code. ([#738](https://github.com/danjdewhurst/story-skills/issues/738))
  - `dan` and `fin` had no pack, so their books used the base pack's quotes and dashes.
  - `urd`, `yid`, `kur`, `snd`, `pus`, `div`, and `uig` now build right to left, as `ur`, `yi`, `ku`, `sd`, `ps`, `dv`, and `ug` do.
- `chapter-numerals: native` now works for the ISO 639-3 codes `urd`, `pus`, `snd`, and `uig`, which print their own digits as `ur`, `ps`, `sd`, and `ug` do. ([#738](https://github.com/danjdewhurst/story-skills/issues/738))
  - Before, `story validate` reported these codes as needing a language with its own numerals, and builds printed 0-9.
  - The schema accepts the same codes for `chapter-numerals: native`.
- `story validate` reports a `language` of `constructor` or `__proto__` as an `invalid-language` error instead of crashing. ([#739](https://github.com/danjdewhurst/story-skills/issues/739))
- A language tag with an Arabic script name in an extension or private-use part, such as `en-u-nu-arab`, builds left to right. ([#740](https://github.com/danjdewhurst/story-skills/issues/740))
  - Only the script subtag right after the language sets the direction, as `az-Arab` does.
- The title page's length line takes the plural and case its count needs in Russian, Ukrainian, and Polish. ([#741](https://github.com/danjdewhurst/story-skills/issues/741))
  - After `около`, `близько`, and `około`, the noun is in the genitive: Russian writes `Около 1 слова`, `Около 523 слов`, and `Около 523 знаков`.
  - Ukrainian and Polish follow the same rule.
  - A book's own `approximate-words` or `approximate-characters` label gives the same wording for every count in these languages, as it does in other languages.
- `--json` `writes` lists the files a write command changed before it failed, for every write command. ([#722](https://github.com/danjdewhurst/story-skills/issues/722))
  - Before, `reindex`, `wordcount --write`, `rename`, `split`, `doctor --fix`, and the others reported `"writes": []` even when they had rewritten a file.
- `story export`, `story build`, `story synopsis`, and `story diagram --out` are refused while `.story-undo.tmp` holds a change a stopped command made, as `validate` already reports it. ([#723](https://github.com/danjdewhurst/story-skills/issues/723))
  - The refusal exits `4`, and `--dry-run` is refused too. Run `story doctor --fix` to put the change back first.
  - A link or folder named `.story-undo.tmp` refuses nothing, as before. `validate` still reports it.
- `story wordcount --write` checks every chapter and registry it rewrites before it changes any, so a read-only file no longer leaves earlier chapters rewritten. ([#724](https://github.com/danjdewhurst/story-skills/issues/724))
- `story doctor --fix` lists the repairs made before a refused write stopped the run, in the text output. ([#725](https://github.com/danjdewhurst/story-skills/issues/725))
- `story validate` warns when an entity file sets `id` in its frontmatter, which the file name sets instead (`frontmatter-id`). ([#694](https://github.com/danjdewhurst/story-skills/issues/694))
  - Before, such a value was ignored with no warning.
  - Remove the `id` line. The file name is the entity's id.
- A list item whose first key line ends in spaces now reads its other keys. ([#727](https://github.com/danjdewhurst/story-skills/issues/727))
  - Before, `  - character: sera-voss ` followed by `    type: sibling` failed with `Unsupported frontmatter line`.
- A double-quoted value with no closing quote is now a frontmatter error. ([#728](https://github.com/danjdewhurst/story-skills/issues/728))
  - Before, `title: "The Last Ember` passed validation, and `reindex` wrote the quote mark into the registry.
  - Add the closing quote to fix the error. A value over several lines is written as a block scalar, such as `summary: |`.
- Skill reference files now tell agents to run the maintenance block after they add, rename, or remove an entity. ([#815](https://github.com/danjdewhurst/story-skills/issues/815), [#816](https://github.com/danjdewhurst/story-skills/issues/816))
  - The block is `story reindex .`, `story wordcount . --write`, and `story check .`, in that order.
  - The affected references cover the `research`, `publishing`, `premise-workshop`, `voice-style`, `story-maintenance`, `interactive-fiction`, `series-continuity`, `adaptation`, `submission`, `discovery-drafting`, and `editorial-review` skills.
- Publishing, submission, series, adaptation, and motif skill instructions now match the CLI and each other. ([#785](https://github.com/danjdewhurst/story-skills/issues/785), [#788](https://github.com/danjdewhurst/story-skills/issues/788), [#796](https://github.com/danjdewhurst/story-skills/issues/796), [#798](https://github.com/danjdewhurst/story-skills/issues/798), [#799](https://github.com/danjdewhurst/story-skills/issues/799), [#802](https://github.com/danjdewhurst/story-skills/issues/802), [#803](https://github.com/danjdewhurst/story-skills/issues/803), [#804](https://github.com/danjdewhurst/story-skills/issues/804), [#805](https://github.com/danjdewhurst/story-skills/issues/805))
  - `publishing` sends clearance questions for quoted matter to `editorial-review`, and quotes its readiness rows as the metadata sheet prints them.
  - `submission` puts the CLI output apart from what the CLI does not report, says an undecided thread stays open, names `series-pitch` as a package file, and sets `chapter-heading` in the `story.md` `labels:` list.
  - `series-continuity` gives the companion `init` form, and says what `init` does not inherit from an unlinked book.
  - `adaptation` drops the `translation-notes` planning type, which had no template.
  - Motif rows live only in `continuity/motifs.md`, which no CLI check reads for status. A motif row in an arc's `## Foreshadowing` table is no longer advised.
- The README and `SECURITY.md` now match the story-checks template, the release script, and the Windows archives. ([#678](https://github.com/danjdewhurst/story-skills/issues/678), [#679](https://github.com/danjdewhurst/story-skills/issues/679), [#680](https://github.com/danjdewhurst/story-skills/issues/680))
  - The README, the `story-checks.yml` template comment, and `docs/automation.md` say the checks run on every push to `main` and every pull request, not on every push.
  - The README says the release script sets the version at each release, not on every change.
  - The `SECURITY.md` verification example uses `<archive>`, and names the `.zip` that Windows downloads use.
- The CLI reference and the writing guide give the full exit codes of `story prose`, `pacing`, `clues`, and `voices`.
  - Exit `2` is a usage error, and exit `3` is a folder that is not a usable story project or a `story.md` with an invalid `severity` or `cli-defaults` entry.
  - A file that fails to read or parse still exits `1`, as before.
- The CLI reference, the core concepts page, and the writing guide name both causes of exit `1` for `story prose`, `pacing`, `clues`, and `voices`, in the same words. ([#842](https://github.com/danjdewhurst/story-skills/issues/842))
  - A file the command reads that fails to read or parse exits `1`, and so does a `severity` entry in `story.md` that promotes one of its warnings to an error.
  - A `samples` entry in `style-sheet.md` that cannot be read only warns, so it does not exit `1`.
  - With `prose -` or `voices -`, a broken chapter or scene file does not exit `1`, since the passage stands in for those files.
- `story timeline` names story calendar dates in its empty-state line, for a book with a valid `calendar`. ([#703](https://github.com/danjdewhurst/story-skills/issues/703))
  - A book with a valid `calendar` reads `add date (YYYY-MM-DD, or a story calendar date) and time`. Other books keep `add date (YYYY-MM-DD) and time`.
  - `story timeline --json` gains a `hasCalendar` field.
- A saved query that filters on a name every object inherits, such as `where: [constructor]`, matches only the files that set that key. ([#734](https://github.com/danjdewhurst/story-skills/issues/734))
  - Before, `constructor` matched every chapter, and `!constructor` matched none.
  - Such a key now reads as unset, as the `query-unknown-key` warning already says.
- Word counts and word lists treat NFD and NFC text alike, so a letter written with a combining mark is one word. ([#709](https://github.com/danjdewhurst/story-skills/issues/709))
  - A combining mark after a Chinese, Japanese, or kana character stays with that character in its word.
  - Word counts of NFC text do not change. NFD text now counts as its NFC form does, so some Myanmar NFD text counts differently: `ဦမာ` written as U+1025 U+102E U+1019 U+102C is one word, not two.
- A sentence that starts with an emoji is split from the sentence before it, so `Yay! 😀 Next one here.` gives two sentences. ([#710](https://github.com/danjdewhurst/story-skills/issues/710))
  - A flag, such as a Scottish flag, and symbols such as ★, °, and © before a capital start the next sentence too.
  - An emoji before a lower-case word still runs on, as before.
- A share above zero no longer prints as `0%`, so `story progress`, `story report`, and `story compare` print `1%` for 0.3%. ([#736](https://github.com/danjdewhurst/story-skills/issues/736))
- The metadata sheet's description length counts characters, not UTF-16 units, so an emoji counts once. ([#737](https://github.com/danjdewhurst/story-skills/issues/737))
  - A description of 2,001 emoji now reports 2001 characters, not 4002, against the 4000 limit.
  - A retailer may count differently, so check its own rule.
- Prose checks no longer fail under Node with `Maximum call stack size exceeded` on a chapter of about 200,000 sentences. ([#708](https://github.com/danjdewhurst/story-skills/issues/708))
- The draft-next-chapter workflow accepts a drafted story file whose name has non-ASCII letters, a double quote, or a tab, such as `characters/José.md`.
  - Before, the publish job refused the whole draft, because git quotes such a name in its log and the check then found no `.md` ending.
- A line that starts with three backticks and closes them on the same line is prose, not a code fence, so its words count. ([#704](https://github.com/danjdewhurst/story-skills/issues/704))
  - Before, the line started a fence, so its words left the counts and the next line of backticks closed it.
- An abbreviation in emphasis or in a link no longer ends a sentence, as in `*Mr. Darcy*` or `[Dr. Hale](hale.md)`. ([#705](https://github.com/danjdewhurst/story-skills/issues/705))
  - Sentence counts and the checks that use them now read `She reread *Mr. Darcy* twice.` as one sentence.
- A backslash-escaped backtick no longer opens a code span, so an HTML comment after it is removed from builds and counts. ([#706](https://github.com/danjdewhurst/story-skills/issues/706))
  - The rest of an escaped run still opens a span, as CommonMark reads it.
- `story similarity` compares the text of a link, not its target, and counts a bare URL as one word, as `story wordcount` does. ([#707](https://github.com/danjdewhurst/story-skills/issues/707))
  - Before, the parts of a link target and of a URL were compared as separate words.
  - A backslash escape such as `snake\_case` is one word, as in `story wordcount`.
- A notes line that opens with three backticks and closes them on the same line is prose in the codex, not a code fence.
  - Before, the line opened a fence that ran on through the notes.

## [0.23.0] - 2026-10-07

### Added

- `story doctor` adds one `[P3] Update local CLI version` action when copied workflows pin a `STORY_VERSION` newer than the CLI you run. ([#536](https://github.com/danjdewhurst/story-skills/issues/536))
  - This matters since CI then reports findings your local checks miss.
  - It names the update command for how the CLI was installed (npm, Bun, Homebrew, a downloaded binary, the skills' bundled copy, or a clone) when it can tell.
  - Pins now compare in semver order, so `1.0.0-rc.1` is older than `1.0.0`, and a pin that is not one exact release, such as `latest`, gets no version note.
- `story validate` now warns about a `[TODO` marker in a matter page's text or title, or inside a `story.md` field the generated copyright page prints (`matter-todo-markers`). ([#557](https://github.com/danjdewhurst/story-skills/issues/557))
  - One such marker is the `[TODO: author to supply]` the publishing skill leaves on the copyright page's ISBN line.
  - `export` and every build that prints the page repeat the warning and still build, and the metadata sheet's readiness checklist names each page.
  - Promote the code to `level: error` in `story.md` to make a release build fail.
  - A `[TODO` inside a link destination, a URL, or an HTML tag no longer counts as a chapter `todo-markers` marker either, since no reader sees it.
- The plain DOCX build now credits the book's authors and editor under its title, as the HTML and print title pages do. (#518)
  - The `author` or `authors` names come first, then `Edited by` and the `editor` names, in the book's language.
  - Each line uses a new centred `Credit` paragraph style, and a book with neither field gets no credit line.
- The narration script now credits a collection's or anthology's editor and the writer of each story. (#520)
  - A chapter with its own `author` gets a spoken `Written by Ines Calder.` after its heading.
  - The opening credits add `Edited by …` for `editor`, then `With contributions by …` for the story authors that the book's authors and editors leave out.
  - A book whose stories all name its own authors gets no story credits.
  - The new `narration-byline`, `narration-edited-by`, and `narration-contributors` labels are translated in every language pack that has labels.
- Chapters take an optional `beat` field, the beat-sheet beat they carry, set by hand or with `story add chapter --beat`. (#531)
  - `story grid` shows a `(beat)` row above the hook and outcome rows once any chapter has one, and `story context` and a spoiler codex show it too.
  - Any text is accepted, such as `Midpoint`, `All Is Lost`, or your own label; `story validate` warns `beat-too-long` above 60 characters.
- Serials can release monthly with `release-every: 1 month`, and `release-warn-days` sets how many days ahead `release-undrafted` warns. (#522)
  - A monthly episode goes out on `release-start`'s day of the month, or on the month's last day when the month is shorter, so a serial that starts on the 31st releases on 28 or 29 February.
  - `release-every` takes from `1 month` to `999999 months`. `release-warn-days` defaults to 3, and `0` warns only from the release day.
  - `--json` adds `data.release.unit` (`day` or `month`) and `data.release.warnDays`.
- `story export`, `build`, `init`, and `import` now take `--json`, so every command can report a JSON result. (#521)
  - The result lists the files they wrote, or with `--dry-run` would write, and gives their warnings as diagnostics.
  - A build adds its output path and, with `--pdf`, the PDF engine; `import` adds the project, chapters, and entity candidates.
  - A failure is the JSON error result, which lists any files a failed `init` or `import` had already written.
- `story list --query <name>` runs a filter set saved under `queries` in `story.md`. (#532)
  - Each entry has a kebab-case `name`, a `kind`, and `where: [status=draft, pov=ilse]` in the `--where` syntax, and any `--where` flags add to its filters.
  - `story validate` reports a repeated name (`duplicate-query`) and an unknown kind or an unreadable filter (`invalid-query`), and warns about a key no file of the kind sets (`query-unknown-key`).
  - `rename`, `move`, and `merge` update the query filters that name an id, and `remove` lists the ones that name the removed id (`stale-query`).
- genre-craft has a comedy pack, `references/comedy.md`, that ends with a revision audit. (#534)
  - It covers escalation, reversals, comic set-ups and payoffs (call-backs, the rule of three, running gags), character-driven humour, tone management, and the romantic comedy, farce, satire, and cosy sub-genres.
  - Sentence-level comic timing goes to the line-editing skill.
  - The skill now triggers on "comedy", "humour", "humor", "romcom", "farce", "satire", and "running gag".
- `story import` now keeps a Story Skills chapter's `author`, and `--bylines` sets each other chapter's `author` from its by-line or its file's frontmatter. (#519)
  - A by-line such as `By Ben Other`, or `*by Ada Writer and Ben Other*` as `story export` writes it, is taken out of the prose, and several names become a list.
  - A line that is not clearly a by-line stays in the prose, and without the flag, prose that opens with "By" is left alone.
- A custom `calendar` can set the length of the day with an optional `hours-per-day` entry, from 1 to 100 hours, 24 when unset. (#533)
  - Scene and chapter times run to the last minute of that day, and the clock, `travel-hours`, and route checks count that many hours per day.
  - Named times such as `night` cover the same share of a longer or shorter day, and a screenplay heading reads `HH:MM` as `DAY` over the middle half of it.
  - `story validate` and the schema check the value, and `story add --time` and `story continuity` check times against it; while it cannot be read, `HH:MM` times are not reported as malformed.
- `story import --force` now saves the project as snapshot `before-import-<n>` before it deletes the old chapters, and prints the command that restores them. (#600)
  - `--dry-run` names the snapshot and lists its files, and `--json` gives it as `data.snapshot`.
  - A chapter entry the snapshot cannot keep, such as `chapter-03.MD` or a symlink, is refused before anything changes.
  - An import whose snapshot cannot be saved stops before it deletes any chapter, and a failure after it names the snapshot and its restore command.
- `story build --format docx --shunn` now prints Shunn's running head of surname, short title, and page number on every page after the title page. (#525)
  - The page number is a Word page field, so it stays right after edits.
  - The surname is the first author's last name (the first word in a Chinese, Japanese, Korean, or Hungarian book), and the short title is the title before any subtitle; the build cuts them to fit one line.
  - The new `story.md` fields `surname` and `short-title` set them instead, and are used whole.
- `story build --anonymous` leaves every name out of a Shunn manuscript, for a market that reads blind. (#525)
  - It works with `--format shunn`, its `--pdf`, and `--format docx --shunn`, and drops the byline, editor credit, contact lines, story bylines, and the running head's surname.
  - It cannot be a `cli-defaults` entry.
- `split`, `merge`, `move`, `rename`, and `remove` can now be put back after they stop part way, from a kill, a power loss, or an error such as a full disk. (#604)
  - Each keeps an undo log, `.story-undo.tmp`, while it runs, and `story validate` reports one left behind (`interrupted-change`).
  - `story doctor --fix`, or the same command run again with the same arguments, puts the files back first, so rerunning the stopped command finishes it.
  - Every other write command, `init --force` and `import --force` included, is refused until then, and a file edited since is never overwritten.

### Changed

- `snapshot.json` and `story snapshot --list` now count the files that did not parse when the snapshot was taken, as `unparsed`. (#600)
  - The safety snapshots of `--restore` and `import --force` keep such a file but leave it out of the chapter and word counts.
- The `revision-continuity`, `series-continuity`, and `genre-craft-mystery` eval fixtures now check what each skill adds, not only canon phrases. (#560)
  - They check the revision pass started and the chapter marked revised, `fact` ids carried into book two without `learned-in`, and each clue's `story add clue` line.
  - A fixture can set `baseline_margin`, and `evals/compare-outputs.js` then fails it unless the skill's draft passes that many more checks than a no-skill draft; `--no-judge` runs only that check.
  - `checks.json` can scope checks to a reply's chapter text or chapter frontmatter and require patterns in order (`chapter_text`, `chapter_frontmatter`, `required_in_order`).
- The eval runners now call `claude -p` with `--safe-mode`, so your own `CLAUDE.md` files, skills, and MCP servers no longer reach the drafts or the judge. (#540)
  - A first model run of the fixtures added in #446, #417, and #493 recalibrated the checks that failed good drafts; the results are in `evals/README.md`.
  - Briefs now state their length caps, inline commands are exempt from the well-formedness checks, and the judge no longer lists commands or files to update as invented canon.
- `story split` and `story merge` now work in a branching book when no choice would change where it leads. (#535)
  - They run when the chapters they split or join have no `choices` and no choice leads to the chapter a merge folds away; anything else is refused, naming the choices in the way.
  - The renumbering points every choice at its chapter's new number, and a split gives the first half a `Continue` choice that leads to the rest.
  - The output and `--dry-run` list each choice they add or point elsewhere.
- Codex, byline, credit, and review-copy labels changed in several languages after a review of every language pack. (#539)
  - Arabic and Hebrew codex labels about a character are nouns, so they no longer read as male, and Arabic asks the reader in the passive.
  - Russian, Ukrainian, and Hindi credits name the work, so they fit any number of editors, writers, or narrators.
  - A Hindi byline is the name alone, as in Japanese and Russian, so `story import --bylines` reads none in Hindi.
  - The Russian POV column reads `Фокальный персонаж`, and Arabic names the codex `مرجع القصة`.
  - A codex death column shows the chapter alone in Arabic, Hebrew, Persian, Hindi, Japanese, and Korean, and the note under an empty list agrees with every list in Spanish, Portuguese, French, and Italian.
- A boolean flag now takes a value only as `--flag=value`, and a boolean word right after a bare flag is refused with exit 2. ([#549](https://github.com/danjdewhurst/story-skills/issues/549))
  - Values go as `--heading=false`, `--baseline=false`, or `--json=false`. The refused words are `true`, `no`, `0`, and the rest, in any case.
  - So `story add chapter --dry-run No Way Back`, which used to write a chapter titled "Way Back", now writes nothing; put the flag after the title, or the title after `--`.
- `story split` refuses, with exit code 4, when it would give a chapter a `chapter-NN` that a file already names. ([#578](https://github.com/danjdewhurst/story-skills/issues/578))
  - One such reference is a payoff scheduled for a chapter not written yet.
  - Before, the chapter it renumbered, or its new chapter, took those references over with a warning or silently, and a later `story merge` carried them back with it.
  - An abandoned thread naming the new chapter's id still only warns.
  - Point those references at the chapter they mean, then run the split again.
- `story add` refuses an option the kind does not read, with exit code 2, where it used to ignore it. ([#576](https://github.com/danjdewhurst/story-skills/issues/576))
  - The error reads `--number does not apply to story add scene`, and `story help add` lists each kind's options.
  - Only the plural list flags (`--characters`, `--aliases`, `--themes`, and the like) split on commas, so `--alias "Rite of Ash, the"` is one alias.
  - A comma in a singular id flag such as `--character` or `--used-in` is now an error.
- CI's `test` job runs the suite once, through `test:coverage`, instead of twice, and every CI job now has a timeout. ([#575](https://github.com/danjdewhurst/story-skills/issues/575))
  - So a hung step fails in minutes instead of holding a runner for six hours.
  - A test fails if a job in this repository's workflows or the workflow templates has none.
- Each `CHANGELOG.md` entry now leads with one short sentence of what changed for users, with the detail in indented sub-bullets. ([#605](https://github.com/danjdewhurst/story-skills/issues/605))
  - Every released entry is rewritten this way, with no fact dropped.
  - `check:metadata` fails when an entry's lead, the text before its first sub-bullet or blank line, is over 200 characters, not counting link targets.
- Each skill request now has one owning skill, and skill descriptions route overlapping requests with NOT clauses. (#554)
  - "Choose your own adventure", "interactive fiction", "Ink", and "Twine" load interactive-fiction, and "reverse outline" and "cut a subplot" load revision-continuity.
  - worldbuilding owns glossary terms and now covers `story add term`.
  - voice-style records and checks character voices, and line-editing rewrites dialogue to make them distinct.
  - Only feedback-triage explains the GitHub review-copy setup; editorial-review points there and keeps its public-Pages warning.
- A series pitch now loads series-continuity, which sends a query, pitch, or synopsis for a single book to submission. (#538)
- Skills move CLI detail out of `SKILL.md` into references: story-init's manual setup, story-maintenance's command list and import notes, and the voices, names, and series rules. (#555, #528)
  - story-init now drafts the working `premise` and `counter-premise` after `story init`, which writes neither field.
  - submission's `blurb.md` is the only draft of the retailer description; publishing checks it instead of drafting its own.
- `story export` and the builds that print matter now leave out pages whose `permission` is pending or unclear, so the review copy no longer publishes them. (#558)
  - A page whose `permission` is `pending`, misspelt, or not `not-needed`, `granted`, or `public-domain` is left out with a `permission-pending-left-out` warning.
  - `--include-pending` keeps it for a proof you read alone; `cli-defaults` cannot set it.
  - The review-copy template also warns about such pages in the job log, whatever `STORY_VERSION` it installs.
- The Shunn PDF's running head now has the surname and short title, as the DOCX has, in place of the full author line and title. (#525)
  - The build cuts them to fit one line, and the head sits at the top left in a right-to-left book.

### Fixed

- A write now flushes its folder after it renames, deletes, or makes a file there, so a power loss cannot keep a command's later changes and lose earlier ones. (#604)
  - Windows, which cannot open a folder, skips the folder flush.
- `story doctor` no longer lets an empty `STORY_PACKAGE`, or one set in another job or step, hide a workflow's `STORY_VERSION` note. ([#536](https://github.com/danjdewhurst/story-skills/issues/536))
  - Only a non-empty `STORY_PACKAGE` counts, and only for the workflow, job, or step whose `env` sets it.
- `cli-defaults` in `story.md` can no longer name `split` or `merge`, so a default `at` cannot make `story split chapter-01` split without `--at`. ([#566](https://github.com/danjdewhurst/story-skills/issues/566))
  - `story validate` reports such an entry, and other commands refuse to run until it is gone, as for `add`, `rename`, `move`, `remove`, and `knowledge`.
- `story check` refuses to run with exit code 3 while `cli-defaults` or `severity` in `story.md` is invalid, as `links` and `continuity` do. ([#566](https://github.com/danjdewhurst/story-skills/issues/566))
  - Before, it ran without the project's severity overrides and exited 1.
- An error ends with `(story.md cli-defaults set ...)` only when it is about a flag a default filled in, such as an `--out` file it cannot write. ([#566](https://github.com/danjdewhurst/story-skills/issues/566))
  - Before, any error that held a default's value blamed it, so `story progress --date 2024-13-02` blamed a default `weeks: 2`.
- Every `cli-defaults` flag of a linked group now applies. ([#566](https://github.com/danjdewhurst/story-skills/issues/566))
  - `build` defaults of `format: html` and `stamp: draft-2` give a stamped review copy, where only the first was used.
  - A flag of the group on the command line still drops them all.
- `schemas/story.schema.json` now refuses a date that is not a real day, such as `2024-13-45` or `2023-02-29`, as `story validate` does. ([#530](https://github.com/danjdewhurst/story-skills/issues/530))
  - This covers `deadline`, `publication-date`, `release-start`, chapter `release-date`, progress sessions, and a chapter or scene `date` shaped `YYYY-MM-DD` in a book without a story `calendar`.
  - The leap-year-aware pattern is generated from validate's own date check.
- The schema now refuses `writing-mode: vertical` with a language set horizontally, and `chapter-numerals: native` with a language that prints 0-9, as `story validate` does. ([#529](https://github.com/danjdewhurst/story-skills/issues/529))
  - A language set horizontally is one such as `language: en`.
  - The language tags it allows for each are generated from the language, script, and numeral tables validate reads.
- The schema and the CLI now agree on `continuity/state.md` entries, research `used-in`, and route `mode`. ([#565](https://github.com/danjdewhurst/story-skills/issues/565))
  - The schema requires the `character`, `artifact`, and `knows` that `story continuity` already required, and takes any non-empty text in `used-in`, which `story links` still checks.
  - `story validate` now asks for quotes around a route `mode` written as a number or `true`, which the codex dropped, and reports a progress session whose `date` is blank or a list, which `story progress` left out or read wrongly.
- An `and` label that repeats `{a}`, such as `{a}{a} and {b}`, no longer multiplies the names it joins. (#518)
  - With a long author list, such a label made the build fail with `Invalid string length`.
  - Builds now fill only the first `{a}` and the first `{b}` and leave out any repeat.
- The narration script no longer reads a doubled full stop after a name or title that ends in one, or starts a heading at a line break in one. (#520)
  - A credit for Martin Luther King Jr. now reads `Written by Martin Luther King Jr.`, not `Jr..`.
  - A line break in a title or name reads as a space.
- An empty `--path`, positional project path, `--dir`, `--follows`, `--precedes`, or `--against` is a usage error instead of the current directory. ([#576](https://github.com/danjdewhurst/story-skills/issues/576))
  - So `story reindex --path "$UNSET"` or `story import ms.md --dir "$UNSET" --force` changes nothing, as `--out ""` already did.
- `story prose` now counts each style-sheet sample file once in its baseline, however often `samples` names it. ([#523](https://github.com/danjdewhurst/story-skills/issues/523))
  - Before, `chapters/chapter-01.md` and `./chapters/chapter-01.md`, or a file listed both on its own and inside a listed folder, were added to the profile twice.
  - `validate` and `prose` warn `style-sample-duplicate` for an entry that names the same file or folder as an earlier one.
- A right-to-left book's print contents now show their page numbers when rendered with WeasyPrint. ([#591](https://github.com/danjdewhurst/story-skills/issues/591))
  - The numbers still sit at the left margin, but are now placed there without the float that WeasyPrint dropped; left-to-right and vertical books are unchanged.
  - The publishing skill and the docs now also say that Chrome's print to PDF leaves the contents page without page numbers in every book.
- EPUB and DOCX builds are now byte-identical whether `story` runs under Bun, Node, or the bundled fallback. ([#589](https://github.com/danjdewhurst/story-skills/issues/589))
  - Before, the HTML builds matched but the ZIP entries were compressed by each runtime's own zlib, which gave different bytes.
  - The CLI now compresses them with its own deflate encoder, and the files stay about the same size.
- The CLI no longer writes frontmatter it cannot read back, and a rewrite keeps inline comments and flow lists. ([#550](https://github.com/danjdewhurst/story-skills/issues/550))
  - Values holding U+2028, U+2029, DEL, or a C1 control are written as `\u` escapes and numbers in plain decimal rather than `1e+21`.
  - `init`, `add`, and `rename` refuse a title or name with a line break, U+2028, or U+2029.
  - `True`, `TRUE`, `False`, and `FALSE` now read as booleans, as in YAML 1.2, so quote a text field written that way (`title: "True"`).
  - A carriage return with no line feed after it is reported as `Unsupported line break`.
- The repository's check scripts now reject inputs they used to pass. ([#570](https://github.com/danjdewhurst/story-skills/issues/570))
  - `check:metadata` checks every Bun pin in every workflow, not only the first `bun-version` in `ci.yml`.
  - `check:links` fails a link that leaves the repository and now also covers `CHANGELOG.md`, `AGENTS.md`, `SECURITY.md`, every `.md` file under `.github/`, and `evals/README.md`.
  - `test:coverage` drops its branch gate, which never ran because Bun's lcov report has no branch records.
- `story rename` no longer claims to finish an interrupted rename for an id that never existed. ([#579](https://github.com/danjdewhurst/story-skills/issues/579))
  - `story rename character no-such-person "Sera Voss"` now fails with `character no-such-person does not exist`, as does a rerun of a rename that already finished.
  - A rename now writes a marker (`.story-rename.tmp`) before its first change and deletes it after its reindex, and a rerun resumes only when that marker names the same rename.
- `story validate` now warns when a hand-made character shares its id with a faction or an artifact (`shared-id`). ([#579](https://github.com/danjdewhurst/story-skills/issues/579))
  - `rename` and `remove` now list the `mentions`, `owner`, and `controlled-by` references they leave alone because those could mean either entity (`ambiguous-references`).
  - Before, those references silently came to name the other entity.
- A write that finds something already at its temporary file's name now says so in plain words instead of ending in `EEXIST`. ([#602](https://github.com/danjdewhurst/story-skills/issues/602))
  - The message reads `Cannot write to chapters/chapter-01.md: something is already at the name of its temporary file (.chapter-01.md.story-<random>.tmp, in the same folder), so it was left as it is. Run the command again`.
  - `story validate` now also reports a symlink, folder, or other entry that is not a regular file at a temporary file's name (`interrupted-write`), without following a symlink, and says to delete a symlink itself rather than what it points to.
  - Before, it reported only regular files there.
- `scripts/issue-worktree.sh` no longer hands back a worktree on a different branch from the one asked for, or puts worktrees inside the shared checkout. ([#572](https://github.com/danjdewhurst/story-skills/issues/572))
  - It is the contributor helper that gives each automated agent run its own worktree.
  - A rerun that asks for another branch now fails.
  - Worktrees go beside the checkout's `projects` folder in any letter case, or under `ISSUE_WORKTREE_ROOT`, which a checkout under no `projects` folder must set.
- A cloned project or a pull request can no longer hang `story` in CI with a file linked to `/dev/zero` or made a FIFO. ([#548](https://github.com/danjdewhurst/story-skills/issues/548))
  - `story.md` (read for `cli-defaults`), `.story.lock`, the workflows `story doctor` checks, and a codex folder's `index.html` are now read like every other project file.
  - Every read also checks the opened file, so a file swapped in while a command runs is refused.
  - A write checks its folder again just before it lands, so a folder swapped for a symlink mid-write cannot carry the file outside the project.
- revision-continuity's draft snapshot and editorial-review's editor round now commit only the book's folder, as feedback-triage does. ([#598](https://github.com/danjdewhurst/story-skills/issues/598))
  - They run `git add -A -- .` and `git commit -m "…" -- .`.
  - Before, their `git add -A` also staged files from elsewhere in a larger repository.
  - All three skills now show `git status` for the folder first and ask before a private file it lists, such as a `.env`, goes into the commit.
- `--out`, `init`, and `import` now refuse every name a disk reads as `.git`, and `--out` every name a disk reads as project source, on every system. ([#603](https://github.com/danjdewhurst/story-skills/issues/603))
  - That is a name with an NTFS stream after a colon (`.git::$INDEX_ALLOCATION`, `story.md::$DATA`), trailing dots or spaces (`GIT~1.`, `story.md.`), an NTFS short name (`CHAPTE~1`, `STYLE-~1.MD`), or zero-width and other characters HFS+ ignores.
  - Linux reaches these disks too, through WSL's `/mnt/c` or a USB stick.
  - The path as typed is checked before anything resolves it.
- A serial's release schedule now ends at the last chapter once `story.md` has `status: complete`. ([#583](https://github.com/danjdewhurst/story-skills/issues/583))
  - So `story progress` and `story next` no longer project episodes past it or warn `release-undrafted` that they have no chapter.
  - Chapters still to come keep their dates.
  - When every chapter has a release date, the line marks the final one `(…, the last episode)` and, after it, reads `Next release: none, the story is complete; episode <n> (<chapter>) on <date> was the last`.
  - `--json` adds `data.release.complete` and `data.release.last`.
- A book that dates only some chapters now reads in one story order everywhere, the same in Bun and Node. ([#545](https://github.com/danjdewhurst/story-skills/issues/545))
  - Where date and chapter-number comparisons went in a circle, `story continuity`, `story knowledge --at`, `story move chapter`, `story series`, and `story diagram` could disagree with each other or differ by runtime.
  - Now an undated chapter takes the latest date among the chapters read before it, so a flashback also comes before the undated chapters read since then.
  - Books whose dates never went in a circle read as before.
- `story snapshot --restore` no longer deletes a file whose name differs from the snapshot's only in letter case on a file system that ignores case. ([#581](https://github.com/danjdewhurst/story-skills/issues/581))
  - macOS and Windows use such a file system by default.
  - Before, `notes.md` (for the snapshot's `Notes.md`) and every file in a `Chapters/` folder were deleted, even right after the restore wrote them.
  - Now they get the snapshot's text under the project's spelling, found by asking each folder whether a name reaches the same file.
- `story snapshot --restore` now removes the folders its deletes leave empty. ([#524](https://github.com/danjdewhurst/story-skills/issues/524))
  - It lists each as `rmdir` in its output, `--dry-run`, and `--json` (`data.removedFolders`).
  - A folder that was already empty, one that still holds anything, and the folders `init` makes are kept.
  - One that cannot be removed is a `folder-not-removed` warning rather than a failed restore.
- A second death after a revival now counts without a progression back to `alive` and gets the right advice. ([#584](https://github.com/danjdewhurst/story-skills/issues/584))
  - Such a death is recorded as a status progression to `deceased` after `revived-in`.
  - `story validate` no longer asks to set `died-in` to it (`deceased-without-died-in`), which would erase the first death.
  - `story continuity` accepts `status: deceased` (`revival-status-mismatch`) once that chapter is drafted.
  - In a branching book these checks and the `story series` and `story diagram` lifelines read the choices' reading order instead of chapter numbers.
- `story rename --prose` no longer rewrites link targets, HTML tags, URLs, or initials, and lists the matches it cannot safely rewrite for you to check. ([#546](https://github.com/danjdewhurst/story-skills/issues/546))
  - Link and image destinations, reference definitions, autolinks, HTML tags, and bare URLs and email addresses keep the old name.
  - An initial such as the `J` of `J. R. Dunn` is no longer looked for, here or in `story mentions` and `story continuity`.
  - Possible ordinary words (`May` of May Dunn, or `Rose` opening a sentence in a chapter that says "a rose") and the text of a reference link whose label is defined (`[Ines]`) are left as written and listed after the summary, with `--dry-run` too, and in `data.prose.review` with `--json`.
- `story mentions` and `rename --prose` print a control character in an excerpt as U+FFFD, so an escape sequence in a chapter no longer reaches the terminal. ([#546](https://github.com/danjdewhurst/story-skills/issues/546))
- `story mentions` and `rename --prose` find a name at the right place in text where a CJK compatibility ideograph changes length when composed to NFC. ([#588](https://github.com/danjdewhurst/story-skills/issues/588))
  - Before, such a name could get the wrong column and excerpt, and `rename --prose` skipped it as an alias.
- `story prose` analyses a line of prose that opens with `#`, such as `#1 on the list was Mara`; only a heading (one to six `#` and a space) is dropped. ([#588](https://github.com/danjdewhurst/story-skills/issues/588))
- `story links` and `story check` accept an abandoned promise or clue whose `planted` or `payoff` chapter, or an abandoned question whose `introduced` chapter, was never written. ([#582](https://github.com/danjdewhurst/story-skills/issues/582))
  - `story continuity` already accepted them.
  - A question's `resolved` chapter must still exist.
  - `story add` follows the same rules, and now also refuses a dropped thread's unwritten `--planted` chapter and a chapter id that is neither written nor `chapter-NN`, which `story links` rejects.
  - `story add chapter` and `story split` warn (`adopted-references`) when an abandoned thread already names the new chapter.
- The story id is never empty. ([#577](https://github.com/danjdewhurst/story-skills/issues/577))
  - When neither the `story.md` title nor the project folder name has ASCII letters or digits, it is `story-` and a hash of the title (or of the folder name), and `validate` and `build` warn with `substitute-story-id`.
  - Before, builds wrote `dist/.epub` with an empty EPUB identifier, and every such book shared one Twine IFID.
- `--out` no longer replaces the `cover` or `build-style` `css` file that `story.md` names. ([#577](https://github.com/danjdewhurst/story-skills/issues/577))
  - A cover whose first bytes are not the image its extension names fails `validate` and the EPUB build.
  - A `cover` or `css` path with a NUL, another control character, or a bidirectional control is now an error that names the field, with exit code 3, and so is an unreadable cover.
- Export and builds refuse a matter page with text and a blank `title`, which gave an invalid EPUB. ([#577](https://github.com/danjdewhurst/story-skills/issues/577))
- A markdown build of a book whose story id is `manuscript` now writes `dist/manuscript.book.md`, so it no longer replaces the `dist/manuscript.md` that `story export` writes. ([#526](https://github.com/danjdewhurst/story-skills/issues/526))
- Write commands no longer lose a file saved while they run. ([#547](https://github.com/danjdewhurst/story-skills/issues/547))
  - `move`, `rename`, `merge`, `remove`, and `snapshot --restore` keep a file changed after they read it instead of deleting or replacing it.
  - Every rewrite, the registries and `story.md` included, checks for changes on disk.
  - `progress --log`, `passes --init`, `--start`, and `--done`, and `init --force` now hold the project lock.
  - On Linux a lock records its process's boot, pid namespace, and start time, so a lock an earlier run left with the same process number (as in a container) is taken over rather than waited on, while one from another container sharing the host name goes by age.
- `story merge` no longer makes a numbered chapter unnumbered when the chapter merged into it has `numbered: false`. ([#578](https://github.com/danjdewhurst/story-skills/issues/578))
  - It also no longer drops the second chapter's text above its heading or comments after its notes.
  - The merged chapter keeps the first chapter's `numbered`, with a `merge-conflicts` warning when the two differ.
- `story move chapter`, `split`, and `merge` renumber only a chapter's heading, the first `# Chapter N` heading of its body. ([#578](https://github.com/danjdewhurst/story-skills/issues/578))
  - So a `# Chapter 1` comment line in the frontmatter or a heading later in the text keeps its number.
- The `adopted-references` warning names `split` or `merge` when one of them moves a scene onto an id that a file already names, instead of saying "this move". ([#537](https://github.com/danjdewhurst/story-skills/issues/537))
- When the project lock cannot be created, a command that needs to write now refuses with exit code 4 before changing anything instead of running unlocked. ([#601](https://github.com/danjdewhurst/story-skills/issues/601))
  - One such case is a project folder you cannot write to.
  - A command with nothing to change still succeeds.
  - `init --force` and `import --force` into an existing folder without `story.md` take the lock too.
- `bun run release` no longer leaves a half-made release behind when a step fails. ([#571](https://github.com/danjdewhurst/story-skills/issues/571))
  - A failure before anything reaches origin, a refused push included, undoes only the release's own commit, tag, and file changes.
  - A failed `gh release create` after the tag push prints how to finish the release.
  - `--dry-run` now also refuses a changelog that already has a section for the new version.
- When `story` is not installed, skills now run the bundled `story-maintenance/scripts/story.js` with Node instead of `bun run story --`. ([#552](https://github.com/danjdewhurst/story-skills/issues/552))
  - They run it by absolute path from the story project folder.
  - Bun runs a package script from the checkout's root, so `.` named the Story Skills checkout: `validate` failed with `is not a story project`, and `init` would have created the book inside the checkout.
  - A checkout's `bin/story.js` is used only when the user names it or the agent is working in it, and never with Bun, which would load the story folder's `bunfig.toml` and `.env`.
- `bun run check:package` and `bun run release` now run on Windows. ([#573](https://github.com/danjdewhurst/story-skills/issues/573))
  - There npm and the installed `story` bin are `.cmd` shims, which Node refuses to start without a shell (`EINVAL`), so the scripts now run them as node and the shim's script.
  - CI runs `check:package` on Windows and macOS too.
- `story reindex`, and the commands that run it (`add`, `rename`, `move`, `doctor --fix`), no longer silently drop notes you write in a registry. ([#580](https://github.com/danjdewhurst/story-skills/issues/580))
  - Text under the `# ` title, before or after a generated table, under the chapter total, and in `### ` subsections now stays where you wrote it.
  - Only the registry tables are rebuilt, including one split by a git conflict.
  - A `## ` heading inside an HTML comment no longer splits a section in two.
- The eval runner (`evals/run-skill.js`) now gives the model the reference files a skill's `SKILL.md` names, other skills' files included. ([#559](https://github.com/danjdewhurst/story-skills/issues/559))
  - It asks the eight fixtures whose brief wants a file or frontmatter for exactly that instead of prose.
  - Files that only a reference names load breadth-first up to 48,000 characters.
  - A failed draft or judge call now stays in the summary and its pass count.
  - A judge reply with two different arrays fails the fixture, while a bracket in its prose such as `[name needed]` no longer does.
- A scene break on a line of its own now ends the paragraph above it even with no blank line between them. ([#551](https://github.com/danjdewhurst/story-skills/issues/551))
  - This holds in every build and in `story split`, `merge`, and `compare`.
  - Before, `He left.`, `* * *`, and `She came.` on three lines built as one paragraph, so the review-copy labels after such a break change, and a reader's note on an older review copy can point at a different paragraph.
  - A `---` right under a line of text is a heading underline in markdown viewers, so `story validate` warns about it with `ambiguous-scene-break`.
- The lines of a Chinese or Japanese paragraph wrapped in the source now join with no space in the EPUB, DOCX, Shunn, HTML review, print, and ink builds. ([#599](https://github.com/danjdewhurst/story-skills/issues/599))
  - A line break between two Chinese or Japanese characters, or between one and a curly quote, dash, ellipsis, or middle dot, is dropped.
  - Any other, such as one beside an emphasis or code marker or a heading, is still a space.
- Long runs of punctuation, spaces, or code spans, or very many lines, no longer make `story prose`, `story check`, `story reindex`, or a build take seconds or minutes. ([#587](https://github.com/danjdewhurst/story-skills/issues/587))
  - Before, 400 KB of `![` in one paragraph took over 100 seconds to build with `--note-url`.
  - Each scan now reads a run once, and output for ordinary text is unchanged.
  - A link with over 1000 characters of text or destination now prints as its text in builds and word counts, as a shorter one does.
- Word counts no longer split Hebrew and Armenian words at their in-word marks or `snake_case` at its underscore, and no longer count markup syntax as words. ([#585](https://github.com/danjdewhurst/story-skills/issues/585))
  - The in-word marks are those in `צה״ל` and `Ո՞վ`.
  - The markup syntax is HTML tag names and attributes, entity names (an entity counts as its character), footnote markers, task-list boxes, and reference definitions a link uses.
  - Text in angle brackets that is not a tag, such as `<I hear you>`, still counts.
  - `story similarity`, `compare --anchor`, and `story voices` split words the same way, so `well-known` is one word everywhere, and character counts skip the same markup.
  - Run `story wordcount . --write` to refresh stored counts.
- Skills now quote user text safely in `story` commands and give consistent drafting, proofing, and reader-panel steps. (#556)
  - chapter-writing offers the better-writing skill once, when it drafts a project's first chapter, and runs `story progress . --log` only when the project keeps a `progress.md`.
  - Skills pass titles, names, labels, and paths to `story` in single quotes, with a quote inside doubled in PowerShell and never through cmd.exe, so the shell does not run `$(...)` or backticks in them.
  - line-editing renders its proof PDF with `--pdf`, and reader-panel saves its text as `panel-round-N`, a tag or a snapshot, so feedback-triage can map the panel's labels with `story compare`.
- Skills no longer edit generated `_index.md` tables by hand, and each setup, payoff, and story-time fact has one record. (#553)
  - Renames use `--prose` where the chapter text should follow, worldbuilding uses `story add system`, and the scene template records character knowledge as `character` + `knowledge`, which `story continuity` checks.
  - Clues, promises, questions, arc hints, scene dates, and `plot/timeline.md` each have one use, and the docs now say `story add clue` or `promise` with `--planted` on a chapter with no file yet records `planned`.
- The Codex and Claude Code plugin descriptions now cover every skill area and books in any language. (#568)
  - They now name interactive fiction, series, submission, feedback, theme, and discovery drafting, which they left out.
  - The Claude Code manifest and marketplace entry now name the homepage and repository, and `check:metadata` fails when the manifests' descriptions, homepages, or repositories differ.
- The docs in the npm package no longer link to files the package leaves out, such as `AGENTS.md`, `evals/`, and `scripts/`. (#569)
  - Those links now go to GitHub, and `check:links` checks that each one names a file in the repository.
  - `check:package` now checks the links in every shipped markdown file, not only the README.
- `bun run test:examples` now runs `story mentions` and `story pacing` on every example and fails on a warning the example does not exempt. (#567)
  - The French, Japanese, and Arabic examples now exempt, with a reason, the chapters that refer to a character without naming them.
  - `the-last-ember` and `the-fall-of-the-citadel` now record their chapter `hook`.
- `story migrate` no longer reports changes on a git clone of a project already at the current schema. (#567)
  - It now restores the empty folders `story init` makes only when it upgrades an older `schema-version`, so it agrees with `story doctor --fix`.
- `story migrate` now prints the same number of changes that its `--dry-run` and `--json` list. (#567)
  - Before, a registry it created and then reindexed counted twice, and a folder made with its parent counted once.
- Sentence splitting now ends a sentence at a lone capital before a word that is never a name, opens one at a dialogue dash, and keeps a quotative と with its quote. (#586)
  - `story prose`, `story voices`, and the synopsis split `So do I. She left.` and `plan B. Nobody agreed.` in two, while initials such as `J. R. Tolkien`, `Anna K. Smith`, and `I. Asimov` still run on.
  - A dialogue dash before a capital opens a new sentence (`—Vete. —Ella se giró.`), and `「はい。」と言った。` is one sentence.
- Builds and word counts now read inline links as CommonMark does, and builds print character references and autolinks as the text they stand for. (#592)
  - `[Foo](https://en.wikipedia.org/wiki/Foo_(bar))` and a link with a title such as `"Title (x)"` print `Foo`, while `[Aside](not a link)`, a link inside code, and one across a scene break print as written.
  - Builds print a reference such as `&mdash;` or `&#8212;` as its character and `<https://example.com>` as its address, and word counts now know every HTML5 name and count an autolink as its address.
  - Fenced code prints as written, with no emphasis, reference, or autolink read in it.
- `story validate` now warns with `unsupported-footnote` about a footnote definition in chapter prose, which builds print as written. (#592)
  - Builds have no footnotes, so a note and its `[^1]` markers print as written where a markdown viewer shows a footnote.
- The docs, the contributor guide, and the `draft-next-chapter.yml` template now run `story reindex`, `story wordcount --write`, then `story check`, and stale commands are corrected. (#563)
  - Comparing with a snapshot takes `story compare --snapshot <name>`, not `--ref`, and the project format page lists the body sections `story context` reads.
  - `test/maintenance-order.test.js` now checks maintenance runs in `docs/`, the README, the contributor guides, the evals, and the templates.
- The docs' command output samples, the README demo GIF, and the Codex plugin screenshot show what the CLI prints today, and a test now replays the samples it can. (#564)
  - Refreshed the doctor walkthrough, the `next`, `progress --log`, and `help validate` samples, getting-started's warning count, and the check-schema list; the GIF and screenshot show rule codes such as `[pov-not-in-cast]`.
  - A `<!-- replay: <example> -->` comment marks a sample for `test/doc-samples.test.js` (see the development guide), and `check:links` no longer reads a `<!--` in a code span as opening a comment.
- The CLI reference, automation guide, and project format reference now list every option, command, output, and allowed value the CLI has, and tests keep them in step. (#562, #527)
  - The option index has a row for every option, with the commands that read it, and the build formats table lists the `--pdf` outputs.
  - The automation guide covers `story check` in its exit code and output stream lists, and the Allowed values table lists every value `story validate` checks.
  - The docs now say to run `npx story-skills` or `bunx story-skills` only in projects you trust.

### Security

- A snapshot that creates `.snapshots/` now writes a `.gitignore` there, so git does not commit copies of files your project ignores. (#600)
  - Each snapshot copy keeps its source file's permissions.
  - A `.snapshots` that is a symlink or a file is refused before anything is written.
- The Publish workflow publishes a tag to npm only from the release commit on `main`, after that commit's CI run has passed. ([#544](https://github.com/danjdewhurst/story-skills/issues/544))
  - The tag must be on the release commit of its `package.json` version on `main`, and that commit's CI run on `main` must have passed.
  - npm now goes after the binaries and release assets, from a job in the `npm` environment, and a manual run must be dispatched on `main` or on the tag.
  - A later push to `main` no longer cancels the CI run of the commit before it.
- Names and titles can no longer break out of the print and Shunn running heads or `story diagram` labels. ([#590](https://github.com/danjdewhurst/story-skills/issues/590))
  - A form feed or other control character in the title or author now stays inside the running head's CSS string.
  - Before, `author: "Ann\f}} body { display: none } x {"` printed one blank page.
  - `story diagram` writes `#`, `%`, `:`, and backticks in labels, and `#`, `;`, `%`, and `<` in timeline text and dates, as Mermaid entity codes.
  - So `Unit #101; East` no longer renders as `Unit e East`, a `%%{init}%%` in a name no longer changes the diagram's theme, and a colon in a calendar date no longer stops the timeline rendering.

## [0.22.1] - 2026-10-06

### Changed

- Skills now ask before they cut, remove, or tag prose. ([#543](https://github.com/danjdewhurst/story-skills/issues/543))
  - revision-continuity's revision plan names each scene, subplot, or passage it would cut, fold, or move, and the skill waits for the user's approval before editing.
  - The removability audit and length pass propose cuts rather than make them, and the length pass writes chapter `target-words` budgets only once the plan is approved. A single edit the user has already spelled out counts as approved.
  - interactive-fiction fixes `unreachable-chapter` with a choice that leads there, and removes a chapter only as one approved step after a snapshot and a `--dry-run` of each scene and the chapter, listing any `died-in`, `since`, `learned-in`, or progression `from` that would block it; a new Hard Rule repeats this.
  - feedback-triage checks that `.gitignore` lists `dist/`, shows `git status` for the project folder, and, with approval, commits that folder before it tags a feedback round, so the tag holds the text the review copy was built from.
  - A project without git, or a user who declines the commit, takes a `story snapshot` instead and maps old labels with `story compare --snapshot`.

### Fixed

- `story import` into an existing folder now says what `--force` replaces, and `import --force` holds the project lock. ([#541](https://github.com/danjdewhurst/story-skills/issues/541))
  - `story import` into a folder that already exists no longer says `--force` never overwrites files: the refusal now says that `--force` deletes every `chapters/chapter-NN.md` and writes the imported chapters in their place, adds missing starter files, keeps `story.md` and the other files, and reindexes.
  - `import --force` into an existing project now holds the project lock from reading the project's language, count unit, and style sheet to the reindex, as the other write commands do, so while another story command is changing the project it refuses with exit code 4 and changes nothing, and the chapters are never built from settings that changed meanwhile.
  - Before, it replaced the chapters and created starter files, then failed at the reindex saying nothing was changed.
  - `story init`'s message is unchanged.
- Temporary files for writes now get a fresh random name and are never written through a symlink.
  - Every file the CLI writes or rewrites goes through a hidden temporary file beside it, which is then renamed over the target.
  - That temporary file now has a fresh random name (`.chapter-01.md.story-<random>.tmp` instead of one ending in the process id) and is created only when nothing is at that name, with its permissions set on the open file rather than by path.
  - A symlink or other file already at that name is never opened or written through, in a real run or a `--dry-run` preview, and a failed write removes only the temporary file it made.
  - The temporary name keeps at most 227 bytes of the target's name, cut at a whole character, so a file name of up to 255 bytes in any script (an `--out` name in accented or non-Latin letters, say) can be written; before, a long name in two-byte characters could fail with `the name is too long`.
  - `story validate` still reports temporary files left by an interrupted write under either name.
- The `draft-next-chapter.yml` template's publish job now refuses a draft branch that contains a merge commit.
  - A merge can carry changes of its own that a plain `git log` does not list.
  - Its file check and secret check read a merge's own changes too (`git log -m`), and the secret check reads files git would call binary (`--text`), so a NUL byte in a chapter no longer hides the API key from it.
  - In the draft job, the agent's git and the bundle step's git read no global or system git config (`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`).
  - Copy the updated template into your story repository to pick this up.
- `--out`, `init`, and `import` refuse a path inside a `.git` folder.
  - `--out` refuses a path inside a `.git` folder for `export`, `build` (the codex folder included), `synopsis`, and `diagram`, in any letter case and through a symlinked folder, with exit 4: `Refusing to write generated output to .git/config: it is inside a .git folder. Choose a path outside .git`.
  - On Windows, `.git.`, `.git ` and `GIT~1` count as `.git` too.
  - Only the folders below the project (or, for a path outside it, below the folder the two share) are checked, so a book inside a folder named `.git` still builds to its own `dist/`.
  - `init` and `import` refuse a project folder inside a `.git` folder the same way.
  - Generated output could otherwise replace a repository's own files, such as `.git/config`, which the draft-next-chapter workflow's agent is not meant to touch.
- Builds keep the spaces a writer types as text. ([#542](https://github.com/danjdewhurst/story-skills/issues/542))
  - The EPUB, DOCX, Shunn (markdown, DOCX, and PDF), HTML review, and print builds collapsed every Unicode space to a plain one, so the no-break space (U+00A0) inside French « » and the narrow no-break space (U+202F) before ? and ! became spaces a line could break at, and the ideographic space (U+3000) that opens each Japanese paragraph was dropped, leaving vertical EPUB paragraphs with no indent.
  - Only spaces, tabs, and line ends in the markdown source now collapse, so typed spaces inside a line reach every build.
  - A typed space that opens a paragraph is that paragraph's indent, the first paragraph's included, in the builds with no first-line indent of their own: the EPUB and the HTML review copy (unless `build-style` sets `paragraphs: indented`), the markdown export, the narration script, and Twee.
  - Print (unless `paragraphs: block`), DOCX, and the Shunn builds indent first lines themselves, so they still drop a typed indent rather than indent twice.
  - A line of nothing but typed spaces at either end of a chapter is still blank, and in the narration script such a line between paragraphs is now blank too, as in the other builds.
  - A scene break spaced with no-break spaces is still a scene break, and is now a `[pause]` in the narration script.
  - Books without typed spaces build byte for byte as before.

## [0.22.0] - 2026-10-06

### Added

- Collections and anthologies can credit each story's writer and the book's editor (#473).
  - A chapter's new `author` field (a name, or a list) prints under the story's heading as `by Ines Calder` in the markdown, EPUB, DOCX, HTML review, print, and Shunn builds and the codex, and never counts toward word counts.
  - `story.md`'s new `editor` field credits the editor as `Edited by Miriam Hale` on the HTML, print, codex, and Shunn title pages, heads the print and Shunn running heads when no author is set, and joins the metadata sheet.
  - The EPUB names editors as creators and story authors as contributors, each with its MARC role (`edt`, `aut`); a book by its authors alone keeps its plain `dc:creator` entries.
  - The `byline` and `edited-by` build labels are translated in every language pack that has labels.
  - `story validate`, the schema, and the known frontmatter keys cover both fields.
  - The collections guide in docs/series.md uses them instead of a byline in the prose, and a new `examples/salt-and-lantern` anthology shows them.
- The codex site (`build --format codex`) is now in the book's language. ([#484](https://github.com/danjdewhurst/story-skills/issues/484))
  - Its page names, headings, table columns, and notes are build labels, translated in every language pack that has labels (Arabic, Chinese in Simplified and Traditional characters, Dutch, French, German, Hebrew, Hindi, Italian, Japanese, Korean, Persian, Polish, Portuguese with European Portuguese, Russian, Spanish, Swedish, Turkish, and Ukrainian).
  - `labels` in `story.md` rewords any of them with a `codex-` key, as for the other builds, and `story validate` and the schema know the new keys.
  - An untitled chapter is named with the book's `chapter` label.
  - English codex pages are byte for byte unchanged.
- `story diagram <kind> --json` now returns the graph each diagram is drawn from. ([#486](https://github.com/danjdewhurst/story-skills/issues/486))
  - The graph comes as `data.nodes` and `data.edges` (plus `data.groups` and `data.title` for the timeline), so a script can read relationships, routes, clue plants and payoffs, and arc chapters without parsing Mermaid.
  - Ids are project ids, labels are the readable text before Mermaid escaping, and each node and edge has a `kind` (such as `family-directed`, `route` with `hours`, `mode`, and `reverse`, or `red-herring` with `clue` and `revealed`).
  - Every kind now builds this model first and renders Mermaid from it; the Mermaid text is byte for byte unchanged, and golden files for every example pin it.
  - The result schema and CLI reference describe the fields.
- A serial can record its release schedule in frontmatter, and `story progress` and `story next` show the next release. ([#474](https://github.com/danjdewhurst/story-skills/issues/474))
  - The fields are `release-every` (days between episodes) and `release-start` (the day episode 1 releases) in `story.md`, and `release-date` on a chapter that moves off the cadence. Each chapter is an episode in reading order.
  - Release dates are real-world days, so they are always `YYYY-MM-DD` even when the book has a story `calendar`, and `story validate` errors on an impossible day and on `release-every` or `release-start` without the other.
  - `story progress` and `story next` print `Next release: episode <n> (<chapter>) on <date>, in <n> days (drafted|not drafted|no chapter yet)`, and warn with the new `release-undrafted` code when an episode due within 3 days, or past due, has no prose, or, under a cadence, no chapter yet; `next` turns each warning into a P1 action.
  - `story next` takes `--date` for "today", as `progress` does (neither can be a `cli-defaults` entry), and `--json` gives the schedule as `data.release` on both, which the result schema describes; `story doctor` leaves the schedule out.
  - The schema lists the fields, and the serial example (`the-left-luggage-office`) uses them in place of its prose release table.
- `story snapshot --restore <name>` puts a snapshot back over the project. ([#466](https://github.com/danjdewhurst/story-skills/issues/466))
  - Before changing anything it saves the project as it is as snapshot `before-restore-<id>-<n>` (numbered one past the last for that id), so the restore can be undone with `story snapshot --restore before-restore-<id>-<n>`.
  - It writes back every markdown file the snapshot holds (one already the same is left alone), **deletes every project markdown file the snapshot does not have**, and reindexes; `dist/`, `.snapshots/` and other dot-folders, nested projects, and files that are not markdown are never touched.
  - The output lists each file updated, created, and deleted, and the undo command.
  - It takes the project lock, finds the snapshot by name or id as `compare --snapshot` does, refuses a snapshot without `story.md`, or a file it would write through a symlinked folder or into a nested project, before changing anything, and a write that fails part way exits 4 naming the safety snapshot.
  - A snapshot with a file that does not parse is still restored, so the undo of a restore taken over a broken chapter works, but the reindex is left for after the fix.
  - `--dry-run` lists every file it would create, update, or delete, the safety snapshot's included, and `--json` gives `data.restored`, `data.safety`, the `created`, `updated`, and `deleted` paths, and `reindexed`, which the result schema describes.
  - `story similarity --snapshot <name>` compares the chapters with a saved snapshot, as `compare --snapshot` does. The revision-continuity and story-maintenance skills use both.
- `story progress --weeks <n>` sets how many weeks of writing history the report shows. ([#483](https://github.com/danjdewhurst/story-skills/issues/483))
  - The history ends with the current week: a whole number 1 to 52, default 4 as before.
  - Text prints `Last <n> weeks:` (`This week:` for 1), and `--json` gives that many entries in `data.daily.weeks`.
  - Any other value is a usage error (exit 2), checked before `--log` writes anything.
  - A `story.md` `cli-defaults` entry for `progress` can set it, and `story validate` checks that default.
- `story build --paper <letter|a4>` sets the paper of the Shunn PDF and DOCX, for markets that ask for A4. ([#485](https://github.com/danjdewhurst/story-skills/issues/485))
  - It applies to the Shunn PDF (`--format shunn --pdf`) and Shunn DOCX (`--format docx --shunn`), for markets outside North America that ask for A4.
  - It is case-insensitive, defaults to `letter`, and keeps Shunn's 1 in margins on either paper. It is a usage error with any other build, including the Shunn markdown file, and with an unknown paper.
  - A `cli-defaults` entry for `build` may set `paper: a4`; like a default `--pdf-engine`, builds it does not apply to ignore it, and `story validate` reports any value other than `letter` or `a4`.
  - The paper is not inferred from `language`, since a writer's language does not say where they submit.
  - The Shunn DOCX now sets its page size (US Letter by default) and 1 in margins explicitly, where it used to leave both to Word's defaults.
  - The submission skill covers it.
- `--dry-run` now previews `passes`, `progress --log`, `export`, every build, `init`, `import`, and the `--out` of `diagram` and `synopsis`. ([#468](https://github.com/danjdewhurst/story-skills/issues/468))
  - The previews cover `story passes --init`, `--start`, and `--done`, `story progress --log`, `story diagram --out`, `story synopsis --out`, `story export`, `story build` (every format, codex and `--pdf` included), `story init`, and `story import`, with the same `create`/`update`/`delete`/`mkdir` lines and `Dry run: ... nothing was written` summary as the other write commands.
  - `passes` and `progress` run on a scratch copy of the project, as the write commands do, and print their report as it would be after the change.
  - The builds, `diagram --out`, `synopsis --out`, and `init` write only files they never read back, so they run in place with every write checked as the real run checks it (outside the project, through a symlink, into a folder you cannot write to) and listed instead of made.
  - An `--out` outside the project is listed relative to it, a codex rebuild lists the stale pages and emptied folders it would delete, and `build --pdf --dry-run` names the engine it found (`PDF engine: weasyprint (not run)`) without running it.
  - `init` and `import` list the new project's files relative to its folder (`mkdir   .` for the folder itself), and `init --follows` the linked book's `story.md` it would update; `import` runs on a copy of the folder it would fill, so the registries it rebuilds are listed too.
  - `--json` for `passes`, `progress`, `diagram`, and `synopsis` now always includes `data.dryRun` and `data.changes`, and the result schema lists them.
  - `--dry-run` is a usage error where the command would write nothing (`progress` without `--log`, `passes` without a change, `diagram` or `synopsis` without `--out`).
  - `import --force` now records the old chapter files it deletes, so its `--dry-run` lists them.
- `story rename <kind> <id> <new name> --prose` also replaces the entity's name in drafted chapter prose. ([#465](https://github.com/danjdewhurst/story-skills/issues/465))
  - It finds each place as `story mentions` does (outlines, HTML comments, and code fences are skipped, and names match in NFC, so decomposed accents and kana are found).
  - The full name, or the name without its titles, becomes the new name in the same form (a title the prose adds is never doubled), and a character's given name alone becomes the new given name.
  - Aliases are left as written, since a nickname usually outlives a change of name.
  - Possessives and hyphenated compounds keep their suffix, a first letter cased differently from the name ("the Hollow") stays that way, and a name wrapped across lines keeps its line break.
  - It prints each replacement as `file:line:column: old → new`, before the file list with `--dry-run`, and `--json` gives them in `data.prose`.
  - It refuses (exit 4) a new name, title-less name, or given name the prose would share with another entity (cut characters included), a `prose-name-shared` warning lists places the name is shared with another entity and was left alone, and it is a usage error for chapters and scenes.
  - The character-management skill uses it.
- `story split <chapter-id> --at <marker>` splits a chapter in two and `story merge <chapter-id> <next-chapter-id>` joins two neighbouring chapters. ([#412](https://github.com/danjdewhurst/story-skills/issues/412))
  - Restructuring no longer means renumbering, copying frontmatter, and repointing references by hand.
  - `--at` is a scene break number, a heading, or a unique line of the chapter text.
  - The rest becomes the next chapter (`--title` names it, default `<title> (continued)`), taking the POV, cast, locations, status, and hook, and the later chapters move up one through `story move`. Scene records follow their text by order.
  - References to the split chapter stay on it, and a `split-references` warning lists the files to check, since a clue, death, or progression there may now belong to the new chapter; `split-scenes` warns when the scene records did not line up with the text.
  - `merge` appends the second chapter's prose after a scene break, adds its outline beats, notes, scenes, and list fields, points every reference to it at the first chapter, and moves the later chapters down one; `merge-conflicts` lists fields the two set differently and progressions it combined.
  - Both reindex, write fresh word counts, take the project lock, support `--dry-run` and `--json`, and refuse a branching book.
  - The story-maintenance and revision-continuity skills use them for structural edits.
- `story build --format codex` writes the story bible as a static site in `dist/codex/`. ([#409](https://github.com/danjdewhurst/story-skills/issues/409))
  - The site has an index of every entity, a page per character, location, faction, artifact, system, and arc with its fields, relationships, the chapters it appears in, and the pages that link to it, and timeline, threads (open questions and promises), and progress pages (length, chapter targets, the plot grid, and the session log).
  - It reuses the `timeline`, `clues`, `grid`, `progress`, and `mentions` views, sets the book's language, direction, and fonts as the review copy does, and has no script, external asset, or date, so builds are byte-identical.
  - It is spoiler-safe by default; `--spoilers` adds entity notes, statuses, deaths, progressions, knowledge, the clue grid, hooks and outcomes, and how threads resolve.
  - `--out` names a folder; a rebuild removes the pages an earlier codex wrote that no longer exist, keeps pages added by hand, and refuses a folder that holds anything but an earlier codex.
  - Automation and CI shows how to publish it beside the review copy on GitHub Pages.
- A `build-style` block in `story.md` styles the EPUB, HTML review copy, and print interior. ([#408](https://github.com/danjdewhurst/story-skills/issues/408))
  - `preset` picks `classic` (the default), `modern` (sans-serif headings flush left, block paragraphs, `• • •` scene breaks), or `elegant` (an old-style serif, small-caps headings, a `❦` scene break, indents, and drop caps), and `body-font`, `heading-font`, `heading-style`, `scene-break`, `drop-caps`, and `paragraphs` override it.
  - `css` adds a stylesheet from the project after the build's own rules: a second `<style>` in the HTML builds, and `extra.css` in the EPUB manifest and every document.
  - Unset, or `preset: classic` alone, every build is byte for byte unchanged.
  - A book in another script keeps its script's fonts, with any font the writer names first. The Shunn manuscript and DOCX builds ignore the block.
  - `story validate` reports `invalid-build-style` for an unknown or repeated key, a bad value, and a `css` path that is not a `.css` file inside the project, is missing, is a symlink, or contains `</style`, and the EPUB, HTML, and print builds stop on the same problems.
  - The schema lists the block, the publishing skill covers it, and the harbor-of-second-light example uses `preset: elegant`.
- `story snapshot <name>` saves a named copy of the project's markdown in `.snapshots/<id>/`. ([#414](https://github.com/danjdewhurst/story-skills/issues/414))
  - A `snapshot.json` records when it was taken and its chapter and word counts, so a writer without git can keep drafts the way Scrivener snapshots do.
  - `story compare --snapshot <name>` compares with one (with `--anchor` too), and `story snapshot --list` lists them, oldest first.
  - `--ref` stays a git ref, so a tag and a snapshot that share a name are never confused.
  - A name in a script with no folder spelling, such as Chinese, needs `--id`.
  - A name already taken is refused (exit 4) unless `--force`, which replaces the old snapshot whole and keeps it aside until the new one is complete, so a failed replacement leaves it as it was.
  - `--dry-run` and `--json` work as on the other write commands, and the result schema describes `data`.
  - Every scan already skips dot-folders, so checks, registries, word counts, and builds never read `.snapshots/`. `story init`'s `.gitignore` does not list it.
  - The revision-continuity skill now takes a snapshot before a multi-chapter pass in a project without git, instead of copying the folder beside it.
- The print and Shunn builds can write a PDF directly, using a paged-media engine you have installed. ([#410](https://github.com/danjdewhurst/story-skills/issues/410))
  - `story build --format print --pdf` writes `dist/<story-id>.pdf` and `story build --format shunn --pdf` writes `dist/<story-id>.shunn.pdf`, by running the engine, with no new dependency.
  - The CLI looks on `PATH` for Prince, WeasyPrint, `pagedjs-cli`, and then headless Chrome, Chromium, or Edge as a fallback, trying each `PATHEXT` extension on Windows, and runs the first it finds on a temporary copy of the HTML with an argument list, never a shell command line.
  - `--pdf-engine <name|path>` picks one. A `cli-defaults` entry for `build` may set it to an engine name (never a path, so a cloned project cannot choose a program to run), and builds without `--pdf` ignore it.
  - With no engine installed, or when the engine fails or writes no PDF, the build exits 4 with install hints or the engine's output.
  - The Shunn PDF is laid out from a new Shunn HTML source: US Letter, Courier New 12 pt, double-spaced, contact lines and length on the first page, and an author, title, and page number running head.
  - The publishing, submission, and story-maintenance skills use it.
- Custom calendars for secondary worlds: chapter and scene dates can follow a `calendar` set in `story.md`. ([#407](https://github.com/danjdewhurst/story-skills/issues/407))
  - A `calendar` list in `story.md` gives the months in order (`- month: Thaw` with `days: 30`), an optional `weekdays` entry (with `first-weekday`), and optional eras (`- era: Age of Embers` with `abbrev`, `direction: backward` for a BC-style era, and `years`).
  - Chapter and scene dates are then written in it, as `3 Thaw 302 AE`, `3rd of Thaw, 302 Age of Embers`, `302-02-03 AE`, `3 Thaw 302` (the last era), or with a leading weekday that must be the right one.
  - Each becomes a day count, so `story timeline`, the clock, `travel-hours`, and route checks, `story knowledge`, and progression and death order work across months, years, and eras unchanged.
  - `story validate` reports a calendar it cannot read (`invalid-calendar`) and, under a valid one, a date that starts with a digit or a weekday but is not a day of it (`invalid-date`, saying why); other text stays free text.
  - `story add chapter` and `story add scene` take `--date` in the calendar.
  - Without `calendar`, dates work exactly as before, and `deadline`, `publication-date`, and progress sessions stay real-world `YYYY-MM-DD` dates.
  - The schema lists the field, the project format reference documents it under Custom calendars, the worldbuilding skill's calendars reference now sets it up instead of mapping in-world days onto ISO dates, and `the-last-ember` example adopts a calendar.
- `story progress` reports daily writing from the `progress.md` session log. ([#411](https://github.com/danjdewhurst/story-skills/issues/411))
  - It shows today's words, the current and longest streak, and the words gained in each of the last four weeks (Monday to Sunday).
  - Each day's words are the gain since the session logged before it, and today's are measured live from the manuscript.
  - `daily-target-words` in `story.md` (`daily-target-characters` in a book counted in characters) sets a daily target: today shows the words to go, a day joins the streak only when it reaches the target, and each week shows its target.
  - `writing-days` lists the weekdays you plan to write (`[mon, tue, thu, fri]`), so a rest day never breaks the streak, and today never breaks it before it is written.
  - `--date` sets today for all of it, and `--json` gives `data.daily`.
  - `story validate` checks both fields, the schema lists them, and the left-luggage-office example sets them.
  - The chapter-writing and discovery-drafting skills now take the streak from `story progress` instead of counting it by hand.
- `story list <kind>` lists the files of a kind whose frontmatter matches every `--where` filter. ([#413](https://github.com/danjdewhurst/story-skills/issues/413))
  - It covers the chapters, scenes, characters, locations, systems, factions, artifacts, arcs, questions, promises, clues, terms, research notes, or matter pages, so agents and CI scripts can pick out files without parsing YAML themselves.
  - `--where key=value` matches a value or a list that contains it (`--where characters=ilse`), `key!=value` the opposite, `key` a key that is set, and `!key` one that is not; repeat `--where` and every filter must match.
  - Each line gives the id, title, file, and filtered values, in book order, with a match count on stderr.
  - An unknown kind, or a key neither the schema nor any file of the kind uses, exits 2 with the nearest name (`did you mean "status"?`).
  - `--json` gives `data.kind`, `data.where`, `data.total`, and `data.items`, described in `schemas/result.schema.json`.
- `story grid [path]` prints the plot grid Plottr and Scrivener's outliner give. ([#406](https://github.com/danjdewhurst/story-skills/issues/406))
  - It has a row per arc, a column per chapter in number order, and an `x` where the chapter or one of its scenes lists the arc in `arcs-advanced`, then a `(hook)` row of chapter hooks and an `(outcomes)` row of scene outcomes.
  - It is a markdown table by default, with columns padded so three-digit chapter numbers line up, or CSV with `--format csv`.
  - `--from` and `--to` take a chapter id or number to show a range of a wide book.
  - Arcs are listed in the order the book first advances them, then arcs no chapter advances, then `arcs-advanced` ids with no arc file, marked `(unknown)`.
  - `--json` gives `data.range`, `data.chapters`, and `data.rows`, described in `schemas/result.schema.json`.
  - The plot-structure skill uses it to find dropped and neglected arcs.
- `story mentions <kind> <id>` lists every place the chapter prose names an entity, and `story continuity` gains a `named-not-listed` warning. ([#376](https://github.com/danjdewhurst/story-skills/issues/376))
  - It covers a character, location, faction, artifact, system, or glossary term, with file, line, column, and the line around it, and says which chapters name it without listing it in their frontmatter or list it without naming it.
  - It looks for the name, aliases, a character's given name, and each without leading titles or articles (from the language pack), skips outlines, HTML comments, and code fences, and matches names as written and as whole words, so a character called Rose is not found in "a rose" and Chinese, Japanese, and Thai names match as `story prose` watch words do.
  - Use it before `rename` or `remove`, which never change prose.
  - The `named-not-listed` warning is for a drafted chapter whose prose names a character its `pov`, `characters`, and `mentions` leave out; a one-word name that opens a sentence is not counted when the chapter also uses it as a plain word.
  - `story mentions` with no entity runs that check and adds `mention-not-named`, for a character or artifact in `mentions` that the prose never names, which stays out of `continuity` because chapters often refer to someone only by relationship.
  - Both codes carry a chapter for exemptions.
  - `the-last-ember` chapter 1 now lists `lord-maren` in `mentions`, and `bo-and-the-missing-moon` chapter 5 lists `old-pike`.
- `story doctor` reminds you to upgrade copied GitHub Actions workflows. ([#403](https://github.com/danjdewhurst/story-skills/issues/403))
  - It reads `.github/workflows/*.yml` in the project and in the git repository root above it, and adds a `[P3]` action for each `STORY_VERSION` older than the running CLI and for each legacy `STORY_REF`, naming the file, line, and the line to write (a `STORY_PACKAGE` line for a `STORY_REF` that names a branch or commit).
  - A workflow whose `STORY_PACKAGE` override is active gets no `STORY_VERSION` note.
  - It matches only those env lines, so it never parses YAML, and `next` and `report` leave it out.
  - Automation and CI gains an Upgrading the workflows section: how to bump `STORY_VERSION`, how to migrate an older copy from `STORY_REF`, and a Renovate regex manager that opens a pull request for each release, since Dependabot cannot bump an env value.
- `story names`, `compare`, `passes`, `diagram`, and `synopsis` take `--json` and print the versioned result envelope, with the same exit codes as their text output. ([#379](https://github.com/danjdewhurst/story-skills/issues/379))
  - `names` gives each candidate's `status` and the existing names it clashes with, looks like, or shares an initial with (`kind`, `id`, `name`, `full`, and `file`).
  - `compare` gives each chapter's `status`, words before and after, unchanged share, and `movedFrom`, plus the totals, or with `--anchor` each label's mapping.
  - `passes` gives each pass with its status, focus, and check commands, the `next` pass, and the notes it prints.
  - `diagram` gives the Mermaid `text`.
  - `synopsis` gives the `title`, `logline`, budget, word count, each arc's section, and the `text`.
  - The `--out` file, or `story.md` when `passes` changes it, is listed in `writes`. `schemas/result.schema.json` describes each `data`.
- Each GitHub release attaches one zip per skill, shaped for claude.ai's **Customize > Skills** upload, plus `all-skills.zip` with every skill. ([#394](https://github.com/danjdewhurst/story-skills/issues/394))
  - A skill's zip has the skill's folder at the top, with `SKILL.md` and its references; `all-skills.zip` is for agents that read a skills folder.
  - The zips are in the release's checksums file and build provenance attestation, and their names carry no version, so `releases/latest/download/<skill>.zip` always fetches the newest.
  - A new [Writers: start here](docs/writers-start-here.md) page, linked from the top of the README and the docs index, walks writers who don't use a terminal through downloading and uploading the skills, what works without the CLI and what doesn't, and keeping their files between chats.
- The CLI reference says when to use `story doctor` and `story context` and how to act on what they print. ([#405](https://github.com/danjdewhurst/story-skills/issues/405))
  - `doctor` gains a worked repair on a broken copy of an example: the report, `doctor --fix --dry-run`, and how to work through what remains, including findings to exempt rather than repair.
  - `context` covers what to do when items are left out of the budget (a larger `--budget`, or their filtered text from `--json`, not the listed files), thin sections, and `do not reveal` facts.
  - The `next`, `report`, and `doctor` examples now match the CLI's `1 setup/payoff promise needs planting or a payoff decision`.
- Getting started shows how to install the Windows binary. ([#398](https://github.com/danjdewhurst/story-skills/issues/398))
  - It covers checking the zip against the checksums file with PowerShell's `Get-FileHash`, unpacking it, adding its folder to the user `PATH`, and what to do about a SmartScreen warning, since `story.exe` is not code-signed.
  - It also notes that the npm global install works on Windows and Homebrew does not.
- Release binaries and their checksums file get a signed build provenance attestation. ([#397](https://github.com/danjdewhurst/story-skills/issues/397))
  - `gh attestation verify story-skills_<version>_<os>_<arch>.tar.gz --repo danjdewhurst/story-skills` then proves a download was built by this repository's release workflow.
  - Getting started and `SECURITY.md` show how to check one.
  - The repository also runs CodeQL and OpenSSF Scorecard, and the README shows the Scorecard badge.
- revision-continuity gains a length pass for cutting an overlong draft or expanding a thin one to `target-words`. ([#387](https://github.com/danjdewhurst/story-skills/issues/387))
  - It sets a budget per chapter from `story progress` and `story pacing` (scaled to the target, then shifted from slack chapters to the ones the story turns on), and records each as chapter `target-words` so `story progress` lists every chapter against its budget.
  - It weighs each arc's share of the book through `arcs-advanced`, and cuts subplots and scenes before sentences while checking what a cut scene carries.
  - It reruns `story wordcount --write` and `story progress` until the total is within tolerance.
  - It is a custom `length` pass (`story passes --start length`), not part of the default ladder.
- `story check [path]` runs `validate`, `links`, and `continuity` over one scan and exits once, with the usual exit codes. ([#375](https://github.com/danjdewhurst/story-skills/issues/375))
  - A clean result no longer takes three commands (`validate` alone passes `pov: nobody-here`, which only `links` catches).
  - Each finding is reported once: a file that fails to parse is listed under `validate`, and an impossible chapter or scene date is the `validate` `invalid-date` error without the `continuity` `malformed-date` warning; `report`, `next`, and `doctor --json` drop that duplicate too.
  - `--strict` reports every warning as an error and exits 1.
  - `story.md` severity and continuity exemptions apply as in each check, and `--json` gives `data.checks` per check.
  - The `story-checks.yml` and `review-copy.yml` templates run `story check` in place of three separate `npx` steps, so a validation error no longer hides link and continuity results in CI.
  - `draft-next-chapter.yml` tells the drafting agent to run `story check`; its publish gate still runs each check on its own so the pull request lists each result.
- genre-craft has fantasy and historical packs. ([#393](https://github.com/danjdewhurst/story-skills/issues/393))
  - `references/fantasy.md` covers quest and journey structure, magic whose rules, costs, and limits are shown before the climax relies on them, secondary-world exposition, and chosen-one pitfalls, and links to the worldbuilding skill for designing the world itself.
  - `references/historical.md` covers period voice against readability, anachronism checks for things, words (through style-sheet `watch-words` and character `voice-avoid`), and ideas, invented and real people, and the ethics of the real past, and links to the research and editorial-review skills.
  - Each ends with a revision audit, and the skill's description triggers on "fantasy", "quest", "chosen one", "historical fiction", "period voice", and "anachronism".
- New `interactive-fiction` skill for planning, drafting, and revising a branching book whose chapters carry `choices`. ([#384](https://github.com/danjdewhurst/story-skills/issues/384))
  - It plans the choice graph (structure, numbering, rejoins, and endings) and scaffolds it before any prose, with `story links` checking reachability.
  - It drafts each passage from `story context`, writing prose at a rejoin that holds on every incoming path.
  - For continuity it follows the paths: one `knowledge-state` entry per branch, fixing `state-differs-by-path` in the story rather than the snapshot, and exempting `clock-backward` findings that only reflect branch order.
  - It lists the hand checks for what still reads chapter numbers, and builds with `--format twee` or `ink`. Its references are `choice-graph.md` and `path-continuity.md`.
  - `chapter-writing`, `revision-continuity`, `story-maintenance`, and `adaptation` point branching books to it, and a new `branch-rejoin` eval fixture tests rejoin prose.
- The submission skill covers short fiction. ([#386](https://github.com/danjdewhurst/story-skills/issues/386))
  - A new `references/short-fiction-markets.md` explains:
    - simultaneous, exclusive, and multiple submissions;
    - first, reprint, audio, and anthology rights and exclusivity periods;
    - response windows, holds, and status queries;
    - short-fiction tracker columns (story, exclusive or simultaneous, rights offered) with a publication history table;
    - and how to assemble a story collection (choosing stories, linking threads, ordering, and previously-published acknowledgements).
  - It describes categories only and never quotes a market's pay rate, rights terms, or response time.
  - The tracker gains `submitted` and `held` statuses, and the skill's description triggers on magazine and short-story submissions.
- revision-continuity and series-continuity gain reference files. ([#390](https://github.com/danjdewhurst/story-skills/issues/390))
  - revision-continuity's pass definitions move from `SKILL.md` to `references/pass-checklists.md`, one checklist per pass (what to run, read, check, and update) mapped to the named passes `story passes` tracks, with every detail kept; `SKILL.md` keeps a one-line summary of each pass.
  - series-continuity's new `references/series-bible.md` shows where each part of a series bible lives across the linked books (`Series Notes`, `Series Canon`, carried entity files, `fact` ids, exemptions for threads a later book pays off), how to keep it current with `story series` and `story links`, how to plan a multi-book series, and how to pitch one: book one as a standalone in the query, and a `submission/series-pitch.md` overview.
  - revision-continuity's description now quotes its trigger phrases instead of reading "asks to ... continuity check", and the skills catalogue matches.
- The Series guide has a Short-story collections and anthologies section. ([#400](https://github.com/danjdewhurst/story-skills/issues/400))
  - It recommends one project per story for writing and submitting, then a collection project with each story as a chapter, no `form`, and a `chapter-heading: "{title}"` label so builds head each story with its title.
  - Acknowledgements go on a back-matter page, and an anthology sets `author` to the editor with a `by: Edited by` label and puts each contributor's byline in the story's prose.
  - It lists what does not work yet: no command assembles the stories, no single-story build, and no per-story author or editor metadata.
  - The submission skill's collection steps and the adaptation skill link to it.
- `story doctor --fix` applies the repairs that are mechanical and safe to repeat. ([#380](https://github.com/danjdewhurst/story-skills/issues/380))
  - It runs each only when a check raised a finding it fixes: `migrate` for `missing-required-path` or `schema-version-mismatch`, `wordcount --write` for `stale-word-count`, and `reindex` for `stale-registry` or `story-id-mismatch`.
  - It never edits prose or makes a choice, holds the project lock, prints each repair with the files it changed, then runs the checks again and reports what remains.
  - Unlike plain `doctor`, it exits 1 while any check still has an error.
  - `--dry-run` runs the repairs on a copy and changes nothing, and `--json` adds `data.fix` (the repairs, their changes, and `stopped` when a file that does not parse blocked them) and lists the files written in `writes`.
- `--dry-run` on `add`, `rename`, `move`, `remove`, `reindex`, `migrate`, and `wordcount --write` previews every change and changes nothing. ([#377](https://github.com/danjdewhurst/story-skills/issues/377))
  - It lists every file the command would create, update, or delete, and every folder it would make (`update  characters/_index.md`, then `Dry run: story rename would make 9 changes; nothing was written`).
  - The preview runs the command itself on a temporary copy of the project, so it matches the real run, registries included, with the same warnings and exit code. It takes no project lock.
  - The same commands now take `--json`: `data.changes` lists the `{ action, path }` changes, `data.dryRun` says whether it was a preview, and `writes` gives the files a real run wrote.
  - `story.md` `cli-defaults` cannot set `dry-run`.
- Two new example projects: a picture book and a weekly serial. ([#399](https://github.com/danjdewhurst/story-skills/issues/399))
  - [`bo-and-the-missing-moon`](examples/bo-and-the-missing-moon/) is a 32-page picture book: one chapter per spread, each with a scene record and a page-turn `hook`, and a pagination plan with spread briefs and an art note in `adaptations/picture-book/pagination.md`.
  - [`the-left-luggage-office`](examples/the-left-luggage-office/) is the first three episodes of a weekly serial, with a `season-goal`, and an `episode-question`, `target-words`, and `hook` on each episode; its release schedule is a table in `story.md`, and a promise is scheduled to pay off in an episode not yet written.
  - Both pass every check in `bun run test:examples`.
- Every skill now has an eval fixture. ([#385](https://github.com/danjdewhurst/story-skills/issues/385))
  - Eleven new fixtures cover the skills that had none, each with a known-good output: `query-letter` (submission), `triage-synthesis` (feedback-triage), `reconcile-diff` (discovery-drafting), `sensitivity-brief` (editorial-review), `character-progression` (character-management), `copyright-page` (publishing), `research-note` (research), `init-project` (story-init), `maintenance-triage` (story-maintenance), `location-routes` (worldbuilding), and `style-sheet` (voice-style).
  - They check the files these skills write rather than prose: that the output keeps what the user supplied, leaves a `[TODO` where the user has supplied nothing, and decides nothing the skill must ask about (an invented ISBN or fee, a promise marked paid off to silence a check, a top-level field where a progression belongs).
- story-maintenance's `references/continuity-checks.md` gains a Branching books section for reading check results once chapters carry `choices`. ([#475](https://github.com/danjdewhurst/story-skills/issues/475))
  - It covers what `story continuity`, `story check`, `story knowledge`, and `story context` follow by path (deaths and revivals, dated flashbacks, knowledge at a rejoin, context scenes and threads, prop custody, `continuity/state.md`).
  - It covers what still goes by chapter number (the promise, clue, and question ledgers, the clock and route checks, `story timeline`, `story grid`, `story pacing`, and the `continuity/state.md` lines in `story context`), and how to exempt a sibling ending's `clock-backward` warning.
  - The interactive-fiction skill and story-maintenance's `SKILL.md` link to it.
- An eval fixture's `checks.json` can set `"keep": "file"`, and a new `required_regex` check lists patterns a draft must match. ([#477](https://github.com/danjdewhurst/story-skills/issues/477))
  - With `"keep": "file"`, `evals/run-skill.js` scores the whole chapter file the model returns, frontmatter included, instead of only the prose under `## Chapter Text`; the system prompt then asks for the complete file.
  - Such a fixture's length checks count only the prose under `## Chapter Text`.
  - `scripts/check-evals.js` accepts only `"chapter-text"` (the default) or `"file"`.
  - A new `branch-choices` fixture uses both to check the `interactive-fiction` skill's `choices` at a rejoin: a frontmatter `choices` list with both endings as `to` targets (quoted or not), no other target, and no Twine link syntax in a choice's `text`.

### Changed

- The submission skill now points a manuscript that is too long or too short for its category or market at `revision-continuity`'s length pass. ([#480](https://github.com/danjdewhurst/story-skills/issues/480))
  - This covers the submission skill's readiness check, its word-count norms, and its short-fiction market notes.
  - The length pass budgets the cut or expansion by chapter and arc.
- `story build --format docx --shunn` writes `dist/<story-id>.shunn.docx` by default, matching `.shunn.md` and `.shunn.pdf`. ([#472](https://github.com/danjdewhurst/story-skills/issues/472))
  - Before, it wrote `dist/<story-id>.docx` instead, where it replaced the plain DOCX build (and the plain build replaced it).
  - Pass `--out dist/<story-id>.docx` to keep the old name.
- story-maintenance keeps one or two lines per editing command and build format in `SKILL.md` and moves their detail to two new references. ([#476](https://github.com/danjdewhurst/story-skills/issues/476))
  - The detail moves word for word to `references/editing-commands.md` (`add`, `rename`, `remove`, `move`, `split`, `merge`, `add matter`, and `add research`) and `references/builds.md` (each `story build` format, `--pdf`, the codex, and a short `build-style` summary).
- `bun run test:coverage` now also gates `scripts/` and `evals/`: each file needs at least 85% of its lines covered (`src/` stays at 100%). ([#382](https://github.com/danjdewhurst/story-skills/issues/382))
  - `scripts/check-coverage.js` takes `folder:N` for a per-file line floor beside a bare folder for 100%.
  - The release script, the eval and example checks, the eval runners, and the packaging scripts export their entry points with git, gh, npm, bun, tar, and `claude` passed in, so tests drive a whole release, `--dry-run`, and each preflight refusal with those commands stubbed. The command-line behaviour of each script is unchanged.
  - Under Bun, `check-package.js` also accepts `MODULE_NOT_FOUND` as an unexported `src/`, and `run-skill.js` removes the temporary system-prompt file after each model call.
- Dependabot now proposes action bumps for `templates/github/` as well as `.github/workflows/`, grouped so one pull request moves an action in both. ([#396](https://github.com/danjdewhurst/story-skills/issues/396))
  - The `draft-next-chapter.yml` template pins `anthropics/claude-code-action` v1.0.243 (was v1.0.234), and the template version comments name exact releases (`# v7.0.1`, not `# v7`).
  - The workflow tests now require each action to be pinned at one SHA across every repository workflow and template, not only to match `ci.yml`.
- The GitHub Actions templates install the Story CLI once per job from npm and run plain `story` commands. ([#402](https://github.com/danjdewhurst/story-skills/issues/402))
  - They install `story-skills@$STORY_VERSION`, with npm provenance, in place of an `npx` call that fetched the package from GitHub on every step.
  - The pin is now `STORY_VERSION: "0.21.0"`, without the `v`, in place of `STORY_REF: "v0.21.0"`; rename it when you copy the new templates.
  - To install from GitHub instead, for an unreleased fix or a fork, set the commented `STORY_PACKAGE` env to an install spec such as `github:danjdewhurst/story-skills#main`.
- Every skill now ends its edits with the same maintenance block, in the same order: `story reindex .`, `story wordcount . --write`, then `story check .`. ([#479](https://github.com/danjdewhurst/story-skills/issues/479))
  - `story check .` runs `validate`, `links`, and `continuity` over one scan and fails only on errors (warnings never block the agent).
  - Skills used to list `reindex`, `wordcount --write`, `links`, `validate`, and `continuity` in different orders and subsets.
  - Skill-specific checks such as `story clues .`, `story pacing .`, and `story series .` still follow the block.
  - The shared conventions reference, the story-maintenance skill, the contributor guide, and the getting-started and writing-workflows docs describe the block, and a test checks every maintenance code block and inline command list under `skills/`.

### Fixed

- `story timeline` measures point-of-view balance in a book [counted in characters](docs/project-format.md#counting-in-characters) in characters, as `story progress` does. ([#515](https://github.com/danjdewhurst/story-skills/issues/515))
  - Each point of view's total, share, and order use the count unit, and the text says `1,972 characters` instead of a word count.
  - `--json` gives the unit as `data.unit` (`words` or `characters`), and each `data.pov` row of a character-counted book adds `characterCount`; `words` keeps its meaning.
  - A book counted in words prints exactly as before.
  - The codex timeline page now reads these from the timeline view, and its pages are unchanged.
- The codex timeline's point-of-view table (`build --format codex`) measures a book [counted in characters](docs/project-format.md#counting-in-characters) in characters, as the progress page does. ([#509](https://github.com/danjdewhurst/story-skills/issues/509))
  - The column is `codex-character-count` (文字数 in Japanese) instead of `codex-words`, and the counts, shares, and order are by characters.
  - Books counted in words are unchanged.
- The CLI reference no longer says `story diagram locations` draws a one-way route as an arrow. ([#513](https://github.com/danjdewhurst/story-skills/issues/513))
  - Routes have no one-way form: a route declared on one location is two-way and drawn as a plain line, and a pair declared from both ends is drawn as two arrows, each with its own hours.
  - The reference now says so; the diagram output is unchanged.
- The editorial-review sensitivity reader brief template no longer fails the eval checker's doubled-space check. ([#481](https://github.com/danjdewhurst/story-skills/issues/481))
  - It puts **Deadline** and **Fee** on their own lines instead of one line separated by three spaces, which the eval checker rejects as a doubled space, so a brief copied from the template no longer fails it.
  - The `sensitivity-brief` eval fixture drops its "one header field per line" workaround.
  - The research skill's interview notes example no longer has a doubled space in its quoted line.
- A style-sheet `samples` entry may name a chapter of this book the author has approved (`chapters/chapter-01.md`). ([#482](https://github.com/danjdewhurst/story-skills/issues/482))
  - The voice-style and line-editing skills already advised this.
  - `story prose` adds it to the profile and does not compare it with that profile: the text report says `A sample: part of the baseline, so not compared with it` under its heading, and `--json` sets `chapters[].sample: true`.
  - Before, `validate` and `prose` warned `style-sample-own-chapters` and left the chapter out. The warning now covers only an entry naming the project, its `chapters/` folder, or a folder inside it, which would compare every chapter with itself.
- The eval runner (`evals/run-skill.js`) now unwraps a draft the model fenced after a lead-in line such as "Here's the draft:". ([#478](https://github.com/danjdewhurst/story-skills/issues/478))
  - It does so for prose and whole-file (`keep: file`) fixtures alike.
  - It drops the lead-in and a one-line sign-off such as "Let me know if you want changes." and strips one outer fence (backticks or tildes, any info string), keeps fences inside the draft, and leaves a reply with several blocks or any other text after the fence as written.
  - Before, the fence stayed and the checker skipped the fenced prose, so a good draft failed.
- `story context` in a branching book no longer shows the `continuity/state.md` character state when `current-chapter` is on another branch. ([#490](https://github.com/danjdewhurst/story-skills/issues/490))
  - The snapshot is shown when `current-chapter` comes before the target on some path of choices, whatever the chapter numbers, using the same reachability `story knowledge` and `story continuity` use.
  - On a sibling branch the POV state lists one line saying it was left out.
  - Linear books are unchanged.
- A `--dry-run` preview now reports a markdown link to a file outside the project as `link-outside-project`, as the real run does, instead of `broken-link`. ([#469](https://github.com/danjdewhurst/story-skills/issues/469))
  - The preview's scratch copy now holds an empty stand-in for each existing file, folder, or symlink a link leads to outside the project, through symlinks in the project too, so links into a linked book's `dist/` or a project nested in it, read-only or not, are accepted as in the real run too.
  - On Windows, a symlinked folder in the project is now copied into the preview as a folder link, so the preview can read through it.
- `schemas/story.schema.json` now accepts `[TODO]` placeholders and surrounding spaces where `story validate` does. ([#467](https://github.com/danjdewhurst/story-skills/issues/467))
  - It accepts a `[TODO]` placeholder in `language`, `publication-date`, and `subjects`, and surrounding spaces in a language tag, publication date, or subject code, as `story validate` does (it warns with `todo-placeholder`), so a project that validates no longer fails the schema for them.
  - The schema also requires `language` with `writing-mode: vertical` or `chapter-numerals: native`, since an unset language is English, which has neither; which set languages qualify stays a `story validate` check.
  - CI runs the validate-versus-schema property test on five more seeds; 400 seeds now find no disagreement.
- Names, aliases, watch words, style-sheet spellings, and voice phrases now match prose written in another Unicode form. ([#471](https://github.com/danjdewhurst/story-skills/issues/471))
  - An accented or voiced letter typed as one character (`é`, `が`) and the same letter typed as a base letter and a combining mark (`e` + U+0301, `か` + U+3099, as macOS and some input methods write it) used to miss each other in `story mentions`, the `named-not-listed` check in `story continuity`, `story names`, `story prose`, and `story voices`.
  - Both sides are now compared in NFC, and lines, columns, and excerpts still point at the file as written.
- `story names` no longer splits a Chinese, Japanese, Thai, Lao, Khmer, or Burmese name written without spaces into characters (or dictionary words). ([#453](https://github.com/danjdewhurst/story-skills/issues/453))
  - `story names 大` no longer clashes with a character called 大島源治, and 森田 no longer clashes with 森田遥.
  - Such a name is compared whole, and a space or an interpunct (`大島 源治`, `ジョン・スミス`, `哈利·波特`), or a bracketed reading (`王小明(John)`), parts it into words, the first of which is its given name.
  - The same given name is used by `story mentions`, which now also looks for `森田` in a character called `森田 ふみ`, and by `story prose`'s similar-names check and `story voices`.
  - Latin, Cyrillic, Korean, and other spaced names are unchanged.
- The CLI reference's command summary lists `ink` among the build formats, and `check` is in the page contents and the project paths table. ([#381](https://github.com/danjdewhurst/story-skills/issues/381))
  - A new test keeps the reference in step with the CLI: every command in the summary with its usage and section, the page contents, the project paths table, the commands that take `--json`, and every build format in the summary, the `--format` row and help, and the formats table.
- `--dry-run` in a series book no longer reports link errors the real run does not. ([#443](https://github.com/danjdewhurst/story-skills/issues/443))
  - The preview's temporary copy now has copies of the books linked through `follows` and `precedes` (and those its sibling books link to, up to the 100-book series limit) at the same relative paths, symlinks included, so links into a linked book resolve as they do in the project.
  - `doctor --fix --dry-run`, `rename`, and the other write commands report the same findings and exit code as the real run.
  - Linked books are only read; the preview writes none of them.
- README links now work in the installed npm package, and a new `exports` map in `package.json` stops deep imports of `src/`. ([#401](https://github.com/danjdewhurst/story-skills/issues/401))
  - The README links its banner, demo GIF, `CONTRIBUTING.md`, Code of Conduct, and `evals/README.md` with absolute GitHub URLs, so they no longer break when the README is read from the installed npm package, which does not ship those files.
  - `story-skills/package.json` and `story-skills/schemas/*.json` stay importable, and deep imports of `src/` now fail with `ERR_PACKAGE_PATH_NOT_EXPORTED`, since the `story` bin is the only supported interface.
  - `bun run check:package` now fails on a README link the tarball lacks.
  - All ten examples still ship, because the shipped docs and skills link to them.
- Markdown table cells keep a backslash before a `|`, and synopsis cuts no longer stall. ([#438](https://github.com/danjdewhurst/story-skills/issues/438))
  - Markdown table cells also escape any backslashes just before a `|`, so a name such as `Ann \| Bee` keeps its backslash in registries (`story reindex`), the narration pronunciation guide, and the metadata sheet instead of rendering as `Ann | Bee`.
  - A synopsis cut to its word budget no longer stalls on a run of heading and tab-only lines before the cut, which made the old trailing-line regex backtrack exponentially.
  - CodeQL skips the generated fallback bundle, which is built from the already-scanned `src/`, and the publish workflow uses the npm bundled with Node 24 instead of installing an unpinned one.
- File paths in output and registry links are written with forward slashes on Windows too, as on macOS and Linux. ([#378](https://github.com/danjdewhurst/story-skills/issues/378))
  - This covers `--json` output (`diagnostics[].file` and `data` fields such as `story wordcount` and `story timeline` files), text messages, and registry links, so output and `continuity/exemptions.md` entries no longer differ by platform.
  - CI now runs the test suite on Windows and macOS as well as Linux.
- `story validate` rejects a chapter or scene `date` that is shaped `YYYY-MM-DD` but is not a real calendar day. ([#374](https://github.com/danjdewhurst/story-skills/issues/374))
  - It reports `invalid-date` for dates such as `2024-13-45`, `2026-02-30`, or `2023-02-29`: `chapters/chapter-03.md date must be a real YYYY-MM-DD calendar day, got 2024-13-45`.
  - Before, only `story continuity` noticed, as a warning. Other date text, such as `Midwinter`, is still only a `story continuity` warning.
  - `deadline`, `publication-date`, and progress session dates were already checked.
- `story validate` warns about a misspelt frontmatter key in story.md and every entity file, not only `died-in`, `revived-in`, and continuity state entries. ([#373](https://github.com/danjdewhurst/story-skills/issues/373))
  - The tools ignore an unknown key, and its data is silently lost.
  - The `near-miss-key` warning catches case, `_` for `-`, a dropped hyphen, and small typos, such as `chapters/chapter-03.md has stauts; did you mean status?` or `arcs_advanced` for `arcs-advanced`.
  - Custom fields far from every known key, keys under four letters, keys another kind of file defines, and near misses whose intended key is also set stay quiet.
- Skill descriptions route requests more cleanly. ([#389](https://github.com/danjdewhurst/story-skills/issues/389))
  - genre-craft, discovery-drafting, and theme-craft read "asks about" instead of the ungrammatical "asks to" before a noun.
  - "Character arc" now triggers only character-management; theme-craft lists "thematic arc" instead and points character records back.
  - chapter-writing, discovery-drafting, story-init, and series-continuity gain NOT clauses, and chapter-writing ("write a scene") and scene-craft ("plan a scene") now point at each other.
- story-maintenance keeps one or two lines per command in `SKILL.md` and moves its check rules to the new `references/continuity-checks.md`. ([#388](https://github.com/danjdewhurst/story-skills/issues/388))
  - The rules behind its check commands (`continuity`, `clues`, `add clue`, `pacing`, `voices`, `prose`, `names`, `timeline`, `knowledge`, `context`, `passes`, `compare`, and `similarity`) move with every rule kept.
  - Its description now asks for "run the continuity, pacing, clue, voice, or name checks" rather than "check continuity" or "check pacing", and gains a NOT clause that sends judging a finding or revising the story to revision-continuity, plot-structure, voice-style, or genre-craft.
- The frontmatter parser reads more of standard YAML instead of rejecting or misreading it. ([#372](https://github.com/danjdewhurst/story-skills/issues/372))
  - Flow lists (`characters: [sera-voss, kael-voss]`) are lists, not one string; a `[TODO: author to supply]` placeholder stays text.
  - `|` and `>` block scalars, with `-` and `+` chomping, are read as YAML reads them.
  - List items may start at the beginning of the line, a list item's keys may sit at any indent as long as they line up, and comment lines and blank lines may sit between items.
  - `~` and `null` are empty values, not the text `~`.
  - A `#` after a space or tab starts a comment, so `title: The Bell # draft` is `The Bell` and `story reindex` no longer copies the comment into `chapters/_index.md`; a `#` inside quotes or straight after other text (`C#`) is kept.
  - In single-quoted strings `''` is read as `'`. A list item such as `- https://example.com` is a string, not a mapping.
  - YAML the parser still does not support, such as a nested mapping, a flow mapping, or an anchor, fails with the line number and an example of how to write it, such as `Unsupported frontmatter line: author: me (line 4). Nested fields are not supported. Write a list of key: value items, such as relationships: then   - character: sera-voss`.
  - Commands that rewrite frontmatter still keep unchanged entries byte for byte, keep comment and blank lines inside a list when an item changes, give new list items the list's own indent, write a changed flow list as a block list, and write a list inside a list item as a flow list instead of failing.
- The conventions every story skill follows move from the end of story-init's `SKILL.md` to story-maintenance's new `references/conventions.md`. ([#392](https://github.com/danjdewhurst/story-skills/issues/392))
  - They cover kebab-case ids, `characters` versus `mentions`, `died-in`, no generator scripts, and the rest, so a skill loaded on its own no longer misses them.
  - Every `SKILL.md` ends with a "Shared Conventions" section that links the file and repeats a one-line summary, which still applies when a skill is installed without story-maintenance.
- Skills that create or rename entities now run the whole maintenance loop. ([#391](https://github.com/danjdewhurst/story-skills/issues/391))
  - story-init ends with `story reindex .`, `story wordcount . --write`, `story links .`, and `story validate .` from inside the new project folder, instead of `story validate` alone, so a project made by hand gets its registries checked too.
  - verse-craft runs `story reindex .` after `story add matter` and passes the `.` path like the other skills.
  - plot-structure adds `story wordcount . --write` after scaffolding chapters and `story reindex .` after `story move`, publishing adds `story links .` after adding matter pages, and series-continuity adds `story reindex .` after carrying entity files into a book.
- A file the CLI cannot read is named once, by its path inside the project. ([#383](https://github.com/danjdewhurst/story-skills/issues/383))
  - It reads `chapters/chapter-05.md: is not valid UTF-8 ...` rather than `chapters/chapter-05.md: chapters/chapter-05.md is not valid UTF-8 ...`.
  - The same goes for a symlink (`<path>: Refusing to read through symlink`), a device or FIFO (`<path>: Refusing to read: not a regular file`), and a file over 5 MiB (`<path>: Refusing to read oversized file: ...`), which now start with the path.
  - A file without read permission reads `<path>: Cannot read: permission denied` instead of Node's `EACCES` message, and `story validate` no longer repeats a registry or `plot/timeline.md` read error with an absolute path.
  - A write through a symlink reads `<path>: Refusing to write through symlink`.

## [0.21.0] - 2026-10-04

### Added

- `story continuity`, `story knowledge`, and `story context` follow the paths of choices in a branching book. ([#358](https://github.com/danjdewhurst/story-skills/issues/358))
  - Once any chapter has `choices`, a chapter counts as later than another only when a path of choices leads from one to the other, so a death, revival, fact, or progression on one branch no longer reaches its sibling branches: a character killed on the fight branch may appear on the flight branch without a `posthumous-appearance`, and may learn there without a `posthumous-learning`.
  - A chapter two branches rejoin at is checked against both, so a character who dies on either branch is dead there, and a revival counts only when every path from the death passes through it.
  - Two chapters dated on different days still compare by date. Chapters in one loop, and chapters no path reaches, compare by date and then by number, as in a linear book.
  - `story knowledge` lists only facts learned on a path to `--at`; `story context` leaves out sibling branches' facts, scenes, threads, and deaths.
  - `continuity/state.md` is checked against the paths that lead to `current-chapter`, and the new `state-differs-by-path` warning reports an artifact those paths leave with different owners or locations, in place of a `state-object-drift` that no snapshot could fix; an `object-state` entry with a `since` after every branch's change, such as where they rejoin, settles it.
  - A character may list the same `fact` once per branch when neither `learned-in` chapter leads to the other.
  - A status progression on one branch is a `progression-death-conflict` when the character is dead there, even if another branch revives them. Progressions apply in the order of the paths, even where a path runs against the chapter numbers.
  - Linear books are unchanged, as are promise, question, and clue ledgers, the clock and route checks, and the `story series` and `story diagram` lifelines, which still read chapter numbers.

## [0.20.0] - 2026-10-04

### Fixed

- The continuity guide's opening now matches the checks. ([#350](https://github.com/danjdewhurst/story-skills/issues/350))
  - Reader-order ledgers (`planted`, `payoff`, `introduced`, and `resolved`) use chapter numbers, and deaths, revivals, progressions, knowledge, and object-state `since` history use story time when both chapters are dated.
- `chapter-writing` drafts from `story context`, which now carries the book's language, and opens no other project file for background. ([#342](https://github.com/danjdewhurst/story-skills/issues/342))
  - When context leaves items out to fit the budget, it reruns with a larger `--budget` or takes their filtered text from `--json` instead of opening the listed files, which hold later chapters too.
  - It no longer opens `continuity/state.md`, the timeline, the promise and question indexes, or active arc files while gathering context, which was undoing the spoiler boundary.
  - After drafting it runs `story continuity` with the other maintenance commands, in the same place discovery-drafting does, because `story next` can name continuity errors and still exit 0.
  - Registry rows, including `chapters/_index.md`, are left to `story reindex`.
- A `.story.lock` written on another machine is taken over once it is older than 10 minutes. ([#349](https://github.com/danjdewhurst/story-skills/issues/349))
  - A lock left by a killed container or cloud agent no longer blocks every later write.
  - A newer lock from another machine is left in place, and the command still tells you to delete `.story.lock`.
- `story context` estimates tokens in Chinese, Japanese, Thai, Lao, Khmer, and Burmese from the words `story wordcount` splits those scripts into. ([#340](https://github.com/danjdewhurst/story-skills/issues/340))
  - Before, it estimated from whitespace-separated runs instead.
  - Spaced text still costs 4 tokens per 3 words. Han and katakana, including the katakana long-vowel mark, cost 2 tokens per 3 characters; hiragana costs 1 per 2; each Thai, Lao, Khmer, or Burmese word costs 1.
  - The rates are added and rounded up once. The printed estimate line states those rates.
  - A long passage in one of those scripts now fills the budget and is listed under "Left out to fit the budget", where before a whole chapter counted as a couple of tokens.
- `story context` includes the book's language contract in story essentials. ([#343](https://github.com/danjdewhurst/story-skills/issues/343))
  - That is `language` (`en` when unset), `writing-mode` (`horizontal` when unset), `chapter-numerals` (`western` when unset), and `count-unit` (the unit the book is counted in, including the one its language implies).
  - They are properties of the book, so they are included at every chapter, as their own item ahead of the rest of `story.md`, so a tight budget does not drop them.
  - The `chapter-writing` and `reader-panel` skills say so.
- `story context` for a scene no longer includes a fact the POV character learns later in the same chapter. ([#344](https://github.com/danjdewhurst/story-skills/issues/344))
  - A `knowledge-state` entry whose `learned-in` is the target chapter is included only when an earlier scene's `state-changes` records that fact for the POV character, matched by `fact` id or by the same text aside from case, spacing, and a trailing full stop or exclamation mark, and labelled `reader-knowledge, learned in this chapter, scene N`.
  - Drafting the chapter still lists every fact known by the end of that chapter.
- `story continuity` checks location routes within each chapter `strand`, as it already checks the clock. ([#345](https://github.com/danjdewhurst/story-skills/issues/345))
  - A character at two places on the same date in two strands (the mill in `1990` at 09:00 and the keep in `2020` at 09:20) is no longer `route-too-fast`. Sightings inside one strand are still checked.
  - A journey that really crosses strands is not inferred: scene records have no field for it, so keep those scenes on one strand, or record an intentional finding in `continuity/exemptions.md`.
- `story continuity` warns `question-unanswered` when an open question has gone unanswered for twelve or more drafted chapters. ([#347](https://github.com/danjdewhurst/story-skills/issues/347))
  - The gap is counted the same way as the Chekhov gap for promises and clues (chapter files up to the latest drafted chapter, so a skip in the numbering and outline chapters scaffolded ahead do not inflate it).
  - A question introduced in a chapter still in `outline` does not age until that chapter is drafted.
  - The gap is wider than the three-chapter promise and clue gap, and the finding stays a warning, so a mystery's central question does not fail the check.
  - A deliberate hold is recorded in `continuity/exemptions.md` with `code: question-unanswered` and the question's file, the same way an unpaid promise is exempted; `severity` set to `off` for that code silences every one.
  - An unanswered question is still an error only when `story.md` is `status: complete` (`complete-with-open-question`).
- `story continuity` treats a `died-in` chapter that is still `status: outline` as a planned death, not one already in force. ([#346](https://github.com/danjdewhurst/story-skills/issues/346))
  - The character may stay `status: alive`, and a later chapter or scene may still list them. Learning in a later chapter is allowed too.
  - Drafting that chapter opens the dead window: the status must be `deceased`, a later cast is a `posthumous-appearance`, and later learning is `posthumous-learning`.
  - `story knowledge` is unchanged (a `learned-in` on an outline chapter still counts). `story series` and `story diagram` still count the planned death at the end of the book.
  - `story context` shows the character as `alive` in a later chapter until the death chapter is drafted; the death chapter itself still shows `dies in this chapter`.
- `story knowledge` and `story context` now use one rule for what a character knows. ([#341](https://github.com/danjdewhurst/story-skills/issues/341))
  - A fact counts when `learned-in` is not after the chapter in story time (by date when both chapters are dated, otherwise by chapter number), the same clock as deaths.
  - Each listed fact is marked `reader-knowledge` when that chapter has already been read, or the fact is pre-existing, and `character-knowledge` with `do not reveal` when the character learned it in a later-read flashback.
  - Context used to drop that second kind, so a drafter following `story context` wrote the character as not knowing their own past, while `story knowledge` printed the fact with no warning not to reveal it.
  - A fact learned later in story time stays out of both, including one the reader has already read in a flash-forward.
  - In `story context` those facts form their own `What <name> knows that the reader has not seen (do not reveal)` item, packed after the rest, so they never push other knowledge out of the budget and the reader panel can drop them whole.
  - Deaths are unchanged. `story knowledge --json` entries gain `audience` (`reader` or `character`).

## [0.19.0] - 2026-10-03

### Added

- Language packs keyed by `story.md` `language` now give `story prose`, `story voices`, and `story names` their word lists. ([#306](https://github.com/danjdewhurst/story-skills/issues/306))
  - They take their word lists (filter words, said-bookisms, `-ly` adverbs, speech verbs, contractions, stopwords, British and American spellings, and the titles stripped from a name) from a pack for the book's language, resolved from the BCP 47 tag (`fr-CA`, then `fr`, then a generic base pack).
  - Only English has word lists so far, and English output is unchanged.
  - In a book in another language, a check whose list the pack lacks is skipped instead of run with English words, so a French manuscript no longer gets English false positives: the text output prints a `Note:` line naming each skipped check and the language, and `--json` lists them in `data.skipped` (`[]` for English).
  - In `story voices`, lines are then attributed by action beats alone and `contractions` is `null`; a `story prose` baseline leaves out the skipped rates and signature words (`null` in `--json`), and `--json` adds `data.language`.
  - Packs are found from fixed tables, the same on every runtime: `eng` is English and `iw` Hebrew, an extlang tag such as `zh-yue` uses the `zh` pack, and a grandfathered tag such as `en-GB-oed` uses its modern form. A `language` that is set but not a valid tag (`fr_FR`) picks its pack by its first subtag, never English.
  - `story validate` now also accepts tags with one-character subtags, such as `ja-JP-u-ca-japanese`, and rejects no tag it accepted before.
  - The synopsis splits sentences with the book's pack.
  - `story import --language <tag>` splits the manuscript with that language's heading words and writes `language` to the new `story.md`; without it, an import into an existing project uses that project's language.
  - Exit codes are unchanged.
- Builds are typeset for the book's script. ([#312](https://github.com/danjdewhurst/story-skills/issues/312))
  - The script comes from the `language` tag's script subtag (`sr-Latn`, `zh-Hant`), else the language's usual script (`zh-TW` is Traditional Chinese, `ru` Cyrillic), else Latin, and a Latin-script book builds byte for byte as before.
  - The HTML review copy, print interior, and EPUB name serif font stacks for Japanese, Simplified and Traditional Chinese, Korean, Arabic, Hebrew, Devanagari, Thai, and Cyrillic and Greek (system fonts, then Noto, then `serif`); such an EPUB gains a `style.css`.
  - A script without capitals drops the print interior's small caps, enlarged first letter, and italic running heads.
  - The DOCX builds declare any `language` but `en` to Word (`w:lang`, with its East Asian or bidi language), use MS Mincho, SimSun, PMingLiU, Batang, Mangal, or Tahoma for the East Asian or complex-script slot, and mark a right-to-left book's paragraphs, runs, and section right to left, with bold and italic that reach Arabic and Hebrew text.
  - New `story.md` field `writing-mode: vertical` sets a Japanese, Chinese, or Korean book in columns, top to bottom and right to left: `writing-mode: vertical-rl` in the EPUB, HTML, and print CSS, `page-progression-direction="rtl"` on the EPUB spine and Kindle's `primary-writing-mode` meta, a print interior that opens from the right, and a vertical DOCX section.
  - `story validate` errors with `unsupported-writing-mode` when the language is not Japanese, Chinese, or Korean, and for traditional Mongolian, whose left-to-right columns are not supported yet; builds then ignore it.
  - Scripts are found from the same fixed alias tables as the language packs (`jpn` is Japanese, `zh-yue` Cantonese in Traditional characters), and Word gets the tag in its usual form.
- Chinese and Japanese books are counted in characters. ([#310](https://github.com/danjdewhurst/story-skills/issues/310))
  - A book whose `language` is `zh` or `ja` measures its length in characters (non-whitespace grapheme clusters, punctuation included, after the same markdown handling as word counts), and the new `story.md` field `count-unit: words | characters` overrides the language either way.
  - In such a book `story wordcount` prints characters, and `--write`, `story import`, and `story add chapter` record a new chapter field, `character-count`, beside `word-count`; `story validate` warns when either is stale (`stale-word-count`).
  - The new `target-characters` field, in `story.md` and chapters, is the target that `story progress`, `story report`, and `story context` read.
  - `story validate` checks it against per-form character ranges for the forms a source sets (flash, short story, novella, and novel; a novel has a minimum only): Chinese from the China Writers Association's Lu Xun and Mao Dun prize rules, Japanese from 400字 manuscript-sheet conventions and the Hoshi Shinichi Award's entry cap, documented with their sources and caveats in the [project format reference](docs/project-format.md#counting-in-characters).
  - `story init --form` writes it for a book linked to a Chinese or Japanese one. A target in the unit the book does not count in warns `unused-target`.
  - `story progress --log` records `characters` in each session, and sessions logged without them warn `session-without-characters`.
  - The chapter registry, `story pacing`, the metadata sheet, the Shunn title page, the print page estimate (characters per page for each trim), and the narration runtime (300 characters a minute) all use characters, and `story reindex` replaces the registry's old total heading when the unit changes.
  - The `--json` results of `report`, `pacing`, and `progress` gain `unit` and character counts beside the word counts (`characterCount`, `medianCharacterCount`, `targetCharacters`, null in a book counted in words); word counts keep their meaning, and targets and what is measured against them follow `unit`.
  - Word-based analysis stays in words. Text output for books counted in words, including every English book, is unchanged.
- Builds write every reader-facing string in the book's `language`. ([#311](https://github.com/danjdewhurst/story-skills/issues/311))
  - Chapter headings, the contents heading, the generated copyright page (`All rights reserved.`, `Published by`), the scene-break name screen readers announce, the EPUB cover alt text, landmark, and accessibility summary, the HTML review copy's title, note, and link names, the Shunn `by` and `Approximately N words` (or characters), the narration script's spoken credits, and the Fountain `Credit` and `Source` now come from the language pack.
  - They are translated for Arabic, Chinese (Simplified, and Traditional for `zh-Hant`, `zh-TW`, `zh-HK`, and `zh-MO`), Dutch, French, German, Hebrew, Hindi, Italian, Japanese, Korean, Persian, Polish, Portuguese, Russian, Spanish, Swedish, Turkish, and Ukrainian, with European Portuguese for `pt-PT` and Traditional Chinese for Cantonese (`yue`, `zh-yue`) and Classical Chinese (`lzh`); any other language keeps English.
  - Chapter headings follow each language's format (`Chapitre 1 : Titre` with a no-break space, `Глава 1. Название`, `第1章　風`).
  - A new `story.md` field, `labels`, overrides any label as a list of `- key: text` entries (`- chapter: Teil {n}`); `chapter-label` and `contents-label` still work and set the same labels.
  - `story validate` errors on a `labels` field of the wrong shape or a value that is not text, and warns about an entry that names no label (new warning code `unknown-label`); a blank entry other than `by` is ignored with a `blank-label` warning, and a `[TODO` entry with a `todo-placeholder` warning.
  - An `and` label that leaves out `{a}` or `{b}` joins authors with commas rather than dropping one.
  - The narration runtime uses the language pack's pace in the book's count unit: 155 words a minute in English as before, an estimate for most languages with labels (120 for German), 300 characters a minute for Chinese and Japanese, and the default for the unit (155 words or 300 characters) for Persian, Hindi, any other language, or a book whose `count-unit` differs from its pack's.
  - Text direction now reads language aliases as the packs do, so `fas` and `per` books are right to left.
  - The metadata sheet and the narration script's headings and notes stay in English. English builds are byte-identical.
- Spanish (`es`), French (`fr`), and German (`de`) word lists, so `story prose`, `story voices`, `story names`, and `story import` run in those languages. ([#315](https://github.com/danjdewhurst/story-skills/issues/315))
  - They run in their regional tags too (`es-MX`, `fr-CA`, `de-CH`). The lists cover filter words, said-bookisms, plain tags, stopwords, speech verbs and pronouns, sentence abbreviations (`Sra.`, `Mme`, `bzw.`), days and months, title words (`Don`, `Madame`, `Frau`), and import headings with spelled-out numbers (`Capítulo veintiuno`, `Chapitre vingt et un`, `Kapitel Einundzwanzig`, `Prólogo`).
  - Spanish and French count `-mente` and `-ment` adverbs, but not a word after an article, pronoun, or elision (`le moment`, `ils aiment`, `l'appartement`); German has no adverb ending, so its adverb check is skipped.
  - French inverted tags count as their verb (`dit-il`, `demanda-t-elle`), as do tags inside the speech (`« Viens, dit-il, nous partons. »`, `— Viens, dit Paul en souriant, nous partons.`) and after `?` or `!` in dash dialogue.
  - Import also reads ordinal-first headings (`Erstes Kapitel`, `1. Kapitel`, `Première partie`, `Primera parte`), unaccented Spanish headings, and Belgian and Swiss French numbers (`septante`).
  - Contractions are counted in German (`geht's`) but skipped in Spanish and French, whose contractions and elisions are compulsory.
  - German import leaves capitalised common nouns (`die Tür`, `Hoffnung`, `mit Kindern`) out of the name candidates while keeping names after a title, next to a speech verb, or after a relative pronoun (`Herr Jung`, `sagte Gretchen`, `die Frau, die Lena kannte`), and a German ordinal (`am 3. Mai`) no longer ends a sentence.
  - In those three languages any capital letter before a full stop is an initial (`É. Zola`).
  - Two new `style-sheet.md` fields, `add-words` and `replace-words`, add words to or replace any language pack list as `- list-name: word, word` entries or flow lists (`- filter-words: sintió, vio`, `- filter-words: [sintió, vio]`; `[]` empties a list), or supply lists for a language with no pack, which turns its checks on. `story prose`, `story voices`, `story names`, and `story import` into an existing folder read them.
  - Every word list now matches a straight or curly apostrophe alike.
  - `story validate` errors on a field of the wrong shape or a value that is not text, and warns about an entry that names no list (new warning code `unknown-word-list`).
  - English output is unchanged.
- Three example projects in other languages, a new guide, [Writing in other languages](docs/languages.md), and six new evals. ([#316](https://github.com/danjdewhurst/story-skills/issues/316))
  - Each example is a short story that passes every check and builds in every format: [`quatre-heures-dix-sept`](examples/quatre-heures-dix-sept/) in French (dialogue in guillemets with French no-break spaces, checked by the French word lists), [`kirimi-eki-no-wasuremono`](examples/kirimi-eki-no-wasuremono/) in Japanese (counted in characters, corner-bracket dialogue, `writing-mode: vertical`), and [`laysat-lil-bay`](examples/laysat-lil-bay/) in Arabic (right to left, Arabic punctuation).
  - The guide sums up what works in each language and script: counting, dialogue and sentences, which languages have word lists, build labels, fonts, direction and vertical text, ids, extending the checks from the style sheet, and adding a language pack.
  - The evals check drafting (chapter-writing) and line editing in French, Japanese, and Arabic.
  - The eval checker now counts each Chinese or Japanese character as a word, measures a Chinese or Japanese fixture in characters as `story wordcount` does, keeps word boundaries next to accented letters, matches phrases in unspaced scripts as substrings, runs `banned_regex` in Unicode mode, and accepts French spacing before `: ; ! ?` in a fixture with `language: fr`.
- Chapter numbers in native numerals, with a new `story.md` field, `chapter-numerals: western | native`. ([#333](https://github.com/danjdewhurst/story-skills/issues/333))
  - Set to `native`, it prints the numbers in chapter headings and in the contents of every build in the language's own numerals: Han numerals in Japanese (`第十二章`, `第二十一章`, `第百一章`) and Chinese (`第一百零一章`, with `萬` in Traditional), and the script's digits in Arabic (`الفصل ١٢`), Persian, Dari, Urdu, Pashto, and Azerbaijani and Uzbek in Arabic script (`۱۲`), Hindi and the other Devanagari languages (`१२`), Thai (`๑๒`), Bengali, the other Indic scripts, Lao, Khmer, Myanmar, Tibetan, Mongolian, Manipuri (Bengali and Meitei Mayek), and N'Ko.
  - The `chapter` label still places the number, and a title that only repeats it in either form is left out.
  - File names, EPUB ids, anchors, and paragraph labels keep 0-9. The numerals come from fixed tables, not the runtime's locale data, so builds stay byte-identical across machines.
  - `story validate` errors with the new code `unsupported-chapter-numerals` when the language has no numerals of its own (English, Korean, Hebrew), and builds then ignore the field.
  - The default, `western`, builds every book exactly as before.
  - The Japanese example, `kirimi-eki-no-wasuremono`, now sets `native`, so its vertical headings read `第一章` rather than a sideways digit.
  - See [Chapter numerals](docs/manuscripts.md#chapter-numerals).

### Changed

- Sentences and dialogue follow the book's language. ([#308](https://github.com/danjdewhurst/story-skills/issues/308))
  - `story voices` finds speech in the language's own quote marks: every language now reads guillemets (`« … »`, `‹ … ›`), low-high quotes (`„…“`, `„…”`, `‚…‘`), and corner brackets (`「…」`, `『…』`) as well as curly and straight quotes, while German and Danish read `»…«` (where `»` opens), Danish also `”…”`, Swiss German `«…»`, and Swedish and Finnish `”…”`, `’…’`, and `»…»` with an en or em dash for dialogue; all of these keep straight and curly quotes.
  - Speech is trimmed inside its marks (`« Viens »` is `Viens`).
  - Dash dialogue resumes after a tag the next dash closes, so in `—Ya voy —dijo ella—. Espera.` both `Ya voy` and `Espera.` are speech, in English too, while a dash in the narration after the tag (`—Go home —he said. The sky darkened—rain was coming.`) is not speech.
  - In Swedish and Finnish a dash after a finished line and before a capital starts a new line (`– Hej, sa Anna. – Kom hit.`), where elsewhere it is narration (`—Is it? —I asked.`).
  - Names in Chinese, Japanese, Thai, and the other unspaced scripts are found inside the surrounding text at word boundaries, so `「行こう」とミナは言った。` is attributed to Mina, and `voice-words` and `voice-avoid` phrases in those scripts match.
  - Questions and exclamations count `？`, `؟`, and `！`.
  - Sentences (in `story prose`, `story voices`, and the synopsis) also end at `؟`, `۔`, `।`, `॥`, and `።`; Spanish `¿` and `¡` open one.
  - A letter of a script without case (Arabic, Hebrew, Devanagari, CJK) starts one as a capital does, so Arabic, Hebrew, and Hindi paragraphs no longer count as one sentence.
  - French guillemets may be set off by spaces (`Il partit. « Quoi ? » demanda-t-il.` is two sentences).
  - After a full-width stop, `“` belongs to the sentence only when it closes an open quote, so `他走了。“等一下，”小明说。` is two sentences.
  - A synopsis list item ending in `।` or `؟` no longer gets a full stop added.
  - `story prose` leaves the language's quoted speech out of its narration counts.
  - English books read only curly and straight quotes as before, and their output is unchanged except for dash dialogue whose tag a second dash closes, and a synopsis list item ending in `…` or a closing quote, which no longer gets a full stop added.
  - See [Sentences and dialogue in other languages](docs/continuity.md#sentences-and-dialogue-in-other-languages).
- `story add`, `story rename`, and `story init` transliterate Cyrillic and Greek names and titles into ids. ([#313](https://github.com/danjdewhurst/story-skills/issues/313))
  - `story add character "Пётр"` writes `characters/petr.md` and `Ολυμπία` gives `olympia` without `--id`.
  - Cyrillic follows a simplified BGN/PCGN table shared by Russian, Ukrainian, Belarusian, Bulgarian, Serbian, and Macedonian letters; Greek follows a simplified ELOT 743. Both tables are in the [project format reference](docs/project-format.md#transliteration).
  - Ids stay ASCII. Names in other scripts (Chinese, Arabic, Hebrew, and the rest), and names with a Cyrillic or Greek letter the tables lack (Kazakh `қ`), still need `--id` with the same error as before.
  - Existing ids are never rewritten: the story id is still derived from the title and folder name without transliteration, and review-copy labels for unnumbered chapters are unchanged.
  - `story init` without `--dir` uses the transliterated title for the folder name when the title has no ASCII letters or digits (`voyna-i-mir`).
- The writing skills are language-aware. ([#314](https://github.com/danjdewhurst/story-skills/issues/314))
  - chapter-writing, discovery-drafting, scene-craft, voice-style, verse-craft, revision-continuity, line-editing, and reader-panel read `language` in `story.md` (default `en`) and draft, edit, and critique in that language.
  - Craft advice built on English word lists (filter words, -ly adverbs, *said* and said-bookisms, British and American spelling pairs) is labelled as English, and when `story prose` or `story voices` reports a check skipped for the book's language, the skill does that pass by reading.
  - story-init asks for the language and adds it to `story.md`, with `dialect: unspecified` in the style sheet for a book not in English; premise-workshop includes it in its brief.
  - New line-editing reference, `language-conventions.md`: dialogue and punctuation conventions by language (quote marks, dialogue dashes, spacing before punctuation, Spanish `¿` and `¡`, CJK brackets), used by line-editing and voice-style to fill the style sheet.
  - verse-craft scans verse in other languages by their own tradition: syllabic, quantitative, mora-based, or tonal, with rhyme conventions for French, Spanish, Chinese, and Japanese.
  - publishing covers Thema subjects alongside BISAC, ISBN agencies and legal deposit outside the English-speaking markets, retail routes outside the US and UK, fixed book prices, and rights starting from the book's own language. submission marks its query-letter, Shunn, and word-count conventions as the English-language market's, and premise-workshop's form lengths as English word counts.
  - adaptation notes that the 155 words per minute narration rate is English, and that pronunciation respellings follow the narrator's language.
- Thai, Lao, Khmer, and Burmese are counted word by word. ([#307](https://github.com/danjdewhurst/story-skills/issues/307))
  - They put no spaces between words, so a whole paragraph used to count as one word; each run of these scripts is now split with `Intl.Segmenter`'s dictionary, so `ฉันรักแมว` is three words.
  - The dictionary is the runtime's ICU data, so counts in these scripts can shift slightly between Node and Bun versions.
  - `story compare --anchor` now splits Chinese and Japanese a character at a time, as `wordcount` does, so an edited paragraph in those languages is found rather than reported as not found, and `compare` and `similarity` split the four Southeast Asian scripts the same way.
  - `similarity` now also reads the Katakana long-vowel mark `ー` as a word of its own, as `wordcount` does, so `ーa` is two words there rather than one.
  - The not-found excerpt of `compare --anchor` and the note link's quote in an HTML review copy give the first six words of a paragraph in these scripts rather than the whole paragraph, and skip punctuation-only tokens such as a dash when counting, and `story synopsis` cuts an over-budget paragraph in them at a word rather than dropping it.
  - Counts in every other script are unchanged.
- Names, titles, and words shown to the author sort in the book's language. ([#309](https://github.com/danjdewhurst/story-skills/issues/309))
  - That covers the narration build's pronunciation guide, unnumbered books in `story series` (when every book shares a language, regional variants such as `sv-SE` and `sv-FI` counting as one; English otherwise), the word lists in `story prose` and `story voices`, and `story import`'s entity candidates.
  - Swedish lists `Åsa` after `Zorn`, German files `Äpfel` with `Apfel`, and Turkish puts `çay` after `cuma`.
  - Words are lower-cased in the book's language before they are compared, including `story validate`'s check that a style-sheet `preferred` entry's `use` and `avoid` differ, and `build --format fountain` upper-cases names and places in it, so Turkish `iskele` becomes `İSKELE`.
  - The Shunn manuscript's word count (`--format shunn` and `docx --shunn`) is written as the language writes numbers, `12.300` in German, always with the digits 0 to 9; author-facing CLI reports are unchanged.
  - Ids (including POV ids in `story timeline`), file names, and number tie-breaks sort as before, and names the collator ranks equal are ordered by code point.
  - English output is unchanged.

### Fixed

- The eval checker no longer matches `required` and `banned` phrases from the middle of a word in scripts written with spaces. ([#334](https://github.com/danjdewhurst/story-skills/issues/334))
  - A phrase with no ASCII letter used to match anywhere as a substring, so French `à` matched inside *déjà*, Russian `кот` inside *скот*, and Persian `در` inside *بدر*.
  - Now only Chinese, Japanese, Thai, Lao, Khmer, and Myanmar phrases match as substrings.
  - Every other phrase must start at a word boundary; a Latin phrase must also end at one, allowing English inflections as before, while in other scripts the end stays open so case endings, plurals, and particles still match (`кот` in *кота*, `책` in *책을*).
  - A fixture with `language: ar` or `he` lets a phrase follow the prefixes Arabic and Hebrew join to a word (`مخطوطة` still matches *المخطوطة*, `ספר` matches *בספר*), and an Arabic final ة or ى match its forms before an ending.
  - Digits in any script keep a digit-only boundary. A mixed phrase bounds each end by its own script.
  - Every existing fixture gives the same results on its example drafts.
  - See [Phrase matching by script](https://github.com/danjdewhurst/story-skills/blob/main/evals/README.md#phrase-matching-by-script).
- Chinese build labels follow the same script as the book's typesetting. ([#329](https://github.com/danjdewhurst/story-skills/issues/329))
  - A tag's script subtag picks Simplified or Traditional first, then the region (Traditional for Taiwan, Hong Kong, and Macau, Simplified for mainland China and Singapore), then the language's usual script, so `zh-cmn-Hant` now gets Traditional labels (`目錄`) and `yue-Hans` and `lzh-Hans` Simplified ones (`目录`), as their fonts already were.
  - `yue-CN` and `lzh-CN` are now Simplified in labels and fonts, and `zh-Bopo` gets Traditional labels to match its fonts.
  - Mandarin and the other Chinese language codes (`cmn`, `wuu`, `hak`, `nan`, `gan`, `hsn`, `cjy`, `cdo`, `cpx`, `czh`, `czo`, `mnp`, with or without `zh-`) now use the Chinese pack, so their books get Chinese labels and are counted in characters rather than English labels and words.
  - English and every other language build as before.
- `story prose` watch words and avoided spellings, and `story voices` `voice-words` and `voice-avoid`, follow Turkish and Azerbaijani casing in a book in those languages. ([#324](https://github.com/danjdewhurst/story-skills/issues/324))
  - `ılık` counts `ILIK`, and `ince` counts `İnce` but not `ınce`, and a dotted capital I written as `I` plus a combining dot counts too.
  - Before, they matched by English casing whatever the language. Every other language matches as before.
- `story prose` watch words and `preferred` spellings now match in Chinese, Japanese, Thai, Lao, Khmer, and Burmese text, which puts no spaces between words. ([#332](https://github.com/danjdewhurst/story-skills/issues/332))
  - Before, they never matched there.
  - They match at the word boundaries `story wordcount` uses, as names and `voice-words` already did: a Chinese or Japanese word at any character, a Thai one only where the dictionary splits words, so `แม` is not counted inside `แมว`, nor `มว` inside `แ­มว`, which a soft hyphen keeps one word.
  - A kana followed by a combining dakuten (`か` plus U+3099, read as `が`) is not counted as the bare kana.
  - A watch word, avoided spelling, or `voice-*` phrase in any script now also counts directly beside Chinese, Japanese, Thai, Lao, Khmer, or Burmese text (`絶対` in `絶対OK`, `almost` in `東almost`); before, `story prose` counted no spaced-script word there, and an unspaced `voice-*` phrase never matched beside another script.
  - Text with no letters of those scripts counts as before.
- The Shunn DOCX build now writes each run's properties in the order the WordprocessingML schema sets. ([#312](https://github.com/danjdewhurst/story-skills/issues/312))
  - Before, it wrote bold and italic after the font size in each run's properties, against that order, which strict readers can reject.
  - Runs now list the font, bold, italic, then the size, so bold and italic Shunn runs change byte for byte; how Word shows them does not.

## [0.18.0] - 2026-09-29

### Added

- `reader-panel` skill: structured simulated reads of a chapter range by five personas. ([#293](https://github.com/danjdewhurst/story-skills/issues/293))
  - The personas are a target-genre reader, a line editor, a sensitivity persona that only flags passages for a human reader, a continuity-minded reader, and a first-page reader.
  - Each read is written to `feedback/round-{N}/{persona}.md` in the feedback-triage file shape with `source: simulated` and `persona`.
  - Personas read only the chapters in range, with `story context` for background.
  - `feedback-triage` labels a simulated round's synthesis, sorts its findings as single-reader, and treats its `ready` verdict as ready for human readers only.
- `story prose` compares chapters with the author's own prose. ([#292](https://github.com/danjdewhurst/story-skills/issues/292))
  - List files or folders of it as `samples` in `style-sheet.md`, such as an earlier book or approved chapters, read as `story similarity --against` reads them.
  - From them `prose` builds a profile: sentence length and spread, paragraph length, dialogue share, filter-word and adverb rates, and 20 signature words.
  - It then warns when a chapter drifts past fixed, documented tolerances in either direction (`prose-baseline-sentences`, `-paragraphs`, `-dialogue`, `-filter-words`, `-adverbs`).
  - The author's own rates replace the fixed `--max-filter-words` and `--max-adverbs` limits. Samples under 2,000 narration words warn `prose-baseline-small` and keep the fixed limits.
  - `--baseline false` turns the comparison off, `--json` adds `data.baseline` and `chapters[].baseline`, and `story validate` checks `samples` (`style-sample-missing`).
  - The `voice-style` and `line-editing` skills set samples and treat a drift as a prompt to reread.
- `story similarity [path] --against <file|folder|git-ref>` finds passages of chapter prose that share a run of words with other text. ([#291](https://github.com/danjdewhurst/story-skills/issues/291))
  - The other text can be earlier books, a previous draft, or a source.
  - Words are compared lowercased without punctuation, and each run of `--min-words` (default 8, at least 5, settable in `cli-defaults`) or more shared words is a `similarity-shared-passage` warning.
  - The warning gives the chapter's review-copy label, the reference's location, and the shared words, and the report adds per-chapter and total shares.
  - A folder with `story.md` is compared chapter by chapter; any other folder contributes its `.md`, `.markdown`, and `.txt` files; anything else is tried as a git ref, read as `compare --ref` reads one.
  - It supports `--json` and is advisory: it exits 0 unless `severity` promotes the warning.
  - The `editorial-review` skill runs it and says how to report shared text honestly: overlap is not plagiarism, and no match is not proof of originality.
- Standalone `story` binaries for writers without Node. ([#296](https://github.com/danjdewhurst/story-skills/issues/296))
  - They are built with `bun build --compile` for macOS (arm64 and x64), Linux (x64 and arm64), and Windows (x64).
  - Each release builds every binary on its own OS and smoke-tests it there (`--version` and `validate` on an example), and attaches the archives and a `story-skills_<version>_checksums.txt` to the GitHub release.
  - With a `HOMEBREW_TAP_DEPLOY_KEY` secret (an SSH deploy key on the tap), the release updates the formula in `danjdewhurst/homebrew-tap`, so `brew install danjdewhurst/tap/story-skills` installs the CLI.
  - CI builds and runs each binary on its own OS too.
  - The binaries report the same `story --version` as the npm package, which stays the primary channel.
- `story series` and `story diagram` read deaths recorded as status progressions, as `story continuity` does. ([#287](https://github.com/danjdewhurst/story-skills/issues/287))
  - Deaths and revivals are resolved once, in the new `src/deaths.js`, from `died-in`, `revived-in`, `status`, and status progressions in story order.
  - `story series` reads each earlier book's state at its end, in chronological order: a character killed by a progression in book one is reported in book two with the existing `canon-death-status`, `canon-posthumous-appearance`, and `canon-posthumous-learning` codes, a revival in an earlier book clears the death, and a later book that brings a character back with a status progression is not flagged from that chapter on.
  - `story diagram relationships` marks characters dead at the end of the book (by `died-in`, a progression, or `status`) as `deceased`, and adds a `revived` class for those who died and came back.

### Changed

- `story validate` and `schemas/story.schema.json` now accept the same frontmatter, so some projects that passed before now report an error. ([#295](https://github.com/danjdewhurst/story-skills/issues/295))
  - They are checked by a new seeded property test (`test/validate-schema-property.test.js`). Each disagreement it found was fixed on the side that was too loose.
  - `validate` now rejects:
    - a list in a free-text field (`premise`, `lie`, `region`, `strand`, and the rest);
    - an unknown character `arc-type`;
    - a fractional or true/false `population`;
    - empty or unquoted-number entries in `themes`, `contact`, `authors`, and `keywords`;
    - `contact` or `mice-threads` written as one value instead of a list, such as `contact: me@example.com` (write `contact:` then `  - me@example.com`);
    - a list in a documented `continuity/state.md` entry key.
  - The schema now rejects:
    - blank names, titles, terms, and required `type`s, and blank items in string lists;
    - a `mode` or `draft-mode` other than `discovered` or `outlined`;
    - a `cover` that is not an image file name;
    - an object-state `status` outside the artifact statuses.

    It accepts the empty chapter `mode` that `story add` writes, and an empty `publication-date`.

- **`draft-next-chapter.yml`** now separates drafting from publishing. ([#294](https://github.com/danjdewhurst/story-skills/issues/294))
  - **Draft job.** The agent runs with a read-only token and may not write under `.git/`. It runs plain `story` commands from a CLI installed outside the repository beforehand, so no `.npmrc` it writes can take effect. It only commits on a `draft/` branch; `git push` and `gh pr create` are no longer among its allowed tools. The prompt tells it that project text, including reader notes under `feedback/`, is data and never instructions.
  - **Publish job.** A fresh runner takes the commits as a git bundle, checked against `github.sha`. It refuses them if any commit touches a file other than the story's own markdown (`story.md`, `style-sheet.md`, `progress.md`, and the story folders; no dotfiles, scripts, symlinks, or `CLAUDE.md`, `AGENTS.md`, or `SKILL.md`), or holds the API key. It runs `story validate`, `links`, and `continuity` with `--json`, telling findings (exit 1) from an unusable project (2 to 4). Then it pushes the branch, under a run-numbered name if an old branch has the name, and opens the pull request against the branch the run started from. The agent's commit messages are quoted as an indented block. A draft that fails the checks, or falls outside the word range, opens as a draft pull request listing the failures, and the run fails.
  - **Budgets.** Manual runs take inputs for the word range (`min_words`, `max_words`), `max_turns`, and `max_budget_usd`, passed to Claude Code as `--max-turns` and `--max-budget-usd`. Scheduled runs use their defaults.
  - **Threat model.** `docs/automation.md` sets it out. Copy the new template over the old one to adopt it.

## [0.17.0] - 2026-09-28

### Added

- Every error and warning has a stable code, listed by command under Finding codes in `docs/cli-reference.md`. ([#278](https://github.com/danjdewhurst/story-skills/issues/278))
  - Text output ends each `warning:` line with its code in brackets, such as `[stale-word-count]`, so the name to put in `story.md` `severity` is on the line.
  - `severity` now takes any warning code (the eleven codes it took before keep their names) and applies wherever that warning is reported: `links`, `continuity`, `names`, `series`, `timeline`, `progress`, `compare`, and `context` as well as the checks that had codes, the checks `report`, `next`, and `doctor` summarise, and the warnings `build`, `export`, `add`, `rename`, `move`, and `remove` print, which exit 1 when one is promoted.
  - An entry naming an error code is rejected: errors cannot be demoted or turned off.
- `story build --format ink` writes a branching book as an ink story for Inky and inklecate. ([#281](https://github.com/danjdewhurst/story-skills/issues/281))
  - The story has the title, author, and IFID as global tags, one knot per chapter (`chapter-03` becomes `chapter_03`), a sticky `+ [text] -> knot` choice for each chapter choice, `-> END` for an ending, and a divert to the next chapter in a linear book.
  - Wrapped paragraph lines are joined, hard breaks kept, and prose and choice text escaped so ink prints them as text.
  - It shares the Twee build's rules and checks, and `test:examples` builds every example as ink twice and checks the builds match.
- `story continuity` reads character `status` progressions in story order. ([#280](https://github.com/danjdewhurst/story-skills/issues/280))
  - A progression to `deceased` with no `died-in` is treated as the death, so a later chapter or scene cast (`progression-deceased-in-cast`) or learning (`progression-deceased-learning`) warns, `character-state` tracking them at `current-chapter` warns (`state-tracks-dead-character`), and a status progression that contradicts `died-in` or `revived-in` warns (`progression-death-conflict`).
  - A progression to `deceased` after `revived-in` is checked as a second death.
  - A character dead before the story is no longer flagged in casts or learning from the chapter a status progression brings them back.
- Continuity exemptions match on a finding's `code`, `file`, and `chapter`, as well as `pattern`. ([#284](https://github.com/danjdewhurst/story-skills/issues/284))
  - An entry dismisses a finding when every key it sets matches, so `code: clock-backward` with `file: scenes/chapter-06-scene-01.md` dismisses that one finding without copying its text. Logs that use only `pattern` work as before.
  - An entry that names a warning's `code` also dismisses it wherever another command reports it, as `severity` does, and applies before `severity`.
  - `story continuity` findings about a chapter, scene, learning event, or dated scene carry a `chapter`, and `--json` diagnostics gain `chapter` and, when dismissed, `exemptionIndex`, the matching entry.
  - `story validate` checks the new keys (`exemption-unknown-code`, `exemption-code-not-dismissible`, `exemption-file-not-relative`, `exemption-too-broad` for an entry with only a `code`, or only a `file` or `chapter`, `exemption-misspelled-key`, `exemption-chapter-not-carried`) and warns (`stale-exemption`) about a `file` or `chapter` that names nothing.
  - `rename` and `move` carry `file` and `chapter`, and `remove` warns about them.
  - The `the-gull-rock-light` example has an exemptions log.

### Changed

- **Breaking:** `--json` results are `apiVersion` `story/v2`. ([#278](https://github.com/danjdewhurst/story-skills/issues/278))
  - `diagnostics[].code` is now the finding's rule code (such as `missing-reference`) instead of the check that raised it, which moves to a new `check` field.
  - `file` comes from the finding rather than the start of its message.
  - A command that fails before producing a result is coded `usage-error`, `unusable-project`, `write-refused`, or `command-failed`.
  - A script that read `code` as the check name reads `check` instead.

### Fixed

- `story next` counts a chapter with no `word-count`, or one declaring `1 word`, only under its word-count action, not also as a validation warning to review. ([#278](https://github.com/danjdewhurst/story-skills/issues/278))

## [0.16.0] - 2026-09-27

### Added

- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), and this changelog.
- `plot-structure` Snowflake Method reference: the ten steps from a one-sentence summary to a first draft. ([#267](https://github.com/danjdewhurst/story-skills/pull/267))
  - Each step is mapped to `story.md`, character, arc, and scene files and the `story` commands that scaffold and check them.
- `story init` and `story import` write a `.gitignore` when the project has none. ([#271](https://github.com/danjdewhurst/story-skills/pull/271))
  - The `.gitignore` lists `dist/`, story's leftover lock and temporary files, and OS and editor files.
  - They print a note when a kept `.gitignore` does not ignore `dist/`.
- `story prose -` and `story voices -` check a passage piped to stdin against the project's style sheet and characters. ([#270](https://github.com/danjdewhurst/story-skills/pull/270))
  - `story import -` splits a manuscript piped to stdin; import also refuses a chapter that would come out over the 5 MiB read limit.
- `--json` on 14 commands prints one versioned result object described by `schemas/result.schema.json`. ([#269](https://github.com/danjdewhurst/story-skills/pull/269))
  - The commands are `validate`, `links`, `continuity`, `series`, `report`, `next`, `doctor`, `knowledge`, `progress`, `timeline`, `prose`, `pacing`, `clues`, and `voices`.
  - The object has `apiVersion`, `command`, `ok`, `data`, `diagnostics`, and `writes`.
- Optional `cli-defaults` and `severity` fields in `story.md`, checked by `story validate`. ([#273](https://github.com/danjdewhurst/story-skills/pull/273))
  - `cli-defaults` holds default flags per command (a command-line flag always wins); `severity` holds named warnings promoted to errors or turned off.
  - `story prose` gains `--max-filter-words`, `--max-adverbs`, and `--max-bookisms`.
- Optional `progressions` on characters, locations, and factions: changes to a single-value field from a chapter on. ([#274](https://github.com/danjdewhurst/story-skills/pull/274))
  - Each sets `from`, `field`, and `value`, resolved in story time so a later change stays out of earlier chapters.
  - `story validate` and `story links` check them, `story move`, `rename`, and `remove` keep them current, and `story knowledge --at` (and its `--json` data) shows the changes that apply by that chapter.
- `story build --format fountain` writes a Fountain screenplay scene skeleton from the scene records. ([#272](https://github.com/danjdewhurst/story-skills/pull/272))
  - The skeleton has a title page, a section per chapter, and one `INT./EXT.` scene heading per scene with source and cast notes, no prose.
  - An optional `setting` field (`interior`, `exterior`, or `both`) on locations and scenes supplies the `INT.` or `EXT.`.
- Branching stories: optional `choices` (`text`, `to`) on chapters and `ifid` in `story.md`. ([#277](https://github.com/danjdewhurst/story-skills/pull/277))
  - They are checked by `story validate` and `story links` (choices to missing chapters, chapters no choice path reaches) and kept current by `story move` and `remove`.
  - `story build --format twee` writes them as a Twine story in Twee 3 with a stable IFID.
- `story context <chapter-or-scene-id>` packs the drafting context for a chapter or scene into an estimated token budget. ([#275](https://github.com/danjdewhurst/story-skills/pull/275))
  - The context is the outline and cast, `story.md` essentials and style-sheet rules, the POV character's knowledge, state, and progressions, character cards, locations, open promises, clues, and questions, and recent scene summaries, with nothing from later chapters.
  - It takes `--budget`, `--scenes`, and `--json`.
  - `chapter-writing` and the draft-next-chapter workflow use it.

### Changed

- **Breaking:** failures now exit with distinct codes instead of always `1`. ([#276](https://github.com/danjdewhurst/story-skills/pull/276))
  - The codes are `1` for findings (a check's `error:` lines, unchanged), `2` for a usage error, `3` for a folder that is not a usable story project, and `4` for a refused or failed write.
  - `--json` runs exit the same way, and `ok` is `true` only on exit `0`.
  - `story validate || exit 1` and the CI templates still fail on any error; scripts that tested for exactly `1` on a bad flag, a missing project, or a refused write need the new code.
- `bun run release` refuses to run while `CHANGELOG.md` has no entries under `Unreleased`, and moves those entries into a dated section for the new version in the release commit.
- `bun run check:metadata` fails when `CHANGELOG.md` has no section for the current package version.
- The npm package now includes `CHANGELOG.md`.

### Fixed

- `story build --out` and `story init --dir` pointing at a folder the file system will not create (one under `/proc`) exit `4` naming that folder instead of hanging at 100% CPU. ([#279](https://github.com/danjdewhurst/story-skills/issues/279))

## [0.15.0] - 2026-09-27

### Added

- `verse-craft` skill: write, scan, and revise verse with every line's stresses and the rhyme scheme shown. ([#253](https://github.com/danjdewhurst/story-skills/pull/253))
  - It covers limericks, sonnets, haiku, villanelles, ballads, song lyrics, rhyming picture-book text, and verse inside a story.
  - Includes forms, meter-and-scansion, and rhyme references and a `verse-limerick` eval fixture.

### Fixed

- `story links` checks markdown links in front and back matter page bodies, so a broken link in an epigraph credit or also-by page no longer passes silently. ([#254](https://github.com/danjdewhurst/story-skills/pull/254))
- Body link checks read link targets with a title (`a.md "Title"`) or in angle brackets (`<a.md>`), in matter pages, the timeline, and arc files.
- A matter file removed after the project scan is reported as an error instead of crashing the command.

## [0.14.0] - 2026-09-27

### Added

- `story compare --anchor <label>` finds where a paragraph cited from an earlier review copy is now. ([#252](https://github.com/danjdewhurst/story-skills/pull/252))
  - The flag is repeatable, with `--ref` or `--against`.
  - It matches by exact text first and then by the most similar paragraph.
- `story build --format html --note-url <url>` adds a "Note" link beside each paragraph label, prefilled for the manuscript-note issue form.
  - The `review-copy.yml` template passes it.

### Changed

- The feedback-triage and editorial-review skills and the docs use `compare --anchor` in place of the manual worktree procedure.

### Fixed

- `compare --anchor` matches repeated identical paragraphs one to one, so two copies never both claim the one that survived.
- `--note-url` puts the prefill query before any `#fragment`.
- `compare --ref` skips tree entries with a backslash or colon, or that resolve outside its temporary folder.

## [0.13.0] - 2026-09-27

### Added

- Continuity models resurrection (`revived-in`), planned deaths (`died-in` on an outline chapter), and posthumous narrators.
  - It also models object-state histories and loss windows, and compares dated chapters in story time.
  - `story continuity` cross-checks `continuity/state.md` against scene state changes.
- Builds keep markdown hard breaks and set blockquotes as block quotations in every format, for verse.
- Chapter `numbered: false`, so a Prologue or Epilogue builds under its title alone.
  - `story import` sets it for Prologue-style and `{.unnumbered}` headings.
- `story.md` `chapter-label` and `contents-label` for non-English editions.
- `story build --format html --stamp <label>` prints a build label in the review copy; the `review-copy.yml` template stamps the date and commit.
- Series `series-title`, `book-number` values of 0 and decimals (such as 1.5), and new series checks.
  - The new checks are pronunciation drift, artifacts destroyed in an earlier book, and dead characters learning facts.
- `story validate` warns about `[TODO` markers left in chapter prose.
- `story continuity` warns when a `status: cut` character is still in a cast, an arc, or a relationship.

### Changed

- Write commands (`add`, `rename`, `remove`, `move`, `reindex`, `migrate`, `wordcount --write`) hold a `.story.lock` project lock.
  - A second command waits up to 10 seconds (`STORY_LOCK_WAIT_MS`), then refuses with nothing changed.
- `rename`, `remove`, and `move` check that every file they write is writable before the first write, and update `continuity/exemptions.md` patterns that name the old id.
- Word counts treat each Han, Hiragana, and Katakana character as one word.
- Shunn builds use the short-story layout for `form: short-story` and `flash`.
- `--out` never replaces an existing file in `feedback/`, `submission/`, `publishing/`, or `adaptations/`.
- Skill instructions corrected after an end-to-end walkthrough, including dating scenes so the clock and route checks run, and recording deliberate findings in `continuity/exemptions.md`.

### Fixed

- `story clues` counts a clue as planted or revealed only when its status says so and the chapter exists.
- `story compare` pairs a chapter moved by `story move` with its old id.
- The continuity clock and route checks read named times the same way, so they warn only about orders that are impossible on every reading.
  - A character at two places at the same exact time is an error even when no route joins them.
- The still-planned and payoff-passed warnings read the named chapter's own status, so an outline chapter never triggers them.
- A retitled story's validation error points at `story reindex`.

## [0.12.0] - 2026-09-27

### Added

- `story add` and `story rename` take `--id`, so entities with names outside ASCII (Cyrillic, CJK, Greek, Arabic, Hebrew, Devanagari) get a usable kebab-case id.

### Changed

- EPUB and DOCX builds deflate archive entries and set the ZIP UTF-8 name flag. The example EPUBs are 39 to 53 percent smaller.
- The committed fallback is built with the Bun version pinned in `package.json`.

### Fixed

- Fixes for 143 open bug issues; see [#250](https://github.com/danjdewhurst/story-skills/pull/250) for the full list.
  - They were spread across import, continuity and timeline, write safety, `add`/`rename`/`remove`/`move`, series and init, markdown extraction and word counts, builds and exports, analysis commands, validation, and the repository scripts.
- Three sorts that used the machine's locale now use a pinned one, so their order does not depend on the machine.
- `check:fallback` and `bun run release` report a missing Bun instead of crashing.

## [0.11.0] - 2026-09-25

### Added

- `story move` renumbers chapters and moves scenes. ([#42](https://github.com/danjdewhurst/story-skills/pull/42))

## [0.10.7] - 2026-09-25

### Fixed

- `story import` no longer duplicates bare chapter headings, and `rename` and `remove` can be resumed after a failure. ([#40](https://github.com/danjdewhurst/story-skills/pull/40), [#41](https://github.com/danjdewhurst/story-skills/pull/41))

## [0.10.1] to [0.10.6] - 2026-09-25

Six patch releases fixing regressions and gaps found by testing each previous release: symlink reads and quadratic scans (0.10.2), scale problems (0.10.3), the route check (0.10.4), `rename` for skill notes (0.10.5), and `story voices` (0.10.6). 0.10.1 made the copied fallback CLI run on any Node version and added `templates/` and `examples/` to the npm package. See the [GitHub releases](https://github.com/danjdewhurst/story-skills/releases) for each one.

## [0.10.0] - 2026-09-25

### Changed

- Every command rejects positional arguments and flags it does not read.
  - `build` rejects `--trim` without `--format print` and `--shunn` without `--format docx`.
- `story export` writes to `dist/manuscript.md` by default.
- Commands that read the whole project refuse to run while a project file fails to parse.
- `--out` refuses project source paths such as `chapters/` or `story.md`.
- `story init` accepts a title with no ASCII letters when `--dir` is given.
- A promise or clue can name a chapter that does not exist yet.
- `adversary` and `in-law` relationships are symmetric, and `former-supervisor` / `former-subordinate` is a new inverse pair.

## [0.9.0] to [0.9.2] - 2026-09-25

0.9.0 added craft checks, new skills, and publishing builds, rewrote `docs/` as a complete guide, and sorted `story next` and `story doctor` actions by priority. 0.9.1 and 0.9.2 updated version examples in the docs and taught the release script to bump them.

## [0.8.0] to [0.8.2] - 2026-09-24

Published the package to npm (with trusted publishing from 0.8.2), added the README demo and plugin assets, and fixed the `story` bin declaration.

## [0.7.0] - 2026-09-22

Added the style sheet, prose lint, front and back matter, research, timeline, progress, and compare features, `story --version`, validation of the examples against the JSON schema, and a Node 18/20/22 test matrix. The CLI moved to command and option registries.

## [0.6.0] - 2026-09-20

Fixes from a full review across the CLI, schema, docs, and CI.

## [0.5.0] - 2026-09-20

Added the eval harness for the fiction-writing skills, five new skills, new CLI checks, and genre packs.

## [0.4.0] - 2026-09-16

Added series support: linking sequels and prequels. Fixes from a full-project review.

## [0.3.2] - 2026-09-01

Added the release script. `rename` and `remove` no longer corrupt prose and unrelated fields.

## [0.3.1] - 2026-09-01

First tagged release.

[Unreleased]: https://github.com/danjdewhurst/story-skills/compare/v0.30.0...HEAD
[0.30.0]: https://github.com/danjdewhurst/story-skills/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/danjdewhurst/story-skills/compare/v0.28.0...v0.29.0
[0.28.0]: https://github.com/danjdewhurst/story-skills/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/danjdewhurst/story-skills/compare/v0.26.1...v0.27.0
[0.26.1]: https://github.com/danjdewhurst/story-skills/compare/v0.26.0...v0.26.1
[0.26.0]: https://github.com/danjdewhurst/story-skills/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/danjdewhurst/story-skills/compare/v0.24.1...v0.25.0
[0.24.1]: https://github.com/danjdewhurst/story-skills/compare/v0.24.0...v0.24.1
[0.24.0]: https://github.com/danjdewhurst/story-skills/compare/v0.23.2...v0.24.0
[0.23.2]: https://github.com/danjdewhurst/story-skills/compare/v0.23.1...v0.23.2
[0.23.1]: https://github.com/danjdewhurst/story-skills/compare/v0.23.0...v0.23.1
[0.23.0]: https://github.com/danjdewhurst/story-skills/compare/v0.22.1...v0.23.0
[0.22.1]: https://github.com/danjdewhurst/story-skills/compare/v0.22.0...v0.22.1
[0.22.0]: https://github.com/danjdewhurst/story-skills/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/danjdewhurst/story-skills/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/danjdewhurst/story-skills/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/danjdewhurst/story-skills/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/danjdewhurst/story-skills/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/danjdewhurst/story-skills/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/danjdewhurst/story-skills/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/danjdewhurst/story-skills/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/danjdewhurst/story-skills/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/danjdewhurst/story-skills/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/danjdewhurst/story-skills/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/danjdewhurst/story-skills/compare/v0.10.7...v0.11.0
[0.10.7]: https://github.com/danjdewhurst/story-skills/compare/v0.10.6...v0.10.7
[0.10.6]: https://github.com/danjdewhurst/story-skills/compare/v0.10.5...v0.10.6
[0.10.1]: https://github.com/danjdewhurst/story-skills/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/danjdewhurst/story-skills/compare/v0.9.2...v0.10.0
[0.9.2]: https://github.com/danjdewhurst/story-skills/compare/v0.9.1...v0.9.2
[0.9.0]: https://github.com/danjdewhurst/story-skills/compare/v0.8.2...v0.9.0
[0.8.2]: https://github.com/danjdewhurst/story-skills/compare/v0.8.1...v0.8.2
[0.8.0]: https://github.com/danjdewhurst/story-skills/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/danjdewhurst/story-skills/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/danjdewhurst/story-skills/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/danjdewhurst/story-skills/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/danjdewhurst/story-skills/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/danjdewhurst/story-skills/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/danjdewhurst/story-skills/releases/tag/v0.3.1
