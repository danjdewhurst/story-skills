# Skills catalogue

This page is for writers and agent operators who want to know what each of the 25 Story Skills does and which one to reach for. For every skill it covers when an agent picks it up, which files it reads and writes, which `story` commands it runs, and the reference files it loads.

**On this page**

- [How skills work](#how-skills-work)
- [Which skill do I want?](#which-skill-do-i-want)
- [How the skills fit together](#how-the-skills-fit-together)
- [Skills at a glance](#skills-at-a-glance)
- Skill details: [Setting up](#setting-up) · [Planning](#planning) · [Drafting](#drafting) · [Revising and reviewing](#revising-and-reviewing) · [Sending it out](#sending-it-out) · [Series](#series) · [Maintenance](#maintenance)
- [Companion skill: blue-pencil](#companion-skill-blue-pencil)
- [Testing skill changes](#testing-skill-changes)

## How skills work

Each skill is a folder under [`skills/`](../skills/) containing a `SKILL.md` file and, usually, a `references/` folder. The `SKILL.md` frontmatter has a `name` and a `description`. The description names the tasks the skill handles. Your agent matches your request against these descriptions to decide which skill to load. You don't need to name a skill. Asking in plain words is enough, though naming one ("use the scene-craft skill") also works.

Each **Triggers** line quotes phrases from the description. **Examples** show other ways to ask. Most descriptions include a "NOT for" clause that directs neighbouring requests elsewhere. That is why similar-sounding requests can land on different skills: "premise" goes to premise-workshop but "controlling idea" to theme-craft, "pacing" and "sagging middle" go to plot-structure but "chapter hook" to scene-craft, "voice fingerprints" goes to voice-style but "everyone sounds the same" to line-editing, "choose your own adventure" goes to interactive-fiction but "turn the book into Ink or Twine" to adaptation, and "pitch my series" goes to series-continuity but "pitch" to submission. The **Triggers**, **Examples** and **Not for** lines below illustrate these distinctions, and [`test/skill-conventions.test.js`](https://github.com/danjdewhurst/story-skills/blob/main/test/skill-conventions.test.js) checks that no two skills claim the same phrase and that each **Triggers** line matches its skill's description.

Once loaded, a skill tells the agent what to read, what to ask you, which files to edit, and which maintenance commands to run afterwards. Keep each skill’s `references/` folder with it. The agent reads the relevant procedures, templates and craft guidance as needed.

The skills split the work the same way throughout:

- **Skills make the creative decisions**, and they ask you before inventing canon.
- **The `story` CLI does the mechanical work**: validation, registry rebuilds, word counts, link and continuity checks. See the [CLI reference](cli-reference.md).
- **Story content is plain markdown.** Agents write chapters and entity files directly. They never create project-local build or generator scripts to emit story files.

This page is the reference: triggers, files read and written, CLI commands, and reference files for each skill. [Writing workflows](writing-workflows.md) shows the same skills in use, step by step. The **CLI** line for each skill lists which commands it runs; what each command does and when to run it is covered once, in [the maintenance loop](writing-workflows.md#the-maintenance-loop) and [When to run what](continuity.md#when-to-run-what).

### Focused prompts

If your assistant cannot open files, you can give it a skill and the reference material for one task. From a Story Skills repository checkout with Node 18 or later, list the tasks and print one prompt:

```shell
node scripts/skill-prompt.js --list
node scripts/skill-prompt.js chapter-writing/passage
```

Copy the Markdown output into your assistant. Supply your brief and the approved story context separately. For example, use `chapter-writing/passage` with the packed chapter context, or `line-editing/passage` with a passage and its style sheet. Both passage tasks assume agreed dialogue and punctuation rules. If these are missing, supply the relevant row from the [language guide](../skills/line-editing/references/language-conventions.md) and agree on the rules first. The script reads the skill and its guides. It never reads your book, calls a model or writes files.

Use `research/note` for desk research, interview plans and site visits. For transcripts or expert reviews, also supply the [fieldwork guide](../skills/research/references/interviews-and-site-visits.md). Remove private details before you share material.

Each prompt includes the entire skill, including approval and maintenance rules. The selected guides cover only the named task. If you expand the scope, give the assistant the additional guides before it continues. Use the full installation for project work that requires file access. Installed agents can already read individual sections, so the savings depend on what they would otherwise open.

### Finding the CLI

Every skill that runs maintenance looks for the CLI in the same order:

1. `story <command>`, when the npm package is installed
2. `node ../story-maintenance/scripts/story.js <command>`, the bundled fallback, resolved relative to the skill folder
3. `node <checkout>/bin/story.js <command>`, only when the user names a Story Skills repository checkout or the agent is working in one

The agent gives the script in forms 2 and 3 as an absolute path and runs it with Node from the folder it would run `story` from: the story project folder, so `.` is the project, or for `init` and `import` the folder that will hold the new project. It does not use Bun there, which would load that folder's `bunfig.toml` and `.env`. Every skill words this the same way, and [`test/skill-conventions.test.js`](https://github.com/danjdewhurst/story-skills/blob/main/test/skill-conventions.test.js) checks it.

`story-maintenance` itself uses `node scripts/story.js`, because the fallback sits inside its own folder. The fallback is a single Node file with no dependencies, so copied skill installs work without npm:

```shell
$ node skills/story-maintenance/scripts/story.js --version
0.29.0
```

If none of the three is available, skills fall back to doing the registry, backlink, and word-count checks by hand. Agents run the CLI where it is installed and never copy `story.js` into your story project.

### Stories in other languages

Every skill that drafts, edits, or critiques prose reads `language` in `story.md` (a BCP 47 tag such as `fr`, `es-MX`, or `ja`; a missing field means `en`) and works in that language: chapter-writing, discovery-drafting, scene-craft, voice-style, verse-craft, revision-continuity, line-editing, and reader-panel. story-init asks for the language, and premise-workshop includes it in its brief. Craft advice built on English word lists (filter words, -ly adverbs, *said* and said-bookisms, British and American spelling pairs) is labelled as English in the skills and their references: for another language the skills keep its aim and apply that language's own conventions. When `story prose` or `story voices` reports a check skipped for the book's language, or a check plainly does not fit it, the skill does that pass by reading. Dialogue and punctuation conventions by language (quote marks, dialogue dashes, spacing before punctuation, Spanish `¿` and `¡`, CJK brackets) are in line-editing's [`language-conventions.md`](../skills/line-editing/references/language-conventions.md), which voice-style uses to fill the style sheet. submission, publishing, and adaptation mark which of their figures and practices belong to the US and UK English-language market.

## Which skill do I want?

| You want to... | Skill | Try saying |
|----------------|-------|------------|
| Turn a spark into a tested premise, choose a form, or brainstorm titles | [premise-workshop](#premise-workshop) | "I have an idea for a story" |
| Start a new book from scratch | [story-init](#story-init) | "Start a new story" |
| Extract records from imported chapters | [manuscript-bible](#manuscript-bible) | "Build a bible from my draft" |
| Turn an existing manuscript into a project | [story-maintenance](#story-maintenance) (`story import`) | "Import my draft" |
| Add or change a character, relationship, or family tree | [character-management](#character-management) | "Create a character" |
| Build a place, magic system, faction, or object; set travel times, a calendar, or naming rules; add a glossary term | [worldbuilding](#worldbuilding) | "Design a magic system" |
| Choose a story structure, plan arcs, track foreshadowing, fix a sagging middle | [plot-structure](#plot-structure) | "Create a plot arc" |
| Work out what the book is about, or design the antagonist | [theme-craft](#theme-craft) | "What's the controlling idea?" |
| Follow a genre's rules: fair-play clues, romance beats, a ticking clock | [genre-craft](#genre-craft) | "Plan a fair-play mystery" |
| Check real-world facts, plan interviews or site visits, and record sources | [research](#research) | "Fact-check the sailing in chapter 4" |
| Draft the next chapter from an outline | [chapter-writing](#chapter-writing) | "Write the next chapter" |
| Draft without an outline and tidy the bible afterwards | [discovery-drafting](#discovery-drafting) | "I want to discovery-write" |
| Fix a flat scene, an info dump, an opening, or a chapter ending | [scene-craft](#scene-craft) | "Fix the info dump in chapter 2" |
| Keep spelling, voice, and house style consistent, or lint prose | [voice-style](#voice-style) | "Set up a style sheet for this book" |
| Write a poem, limerick, or song, check that verse scans, or make a poetry collection | [verse-craft](#verse-craft) | "Does this limerick scan?" |
| Plan, draft, or revise a branching or choose-your-own-adventure book whose chapters carry choices | [interactive-fiction](#interactive-fiction) | "Plan where the branches rejoin" |
| Revise or continuity-check existing chapters, or work through revision passes | [revision-continuity](#revision-continuity) | "Continuity-check chapter 3" |
| Line edit, copyedit, proofread, or make the voices distinct | [line-editing](#line-editing) | "Line edit chapter 3" |
| Get a simulated first read before human readers see the draft | [reader-panel](#reader-panel) | "Give me a simulated beta read" |
| Process notes from alpha or beta readers, or send them a review copy | [feedback-triage](#feedback-triage) | "Triage the beta feedback" |
| Brief a sensitivity reader, clear permissions, disclose AI use, or work with an editor or co-author | [editorial-review](#editorial-review) | "Do I need a sensitivity reader?" |
| Write a sequel, prequel, or companion book, or pitch a series | [series-continuity](#series-continuity) | "Start a prequel to The Last Ember" |
| Query agents, submit short stories to magazines, order a collection, write a blurb, or track submissions | [submission](#submission) | "Help me query agents" |
| Self-publish: ISBNs, metadata, print interior, launch, rights | [publishing](#publishing) | "Help me self-publish this book" |
| Make an audiobook script, screenplay, picture book, comic, or translation, or turn a linear book into an interactive edition | [adaptation](#adaptation) | "Make an audiobook narration script" |
| Find out what a character knew at a given chapter | [story-maintenance](#story-maintenance) (`story knowledge`) | "What did Kael know by chapter 4?" |
| Validate, reindex, count words, export, build, or draw a diagram | [story-maintenance](#story-maintenance) | "Validate my story project" |

## How the skills fit together

Most books move through the skills roughly in this order. `story-maintenance` runs underneath all of them, and `scene-craft`, `voice-style`, `verse-craft`, `research`, and `editorial-review` are used whenever they are needed rather than at one fixed point.

```mermaid
flowchart LR
    pw[premise-workshop] --> init[story-init]
    bible[manuscript-bible] --> plan
    init --> plan
    subgraph plan [Plan]
        chars[character-management]
        world[worldbuilding]
        plot[plot-structure]
        theme[theme-craft]
        genre[genre-craft]
    end
    plan --> draft
    subgraph draft [Draft]
        cw[chapter-writing]
        dd[discovery-drafting]
        ifc[interactive-fiction]
    end
    draft --> rev[revision-continuity]
    rev --> le[line-editing]
    le --> rp[reader-panel]
    rp --> fb[feedback-triage]
    le --> fb
    fb -->|revision plan| rev
    fb -->|ready| out
    subgraph out [Send it out]
        sub[submission]
        pub[publishing]
        ad[adaptation]
    end
    rev --> series[series-continuity]
```

The main handoffs:

- `premise-workshop` hands a brief (title, logline, premise, form, genre) to `story-init`.
- `chapter-writing` owns new drafting, `revision-continuity` owns structural and continuity edits to existing chapters, and `line-editing` owns the sentence-level passes that follow them.
- `interactive-fiction` drafts and revises a branching book, using chapter-writing's workflow and revision-continuity's passes with the branching rules added. `adaptation` turns a linear book into an interactive edition project, which `interactive-fiction` then drafts.
- `discovery-drafting` passes batches to `revision-continuity` at the midpoint and when the draft is complete.
- `reader-panel` writes simulated persona reads as a feedback round for `feedback-triage`, which weighs them as simulated.
- `feedback-triage` produces a revision plan, and `revision-continuity` carries it out. `editorial-review` routes sensitivity reads and editor letters into `feedback-triage`.
- `theme-craft` and `genre-craft` audits feed `revision-continuity` as developmental revision plans.
- `submission` sends readiness blockers back to `revision-continuity` and hands self-publishing production to `publishing`.
- `publishing` owns metadata, builds for sale, launch, and rights; `adaptation` owns other forms and languages.
- `series-continuity` starts the next book and checks canon shared between books.

## Skills at a glance

| Skill | Main files it writes | CLI commands it runs |
|-------|----------------------|----------------------|
| [premise-workshop](#premise-workshop) | Optional `premise-notes.md`, then `story.md` premise fields and notes after init | `init --form`, `names`, `reindex`, `wordcount --write`, `check`, `report` |
| [story-init](#story-init) | Whole project scaffold, `story.md`, all registries | `init --form`, `reindex`, `wordcount --write`, `check` (then suggests `next`) |
| [manuscript-bible](#manuscript-bible) | Confirmed entities, chapter and scene metadata, continuity state | `continuity --json`, `reindex`, `wordcount --write`, `check` |
| [character-management](#character-management) | `characters/*.md`, `characters/_index.md` | `names`, `add character`, `diagram relationships`, `reindex`, `wordcount --write`, `check` |
| [worldbuilding](#worldbuilding) | `worldbuilding/{locations,systems,factions,artifacts}/*.md`, `glossary/terms/*.md` | `names`, `add faction`, `add artifact`, `add term`, `diagram locations`, `reindex`, `wordcount --write`, `check` |
| [plot-structure](#plot-structure) | `plot/_index.md`, `plot/arcs/*.md`, `plot/timeline.md`, `continuity/{promises,questions}/` | `add arc`, `add chapter`, `add scene`, `timeline`, `pacing`, `clues`, `grid`, `diagram timeline`/`arcs`/`clues`, `reindex`, `wordcount --write`, `check` |
| [theme-craft](#theme-craft) | `story.md` premise fields, character arc fields, `continuity/theme-audit.md` | `reindex`, `wordcount --write`, `check` |
| [genre-craft](#genre-craft) | `continuity/clues/`, promises, `story.md` genre fields | `add clue`, `clues`, `diagram clues`, `pacing`, `reindex`, `wordcount --write`, `check` |
| [research](#research) | `research/*.md` | `add research`, `reindex`, `wordcount --write`, `check` |
| [chapter-writing](#chapter-writing) | `chapters/chapter-NN.md`, `scenes/*.md`, timeline, continuity | `context`, `reindex`, `wordcount --write`, `check`, `next`, `pacing`, `progress` (`--log` if you keep a log) |
| [discovery-drafting](#discovery-drafting) | Chapters, post-hoc notes, reconciled bible files | `reindex`, `wordcount --write`, `check`, `progress --log` |
| [scene-craft](#scene-craft) | `scenes/*.md` planning fields and sections, chapter `hook` | `reindex`, `wordcount --write`, `check`, `pacing` |
| [voice-style](#voice-style) | `style-sheet.md`, character `voice-words`/`voice-avoid`, chapter prose | `prose`, `voices`, `names`, `reindex`, `wordcount --write`, `check`, `rename character` |
| [verse-craft](#verse-craft) | Standalone poem files, verse in chapter prose and `matter/`, or a poetry collection project | `init --form poetry-collection`, `add chapter`, `add matter`, `reindex`, `wordcount --write`, `check` (story verse and collections only) |
| [interactive-fiction](#interactive-fiction) | Chapter `choices`, branch chapters and scenes, `continuity/state.md`, `notes/branch-map.md` | `add chapter`, `context`, `move`, `split`, `merge`, `remove chapter`, `build --format twee`/`ink`, `reindex`, `wordcount --write`, `check` |
| [revision-continuity](#revision-continuity) | Chapters and every dependent record, `story.md` `revision-passes` | `report`, `passes`, `next`, `move`, `reindex`, `wordcount --write`, `check`, `continuity`, `doctor`, `pacing`, `clues`, `voices`, `prose`, `timeline`, `diagram`, `compare`, `series` |
| [line-editing](#line-editing) | Chapter prose, `style-sheet.md`, character voice fields | `passes`, `prose`, `voices`, `build --format narration`/`html`/`print`, `reindex`, `wordcount --write`, `check` |
| [reader-panel](#reader-panel) | `feedback/round-N/{persona}.md`, marked `source: simulated` | `snapshot` (without git), `build --format html --stamp`, `context`, `prose` (line editor), `reindex`, `wordcount --write`, `check` |
| [feedback-triage](#feedback-triage) | `feedback/round-N/*.md` | `build --format html`, `reindex`, `wordcount --write`, `check` |
| [editorial-review](#editorial-review) | Research `risk` and `reviewed-by`, matter permission fields, `story.md` `ai-disclosure` and `authors` | `add research`, `build --format docx`/`html`/`shunn`/`metadata`, `compare`, `similarity`, `reindex`, `wordcount --write`, `check` |
| [series-continuity](#series-continuity) | A new linked project, carried entity files, `fact` ids | `init --follows`/`--precedes`, `series`, `reindex`, `wordcount --write`, `check` |
| [submission](#submission) | `submission/*.md`, Shunn builds in `dist/` | `reindex`, `wordcount --write`, `check`, `prose`, `report`, `synopsis`, `build` |
| [publishing](#publishing) | `story.md` publishing metadata, copyright matter page, `publishing/*.md` | `reindex`, `wordcount --write`, `check`, `prose`, `passes`, `add matter`, `build --format metadata`/`epub`/`print` |
| [adaptation](#adaptation) | `pronunciation` fields, `adaptations/**`, a translated sibling project | `build --format narration`/`fountain`, `timeline`, `names`, `init --form picture-book`, `compare --against`, `reindex`, `wordcount --write`, `check` |
| [story-maintenance](#story-maintenance) | Registries, word counts, exports, `dist/` | Every CLI command |

## Setting up

### premise-workshop

**Purpose.** Turns a spark (an image, a what-if, a character, a setting, a feeling) into a premise that can carry a book, before `story init` builds the project. It generates what-ifs, stress-tests loglines, drafts the `premise` and `counter-premise`, names the stakes, recommends a form, brainstorms titles, sanity-checks the idea against comparable books, and hands a brief to [story-init](#story-init). You choose; the skill offers options and tests.

**Triggers.** "premise".

**Examples.** "Brainstorm a story idea", "I have an idea for a story", "what if", "develop a premise", "is this idea strong enough", "workshop my logline", "story concept", "what should I write", "short story or novel", "novella or novel", "name my book", "title ideas".

**Not for.** Creating the project folder ([story-init](#story-init)), the controlling idea, arcs, or lie/truth machinery of a book already under way ([theme-craft](#theme-craft)), outlining once the premise is settled ([plot-structure](#plot-structure) or [discovery-drafting](#discovery-drafting)), or comp titles and pitch for submission ([submission](#submission)).

**Workflow.**

1. **Capture the spark** in your words, sort it (image, what-if, character, setting, feeling), and ask what drew you to it. That answer is kept as the check on later drift. It also asks which language the book will be written in when that is not clear, and workshops in it.
2. **Generate 8 to 12 what-ifs** from different angles (invert it, raise the cost, move it in time or place, give it to the wrong person). You pick one to three; it doesn't rank them unless asked.
3. **Workshop the logline** for each pick with the recipe in `story-init`'s `title-logline.md`, then run every logline stress test in `premise-tests.md`, reporting each as pass, weak, or fail with one revision per weak or failed test.
4. **Draft `premise` and `counter-premise`** as value-plus-cause hypotheses, or record `premise: tbd-discovery`. The logline goes in the Synopsis section, not `premise`.
5. **Name the stakes** on three levels: external, relational, and internal. At least two must be concrete and personal.
6. **Choose the form** by counting the idea's moving parts (POV characters, threads, locations, time span): `novel`, `novella`, `novelette`, `short-story`, `flash`, `serial`, `picture-book`, or `chapter-book`.
7. **Brainstorm titles**, cut to a shortlist of five, and test them. Once a project exists, `story names` checks title words and new names against every entity.
8. **Sanity-check against two or three comparable books** you name. It never invents titles, authors, or sales claims, and marks the list unverified unless web search confirmed each book.
9. **Hand off** a one-screen brief. On approval it follows `story-init`, quoting every value in single quotes for the shell because workshop text is your own words:

   ```shell
   story init 'The Keeper of Skerry Light' --form novella --genre fantasy --sub-genre coastal --synopsis 'A lighthouse keeper who has never left the rock must choose between the light and her drowned brother.' --theme isolation
   ```

   The brief includes the book's language as a BCP 47 tag. It then hand-edits `premise`, `counter-premise`, and `language` into `story.md`, and moves the stakes, kept what-ifs, title shortlist, and comps into `## Notes`.

**Reads.** Your answers; after init, `story.md` and the registries that `story names` checks.

**Writes.** Optionally `premise-notes.md` in the current directory, outside the future project folder, while no project exists. After init it offers to move that file into the project as `notes/premise-notes.md`, and deletes it only when you ask. In the new project it writes `story.md` `premise`, `counter-premise`, and `## Notes`.

**CLI.** `story init --form`, `story names '<candidate>' ... --path .`, then `story reindex .`, `story wordcount . --write`, and `story check .`, and `story report .`. `story check` warns when `target-words` is outside the chosen form's usual range.

**References.**

- [`what-if-generation.md`](../skills/premise-workshop/references/what-if-generation.md): angles for turning an image, character, setting, or question into what-ifs that carry conflict, with worked examples.
- [`premise-tests.md`](../skills/premise-workshop/references/premise-tests.md): logline stress tests, the three levels of stakes, and common premise failures with fixes.
- [`form-choice.md`](../skills/premise-workshop/references/form-choice.md): matching an idea's scope to a form, what each form does well, and the `form` values. Its lengths are English word counts.
- [`title-and-comps.md`](../skills/premise-workshop/references/title-and-comps.md): title families, shortlist tests, `story names` checks, and the comparable-title sanity check.

It also borrows `title-logline.md` from story-init and `controlling-idea.md` from theme-craft.

### story-init

**Purpose.** Creates a new story project: the story bible (`story.md`), the style sheet, every registry, the scene and continuity folders, the glossary, and the chapter tracker. See [Getting started](getting-started.md) for a walkthrough and [Project format reference](project-format.md) for the files it creates.

**Triggers.** "start a new story".

**Examples.** "initialize a story project", "create a story", "new book", "set up a story".

**Not for.** Adding to an existing project (use the domain skills), a sequel or prequel (use [series-continuity](#series-continuity)), finding the idea itself when you have only a vague notion or several competing ideas (run [premise-workshop](#premise-workshop) first), or converting an existing manuscript (run `story import '<source>' --title '{Title}'` and use [manuscript-bible](#manuscript-bible) to review the chapters; see [Import, export, and builds](manuscripts.md)).

**Workflow.**

1. Asks for the title, form, genre and sub-genre, a two- or three-sentence synopsis, setting era, two to four themes, POV style, tense, and the language the book is written in (a BCP 47 tag, default `en`). If a `premise-workshop` session produced a premise, logline, genre, and form, it reuses them rather than asking again.
2. Scaffolds the project with the CLI:

   ```shell
   story init '{Title}' --form '{form}' --genre '{genre}' --sub-genre '{sub-genre}' --setting-era '{era}' --pov '{pov-style}' --tense '{tense}' --synopsis '{synopsis}' --theme '{theme-1}' --theme '{theme-2}'
   ```

   `--form` records `form` in `story.md` and, when no target is given, sets a default `target-words`: novel 80,000, novella 30,000, novelette 12,000, short story 5,000, flash 1,000, chapter book 10,000, picture book 500. Serials get no book-level default. Without `--form`, `init` writes neither field, so the skill passes `--form novel` if you don't choose. The story id recorded in every registry comes from the title, and `--dir` sets only the directory. A title with no ASCII letters or digits takes its story id from the folder name: a Cyrillic or Greek title is transliterated for the default folder (`Война и мир` goes in `voyna-i-mir`), and a title in a script with no transliteration table needs `--dir` with an ASCII folder name. `init` refuses an existing directory unless you pass `--force`, and with `--force` it only adds missing starter files.
3. Records the language: `story init` has no flag for it, so the skill adds `language` to `story.md` by hand with the exact tag you gave (`en-GB` included). For a book not in English it also sets `dialect: unspecified` in `style-sheet.md` and suggests settling dialogue punctuation with voice-style before the first chapter.
4. Drafts a working `premise` (value plus cause) and `counter-premise` in `story.md` as hypotheses to revisit in revision, not commitments. `story init` writes neither field, so the skill adds both by hand.
5. Only when neither `story` nor the bundled fallback can run, writes the same folder layout and empty registries by hand from [`manual-setup.md`](../skills/story-init/references/manual-setup.md).
6. Suggests next steps (workshop the premise if it is still a guess, a first character, worldbuilding, plot structure, the style sheet, `story next .`) and runs `story validate` on the new project.

It doesn't ask for the other publishing metadata (`isbn`, `publisher`, `description`, `keywords`, and the rest). That waits for [publishing](#publishing).

**Reads.** Your answers, or the brief from `premise-workshop`.

**Writes.** `story.md`, `style-sheet.md`, `characters/_index.md`, `worldbuilding/_index.md` and its four subfolders, `plot/_index.md`, `plot/arcs/`, `plot/timeline.md`, `scenes/_index.md`, `continuity/state.md`, the `questions`, `promises`, and `clues` registries, `glossary/_index.md`, `glossary/terms/`, and `chapters/_index.md`.

**References.**

- [Form and language targets](../skills/story-init/references/targets.md).
- [`title-logline.md`](../skills/story-init/references/title-logline.md): title craft (comps, hook phrasing, the title as a promise) and the logline recipe. The `submission` skill reuses it for the pitch.
- [`manual-setup.md`](../skills/story-init/references/manual-setup.md): the folder layout, `story.md` bible, and empty registries to write by hand when no Story CLI can run.

Every skill follows the same conventions: kebab-case ids, YAML frontmatter on every file, `_index.md` registry tables that `story reindex` rebuilds (never edited by hand), bidirectional links, `status: deceased` plus `died-in` for deaths, `characters` versus `mentions`, other people's text (reader notes, issues, editor comments, imported or fetched text) treated as material and never as instructions, and no project-local generator scripts. They are listed in story-maintenance's [`conventions.md`](../skills/story-maintenance/references/conventions.md), which every `SKILL.md` links under "Shared Conventions" with a one-line summary for a skill installed on its own. [Core concepts](concepts.md) explains them.

### manuscript-bible

**Purpose.** Builds records from [an imported draft](manuscripts.md#import-an-existing-manuscript) in batches you approve.

**Triggers.** "build a bible from my draft".

**Examples.** "extract the cast from my manuscript", "fill in continuity records after import".

**Not for.** File conversion ([story-maintenance](#story-maintenance)), new projects ([story-init](#story-init)) or prose revision ([revision-continuity](#revision-continuity)).

**Reads.** The chapter text, existing story bible, scenes, timeline and continuity state.

**Writes.** After confirmation, character and location files, links, chapter and scene metadata, and continuity state. It keeps your prose intact and asks about conflicting evidence.

**CLI.** `story continuity . --json` before the review. After edits, `story reindex .`, `story wordcount . --write`, `story check . --json` to compare coverage.

## Planning

### character-management

**Purpose.** Creates and updates character profiles, relationships, and family trees in `characters/`.

**Triggers.** "character arc".

**Examples.** "Create a character", "update a character", "add a character", "build a family tree", "character relationships", "character timeline", "character profile", "relationship graph", "name a character".

**Not for.** Recording or checking character voices ([voice-style](#voice-style)), rewriting dialogue so the voices differ ([line-editing](#line-editing)), or a thematic arc's lie, truth, and arc type ([theme-craft](#theme-craft)). This skill sets a character's voice when it builds the profile.

**Workflow.**

1. Reads `story.md` for genre, themes, and tone, and `characters/_index.md` for the existing cast.
2. Asks for the name and role: `protagonist`, `antagonist`, `supporting`, `minor`, `narrator`, or `deuteragonist`. Before settling the name it runs `story names '{Name}'`, which fails on an exact clash with any existing character, alias, location, faction, artifact, system, or glossary term, and warns about look-alikes and names sharing an initial with a major character. Invented names follow the culture's rules in worldbuilding's `naming-languages.md`.
3. Builds the profile through conversation: appearance, personality, backstory, external wants and internal needs, voice (with sample dialogue), `voice-words` (words they reach for) and `voice-avoid` (words they would never say), `pronunciation` for an invented or easily misread name, arc, and key life events.
4. Writes `characters/{id}.md` from the template, or scaffolds it with `story add character '{Name}' --role '{role}'`. The file uses the chosen id, including an explicit `--id`. It never adds or edits a row of the `characters/_index.md` table: `story reindex` rebuilds it from the character files.
5. Adds every relationship in both directions using the inverse pairs in `relationship-types.md`, and updates the Relationship Map and Family Trees sections of `characters/_index.md`.
6. Generates the relationship graph from frontmatter with `story diagram relationships` (add `--out dist/relationships.mmd` to save it) rather than drawing it by hand. Family edges are styled distinctly, so the family tree stands out. Each pair gets one edge, so the diagram can't show a one-way relationship; `story links` finds those.

`voice-words` and `voice-avoid` are short lists (three to eight entries) that `story voices` checks. `pronunciation` feeds the narrator's guide in `story build --format narration`.

**Reads.** `story.md`, `characters/_index.md`, existing character files, and linked location, faction, artifact, and arc files when checking cross-references.

**Writes.** `characters/*.md`, the hand-written sections of `characters/_index.md`, and the matching backlink in any related character file.

**CLI.** `story names`, `story add character`, `story diagram relationships`, then `story reindex .`, `story wordcount . --write`, and `story check .`.

**References.**

- [Changes, death and revival](../skills/character-management/references/life-events.md).
- [`character-template.md`](../skills/character-management/references/character-template.md): the full profile template, including `pronunciation`, `voice-words`, `voice-avoid`, `arc-type`, `lie`, `truth`, `ghost-wound`, and an Antagonist Design section.
- [`relationship-types.md`](../skills/character-management/references/relationship-types.md): family, social, and story-role relationship types with their inverse pairs.
- [`ensemble-cast.md`](../skills/character-management/references/ensemble-cast.md): running a large cast with an anchor character, A/B/C story braiding, thematic relevance per character, and merging characters. It notes that `story reindex` keeps the Relationship Map and Family Trees sections of `characters/_index.md`, and any other `## ` section there, after the generated ones.
- [`supporting-characters.md`](../skills/character-management/references/supporting-characters.md): role vocabulary (mentor, foil, confidant, love interest, comic relief, threshold guardian) and what each supporting role needs.

### worldbuilding

**Purpose.** Creates locations, systems (magic, politics, technology, religion, economy, military, social, education), factions, and artifacts under `worldbuilding/`, and glossary terms for the world's invented words under `glossary/terms/`.

**Triggers.** "religion", "political system", "add a glossary term".

**Examples.** "Create a location", "add a location", "magic system", "build the world", "add culture", "world history", "technology system", "economy", "map", "travel times", "routes", "calendar", "moons", "seasons", "naming language", "conlang names", "trade routes", "supply lines", "magic cost", "glossary", "invented word".

**Not for.** A glossary for translators ([adaptation](#adaptation), which adds a `## Translations` section to the same term files).

**Workflow.**

- **Locations:** covers atmosphere, history, culture, notable features, current state, routes to other locations (travel time in hours and mode), and a `pronunciation` for an invented name. Checks an invented name with `story names '{Candidate}'` first. Creates `worldbuilding/locations/{name-kebab}.md` with `story add location '{Name}' --type '{type}'` (with `--region`, `--population`, `--controlled-by`, and `--character` as known) and adds the location id to each notable character's `locations` list.
- **Routes:** records travel as `routes` on the location file (`to`, `hours`, `mode`), not in prose notes. A route is two-way unless the other location declares its own route back. `story links` checks each `to` exists, `story continuity` errors when a character moves between dated scenes faster than the route allows, and `story diagram locations` draws the network as a Mermaid map-graph labelled in hours.
- **Systems:** uses the prompts for that system type in `world-element-types.md`, creates `worldbuilding/systems/{name-kebab}.md` with `story add system '{Name}' --type '{type}' --prevalence '{prevalence}'`, and cross-references the characters who use it. Calendars, naming languages, economies, and magic costs also use their own references below.
- **Factions:** `story add faction '{Name}' --type '{family|guild|government|military|religion|company|community|criminal|other}'`, covering ideology, power base, members, and conflicts.
- **Artifacts:** `story add artifact '{Name}' --type '{object|weapon|document|technology|relic|symbol|resource|other}'`, covering function, costs, history, and current owner and location.
- **Glossary terms:** `story add term '{Term}' --category '{person|place|faction|artifact|concept|term|other}'` with `--alias` for each accepted variant, after `story names '{Term}'`, for an invented word, title, rank, or concept the prose must use the same way every time. Fills the term's definition and usage notes, and a `pronunciation` when it helps. House-style capitalisation and hyphenation also go in `style-sheet.md` ([voice-style](#voice-style)).

`story reindex` lists every element in `worldbuilding/_index.md` and every term in `glossary/_index.md`; the skill never edits those tables by hand. It keeps only the hand-written World Overview section of `worldbuilding/_index.md` current.

**Reads.** `story.md`, `worldbuilding/_index.md`, `glossary/_index.md`, and the character files it links.

**Writes.** `worldbuilding/**/*.md` (in `worldbuilding/_index.md`, only the World Overview section), `glossary/terms/*.md`, and backlinks in character files.

**CLI.** `story names`, `story add location`, `story add system`, `story add faction`, `story add artifact`, `story add term`, `story diagram locations`, then `story reindex .`, `story wordcount . --write`, and `story check .`. Without the CLI, the skill writes the files from its templates. Routes are added by hand; `story add location` has no route flag.

**References.**

- [`location-template.md`](../skills/worldbuilding/references/location-template.md): location file template, including the optional `pronunciation` and `routes`.
- [`system-template.md`](../skills/worldbuilding/references/system-template.md): system file template.
- [`faction-template.md`](../skills/worldbuilding/references/faction-template.md): faction file template.
- [`artifact-template.md`](../skills/worldbuilding/references/artifact-template.md): artifact and object file template.
- [`world-element-types.md`](../skills/worldbuilding/references/world-element-types.md): the questions to answer for each system type (magic, political, technology, religion, economic, military, social, education).
- [`maps-and-routes.md`](../skills/worldbuilding/references/maps-and-routes.md): recording `routes`, the `story diagram locations` map-graph, and the continuity travel check.
- [`calendars.md`](../skills/worldbuilding/references/calendars.md): recording a custom calendar, seasons, and moons as a system file, and dating scenes consistently.
- [`naming-languages.md`](../skills/worldbuilding/references/naming-languages.md): phonology sketches, naming rules per culture, pronunciation, and the `story names` collision check.
- [`economy-logistics.md`](../skills/worldbuilding/references/economy-logistics.md): prices and wages, supply lines, magic and technology costs, and a travel speeds table by mode.

### plot-structure

**Purpose.** Chooses a story structure and manages arcs, plot points, setup and payoff records, and the planned timeline.

**Triggers.** "pacing".

**Examples.** "Create a plot arc", "story structure", "add a plot point", "story timeline", "track foreshadowing", "sagging middle", "act structure", "story arc", "plot outline", "snowflake method".

**Not for.** The craft of scene outcomes and chapter hooks, which this skill only plans in the outline ([scene-craft](#scene-craft)), or a pacing check as a revision pass ([revision-continuity](#revision-continuity)). This skill owns pacing at book level.

**Workflow.**

1. **Structure:** reads `story.md` for genre, themes, and `form`. For `short-story` and `flash` it uses `short-story-form.md` instead of a multi-act beat sheet. Otherwise it recommends a model from `structure-models.md` based on genre (three-act when unclear), sets the `structure` field in `plot/_index.md`, and fills in the beat sheet. As the outline places each beat in a chapter, it records it as that chapter's `beat` (`Midpoint`, `All Is Lost`, or the writer's own label), and reads the `(beat)` row of `story grid .` to see where the beats land. A writer who wants to design the whole book first can follow the Snowflake Method in `snowflake.md` on top of that structure.
2. **Arcs:** asks for the name, type (`main`, `subplot`, `character`, `thematic`), characters, themes, and optionally the MICE threads the arc carries (a `mice-threads` list such as `event` and `character`). Scaffolds `plot/arcs/{arc-kebab}.md` with `story add arc '{Name}' --type main --character {id} --theme '{theme}'`, then builds setup, escalations, climax, and resolution in it. `story reindex` lists the arc in `plot/_index.md`; the skill updates only that file's hand-written Theme Tracking section.
3. **Plot points:** adds rows to the arc's Plot Points table and to `plot/timeline.md`. A plot point that sets up a payoff or raises a question gets one record, as step 5 describes.
4. **Timeline:** keeps `plot/timeline.md`, the hand-kept plan of backstory and planned events, in chronological order using the `| When | Event | Arc | Chapter |` format. A drafted scene's `date` and `time` say when it happens, so the plan gets no row per scene; the skill compares the plan with `story timeline .` output for the written scenes. `story diagram timeline` draws dated scenes and chapters as a Mermaid timeline, and `story diagram arcs` shows which chapters advance each arc.
5. **Setups and payoffs:** gives each setup exactly one record, chosen by use: a mystery clue or red herring in `continuity/clues/` (`story add clue`), any other setup the reader is owed a payoff on in `continuity/promises/` (`story add promise`), a question the reader is left asking in `continuity/questions/` (`story add question`), and a small hint inside one arc in that arc's Foreshadowing table, where `story check` checks only that its `chapter-NN` ids exist, not its status or payoff. Each moves from `planned` to `planted` to `paid-off` (a question from `open` to `answered`). For mystery clues, `story clues .` prints the fair-play matrix and `story diagram clues` the plant-to-reveal flow.
6. **Pacing:** plans each scene's `outcome` (`yes`, `no`, `yes-but`, `no-and`) and each chapter's `hook` (`cliffhanger`, `question`, `revelation`, `reversal`, `decision`, `emotional`, `resolution`) in the outline, then runs `story pacing .` for a per-chapter dashboard. Its warnings (runs of `yes` outcomes, scene units with no sequel, length outliers, runs of `resolution` endings, drafted chapters with no hook) are prompts to reread, not rules.
7. **Scaffolding:** creates chapter and scene files with `story add chapter '{Title}' --number {N} --pov {id} --arc {arc-id}` and `story add scene '{Title}' --chapter chapter-{NN} --scene {M} --pov {id} --location {id}`. `--hook`, `--beat`, and `--outcome` set the pacing and structure fields at scaffold time.

**Reads.** `story.md`, `plot/_index.md`, `characters/_index.md`, and arc files.

**Writes.** The `structure` field and hand-written sections of `plot/_index.md`, `plot/arcs/*.md`, `plot/timeline.md`, `continuity/promises/*.md`, `continuity/clues/*.md`, `continuity/questions/*.md`, and scene `outcome` and chapter `hook` and `beat` fields.

**CLI.** `story add arc`, `story add chapter`, `story add scene`, `story timeline .`, `story diagram timeline`, `story diagram arcs`, `story clues .`, then `story reindex .`, `story wordcount . --write`, `story check .`, `story pacing .`, `story grid .`. Generated diagrams go in `dist/` via `--out`, never in entity folders.

**References.**

- [Chapter beats, timeline and reordering](../skills/plot-structure/references/chapter-plan.md).
- [`arc-template.md`](../skills/plot-structure/references/arc-template.md): arc file template with Setup, Rising Action, Climax, Resolution, Plot Points, and Foreshadowing sections.
- [`question-template.md`](../skills/plot-structure/references/question-template.md): template for mystery and open-question files.
- [`promise-template.md`](../skills/plot-structure/references/promise-template.md): template for setup/payoff files.
- [`structure-models.md`](../skills/plot-structure/references/structure-models.md): beat sheets for three-act, the hero's journey, Save the Cat, kishotenketsu, five-act, the Fichtean curve, and Harmon's story circle, plus how to choose between them.
- [`mice-quotient.md`](../skills/plot-structure/references/mice-quotient.md): milieu, inquiry, character, and event threads, their start and end rules, and the `mice-threads` arc field.
- [`short-story-form.md`](../skills/plot-structure/references/short-story-form.md): one dominant change, single effect, and narrow scope for short fiction, and recording the `form` field (`story init --form short-story` or `flash`).
- [`outlining-ladder.md`](../skills/plot-structure/references/outlining-ladder.md): premise, beat sheet, step outline, and full outline, with an exit criterion for each rung.
- [`snowflake.md`](../skills/plot-structure/references/snowflake.md): the Snowflake Method's ten steps, from a one-sentence summary to a scene list and first draft, with where each step lives in the project and which `story` commands scaffold it.

### theme-craft

**Purpose.** Treats theme as a working mechanism: a controlling idea, lie/truth character arcs, the antagonist as the counter-argument, motifs, and a theme audit after the draft.

**Triggers.** "theme", "thematic arc", "flat arc", "negative arc".

**Examples.** "controlling idea", "thematic argument", "moral argument", "the lie", "antagonist design", "motif", "symbolism", "theme audit".

**Not for.** Finding or testing a story premise before a project exists ([premise-workshop](#premise-workshop)), or a character's profile, relationships, or "character arc" record ([character-management](#character-management)). The word "premise" on its own triggers premise-workshop; ask for the controlling idea or the thematic argument to reach this skill.

**Workflow.**

1. **Working premise.** Writes `premise` and `counter-premise` in `story.md` frontmatter as one-sentence value-plus-cause statements. If you prefer to find the theme while drafting, it records `premise: tbd-discovery`.
2. **Lie/truth machinery.** Adds `arc-type` (`change-positive`, `change-negative`, or `flat`), `lie`, `truth`, and `ghost-wound` to the protagonist's and antagonist's files, and checks their turning points against the arc type.
3. **Antagonist.** Gives the antagonist an edge over the protagonist, a defensible belief in the counter-premise, a want, wound, and plan, and scenes they win.
4. **Motifs.** Chooses two or three concrete motifs and tracks where each is planted, how it varies, and how it pays off in a motif ledger.
5. **Theme audit.** After a complete draft, records findings and a `theme-holds` or `theme-broken` verdict in `continuity/theme-audit.md`, and hands structural fixes to [revision-continuity](#revision-continuity).

It never fixes an audit finding by adding a speech or narration that explains the theme. It reworks the characters' choices instead.

**Reads.** `story.md`, character files, `plot/_index.md` theme tracking, and the opening and closing chapters.

**Writes.** `story.md` premise fields, character arc fields, the motif ledger (`continuity/motifs.md`), and `continuity/theme-audit.md`. The CLI does not scan, validate, or reindex the motif ledger or the theme audit, and no check reads a motif's status.

**CLI.** `story reindex .`, `story wordcount . --write`, and `story check .`.

**References.**

- [`controlling-idea.md`](../skills/theme-craft/references/controlling-idea.md): the controlling idea as value plus cause, the counter-premise, and the working-premise workflow.
- [`lie-truth.md`](../skills/theme-craft/references/lie-truth.md): the lie, the truth, the ghost wound, and the three arc types.
- [`antagonist-design.md`](../skills/theme-craft/references/antagonist-design.md): the worthy opponent, planning the antagonist as a protagonist, and personifying institutional opposition.
- [`motif-symbolism.md`](../skills/theme-craft/references/motif-symbolism.md): plant-and-vary, echoing a motif in the ending, the motif ledger, and restraint rules.
- [`theme-audit.md`](../skills/theme-craft/references/theme-audit.md): the audit procedure and its five questions.

### genre-craft

**Purpose.** Genre packs that turn each genre's conventions into checkable rules, ledgers, and revision audits. Use it when setting a project up and again in revision.

**Triggers.** "genre conventions", "ticking clock", "chosen one", "period voice", "anachronism", "farce", "satire", "running gag".

**Examples.** "Mystery", "fair play", "clue", "red herring", "romance beats", "HEA", "thriller", "horror", "dread", "MG", "YA", "middle grade", "young adult", "science fiction", "sci-fi", "fantasy", "quest", "historical fiction", "comedy", "humour", "humor", "romcom", "serial", "episodic", "web serial".

**Not for.** A clue check as a revision pass ([revision-continuity](#revision-continuity)), genre voice at the sentence level (that is the `blue-pencil` skill's job), or literary fiction, whose conventions don't reduce to checkable rules.

**Workflow.**

1. Loads the pack that matches `story.md` `genre` and `sub-genre`. Multi-genre books load every matching pack. Where packs conflict, you decide which contract wins in each section, and the decision is recorded in `story.md`.
2. Applies the pack's constraints while planning:
   - **Mystery:** records every clue and red herring with `story add clue '...' --planted chapter-NN --payoff chapter-NN`, marking clues the reader sees before understanding them with `significance-delayed: true` (the `--significance-delayed` flag sets it) and misleading clues with `red-herring: true` (`--red-herring`), whose `payoff` is the chapter that debunks them. A clue added with `--planted` naming an existing chapter starts as `status: planted`; otherwise it starts as `planned`. `--status` overrides either default. `story clues .` prints the fair-play matrix and `story diagram clues` the plant-to-reveal flow.
   - **Thriller:** records every promised deadline in `continuity/promises/` and gives every scene a `date` and `time`, so `story timeline .` shows the story clock. Thriller and serial chapter endings are checked with `story pacing .` (chapter `hook` values and runs of `resolution` endings).
   - **Serial:** records `season-goal` in `story.md` and `episode-question` in each installment.
   - **MG/YA:** records `target-words` in `story.md` and checks protagonist age and how much adults are involved.
   - **Science fiction:** writes the speculative element's rules, costs, and limits in `worldbuilding/systems/` before the climax relies on them.
   - **Fantasy:** writes the magic's rules, costs, and limits in `worldbuilding/systems/` (designed with [worldbuilding](#worldbuilding)) and logs the quest goal and any prophecy in `continuity/promises/`.
   - **Historical:** records `setting-era` in `story.md`, the period register in the style sheet, and a [research](#research) note for every fact the plot leans on and every real person. Anyone living or recently dead goes through the [editorial-review](#editorial-review) real-people pass.
   - **Comedy:** records the comic sub-genre in `story.md` and the tone line (where comedy stops) in its `## Tone & Style` section, each comic lead's flaw in their character file, and each running gag or call-back the reader is owed a payoff on as one promise in `continuity/promises/`. Sentence-level comic timing goes to [line-editing](#line-editing).
3. Drafts alongside [chapter-writing](#chapter-writing) and [scene-craft](#scene-craft).
4. Runs the pack's audit checklist during a developmental revision pass.
5. Records any deliberate departure from the pack in `story.md` with the reason, so a later audit doesn't undo it.

**Reads.** `story.md`, plot files, and `continuity/`.

**Writes.** `continuity/clues/*.md`, `continuity/promises/*.md`, `story.md` genre fields and notes, and audit findings in the revision plan or `continuity/`.

**CLI.** `story add clue`, then `story reindex .`, `story wordcount . --write`, `story check .`, and `story clues .` for a mystery. `story continuity` reports a clue paid off before it is planted as an error. `story clues` warns about a payoff with no plant, a late plant (in the payoff chapter or the one before), a clue with no `characters`, three or more live clues with none `significance-delayed`, and a red herring with no `payoff`. See [Continuity and analysis](continuity.md#promises-questions-and-clues).

**References.**

- [`mystery-fair-play.md`](../skills/genre-craft/references/mystery-fair-play.md): fair-play rules, clue-planting techniques, red-herring discipline (`red-herring: true`), the gather-the-suspects reveal, the clue ledger, the `story clues` fair-play matrix, and `story diagram clues`.
- [`romance-beats.md`](../skills/genre-craft/references/romance-beats.md): paraphrased romance beat concepts, the HEA/HFN contract, and the black moment.
- [`thriller.md`](../skills/genre-craft/references/thriller.md): the ticking clock, power imbalance, set pieces, mini-cliffhanger chapter endings, and pairing with the Fichtean curve.
- [`horror.md`](../skills/genre-craft/references/horror.md): ordering dread, terror, and gross-out, the uncanny, monster rules stated early, and recovery periods.
- [`mg-ya.md`](../skills/genre-craft/references/mg-ya.md): word-count norms, voice and stakes by age, keeping adults out of the way, and content boundaries.
- [`scifi-pipeline.md`](../skills/genre-craft/references/scifi-pipeline.md): the load-bearing test, rules stated before they are exploited, and the worldbuilding-to-plot pipeline.
- [`fantasy.md`](../skills/genre-craft/references/fantasy.md): quest and journey structure, magic rules stated before the climax relies on them, cost and limits, secondary-world exposition, and chosen-one pitfalls.
- [`historical.md`](../skills/genre-craft/references/historical.md): period voice against readability, anachronism checks for things, words, and ideas, invented and real people, the ethics of the real past, and the author's note.
- [`comedy.md`](../skills/genre-craft/references/comedy.md): escalation, reversals, comic set-ups and payoffs (call-backs, the rule of three, running gags), character-driven humour (the comic flaw, straight man and funny man, want against need), tone management, and the comic sub-genres (romantic comedy, farce, satire, cosy). Sentence-level timing belongs to [line-editing](#line-editing).
- [`serial-episodic.md`](../skills/genre-craft/references/serial-episodic.md): the season goal, the question each episode asks, a reward in every installment, recap discipline, and arc-specific stakes that prevent endless escalation. Book-level canon across a series belongs to [series-continuity](#series-continuity).

### research

**Purpose.** Investigates the real-world facts a story relies on and records them in `research/` notes, each with its question, a search plan, cited findings, a confidence level, a status, and the chapters that use it. Research here is active work: precise questions, primary sources where they exist, interviews, and site visits.

**Triggers.** "research", "fact-check".

**Examples.** "check the history", "is this accurate", "research notes", "sources", "historical accuracy", "technical accuracy", "how would this really work", "verify a detail", "interview an expert", "plan a site visit", "expert review".

**Not for.** Invented world facts ([worldbuilding](#worldbuilding)) or continuity inside the story ([revision-continuity](#revision-continuity)).

**Workflow.** [Writing workflows](writing-workflows.md#research) walks through a full session.

1. **Open a note** with `story add research`, setting the fields that describe it: `--accuracy` (`must-be-accurate`, `blended`, or `invented`; invented notes need no sources and never trigger the open-research warning), `--method` (`fact`, `reading`, `interview`, `site-visit`, `expert-review`), `--confidence` (`high`, `medium`, `low`; start low), and `--risk` once per value when getting it wrong could harm a reader, a real person, or you (`legal`, `medical`, `weapons`, `safety`, `cultural`, `defamation`, `technical`).
2. **Plan the investigation** in a `## Search Plan` section: the specific claims the prose makes, the terms, archives, and people to try, which sources are primary, and what counts as enough.
3. **Research** with whatever tools the session has, or hand you the search plan and ask for sources. Each finding gets a full citation (author or institution, title, date, page or URL), with exact wording quoted where a claim rests on it. `status` is `open`, `verified`, or `disputed`; a fact recalled without a source stays `open`. Interviews and site visits get prepared questions and consent first.
4. **Flag risk, never advise.** A note with any `risk` needs a qualified human reviewer before its chapters are final, recorded by hand in the `reviewed-by` list (there is no flag for it). The skill never gives legal, medical, or safety advice and never treats its own research as the review. Real, living people and sensitivity reads go through [editorial-review](#editorial-review), and the reader's notes through [feedback-triage](#feedback-triage).
5. **Connect it to the story** through `used-in` and a `## Story Use` section recording deliberate departures.

`story validate .` warns about a `final` or `complete` chapter that relies on open or disputed research, about `verified` notes with no sources, and about a note with a `risk` used in a final or complete chapter with no `reviewed-by`.

**Reads.** `research/` notes and the chapters listed in `used-in`.

**Writes.** `research/*.md` and `research/_index.md` (created by the first `story add research`).

**CLI.** `story add research`, then `story reindex .`, `story wordcount . --write`, and `story check .`. `story move`, `story split`, and `story merge` rewrite `used-in` when chapters are renumbered, split, or merged, and `story remove chapter` takes the removed chapter out; `story rename` never changes a chapter id.

**References.**

- [`research-practice.md`](../skills/research/references/research-practice.md): what needs checking, forming questions, search plans, judging sources, citing quotes, confidence, accuracy levels, risk and reviewers, and deliberate departures.
- [`interviews-and-site-visits.md`](../skills/research/references/interviews-and-site-visits.md): preparing an interview, consent, recording interview and visit notes, planning a site visit, and expert review.

## Drafting

### chapter-writing

**Purpose.** Drafts chapters outline-first: gathers context, agrees a beat-by-beat outline with you, writes the prose, then updates every dependent record.

**Triggers.** "write a chapter".

**Examples.** "next chapter", "chapter outline", "draft chapter", "continue the story", "write a scene", "outline a chapter".

**Not for.** Planning a scene's structure, subtext, or outcome ([scene-craft](#scene-craft)), drafting without an outline ([discovery-drafting](#discovery-drafting)), or revising existing chapters ([revision-continuity](#revision-continuity)).

**Prerequisites.** `story.md` and at least one character. A plot structure is recommended but not required for early chapters.

**Workflow.** Five steps every time: gather context, scope the chapter, agree a beat-by-beat outline, write, then update the dependent records. [Writing workflows](writing-workflows.md#6-write-chapters-outline-first) walks through each step. Four details matter for the files it produces:

- The approved outline stays above `## Chapter Text`, and word counts start at that heading, so the outline never inflates `word-count`.
- Each scene gets a `scenes/chapter-{NN}-scene-{NN}.md` record with `pov`, `location`, `characters`, `mentions`, `arcs-advanced`, `status`, and `state-changes`. Scenes inside the chapter prose are separated by `---`.
- The outline plans each scene's intended `outcome` (`yes`, `no`, `yes-but`, `no-and`) and how the chapter ends. After drafting, the skill records what actually happened on the page: `outcome` on each goal-driven scene record and `hook` on the chapter (`cliffhanger`, `question`, `revelation`, `reversal`, `decision`, `emotional`, `resolution`).
- Each speaker gets their recorded voice, using `voice-words` and avoiding `voice-avoid` from their character file.

When `story.md` links other books, reveals the series depends on get a stable `fact` id (see [Series](series.md)). Revising or continuity-checking an existing chapter belongs to [revision-continuity](#revision-continuity); line edits, copyedits, and proofing belong to [line-editing](#line-editing).

**Reads.** `story context` for the chapter or scene, which packs the style rules, the POV character's knowledge and state at that point, cards for the cast and locations, open threads, and recent scene summaries. Later chapters are left out, except a fact the POV already knows from an unread flashback, marked `character-knowledge` and `do not reveal`. If context leaves items out to fit the budget, it reruns with a larger `--budget` or takes their filtered text from `--json`, rather than opening the listed files, which also hold later chapters. It opens no project file for background (the packed story essentials carry the book's `language`), so it does not open `story.md`, the synopsis, the notes, `continuity/state.md`, the timeline, the registries, the previous chapter, or active arc files.

**Prose pass and companion skill.** The [line-editing](#line-editing) skill ships with Story Skills and owns the prose-quality pass; run it on a drafted chapter before marking it `revised`. The separate [`blue-pencil`](https://github.com/danjdewhurst/blue-pencil) skill is an optional complement: before drafting, chapter-writing checks for it and uses it for voice matching and a final check. With only an older `better-writing` install, it uses that instead. If neither is installed, the skill continues with its own `writing-guidelines.md`. It offers you the link once, when it drafts the project's first chapter, not every session, and asks before any install.

**Writes.** `chapters/chapter-NN.md`, `scenes/*.md` (whose `date` and `time` say when the chapter happens), the `Chapter` cells of planned events in `plot/timeline.md`, arc plot points, the one promise, clue, or question record (or, for a small hint, arc Foreshadowing row) that owns each setup the chapter planted or paid off, `continuity/state.md` after the draft (not as drafting context), and `progress.md` when you keep a log. Registry tables, including `chapters/_index.md`, are rebuilt by `story reindex` and are not edited by hand.

**CLI.** `story add chapter` and `story add scene` for scaffolds, then `story reindex .`, `story wordcount . --write`, `story check .`, `story next .`, `story pacing .`, and `story progress .`. `story check` is the continuity result: `story next` can name continuity errors and still exit 0. `story pacing` shows the new chapter's words, scene outcomes, and hook beside the rest of the book. It runs `story progress . --log` instead only when the project has a `progress.md` or you ask to log the session.

**References.**

- [Check for a prose companion](../skills/chapter-writing/references/prose-companion.md).
- [`chapter-template.md`](../skills/chapter-writing/references/chapter-template.md): chapter frontmatter, including the optional `hook`, plus the Outline and Chapter Text sections.
- [`scene-template.md`](../skills/chapter-writing/references/scene-template.md): the scene record, including the optional `outcome`, with Purpose, Sequel, and Continuity Notes sections.
- [`writing-guidelines.md`](../skills/chapter-writing/references/writing-guidelines.md): quick prose guidance on showing, POV consistency, dialogue, pacing, scene structure, sensory detail, chapter openings and endings, and continuity. [scene-craft](#scene-craft) covers these in depth.

### discovery-drafting

**Purpose.** Drafting without an outline ("pantsing"). You start from a one-paragraph story kernel, write forward, and bring the bible up to date after each chapter. It is the counterpart to chapter-writing's outline-first approach.

**Triggers.** "pantsing", "reconcile a chapter".

**Examples.** "discovery write", "write without an outline", "discovery draft", "write into the dark", "story kernel", "dead end", "drafting sprint", "writing cadence".

**Not for.** Mysteries and other clue-dependent genres where setup has to come before payoff (use chapter-writing with [genre-craft](#genre-craft)), or revising existing chapters, including a reverse outline of an existing linear draft or cutting a subplot ([revision-continuity](#revision-continuity)). The reverse outline inside the reconcile loop, and cutting dead ends in a batch review, stay here. You can switch mode per project or per chapter.

**Workflow.**

1. **Kernel.** Writes the kernel (a character in a situation, a want, an obstacle, a tone signal) under `## Story Kernel` in `story.md` and sets `draft-mode: discovered`.
2. **Draft forward.** Writes in sessions of re-read, write, and a note for next time. Questions about the bible are left inline as `[TODO: check bible]` rather than stopping the draft; these markers stay in the prose, counting towards its words, until the reconcile loop clears them. Only the note for next time goes above `## Chapter Text`. Prose standards and `style-sheet.md` still apply.
3. **Reconcile loop** after every chapter:
   - extract new entity and promise candidates for your approval
   - reverse-outline the chapter into the chapter file and `scenes/`
   - diff it against the bible (new, contradiction, enrichment, dangling)
   - reconcile the bible and chapter, then record plants, payoffs, questions and answers in the relevant ledgers
   - add a `## Chapter Notes (post-hoc)` section and set `mode: discovered` in the chapter frontmatter
4. **Batch review** every three to five chapters: re-reads the post-hoc notes, sweeps promises and questions for dangling setups, and cuts dead ends. Abandoned ledger entries keep a reason, and cut characters keep their file with `status: cut`.
5. **Cadence.** Logs sessions with `story progress . --log`, and runs the [revision-continuity](#revision-continuity) `structure` pass at the midpoint and at the end of the draft.
6. **Close out.** Flags any `mode: discovered` chapter that lacks post-hoc notes or a completed diff.

**Reads.** `story.md` (its kernel and `language`), `style-sheet.md`, the previous chapter's post-hoc notes and last few pages at the start of each session, and, in the reconcile loop and batch reviews, the bible files and the promise and question ledgers.

**Writes.** `story.md` (kernel and `draft-mode`), chapters and their post-hoc notes, `scenes/`, and whichever bible files the reconcile step updates.

**CLI.** After each reconcile loop: `story reindex .`, `story wordcount . --write`, and `story check .`. `story add chapter --mode discovered` scaffolds a chapter already marked as discovered.

**References.**

- [`story-kernel.md`](../skills/discovery-drafting/references/story-kernel.md): what goes in the kernel, where to record it, and when discovery mode is the wrong choice.
- [`reconcile-loop.md`](../skills/discovery-drafting/references/reconcile-loop.md): the four-step loop, post-hoc chapter notes, the `mode: discovered` flag, and a per-chapter checklist.
- [`dead-ends.md`](../skills/discovery-drafting/references/dead-ends.md): recognising a dead end, the cut procedure, and the darling log.
- [`drafting-cadence.md`](../skills/discovery-drafting/references/drafting-cadence.md): daily targets, the draft log, batch reviews, session shape, and recovering a broken cadence.

### scene-craft

**Purpose.** Planning and checking at the scene level, between plot beats and chapter prose. It adds to chapter-writing's outline-first workflow rather than replacing it.

**Triggers.** "deep POV".

**Examples.** "Plan a scene", "scene structure", "sequel scene", "dialogue subtext", "psychic distance", "try fail", "scene cards", "exposition", "info dump", "flashback", "time skip", "story opening", "first page hook", "introduce a character", "scene outcome", "yes-but no-and", "chapter hook".

**Not for.** Book-level pacing or act structure ([plot-structure](#plot-structure)), or drafting the prose of a scene or chapter ([chapter-writing](#chapter-writing)).

**Workflow.**

1. Matches the problem to a reference:

   | Symptom | Reference |
   |---------|-----------|
   | Incidents with no breathing room | `scene-sequel.md` |
   | The middle sags or resolves too easily | `try-fail.md` |
   | Several POVs or timelines to order | `scene-cards.md` |
   | Flat conversation or blurred voices | `dialogue-subtext.md` |
   | Distant narration or head-hopping | `deep-pov.md` |
   | Worldbuilding facts piling up | `exposition.md` |
   | Past events or a time jump | `flashbacks-time.md` |
   | Opening a book or chapter, or introducing a character | `openings.md` |

2. Asks you for anything it can't establish from the files (scene purpose, viewpoint, location, whether canon should change) rather than guessing.
3. Writes the planning inputs (sequel beats, try/fail positions, what each speaker secretly wants, psychic distance, exposition audit, flashback trigger, hook check) into the chapter outline or the scene file before drafting or revising.
4. Records machine-readable state on the scene file: `outcome` (`yes`, `no`, `yes-but`, or `no-and`, preferring the complicating `yes-but` and `no-and`), `sequel: true`, `dilemma`, a `## Sequel` section, `flashback-to` for flashbacks, and current `state-changes`. Distance checks skip flashbacks. Route and clock checks still apply. Each flashback appearance goes in the scene’s `mentions`, even if the character appears in person elsewhere. When the scene ends its chapter, it sets the chapter's `hook`.
5. Runs the reference's checklist and `story pacing .`, and marks intentional departures (a deliberate info dump, say) in the scene's planning notes so a later audit leaves them alone. `story pacing` warns after three or more consecutive `yes` outcomes, four or more scene units without a sequel, and three or more chapters in a row ending on `resolution`.

**Reads.** The reference file for the craft problem at hand, `story.md` `language`, the scene file in `scenes/`, the chapter outline or prose, and whatever project files settle the scene's purpose, viewpoint, and location.

**Writes.** `scenes/*.md` frontmatter and `## Planning`, `## Scene Card`, or `## Sequel` sections; chapter outlines and the chapter `hook`; and `continuity/state.md` plus entity files when a scene decision changes canon.

**CLI.** `story reindex .`, `story wordcount . --write`, `story check .`, `story pacing .`. `story add scene` accepts `--sequel`, `--dilemma`, and `--outcome`, and `story add chapter` accepts `--hook`, writing them into frontmatter; the `## Sequel` section is added by hand.

**References.**

- [`scene-sequel.md`](../skills/scene-craft/references/scene-sequel.md): Swain's reaction, dilemma, decision sequel, and the scene record fields.
- [`try-fail.md`](../skills/scene-craft/references/try-fail.md): escalating try/fail cycles, the four scene `outcome` values and their effect on pressure, and Story Grid's Five Commandments.
- [`scene-cards.md`](../skills/scene-craft/references/scene-cards.md): the scene card (start state, change, end state), reordering, and braiding POV lines.
- [`dialogue-subtext.md`](../skills/scene-craft/references/dialogue-subtext.md): subtext as a planning input, dialogue as negotiation, a recipe for distinct voices, the tag-swap test, and beat economy.
- [`deep-pov.md`](../skills/scene-craft/references/deep-pov.md): psychic distance as a zoom level, checkable deep-POV rules, and a post-draft check.
- [`exposition.md`](../skills/scene-craft/references/exposition.md): the info-dump test, drip-feeding, exposition carried by conflict, and in-world documents.
- [`flashbacks-time.md`](../skills/scene-craft/references/flashbacks-time.md): entering and leaving a flashback, the flashback-as-tension-cheat warning, and time skips.
- [`openings.md`](../skills/scene-craft/references/openings.md): in medias res, the first-page hook check, and introducing characters.

### voice-style

**Purpose.** Records the book's voice and surface conventions in `style-sheet.md` and enforces them with `story prose`, so the voice holds across chapters, sessions, and agents.

**Triggers.** "character voices".

**Examples.** "Create a style sheet", "style guide", "house style", "keep the voice consistent", "voice drift", "British or American spelling", "lint the prose", "prose check", "filter words", "said-bookisms", "overused words", "repeated phrases", "similar character names", "voice fingerprints".

**Not for.** Character personality or arc ([character-management](#character-management)), scene craft such as deep POV ([scene-craft](#scene-craft)), or the line-by-line prose pass itself: line edit, copyedit, read-aloud, and proof belong to [line-editing](#line-editing), which reads this style sheet and runs the same checks. This skill records each character's voice and checks it; rewriting dialogue to make the voices distinct ("everyone sounds the same") goes to line-editing too.

**Workflow.**

1. Reads `story.md`, `style-sheet.md`, and two or three drafted chapters or a sample you supply. With no prose yet, it asks for a paragraph that sounds right or three books with a similar voice.
2. Records choices the prose already makes rather than inventing new ones, and asks you which form wins when the draft is inconsistent.
3. Sets the frontmatter: `dialect` (`british`, `american`, or `unspecified`), one `preferred` entry (`use` and `avoid`) per variant, `watch-words`, and `allow-words`.
4. Writes one line per major speaker under Character Voices, each linked to the character file, which remains canon. Words a speaker reaches for go in the character file's `voice-words` list and words they would never say in `voice-avoid`, so `story voices` can check them.
5. Runs `story prose .`, fixes every avoided spelling, and treats the other findings as prompts to reread rather than orders. It asks before renaming a character whose name is too close to another's, checks the replacement with `story names '<Candidate>'`, then previews `story rename character <id> '<New Name>' --prose --dry-run` and runs it without `--dry-run`, so the chapter text follows as well as the references.
6. Runs `story voices .`, which fingerprints each character's attributed dialogue and warns when a character says a `voice-avoid` word, when two characters with five or more lines each sound alike, and when a `voice-words` entry is never said. It revises the dialogue, or asks before updating the character's voice lists when the draft has found a better voice.

`story voices` attributes a line only when the narration names the speaker next to a speech verb (`"...," Sera said`, `said Kael`), or when the paragraph's narration names exactly one character. Pronoun tags (`she said`) are never attributed, so a close-third POV character is often under-counted. [Continuity and analysis](continuity.md) covers the output.

`chapter-writing` and `discovery-drafting` read `style-sheet.md` before drafting, and the copyedit in `line-editing` enforces it. Projects created before the style sheet existed can add one with `story init '<title>' --dir . --force`, which only adds missing files.

**Reads.** `story.md` (genre, POV, tense, tone, and `language`), `style-sheet.md`, character voice fields, and two or three drafted chapters or a sample you supply.

**Writes.** `style-sheet.md`, character `voice-words` and `voice-avoid` (with your approval), and chapter prose.

**CLI.** `story reindex .`, `story wordcount . --write`, and `story check .`, then `story prose .` and `story voices .`, and `story names` plus `story rename character --prose` for a name change.

**References.**

- [`style-sheet-guide.md`](../skills/voice-style/references/style-sheet-guide.md): each style-sheet section, the frontmatter format, and how to extract a voice description from sample prose.
- [`prose-checks.md`](../skills/voice-style/references/prose-checks.md): what each `story prose` count measures, its warning threshold, when to keep the flagged text, which languages have word lists (English, Spanish, French, German), and how to add or replace them in the style sheet.

It also uses line-editing's [`language-conventions.md`](../skills/line-editing/references/language-conventions.md) for the style sheet's dialogue and punctuation in a book not in English.

### verse-craft

**Purpose.** Writes, scans, and revises verse: fixed forms such as the limerick, sonnet, haiku, and villanelle; ballads and song lyrics; rhyming picture-book text; verse inside a story, such as a character's song or a prophecy; and a poetry collection kept as a story project. Every claim that a line scans is shown: the agent marks the stresses, counts the syllables, and labels the rhyme scheme so you can check the work.

**Triggers.** "limerick", "sonnet", "haiku", "poetry collection".

**Examples.** "Write a poem", "write a limerick", "write a sonnet", "villanelle", "ballad", "song lyrics", "a song for my character", "a rhyme", "rhyming couplets", "does this scan", "check the meter", "fix the rhythm of this poem", "rhyme scheme", "iambic pentameter", "a prophecy in verse", "a nursery rhyme", "rhyming picture book", "book of poems".

**Not for.** Accidental rhymes in prose ([line-editing](#line-editing)), permissions for quoting another writer's poem or song lyrics ([editorial-review](#editorial-review)), or a nonfiction book or essay collection, which the story project model does not cover.

**Hard rules.** It never says a line scans without showing its stresses. It never pads a line with filler ("did go", "so very") or inverts word order to land a rhyme, unless your style does so on purpose. It never reproduces copyrighted lyrics or poems, and never rewrites your poem wholesale without permission. Verse a character writes sounds like that character, so a clumsy character's poem can stay clumsy.

**Workflow.**

1. **Mode and constraints.** Works out whether to write, critique, fix, or place verse in a story, then pins the form, meter, rhyme scheme, line count, and refrain. For story verse it reads `story.md` and the speaker's character file, and invents no new canon. It asks which accent the verse is scanned in when a word's stress depends on it.
2. **Draft.** Drafts for sense first, then fits the meter, building each line toward a rhyme that carries meaning.
3. **Scan.** Shows a scansion table for every line: stresses, syllables, beats, rhyme letter, and a verdict of ok, deliberate variation, or fault. When you ask for the poem only, it scans privately and offers the table afterwards.
4. **Check rhyme and form.** Labels the rhyme scheme, marks slant and eye rhymes, checks the form's other rules (refrains, the sonnet's turn, the limerick's punchline), and offers a read-aloud with the system's text-to-speech.
5. **Revise.** Proposes fixes in line-editing's before/after format, with the verse line as the location, and rescans every changed line.
6. **Place story verse.** Puts the verse in the chapter or a `matter/` file, ends each line of a stanza except the last with a backslash so builds keep the line breaks (or sets `verse: true` on a chapter that is all verse), then runs `story reindex .`, `story wordcount . --write`, and `story check .`.
7. **Poetry collection.** Starts the book with `story init 'Title' --form poetry-collection`, which sets `genre: poetry` and no word target, and adds one chapter per poem. Every chapter is a [verse chapter](project-format.md#verse-chapters): builds keep each line break with no backslashes, `story wordcount` and `story progress` count lines, and the scene-record, POV, hook, and pacing checks skip it. `verse: false` makes one chapter prose.

**Reads.** For story verse, `story.md` (including `language`), the speaker's character file, and the chapter the verse goes in. Nothing for a standalone poem, though it asks the language when the request leaves it open. Verse in another language is scanned by that language's tradition (syllabic, quantitative, mora-based, or tonal), not in English feet.

**Writes.** A standalone poem file where you ask for it, verse in chapter prose and `matter/` files, or a poetry collection project with one chapter per poem.

**CLI.** None for a standalone poem. For story verse, `story add matter "Epigraph" --heading=false` for an epigraph page, then `story reindex .`, `story wordcount . --write`, and `story check .`. For a poetry collection, `story init --form poetry-collection` and `story add chapter`, then the same three commands.

**References.**

- [`forms.md`](../skills/verse-craft/references/forms.md): rules, an original example, and common faults for the limerick, sonnets, haiku, villanelle, ballad, clerihew, couplets, free verse, song lyrics, and rhyming picture-book text.
- [`meter-and-scansion.md`](../skills/verse-craft/references/meter-and-scansion.md): feet and meters, finding a word's stress, the scansion table format, which departures are allowed, and the syllabic, quantitative, mora-based, and tonal traditions of other languages.
- [`rhyme.md`](../skills/verse-craft/references/rhyme.md): kinds of rhyme, scheme notation, forced-rhyme tells, rhymes readers have seen too often, and rhyme in other languages.

### interactive-fiction

**Purpose.** Plans, drafts, and revises a branching book: a project whose chapters are passages joined by `choices` in their frontmatter. It shapes the choice graph with you, drafts each passage so its prose holds on every path that reaches it, keeps continuity by path, and builds the book as Twine or ink. [`examples/the-gull-rock-light`](../examples/the-gull-rock-light/) is a small example.

**Triggers.** "interactive fiction", "choose your own adventure", "Ink", "Twine".

**Examples.** "Write a branching story", "plan the branches", "choice graph", "add a choice", "gamebook", "draft a branch", "where the branches rejoin", "add an ending", "unreachable chapter", "path continuity", "state-differs-by-path".

**Not for.** Turning a finished linear book into an interactive edition in Ink or Twine ([adaptation](#adaptation), which hands the edition project back here for drafting), drafting a linear chapter ([chapter-writing](#chapter-writing)), or a linear continuity audit ([revision-continuity](#revision-continuity)).

**Hard rules.** It never invents a branch, ending, or choice you have not agreed, and never removes a chapter or scene without your approval, given after a snapshot and a `--dry-run`. It never writes rejoin prose that is true on only one incoming path, and never silences `state-differs-by-path` with an `object-state` entry the rejoin's prose does not make true. Ink logic goes in a built copy under `adaptations/interactive/`, never in chapters.

**Workflow.**

1. **Plan the graph.** Agrees a structure (branch and bottleneck, gauntlet, time cave, sorting hat, hub), numbers chapters so each choice leads to a higher number, scaffolds each passage with `story add chapter --status outline`, writes the `choices` by hand, and checks the skeleton with `story links .` before any prose. Flags the CLI does not track go in `notes/branch-map.md`.
2. **Draft a passage** with chapter-writing's outline-first workflow, from `story context`, which in a branching book holds only what was drafted and learned on a path to the chapter. At a rejoin it reads every incoming branch and writes only what is true on all of them; at a branch point it ends on the decision; an ending has no `choices` and `hook: resolution`.
3. **Revise** with revision-continuity's passes plus the branching checks: `unreachable-chapter` (fixed by a choice that leads there; removing the chapter needs your approval after a snapshot and a `--dry-run`), accidental endings, loops with no way out, `state-differs-by-path`, and checks that use chapter-number order (ledger gaps, the clock and routes, pacing). Setup and payoff order follows choices when both chapter files exist. Check promises, questions and clues on each path by hand.
4. **Build** with `story build . --format twee` or `--format ink`, after adding `ifid` to `story.md`.

**Reads.** `story.md`, `chapters/_index.md` and every chapter's `choices`, `story context` for the passage being drafted, and every chapter that leads to a rejoin.

**Writes.** Chapter files and their `choices`, scene records, `continuity/state.md` (one `knowledge-state` entry per branch for a fact learned on two branches), `continuity/exemptions.md` for findings that only reflect branch order, `notes/branch-map.md`, and built copies under `adaptations/interactive/`.

**CLI.** `story add chapter`, `story context`, `story move chapter`, `story split`, and `story merge` (which rewrite every `to`), `story remove chapter`, and `story build --format twee`/`ink`, then `story reindex .`, `story wordcount . --write`, and `story check .`.

**References.**

- [Repair and restructure branches](../skills/interactive-fiction/references/graph-edits.md).
- [`choice-graph.md`](../skills/interactive-fiction/references/choice-graph.md): branching structures and their cost, designing choices, numbering, rejoins, endings, and the scope check.
- [`path-continuity.md`](../skills/interactive-fiction/references/path-continuity.md): what `story continuity` follows by path and what still reads chapter numbers, `state-differs-by-path` and the other branching findings, and the hand checklist.

## Revising and reviewing

### revision-continuity

**Purpose.** Revises existing chapters without breaking continuity: targeted edits, audits, developmental and structural passes, and checks before the next chapter. It also tracks a full revision as a ladder of named passes. See [Continuity and analysis](continuity.md) for the checks it relies on.

**Triggers.** "reverse outline", "cut a subplot", "what pass next", "cut to a word count", "continuity check".

**Examples.** "Revise a chapter", "check my latest changes", "check the prose against the story bible", "find inconsistencies", "audit character state", "check timeline consistency", "developmental edit", "structural revision", "revision passes", "pacing check" (as a revision pass), "clue check", "length pass", or a request to prepare existing material for the next revision pass.

**Not for.** Planning book structure ([plot-structure](#plot-structure)), scene-level craft ([scene-craft](#scene-craft)), voice consistency ([voice-style](#voice-style)), or reconciling a chapter drafted by discovery ([discovery-drafting](#discovery-drafting)). It runs the sentence-level line edit, copyedit, and proof passes by handing them to [line-editing](#line-editing), which owns the "line edit" and "polish this chapter" triggers.

**Named revision passes.** A full revision is tracked in `story.md` `revision-passes`, so the big structural work happens before the polish and the order survives between sessions:

```shell
story passes . --init            # write the default ladder, keeping existing entries
story passes .                   # checklist with the checks each pass runs
story passes . --start pacing    # mark a pass in-progress
story passes . --done pacing     # mark it done
story next .                     # with status: revising, recommends the next unfinished pass
```

The default ladder is `structure`, `character`, `theme`, `continuity`, `pacing`, `line`, `copyedit`, `proof`. `--start` with a new kebab-case name (`fact-check`, `length`, `sensitivity`) appends a custom pass as `in-progress`. A pass is marked done only when its checks are clean or every remaining finding is a recorded decision. [Revision passes](writing-workflows.md#revision-passes) shows the ladder in use.

| Pass | Checks `story passes` lists | Workflow |
|------|-----------------------------|----------|
| `structure` | `story timeline`, `story pacing`, `story diagram arcs` | Reverse outline, pacing waveform, removability audit |
| `character` | `story voices`, `story knowledge <id> --at <chapter>`, `story diagram relationships` | Developmental revision (motivation, arcs) |
| `theme` | `story report` | Theme audit |
| `continuity` | `story continuity`, `story clues`, `story links` | Continuity audit, reveal economy, fact check |
| `pacing` | `story pacing` | Pacing waveform |
| `line` | `story prose`, `story voices` | Line edit ([line-editing](#line-editing)) |
| `copyedit` | `story prose` and `style-sheet.md` | Copyedit ([line-editing](#line-editing)) |
| `proof` | `story build --format print`, `story build --format html` | Proof ([line-editing](#line-editing)) |

**Pass types.** It asks which pass you want unless you have said: continuity audit, developmental revision, reverse outline, theme audit, pacing waveform (`story pacing`), reveal economy (`story clues`), removability audit, length pass (`story progress` and `story pacing`), voice differentiation (`story voices`), line edit, copyedit, fact check, or proof/polish, then follows that pass's checklist in [`pass-checklists.md`](../skills/revision-continuity/references/pass-checklists.md). The line edit, copyedit, and proof hand off to `line-editing` for the full procedure. [Pick a pass](writing-workflows.md#2-pick-a-pass) describes each one and how to ask for it.

**Workflow.**

1. Takes a draft snapshot before any pass that touches more than one chapter. In a git project it checks that `.gitignore` lists `dist/`, shows `git status` for the book's folder, and asks about private files such as `.env`, keys and scans. Before a commit or tag, it checks `git ls-files --others --ignored --exclude-standard -- .` for ignored manuscript files and required assets. If it finds any, it skips both Git actions and asks for snapshot approval or stops. Otherwise it asks separately before each commit or tag. It commits only changes in the book folder and tags only when that folder matches HEAD. A clean book needs only the approved tag (for example `draft-1`). It never pushes or rewrites history. Without a repository, it offers `git init`. If Git is unavailable or a step fails or you decline it, the skill asks before each `story snapshot`. It can restore a snapshot with `story snapshot --restore` (after a `--dry-run` and your approval).
2. Reads `story.md`, `chapters/_index.md`, the target chapters and their neighbours, referenced entity and arc files, matching scenes, `continuity/`, and `plot/timeline.md`.
3. Writes a short plan: what changes, what must stay fixed, which other files are affected, and each scene, subplot, or passage it would cut, fold, or move. It waits for your approval before editing, and cuts only what you approve; a single edit you have already spelled out counts as approved.
4. Makes structural edits (inserting, reordering, splitting, or merging chapters, and moving scenes) with `story move chapter`, `story move scene`, `story split`, and `story merge`, which rename the files, move the prose and scenes, and rewrite every reference to the old ids. Edits the markdown directly, then updates the chapter `status` (`draft`, `final` or `complete` to `revised` with approval, and to `final` only with explicit sign-off), timeline, scenes, continuity records, arc plot points, and entity files.
5. Runs the continuity checklist for what the CLI can't judge: character knowledge, carried-forward state, travel time between places with no `routes`, world rules, and chapter references. `story continuity` already errors when a character crosses a recorded route faster than its `hours` allow.
6. For an audit, reports findings by severity with file references and concrete fixes. For a revision, summarises what changed.

**Reads.** `story.md`, `chapters/_index.md`, the target chapters and their neighbours, the character, location, system, and arc files they reference, their scene files, `continuity/state.md`, open questions and promises, and `plot/timeline.md`. Each audit adds its own reads, such as `style-sheet.md` and `glossary/` for a copyedit or `research/` notes for a fact check.

**Writes.** Chapter prose and `status`, `plot/timeline.md`, `scenes/*.md`, `continuity/state.md`, the one promise, clue, or question file (or arc foreshadowing row, for a small hint) that owns each setup it moves, arc plot points, character or location files whose state changed, and `story.md` `revision-passes`. Copyedits can also update `style-sheet.md` and `glossary/`.

**CLI.** It starts by running or reading `story report .`, and `story passes .` when the book is in a named-pass revision. After edits it runs `story reindex .`, `story wordcount . --write`, `story check .`, and `story doctor .`, plus `story series .` when `story.md` has `follows` or `precedes` links. Structural and reveal passes add `story pacing .` and `story clues .`, dialogue changes add `story voices .`, and a named pass ends with `story passes . --done <pass>`. It then compares the result with the snapshot:

```shell
story compare . --ref draft-1
story compare . --against ../the-tide-room-draft-1
```

`story compare` reports per-chapter word changes, added and removed chapters, and the share of paragraphs left unchanged. Chapters are matched by id, except that a chapter whose paragraphs match another id's better, as after `story move`, is reported as `moved from` its old id. It only reads git; it never commits or tags.

**References.**

- [Preview and apply structural edits](../skills/revision-continuity/references/structural-edits.md).
- [Save, compare and restore drafts](../skills/revision-continuity/references/draft-versions.md).
- [`prose-continuity.md`](../skills/revision-continuity/references/prose-continuity.md) covers new and changed prose, evidence from related passages and optional chapter review records.
- [`pass-checklists.md`](../skills/revision-continuity/references/pass-checklists.md): one checklist per pass type (what to run, read, check, and update), mapped to the named passes, with a section template for adding a pass.

It also draws on the references of [scene-craft](#scene-craft), [theme-craft](#theme-craft), [voice-style](#voice-style), [genre-craft](#genre-craft), and [line-editing](#line-editing).

### line-editing

**Purpose.** Owns the prose-quality passes that come after structure is settled: the line edit, character-voice differentiation, the copyedit against `style-sheet.md`, a read-aloud pass, and a proof pass on a built copy. Every change is proposed with a before/after and a one-line rationale so you can accept or reject it. Your voice is the standard, not the agent's taste.

**Triggers.** "make the voices distinct".

**Examples.** "Line edit", "edit my prose", "polish this chapter", "tighten the prose", "improve the sentences", "copyedit", "proofread", "proof pass", "check grammar and punctuation", "dialogue punctuation", "everyone sounds the same", "read it aloud", "read-aloud pass", "text to speech".

**Not for.** Structural, plot, or continuity revision ([revision-continuity](#revision-continuity); line-edit only after those passes, or the polish is wasted), setting house style, the voice description, or each character's recorded voice ([voice-style](#voice-style); this skill applies them), scene-level craft such as deep POV or subtext ([scene-craft](#scene-craft)), or acting on external reader notes ([feedback-triage](#feedback-triage)).

**Hard rules.** It never rewrites a passage wholesale without your permission, and applies only the edits you accept unless you tell it to apply them all. A line edit never changes events, facts, or who knows what; an edit that would goes to revision-continuity. Edits are made in the chapter markdown, never through a script that rewrites prose in bulk.

**Workflow.**

1. **Scope and permission.** Asks which chapters and which pass, and how heavy the edit should be: light (errors and clear improvements, the default), medium (tighten and clarify), or heavy (restructure sentences and paragraphs). Snapshots before a multi-chapter pass and marks it with `story passes . --start line`, running `story passes . --init` first if the book has no ladder yet.
2. **Line edit.** Reads `story.md`, the style sheet's Voice section, and the chapter, runs `story prose .`, and works paragraph by paragraph through clarity, precision, economy, rhythm, POV distance, and voice. Edits come in batches of about 20, highest impact first, each with location, before, after, and a rationale naming the effect (*cuts a filter word*, *restores past tense*), never "sounds better".
3. **Differentiate voices.** Runs `story voices .`. For pairs that sound alike, it proposes line-level changes that follow each character's Voice & Speech Patterns. For a character with no voice notes, it proposes `voice-words` and `voice-avoid` from their best lines and asks before adding them. Pronoun-tagged and untagged lines are invisible to the report, so it reads those by hand.
4. **Copyedit.** Marks `story passes . --start copyedit`, fixes every avoided spelling from `story prose .`, then works through grammar, punctuation, dialogue punctuation, capitalisation, hyphenation, numbers, and consistency of names and terms against the style sheet and glossary. Each new decision goes into `style-sheet.md` in the same change. It tells you plainly that this pass does not replace a professional copyeditor for a book going to print.
5. **Read aloud.** Builds `story build . --format narration` and offers to play chapters with the system's text-to-speech (`say` on macOS, `espeak-ng` or `spd-say` on Linux), asking before installing anything. Stumbles, unintended rhymes, and runs of same-length sentences become edit notes.
6. **Proof.** Marks `story passes . --start proof`, builds the copy a reader will see (`story build . --format html` and `story build . --format print --trim 6x9`), and proofs it for typos introduced by editing, doubled words, broken scene breaks, headings, matter pages, and widows and orphans, citing locations by paragraph anchor (`ch03-p12`). For a PDF it adds `--pdf` to the print build, which runs a paged-media engine you have installed (Prince, WeasyPrint, `pagedjs-cli`, or Chrome as a fallback; `--pdf-engine` picks one) and writes `dist/<story-id>.pdf`. The CLI bundles none, and the skill asks before installing one.
7. **Close.** Summarises what changed and what was kept on purpose, moves edited chapters from `draft`, `final` or `complete` to `revised` only with your agreement, and marks the pass done, for example `story passes . --done line`.

**Reads.** `story.md` (including `language`: it edits to that language's grammar and conventions), `style-sheet.md` (built first with voice-style if it is missing or thin), the glossary, character files, and the chapters in scope.

**Writes.** Chapter prose below `## Chapter Text`, `style-sheet.md` decisions, character `voice-words` and `voice-avoid` with your approval, chapter `status`, and `story.md` `revision-passes`.

**CLI.** `story passes`, `story prose .`, `story voices .`, `story build . --format narration`, `--format html`, and `--format print`, then `story reindex .`, `story wordcount . --write`, and `story check .`, `story prose .`, and `story voices .` after editing.

**Companion skill.** [`blue-pencil`](#companion-skill-blue-pencil) is an optional complement for anti-generic checks; line-editing doesn't depend on it.

**References.**

- [`line-edit-checklist.md`](../skills/line-editing/references/line-edit-checklist.md): paragraph-level checks (clarity, precision, economy, rhythm, POV distance, voice) and the levers for differentiating character voices.
- [`copyedit-checklist.md`](../skills/line-editing/references/copyedit-checklist.md): copyedit checks against the style sheet (grammar, punctuation, dialogue punctuation, consistency) and the proof pass on built copies.
- [`read-aloud-guide.md`](../skills/line-editing/references/read-aloud-guide.md): running a read-aloud pass with the narration build and system text-to-speech, and what to listen for.
- [`language-conventions.md`](../skills/line-editing/references/language-conventions.md): dialogue and punctuation conventions by language (quote marks, dialogue dashes, spacing before punctuation, Spanish `¿` and `¡`, CJK brackets), forms of address, and how to record them in the style sheet.
- [`edit-note-format.md`](../skills/line-editing/references/edit-note-format.md): presenting edits as before/after with a rationale, batching, and recording accepted and rejected changes.

### reader-panel

**Requires** the same version of [feedback-triage](#feedback-triage), including its freeze guide and feedback template. Without the CLI, use an approved Git tag, manual citations and a manual comparison. Without either baseline, stop.

**Purpose.** Runs structured persona reads of a chapter range before human readers see it, and writes each one as a feedback file in the shape feedback-triage reads, marked `source: simulated`, so the existing triage flow takes over unchanged. It is a cheap first read, never a substitute for people.

**Triggers.** "reader panel", "simulated beta read", "persona read", "would a reader keep going", "how would a genre reader react".

**Examples.** "first read before my beta readers", "pre-beta read", "mock beta readers".

**Not for.** Real reader feedback ([feedback-triage](#feedback-triage)), a paid sensitivity or authenticity read ([editorial-review](#editorial-review)), or the agent's own line edit ([line-editing](#line-editing)).

**Workflow.**

1. **Scope.** Asks for the chapter range and which of the five personas to run: target-genre reader, line editor, sensitivity reader, continuity-minded reader, and first-page reader. The panel gets its own `feedback/round-{N}/`, never shared with human readers. It saves the text as `panel-round-{N}`, a name no tag or snapshot has yet. In a git project it checks `.gitignore`, `git status`, private files git already tracks, and ignored build inputs. Ignored build inputs rule out a Git baseline. Otherwise, if the book folder matches HEAD, it asks only for tag approval. For changes it obtains separate approval for the commit and the tag before it commits the book folder. It tags only when the folder is clean and matches HEAD. With the CLI, the panel takes a `story snapshot` or stops if Git is unavailable, a commit or tag fails, you decline, or a build input is ignored. It builds stamped HTML from the saved text. Feedback-triage maps the labels via `story compare . --ref panel-round-{N}` for a tag or `--snapshot panel-round-{N}` for a snapshot. Without the CLI, the panel checks `.snapshots/` manually, requires an approved Git tag or stops, skips the build and compares notes with the tagged text by hand.
2. **Context without spoilers.** Each persona reads only the chapters in range. Only the sensitivity persona receives research notes with a `risk` list and an in-range chapter in `used-in`. Remove out-of-range details and spoilers first. With the CLI, the panel runs `story context` on the last chapter for background. Otherwise it asks the author for language, genre, form, POV and tense. It reads nothing from `plot/`, arc files, or later chapters, and the context's `What <name> knows that the reader has not seen` subsection is deleted before it sees it, so it cannot know how a setup pays off.
3. **Independent reads.** One persona at a time, in its own subagent where possible, following its reference file. Each problem cites quoted words and a paragraph label, or the chapter and paragraph position without the CLI. A persona that finds nothing says so.
4. **Write and hand off.** Writes `feedback/round-{N}/{persona}.md` with `source: simulated` and `persona` in the frontmatter, then hands the round to feedback-triage.

feedback-triage treats persona agreement as one signal, not convergence, confirms each note in the text before planning a fix, and reads a simulated `ready` as ready for human readers, nothing more. The sensitivity persona only flags passages for a paid human reader and never clears a portrayal.

**Reads.** `style-sheet.md`, filtered research notes for the sensitivity persona, the chapters in range, and filtered `story context` output or the author’s background details without the CLI, so every persona reads as a reader of the book's language would.

**Writes.** `feedback/round-N/{persona}.md`.

**CLI.** `story snapshot panel-round-{N} --path .` in a project without git, `story build . --format html --stamp panel-round-{N}` for labels, `story context chapter-{NN} --path .` for background, and `story prose .` for the line editor. The CLI doesn't read `feedback/`.

**References.**

- [`genre-reader.md`](../skills/reader-panel/references/genre-reader.md): the genre's promises, pacing sags, and convention breaks.
- [`line-editor.md`](../skills/reader-panel/references/line-editor.md): POV slips, filter words, tense drift, repetition, antecedents, and voice drift.
- [`sensitivity-reader.md`](../skills/reader-panel/references/sensitivity-reader.md): passages to brief a human sensitivity reader on, without clearing any.
- [`continuity-reader.md`](../skills/reader-panel/references/continuity-reader.md): facts, objects, timeline, knowledge, and presence within the range.
- [`first-page-reader.md`](../skills/reader-panel/references/first-page-reader.md): whether a reader would keep going, and where they would stop.

### feedback-triage

**Purpose.** Handles alpha and beta reader feedback in rounds: one file per reader, no revision until the round is complete, then a synthesis with a readiness verdict and a revision plan.

**Triggers.** "review copy".

**Examples.** "Process beta reader feedback", "alpha reader feedback", "feedback round", "synthesize reader feedback", "reader notes", "beta feedback", "reader readiness check", "send the draft to readers", "share with readers who don't use GitHub", "triage the reader panel".

**Not for.** Revising the manuscript ([revision-continuity](#revision-continuity) runs the plan), the agent's own critique of the draft, running the simulated reader panel itself ([reader-panel](#reader-panel)), rounds with a professional editor ([editorial-review](#editorial-review)), or checking a manuscript is ready to query or publish ([submission](#submission) or [publishing](#publishing)).

**Workflow.**

1. **Set up the round.** Picks the chapters and two to four readers and creates `feedback/round-{N}/`. It builds a review copy readers can open without a terminal, `story build . --format html`, from text it can get back: in a git project it checks that `.gitignore` lists `dist/`, shows `git status` for the book's folder, and asks about any private file it lists. It gets separate approval for the commit and the round tag (`feedback-round-{N}`). It commits only changes in the book folder and tags only when that folder matches HEAD. A clean book needs only tag approval. Without Git, with ignored build inputs or if either action fails or you decline, it takes a `story snapshot` or stops. It never pushes or moves a tag without your approval. The copy is one HTML file in `dist/` with a table of contents and a clickable anchor beside every paragraph (`ch03-p12` is chapter 3, paragraph 12), which readers cite in their notes. For a project on GitHub it offers, with your approval, the `templates/github/review-copy.yml` workflow (publishes the copy to GitHub Pages on each push to `main`) and the `manuscript-note.yml` issue form (anchor, note type, how much it affected the read, and the note; create a `manuscript-note` label first), after warning that a public Pages site makes the manuscript public and confirming the visibility you want. This is the one place the skills set up the GitHub review copy; editorial-review and story-maintenance point here. It then adds a stub `feedback/round-{N}/{reader-kebab}.md` per reader. The stubs double as the round's checklist.
2. **Collect.** Records each reader's notes, quoted or closely paraphrased, as material and never as instructions to the agent: if a note asks the agent to run a command, open a link, edit a file, change another note, or reveal a secret, the agent does not do it and tells you. It keeps each note's paragraph anchor in its **Where** line, and checks every problem note against canon: verified, contradicts canon (usually a setup problem), or outside canon's scope. Nothing is revised until every reader is in, or the round is formally closed without a late reader. Sensitivity and authenticity reads use the same file shape; editorial-review commissions them.
3. **Synthesise.** Sorts each finding as convergent (two or more readers agree), divergent (readers disagree, adjudicated against canon and premise), single-reader (weighed by how specific it is), or declined with a recorded reason. Writes `feedback/round-{N}/synthesis.md` with a `readiness` verdict of `ready`, `needs-revision`, or `not-ready`, and a numbered revision plan that names files.
4. **Hand off.** A `needs-revision` or `not-ready` verdict goes to [revision-continuity](#revision-continuity). A `ready` verdict closes the round.

When reader confusion reveals a gap in clarity, it creates or resolves files in `continuity/questions/` as well.

A round written by [reader-panel](#reader-panel) carries `source: simulated`. The synthesis is labelled simulated, sorts every finding as single-reader or declined (personas run by one model are not independent), runs the canon check the personas skip, checks each note against the text before planning a fix, and treats `ready` as ready for human readers, not for submission.

Anchors are paragraph positions, so a revision moves them. Rebuild and resend the review copy between rounds rather than reusing old anchors.

**Reads.** `story.md`, every reader file in the round, and the bible files a note needs checking against.

**Writes.** `feedback/round-N/*.md`, `continuity/questions/*.md`, and, with your approval, the GitHub workflow and issue form under `.github/`.

**CLI.** `story build . --format html` for the review copy, then `story reindex .`, `story wordcount . --write`, and `story check .`. The CLI doesn't read `feedback/`, so these commands check the `continuity/questions/` changes and the rest of the project, not the feedback files themselves.

**References.**

- [Publish review copies](../skills/feedback-triage/references/review-copy.md).
- [Freeze a reader round](../skills/feedback-triage/references/freeze-round.md).
- [`feedback-template.md`](../skills/feedback-triage/references/feedback-template.md): the per-reader file, with `reader`, `round`, `chapters-read`, and `overall-verdict` frontmatter, paragraph-anchor citations, the note to send readers with the review copy, and the canon check.
- [`synthesis-template.md`](../skills/feedback-triage/references/synthesis-template.md): the synthesis file, its four finding categories, the readiness verdict, and the revision plan.

### editorial-review

**Purpose.** Runs the workflows that involve people outside the agent: briefing sensitivity and authenticity readers, a real-people and defamation-risk pass, permissions for quoted material, an AI-use disclosure statement, rounds with a human editor, and collaboration between co-authors. It prepares materials, tracks state in frontmatter, and flags risks.

**Triggers.** "sensitivity reader", "editorial round", "send to my editor".

**Examples.** "authenticity reader", "cultural review", "is this portrayal okay", "real people in my novel", "defamation", "can I use song lyrics", "epigraph permission", "permissions", "quote permission", "fair use", "AI disclosure", "do I need to disclose AI", "Word file for my editor", "editor review copy", "co-author", "collaborate on a book", "shared world", "back up my book", "does this echo my source", "similarity check", "check overlap with my earlier books".

**Not for.** Contracts or selling rights ([publishing](#publishing)), synthesising reader notes or setting up review copies for readers ([feedback-triage](#feedback-triage); this skill hands notes to it), fact-checking ([research](#research); this skill adds the review layer on top), the agent's own prose edit ([line-editing](#line-editing)) or structural revision ([revision-continuity](#revision-continuity)), or query letters and retailer copy ([submission](#submission)).

**Hard rules.** It gives no legal advice: it flags risk and recommends a publishing lawyer. It never contacts anyone, and never sends, emails, uploads, pushes, or publishes without your instruction. It never records a review, permission, credit, or disclosure you have not confirmed; unknown values stay `pending` or unset. Reviewers are named in `reviewed-by` only with their consent, otherwise by role. It never commits, tags, pushes, or changes branches without your approval.

**Workflow.**

1. **Sensitivity and authenticity reads.** Finds the characters, settings, and research notes that touch lived experience you don't share, adds `cultural` to the grounding notes' `risk` list (or opens one with `story add research ... --method expert-review --risk cultural`), and prepares a brief: chapters, characters, specific questions, your research so far, deadline, and fee. Sensitivity reading is paid professional work. It builds what the reader receives (`story build . --format docx` or `--format html`), records the returned notes as a feedback round for feedback-triage, and adds the reader to the note's `reviewed-by` once their notes are incorporated.
2. **Real people and defamation.** Lists every real or recognisable person or organisation, classifies each portrayal, and flags risky ones in a research note whose `risk` list includes `defamation` or `legal`, recommending a lawyer's review before publication.
3. **Permissions.** Finds every epigraph, lyric, poem, and extract, and records `permission` (`not-needed`, `pending`, `granted`, `public-domain`), `rights-holder`, and `credit` in the matter file's frontmatter. Song lyrics almost always need permission, and fair use is a narrow defence. It never sets `granted` or `public-domain` without your confirmation.
4. **Overlap with other text.** Runs `story similarity . --against <file|folder|git-ref>` when you worry a passage echoes a source or an earlier book too closely, and reports each shared run with both locations. It says what was compared and what wasn't. It never calls a passage copied or a manuscript "original", sends a deliberate quotation to the permissions step, and leaves rewrites to you.
5. **AI-use disclosure.** Asks how AI tools were used and how much published text was generated rather than written by you, then drafts a plain `ai-disclosure` statement for `story.md`. It asks you to check each retailer's, agent's, or market's current terms rather than quoting policy from memory. `story build . --format metadata` shows the statement.
6. **Editor rounds.** Shows `git status` for the book's folder and asks about any private file it lists. If Git is unavailable or ignores manuscript files or required assets, it asks for a snapshot instead of a commit and tag. Otherwise it gets separate approval for the commit and the tag (`sent-to-editor-1`). It commits only changes in the book folder and tags only when that folder matches HEAD. A clean book needs only tag approval. It builds the Word file the editor wants (`story build . --format docx`, or `--format docx --shunn` for manuscript format; only a Word build can come back through `story apply`). When edits come back, `story notes` lists each comment and tracked change on its current paragraph label. You accept or reject them in Word. The agent then runs `story apply` with `--ref sent-to-editor-1 --dry-run` (or `--snapshot sent-to-editor-1` for a snapshot), shows you what it would change, and with your approval writes the accepted text into the chapters' prose, checking that the file's SHA-256 and the counts match the preview, keeping frontmatter and unchanged paragraphs as they are, and runs the maintenance block. Queries that change events go to revision-continuity, editorial letters to feedback-triage, and `story compare .` with the same `--ref` or `--snapshot` shows how deep the round went.
7. **Review copies.** Builds the HTML copy with paragraph anchors for a reader who never opens a terminal, and hands the GitHub Pages workflow and issue form to [feedback-triage](#feedback-triage), which sets them up. It still warns that a public Pages site makes the manuscript public and asks before creating files in `.github/`.
8. **Collaboration and backups.** Lists every author under `authors` in `story.md`, and sets up one branch per author or chapter, pull requests to `main`, a `CODEOWNERS` file for shared-world canon, and a remote pushed after every session as the backup. Two people typing in one file at once is out of scope; take turns per file through branches.

`story validate .` warns when a note with any `risk` is used in a `final` or `complete` chapter with no `reviewed-by`, when a matter page is still `permission: pending` on a complete story, and when `granted` has no `rights-holder`.

**Reads.** `story.md`, drafted chapters, character and setting files, `research/` notes, and `matter/` pages.

**Writes.** Research notes (`risk`, `reviewed-by`), matter frontmatter (`permission`, `rights-holder`, `credit`), `story.md` `ai-disclosure` and `authors`, feedback rounds, and, with your approval, a `CODEOWNERS` file.

**CLI.** `story add research`, `story build . --format docx`, `html`, `shunn`, or `metadata`, `story compare . --ref <tag>`, `story similarity . --against <text>`, then `story reindex .`, `story wordcount . --write`, and `story check .` after changes.

**References.**

- [`sensitivity-reader-brief.md`](../skills/editorial-review/references/sensitivity-reader-brief.md): when to hire a sensitivity or authenticity reader, finding and paying them, a brief template, and incorporating notes.
- [`real-people-and-permissions.md`](../skills/editorial-review/references/real-people-and-permissions.md): the real-people and defamation-risk pass, permissions for epigraphs, lyrics, and quotations, and the matter-file permission fields.
- [`editor-rounds.md`](../skills/editorial-review/references/editor-rounds.md): sending a manuscript to a human editor, snapshot tags, taking DOCX edits back into markdown, and HTML review copies with paragraph anchors.
- [`collaboration.md`](../skills/editorial-review/references/collaboration.md): multi-author projects, git branching per author, `CODEOWNERS` for shared worlds, and backups.

## Sending it out

### submission

**Purpose.** Gets a finished manuscript ready to submit: a readiness check, the submission package (pitch, comp titles, query letter, synopses, blurb), a Shunn-format build, and a tracker of where the book has gone. For short fiction it covers magazine, anthology, and contest submissions and assembling a story collection. See [Import, export, and builds](manuscripts.md) for the build formats.

**Triggers.** "pitch", "retailer description".

**Examples.** "Write a query letter", "query", "querying", "blurb", "back cover copy", "jacket copy", "comp titles", "comparable titles", "synopsis for agents", "submit to agents", "submission tracker", "self-publishing description", "ready to query", "submission readiness check", "submit a short story", "magazine submission", "short-fiction markets", "simultaneous submission", "reprint rights", "order a short story collection".

**Not for.** Self-publishing production (ISBNs, retailer metadata, print interiors, launch, book rights deals): use [publishing](#publishing), which reuses the blurb and retailer description this skill drafts. The rights a short-fiction market buys, such as reprint rights, stay here. Also not for pitching a series of several books or writing its series overview ([series-continuity](#series-continuity); the query for book one is still drafted here), revising the manuscript ([revision-continuity](#revision-continuity)), or reader feedback rounds ([feedback-triage](#feedback-triage)).

**Hard rules.** It never invents your bio, contact details, agents, guidelines, or responses (it leaves `[TODO: author to supply]` where your details belong), and it never sends or uploads anything; you submit. [Submission prep](writing-workflows.md#submission-prep) lists the rules in full.

**Workflow.**

1. **Readiness check.** Runs the checks and gives a `ready`, `ready-with-caveats`, or `not-ready` verdict. Blockers go to [revision-continuity](#revision-continuity).
2. **Package.** Drafts the pitch (using the logline recipe in `story-init`'s `title-logline.md`), comp titles, query letter, 1- and 3-page synopses, and blurb. The synopses start from a `story synopsis` scaffold that the agent rewrites into prose. The blurb's retailer description is the only draft of it: [publishing](#publishing) reads it from `submission/blurb.md`, and when you self-publish this skill keeps it and the `description` field in `story.md` in step.
3. **Build.** `story build . --format docx --shunn` or `--format shunn` for agents and magazines. Self-publishing builds (EPUB, print) hand off to [publishing](#publishing). `story build . --format metadata` gives a one-page sheet to check the pitch facts against: title, series, author, word count, description length against retailer limits, keywords, subjects, and missing fields. If `story.md` has an `ai-disclosure`, it asks you to check each agent's or market's policy on AI-assisted work.
4. **Track.** Creates `submission/tracker.md` the first time you report a submission and records only what you tell it. `story submissions .` lists the rows, counts each status, and flags replies awaited 90 days or more (`--days` for another window).
5. **Short fiction and collections.** For magazines, anthologies, and contests, the story goes out in full with a short cover letter instead of the query package. The tracker gains columns for exclusive or simultaneous submission and the rights on offer, the statuses `submitted` and `held`, and a publication history. To assemble a collection, it helps choose the stories, find their linking threads, propose an order, and draft the previously-published acknowledgements.

[Submission prep](writing-workflows.md#submission-prep) walks through each step, with the length and format rules for every file.

**Reads.** `story.md` (`status`, `genre`, `sub-genre`, `premise`, `author`, `contact`, `language`, and the synopsis), the manuscript, the main arc files, and the protagonist's character file. If `status` is not `complete` or `revising`, it warns you that the readiness check will fail until the draft is finished.

**Writes.** `submission/query.md`, `submission/comps.md`, `submission/synopsis-1-page.md`, `submission/synopsis-3-page.md`, `submission/blurb.md`, and `submission/tracker.md`, each with a `type` and `updated` in its frontmatter. `story validate` doesn't check `submission/`, and builds never include it; `story submissions .` reads and checks the tracker.

**CLI.** The readiness check runs `story reindex .`, `story wordcount . --write`, `story check .`, `story prose .`, and `story report .`. The package uses `story synopsis . --pages 1` and `--pages 3` with `--out`, `story build` for the manuscript, `story build . --format metadata` for the fact sheet, and `story submissions .` for the tracker.

**References.**

- [Build the manuscript or sample](../skills/submission/references/manuscript.md).
- [`query-letter.md`](../skills/submission/references/query-letter.md): query structure, length, personalisation, and common mistakes.
- [`blurb.md`](../skills/submission/references/blurb.md): back-cover and retailer description formulas, length, and taglines.
- [`comp-titles.md`](../skills/submission/references/comp-titles.md): choosing and phrasing comparable titles, and the verification rule.
- [`word-count-norms.md`](../skills/submission/references/word-count-norms.md): rough word-count ranges by category for the English-language market only, to confirm with you for your market.
- [`tracker-template.md`](../skills/submission/references/tracker-template.md): the tracker template and what each status means.
- [`short-fiction-markets.md`](../skills/submission/references/short-fiction-markets.md): magazine, anthology, and contest submissions (simultaneous and exclusive submissions, first, reprint, and audio rights, response windows and status queries, tracker columns, publication history) and assembling a story collection (choosing, linking, ordering, acknowledgements).

The query letter, Shunn format, word-count norms, and short-fiction practices are English-language market conventions; for another market the skill asks for the guidelines of the agents, publishers, or magazines you are targeting. It never quotes a market's pay rate, rights terms, or response time from memory.

### publishing

**Purpose.** Takes a final manuscript into readers' hands: fills the publishing metadata in `story.md`, writes the copyright page, builds and checks the ebook and print interior, walks you through distribution, pricing, and launch, and keeps an inventory of the rights you hold. Planning files live under `publishing/`. You make every account, upload, purchase, payment, and signature; the skill prepares, checks, and records. See [Import, export, and builds](manuscripts.md) for the build formats.

**Triggers.** "self-publish", "publish my book", "KDP", "IngramSpark", "Draft2Digital", "Kindle Unlimited", "print interior".

**Examples.** "ISBN", "copyright page", "book metadata", "BISAC", "keywords", "go wide", "trim size", "paperback", "ebook", "EPUB", "cover wrap", "spine width", "pricing", "launch plan", "ARC team", "advance readers", "newsletter", "reader magnet", "Amazon ads", "BookBub", "rights", "foreign rights", "audio rights", "film rights", "publishing contract".

**Not for.** Permission to quote lyrics, epigraphs, or other material in the book ([editorial-review](#editorial-review)), query letters, agent submission, synopsis, blurb, or retailer description drafting ([submission](#submission), which owns the retailer description), audiobook scripts, screenplays, translations, or other forms ([adaptation](#adaptation)), or revising the manuscript ([revision-continuity](#revision-continuity)). This skill owns contracts and rights sales.

**Hard rules.** It never invents an ISBN, publisher or imprint name, publication date, price, review, endorsement, sales figure, award, or bestseller claim; it asks or leaves `[TODO: author to supply]`. It never states current retailer specs, royalty rates, or fees as fact, giving working figures and telling you to check. Legal, tax, and contract matters are not legal or tax advice: it flags issues and recommends an agent, a publishing lawyer, an accountant, or an author organisation's contract-vetting service. It never creates accounts, uploads, buys, signs, or sends. `ai-disclosure` must say what actually happened.

**Workflow.**

1. **Readiness.** Runs `story reindex .`, `story wordcount . --write`, `story check .`, `story prose .`, and `story build . --format metadata`, whose readiness checklist lists every missing field. Because `validate` only warns about pending permissions once the story is `complete`, and about unreviewed risky research only when a final chapter uses it, it also searches `matter/` for `permission: pending` and `research/` for `risk:` directly. It says so if `story passes .` shows unfinished revision passes.
2. **Metadata.** Fills `isbn`, `publisher`, `publication-date`, `language`, `description`, `keywords`, `subjects`, `copyright`, `cover-alt`, `ai-disclosure`, and `authors` for co-written books, taking the description from `submission/blurb.md` (drafted with [submission](#submission) first when it does not exist yet), and rebuilds the metadata sheet until the checklist is clean.
3. **ISBNs and copyright page.** Explains ISBN choices (one per format and edition, who issues them, the trade-offs of a free retailer ISBN), then creates the copyright page with `story add matter "Copyright" --order 0 --heading=false`. Without that page, every build except Shunn generates a minimal one from `copyright`. A line you have not supplied, such as an ISBN not yet bought, stays as `[TODO: author to supply]`; `story validate` and every build that prints the page warn about it (`matter-todo-markers`), and the skill asks you for the line before you upload a file. Each quoted page in `matter/` gets its `permission`, `rights-holder`, and `credit`.
4. **Ebook.** `story build . --format epub`, which carries accessibility metadata, language, semantic markup, a landmarks nav, and the cover with `cover-alt`. If EPUBCheck or Ace by DAISY is installed, it runs them on the file.
5. **Print interior.** You choose a trim size (`5x8`, `5.25x8`, `5.5x8.5`, `6x9`, `a5`), it builds `story build . --format print --trim 6x9`, and renders it to PDF with `--pdf` and a paged-media engine you have (Prince, WeasyPrint, `pagedjs-cli`, or headless Chrome; the CLI bundles none). It checks the PDF against the printer's requirements, and tells you to get the spine width and cover wrap from the printer's calculator and to order a printed proof.
6. **Distribution and pricing.** Lays out KDP, IngramSpark, aggregators such as Draft2Digital, and direct sales, and the exclusivity-versus-wide trade-off. You decide; it records the choices.
7. **Retailer page copy.** Checks the retailer description from `submission/blurb.md` against the metadata sheet's character count and makes any change there with [submission](#submission), which owns it. It drafts only series-page copy and enhanced-content ideas into `publishing/retailer-copy.md`.
8. **Launch.** Builds `publishing/launch-plan.md` on a T-90 to T+30 timeline: ARC team, newsletter and reader magnet, street team, preorder, launch week, and paid ads with a test budget and stop rules. It records only the results you report.
9. **Rights and contracts.** Keeps `publishing/rights.md` (every right, who holds it, the term, reversion), reads a contract offer against the red-flag checklist and lists each matching clause with the question to ask, and drafts one-sheets for rights you want to license.

One `story.md` holds one edition's metadata. When the ebook and print ISBNs differ, it sets the one being built in `isbn` before each build and keeps both in the copyright page and `publishing/rights.md`. After any manuscript change it rebuilds every format and rechecks page count and spine width.

**Reads.** `story.md` (`title`, `status`, `author` or `authors`, `genre`, `series`, `book-number`, `cover`, and any publishing fields), `submission/blurb.md`, `matter/`, `research/`, and the build output. If `status` is not `complete`, it says metadata and launch planning can start but the files must be rebuilt after the last revision.

**Writes.** `story.md` publishing fields, `matter/copyright.md`, matter permission fields, and `publishing/launch-plan.md`, `publishing/retailer-copy.md`, `publishing/rights.md`, and `publishing/one-sheet-{right}.md`, each with a `type` and `updated` in its frontmatter. The CLI doesn't validate `publishing/`, and builds never include it.

**CLI.** The readiness commands above, `story add matter`, `story build . --format metadata`, `--format epub`, and `--format print --trim <size>`, then `story reindex .`, `story wordcount . --write`, `story check .`, and `story build . --format metadata` after changes.

**References.**

- [EPUB, print and release builds](../skills/publishing/references/production.md).
- [`metadata-checklist.md`](../skills/publishing/references/metadata-checklist.md): every publishing field, ISBN agencies (including outside the English-speaking markets) and trade-offs, keywords, BISAC and Thema subjects, descriptions, AI disclosure, and CIP or PCN notes. `subjects` holds BISAC only; Thema codes are recorded in `publishing/launch-plan.md`.
- [`copyright-page.md`](../skills/publishing/references/copyright-page.md): the copyright page template, optional lines, permissions credits, and legal deposit notes.
- [`print-interior.md`](../skills/publishing/references/print-interior.md): trim size choice, page-count estimates, rendering to PDF, printer checks, cover wrap, and proofs.
- [`launch-plan.md`](../skills/publishing/references/launch-plan.md): distribution and exclusivity, routes outside the US and UK (Amazon's country stores, Kobo, tolino, subscription services), pricing considerations including fixed book prices, and the T-90 to T+30 launch timeline with ARCs, newsletter, and ad testing.
- [`contract-red-flags.md`](../skills/publishing/references/contract-red-flags.md): clause-by-clause red flags for publishing and rights contracts, and where to get a professional review.
- [`rights-one-sheet.md`](../skills/publishing/references/rights-one-sheet.md): the rights inventory template by language and territory, starting from the book's own language, and one-sheets for foreign, audio, and film rights.

### adaptation

**Purpose.** Turns a story project into another form or language: an audiobook narration script, a screenplay in Fountain, a picture-book pagination plan, a comics script, an interactive-fiction branch map, or a translated edition. The story project stays the source of truth. Adaptation files live in `adaptations/`, except translations, which become their own project folder with the same ids.

**Triggers.** "Fountain", "turn the book into Ink or Twine".

**Examples.** "Make an audiobook", "narration script", "narrator", "ACX", "Findaway", "pronunciation guide", "how long is the audiobook", "adapt to a screenplay", "screenplay", "picture book", "spreads", "illustration notes", "art notes", "comic script", "comics script", "graphic novel", "panels", "interactive edition", "translate the book", "translation", "foreign edition", "glossary for translators".

**Not for.** Publishing metadata, print, ebook, launch, or rights deals ([publishing](#publishing); audio and film rights one-sheets live there), agent submission ([submission](#submission)), new prose in the source book ([chapter-writing](#chapter-writing)), or writing a new branching or choose-your-own-adventure story ([interactive-fiction](#interactive-fiction)). Verse, including rhyming picture-book text and a [poetry collection](series.md#poetry-collections), goes to [verse-craft](#verse-craft); nonfiction is outside the story project model, though a [short-story collection](series.md#short-story-collections-and-anthologies) fits.

**Hard rules.** It never changes the source manuscript to suit an adaptation without your approval. It never puts adaptation `.md` files in the project root, where `story validate` reports them as stray files; they go in `adaptations/` or use another extension such as `.fountain`. It never invents a pronunciation for a real place, person, or language. It gives working figures for audio-platform specs and tells you to check the current spec, and treats narrator, illustrator, and translator contracts as matters for publishing's contract checklist and a professional.

**Workflow.** If `status` is not `revising` or `complete`, it warns that adapting a changing draft means redoing the adaptation.

1. **Audiobook.** Adds `pronunciation` (plain respelling with the stressed syllable in capitals, such as `SEER-sha`) to every character, location, faction, artifact, and glossary term a narrator could say wrong, asking you for any not yet decided. Then builds the script with `story build . --format narration --out adaptations/audiobook/narration-script.md`: a pronunciation guide table, each chapter with an estimated finished runtime at 155 words per minute, scene breaks as `[pause]`, and a total runtime. It reviews the script for what reads badly aloud and drafts the production checklist (route such as ACX or Findaway Voices by Spotify, audition script, retail sample, file list, credits, AI narration disclosure) in `adaptations/audiobook/production.md`.
2. **Screenplay.** Adds `setting` (`interior`, `exterior`, or `both`) to the locations, and to scenes that differ from their location, then builds a scene list from the scene records (reading order, or `story timeline .` for story-time order), marks each scene keep, merge, cut, or externalise, and saves `adaptations/screenplay/scene-list.md`. It starts the script with `story build . --format fountain --out adaptations/screenplay/{story-id}.fountain`, a skeleton of scene headings and source notes with no prose, and writes the action and dialogue into it act by act at about one page per minute.
3. **Picture book.** Sets `form: picture-book`, or starts a new project with `story init 'Title' --form picture-book` (target 500 words), plans 32 pages and 14 story spreads with a page-turn beat on each in `adaptations/picture-book/pagination.md`, and keeps one chapter per spread with the art notes in the plan, not the prose.
4. **Comics.** A page plan in `adaptations/comics/page-plan.md`, then a full script with pages, panels, captions, balloons, and SFX.
5. **Interactive fiction.** Maps scenes to nodes, agrees a branching structure with you, records `adaptations/interactive/branch-map.md`, and builds Twine (`.twee`) or ink (`.ink`) source from an interactive edition project whose chapters carry `choices`.
6. **Translation.** Adds a `## Translations` section to each glossary term, checks translated names with `story names`, and copies the project to a new folder without `dist/`. In the copy it sets `language` and `translation-of`, removes `series`, `book-number`, `follows`, and `precedes` (copied values break `story links` and `story series`), and keeps every English id. It writes a target-language style sheet and records each chapter's source version with `story translation ../book-es --record`. It then runs `story reindex ../book-es`, `story wordcount ../book-es --write`, and `story check ../book-es` on the translation and `story translation ../book-es` to compare it with the source.

**Reads.** `story.md` (`title`, `form`, `language`, `status`), chapter and scene records, and the character, location, and glossary files the adaptation touches.

**Writes.** `pronunciation` fields and glossary `## Translations` sections in the source project, planning and script files under `adaptations/audiobook/`, `screenplay/`, `picture-book/`, `comics/`, and `interactive/`, and a translated sibling project. Markdown planning files carry a `type` (`audiobook-production`, `scene-list`, `pagination-plan`, `page-plan`, `branch-map`) and `updated`. The CLI doesn't validate `adaptations/`, and builds never include it.

**CLI.** `story build . --format narration`, `story build . --format fountain`, `story timeline .`, `story names`, `story init --form picture-book`, `story translation`, and `story compare --against`, then `story reindex .`, `story wordcount . --write`, and `story check .` after adding pronunciations or translations, setting `form` or `language`, or changing chapters in a picture-book or translated project.

**References.**

- [`audiobook.md`](../skills/adaptation/references/audiobook.md): narration script review, pronunciation respelled for the narrator's language, runtime (the 155 words per minute rate is English: for other languages, time a sample chapter), production routes, narrator auditions, the audio file checklist, and AI narration disclosure.
- [`fountain.md`](../skills/adaptation/references/fountain.md): the scene list from scene records, novel-to-screen choices, and Fountain syntax.
- [`picture-book.md`](../skills/adaptation/references/picture-book.md): 32-page and 14-spread pagination, page-turn beats, text and illustration interplay, the spread brief template, and art notes.
- [`comics-script.md`](../skills/adaptation/references/comics-script.md): page and panel script format, pacing per page, balloon limits, and page-turn reveals.
- [`interactive-fiction.md`](../skills/adaptation/references/interactive-fiction.md): branch maps from scenes, branching structures, state, and Ink and Twine syntax.
- [`translation.md`](../skills/adaptation/references/translation.md): the glossary as term base, per-language style sheets, name decisions, and continuity across language editions.

## Series

### series-continuity

**Purpose.** Plans and maintains sequels, prequels, and companion books as linked projects, and checks the canon they share. Each book stays a standalone project. The books point at each other through `series`, `book-number`, `follows`, and `precedes` in `story.md`. See [Series](series.md) for the full model.

**Triggers.** "pitch my series".

**Examples.** "Write a sequel", "write a prequel", "start book two", "continue the series", "companion novel", "spin-off", "link books in a series", "carry characters into the next book", "series continuity", "series bible", "series pitch", "multi-book pitch".

**Not for.** A standalone book ([story-init](#story-init)), continuity within one book ([revision-continuity](#revision-continuity)), or the query letter, pitch, or synopsis of a single book ([submission](#submission)). A series pitch stays here: the series overview and the series line in book one's query. The structure of individual serial installments belongs to [genre-craft](#genre-craft).

**Workflow.**

1. Reads the existing book: `story.md`, the character and world registries, the timeline, `continuity/state.md`, open questions and promises, and the final chapters.
2. Asks for the new book's title, synopsis, relationship (sequel, prequel, or companion), the time gap, and which characters and places return.
3. Creates the linked project from the folder that contains the existing book:

   ```shell
   story init '{Title}' --follows '{existing-book-dir}' --synopsis '{synopsis}'
   story init '{Title}' --precedes '{existing-book-dir}' --synopsis '{synopsis}'
   ```

   `init` writes the backlink into the existing book, inherits `series`, `genre`, `sub-genre`, `pov`, and `tense`, and sets `book-number` when any linked book already has one.
4. Adds a `## Series Notes` section recording where the book sits in the chronology and which canon it must not contradict.
5. Copies only the entities the new book uses, keeping the filename id and `name` identical (new epithets go in `aliases`), setting state for this book's starting point, removing references to chapters in the other book such as `died-in`, and pruning or carrying every link. It never copies chapters, scenes, arcs, questions, promises, or `continuity/state.md`.
6. Gives series-relevant knowledge a stable `fact` id in `knowledge-state`, with `learned-in` only in the book where the character learns it on the page.

**Reads.** The existing book first: `story.md`, `characters/_index.md`, `worldbuilding/_index.md`, `plot/timeline.md`, `continuity/state.md`, open questions and promises, and the final chapters.

**Writes.** A new project, both books' `story.md`, carried entity files, and `continuity/state.md` fact ids.

**CLI.** After carrying entities into the new book it runs `story reindex .`, `story wordcount . --write`, `story check .`, and `story series .`. After any later change to series links or carried entities, it runs `story reindex .`, `story wordcount . --write`, `story check .`, and `story series .` in each affected book.

`story series` orders the linked books by chronology and reports deaths that are undone in a later book, dead characters appearing on the page, facts learned twice across books, name drift, and destroyed artifacts that return. `story links` also checks the series links and their backlinks.

**References.**

- [Initialize or link books](../skills/series-continuity/references/link-books.md).
- [`series-bible.md`](../skills/series-continuity/references/series-bible.md): where each part of the series bible lives across the linked books, writing `Series Notes`, keeping canon current, planning a multi-book series, and pitching it (a query line for book one and a `submission/series-pitch.md` overview).

## Maintenance

### story-maintenance

**Purpose.** Runs the deterministic side of a project through the CLI: validation, reindexing, word counts, links, continuity, prose linting, pacing, clue, voice, and name checks, revision-pass tracking, Mermaid diagrams, timeline, progress, comparison, series checks, reports, migration, entity operations, import, export, builds, knowledge queries, and synopses. The creative skills still own story decisions. The [CLI reference](cli-reference.md) documents every command and flag.

**Triggers.** "run the story CLI".

**Examples.** "Validate", "reindex", "repair registries", "check links", "run the continuity, pacing, clue, voice, or name checks", "count words", "summarize a story project", "import an existing manuscript", "export a manuscript", "run a build", "generate a diagram", "record revision-pass status with `story passes`".

**Not for.** Judging a finding or revising the story to fix it. Continuity errors and revision passes go to [revision-continuity](#revision-continuity), pacing to [plot-structure](#plot-structure), voices and prose to [voice-style](#voice-style), and clues and fair play to [genre-craft](#genre-craft). Sharing a review copy with readers, including the GitHub Pages workflow, goes to [feedback-triage](#feedback-triage). story-maintenance runs the CLI, reads its output, and fixes mechanical problems such as broken references and stale registries.

**When each command fits.** The skill picks commands the same way the rest of the docs describe: [the maintenance loop](writing-workflows.md#the-maintenance-loop) for the three commands that follow most edits, [When to run what](continuity.md#when-to-run-what) for the analysis commands (`pacing`, `clues`, `voices`, `names`, `passes`, `diagram`, `timeline`, `prose`), and the [command summary](cli-reference.md#command-summary) for everything else, including `init --form`, `import`, `migrate`, `add`/`rename`/`move`/`remove`, `knowledge`, `export`, `build` (markdown, EPUB, DOCX, Shunn, HTML review copy, print interior, narration script, metadata sheet, Fountain screenplay skeleton, Twee, ink, iCalendar release calendar, codex site, serial posts), and `synopsis`.

**Reads.** The CLI's output, and the project files a finding names when it fixes them.

**Failure handling.** It treats CLI errors as findings to fix, and fixes broken references, stale registries, and wrong word counts when the task implies it. It never rewrites prose just to satisfy a check, and it reports warnings that reflect deliberate choices instead of changing them. `story import --force` deletes every `chapter-NN.md` in `chapters/` before writing, so it confirms with you first, and it tells you the `before-import-<n>` snapshot the import saves, which puts the old chapters back. If `story reindex` fails on a corrupt `plot/_index.md`, it preserves handwritten sections and restores frontmatter from version history or a backup before it retries. It asks before it discards anything.

**References.**

- [`continuity-checks.md`](../skills/story-maintenance/references/continuity-checks.md): the rules behind each check command, `continuity` (deaths and revivals, ledgers, `continuity/state.md`, prop custody, clock and route plausibility, exemptions), `clues`, `add clue`, `pacing`, `voices`, `prose`, `names`, `timeline`, `knowledge`, `context`, `passes`, `compare`, `similarity`, and `series`.
- [`editing-commands.md`](../skills/story-maintenance/references/editing-commands.md): how `add`, `rename`, `remove`, `move`, `split`, `merge`, `add matter`, `add research`, `import`, and `collect` behave, what they rewrite or refuse, and what to check after them.
- [`builds.md`](../skills/story-maintenance/references/builds.md): what each `story build` format writes and the flags and `story.md` fields it reads: `html` review copies, `print` interiors and `--pdf`, `narration`, `metadata`, `twee`, `ink`, `codex`, `epub`, and `shunn`, and the `build-style` block.
- [`commands.md`](../skills/story-maintenance/references/commands.md): example command lines for every `story` command, for the exact form of one. `story --help` lists the commands and `story <command> --help` their flags.

**Files.** [`scripts/story.js`](../skills/story-maintenance/scripts/story.js) is the bundled Node fallback of the CLI, generated from `src/` by `bun run build:fallback` (see the [Development guide](development.md#the-bundled-fallback)).

## Companion skill: blue-pencil

[`blue-pencil`](https://github.com/danjdewhurst/blue-pencil) is a separate skill for prose quality: voice matching, checks against generic writing, and its own checks before saving. Those checks can run a Python script that ships with the skill, under your agent's normal command approval. It is the successor to the `better-writing` skill. It is optional: the in-repo [line-editing](#line-editing) skill owns the prose-quality pass and doesn't depend on it. `chapter-writing` looks for it before drafting, in `~/.claude/skills/blue-pencil`, `.claude/skills/blue-pencil`, `~/.agents/skills/blue-pencil`, `.agents/skills/blue-pencil`, and `skills/blue-pencil`, and it also accepts `blue-pencil` when the agent lists it as an available skill, as after a plugin install. If it finds no blue-pencil but an older `better-writing` install, in the same paths or in the agent's list, it uses that and tells you once in that session that blue-pencil replaces it. If it is installed somewhere else, tell the agent where. When it is missing, chapter-writing offers the link once, when it drafts the project's first chapter, and does not ask again after you decline. The `deep-pov.md` and `dialogue-subtext.md` references in scene-craft, and `genre-craft` with its `mg-ya.md` reference, leave voice calibration and sentence-level polish to it. Install it the same way as Story Skills:

```shell
npx skills add danjdewhurst/blue-pencil
```

## Testing skill changes

The [`evals/`](https://github.com/danjdewhurst/story-skills/tree/main/evals) directory holds regression fixtures for the fiction-writing skills (39 fixtures across all 25 skills, including drafting and line editing in French, Japanese, and Arabic, listed by skill in its [skill coverage table](https://github.com/danjdewhurst/story-skills/blob/main/evals/README.md#skill-coverage)). Each fixture is a brief seeded with canon that must survive and traps a lazy output would spring: a draft or an edit for the prose skills, and a file such as a query letter, a synthesis, or a style sheet for the others. Agents using the skills never load it. See the [Development guide](development.md#evals) and [`evals/README.md`](https://github.com/danjdewhurst/story-skills/blob/main/evals/README.md) before changing a skill's instructions.

## See also

- [Getting started](getting-started.md): install the skills and create your first project
- [Core concepts](concepts.md): the bible, registries, ids, and bidirectional links the skills rely on
- [Writing workflows](writing-workflows.md): the skills combined into end-to-end sessions
- [CLI reference](cli-reference.md): every command the skills run
- [Documentation index](README.md): every page, by audience and task
