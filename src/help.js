import { formatOptionsHelp } from "./options.js";

// The options each kind of `story add` reads; every kind also takes
// --dry-run and --json, and an option only other kinds read is an error. A
// chapter or scene takes no --id, as its id comes from its number.
export const ADD_KIND_OPTIONS = {
  character: ["id", "role", "status", "born", "location", "locations", "arc"],
  location: ["id", "type", "status", "region", "population", "controlled-by", "character", "characters", "coordinates"],
  system: ["id", "type", "prevalence"],
  faction: ["id", "type", "status", "member", "members", "character", "characters", "location", "locations"],
  artifact: ["id", "type", "status", "owner", "location"],
  arc: ["id", "type", "status", "character", "characters", "theme", "themes", "acts", "act"],
  chapter: ["number", "pov", "location", "locations", "character", "characters", "mention", "mentions", "arc", "arcs", "status", "mode", "date", "time", "hook", "beat"],
  scene: [
    "chapter", "scene", "pov", "location", "character", "characters", "mention", "mentions", "arc", "arcs", "status", "date", "time",
    "travel-hours", "travel-mode", "sequel", "outcome", "dilemma"
  ],
  question: ["id", "status", "introduced", "resolved", "character", "characters"],
  promise: ["id", "status", "planted", "payoff", "arc", "arcs", "character", "characters"],
  clue: ["id", "status", "planted", "payoff", "significance-delayed", "red-herring", "character", "characters", "arc", "arcs"],
  term: ["id", "category", "alias", "aliases"],
  matter: ["id", "placement", "order", "heading"],
  research: ["id", "status", "source", "sources", "used-in", "accuracy", "confidence", "method", "risk"]
};

// The flags of every command that writes files: --dry-run previews the
// changes and --json reports them (see runWrite and writeFilesJson).
export const WRITE_OPTIONS = ["dry-run", "json"];

// What is fixed about each command, in help order: its help text and its
// inputs. Kept apart from the command implementations, so general help and the
// story.md cli-defaults check in src/config.js load without them. Each command
// in src/commands.js spreads its entry. `project` says how the command finds
// its story project: "positional" takes an optional path as its first argument
// (or --path), "flag" takes only --path, and "none" means the command makes a
// new project and refuses --path. `options` lists the flags the command reads
// besides --path, so a stray flag is an error rather than silently ignored.
export const COMMAND_HELP = {
  "init": {
    name: "init",
    usage: "init <title>",
    summary: ["Scaffold a story project"],
    project: "none",
    options: ["dir", "genre", "sub-genre", "setting-era", "theme", "themes", "pov", "tense", "form", "synopsis", "series", "book-number", "follows", "precedes", "force", ...WRITE_OPTIONS]
  },
  "import": {
    name: "import",
    usage: "import <source|->",
    summary: ["Split an existing manuscript (markdown, text,", ".docx, .odt, or .epub) into a new story project;", "- reads the manuscript from stdin"],
    project: "none",
    options: ["title", "dir", "genre", "sub-genre", "setting-era", "theme", "themes", "pov", "tense", "synopsis", "language", "bylines", "fail-on-loss", "force", ...WRITE_OPTIONS]
  },
  "collect": {
    name: "collect",
    usage: "collect [path]",
    summary: [
      "Rewrite a collection's chapters from the story",
      "projects its story.md stories list names, and",
      "report which stories changed"
    ],
    project: "positional",
    options: ["force", ...WRITE_OPTIONS]
  },
  "validate": {
    name: "validate",
    usage: "validate [path]",
    summary: ["Check project structure, frontmatter, and registries"],
    project: "positional",
    options: ["json"]
  },
  "reindex": {
    name: "reindex",
    usage: "reindex [path]",
    summary: ["Rebuild registry tables from markdown files"],
    project: "positional",
    options: WRITE_OPTIONS
  },
  "wordcount": {
    name: "wordcount",
    usage: "wordcount [path]",
    summary: ["Count chapter prose words"],
    project: "positional",
    options: ["write", ...WRITE_OPTIONS]
  },
  "links": {
    name: "links",
    usage: "links [path]",
    summary: ["Check cross-reference targets and backlinks"],
    project: "positional",
    options: ["json"]
  },
  "continuity": {
    name: "continuity",
    usage: "continuity [path]",
    summary: [
      "Check deterministic continuity contracts: deaths,",
      "casts and cut characters, promises, questions,",
      "clues, prop custody, clock and travel time,",
      "location routes, durable state, chapter numbering",
      "(chapter-numbering-start, chapter-numbering-gap), and",
      "open promises in a complete story",
      "(complete-with-open-promise), plus the story.md",
      "checks (custom-<id>).",
      "Findings matching continuity/exemptions.md are",
      "reported as dismissed. --json includes the prose",
      "review queue"
    ],
    project: "positional",
    options: ["json"]
  },
  "check": {
    name: "check",
    usage: "check [path]",
    summary: [
      "Run validate, links, and continuity over one scan",
      "and report each finding once. --strict fails on",
      "warnings too. --since <git-ref> reports only new",
      "findings. --format github adds GitHub Actions",
      "annotations and a step summary. --format gitlab",
      "prints a GitLab Code Quality report"
    ],
    project: "positional",
    options: ["strict", "since", "format", "json"]
  },
  "knowledge": {
    name: "knowledge",
    usage: "knowledge <id>",
    summary: [
      "List a character's age at a chapter, what they knew,",
      "marked reader-knowledge or character-knowledge, and",
      "the changes its progressions made by then; requires --at"
    ],
    project: "flag",
    options: ["at", "json"]
  },
  "context": {
    name: "context",
    usage: "context <id>",
    summary: [
      "Pack drafting context for a chapter or scene within",
      "a token budget. An unread flashback fact is marked",
      "character-knowledge; do not reveal it"
    ],
    project: "flag",
    options: ["budget", "scenes", "json"]
  },
  "compare": {
    name: "compare",
    usage: "compare [path]",
    summary: [
      "Compare chapters with an earlier draft: word changes,",
      "added and removed chapters, and unchanged paragraphs;",
      "requires --ref, --against, or --snapshot; --anchor",
      "maps old review-copy labels to the current",
      "paragraphs. Use --diff to show paragraph edits"
    ],
    project: "positional",
    options: ["ref", "against", "snapshot", "anchor", "diff", "json"]
  },
  "notes": {
    name: "notes",
    usage: "notes <file.docx>",
    summary: [
      "List the comments, replies, and tracked changes in",
      "an editor's returned Word file, each placed on its",
      "current review-copy paragraph label (ch03-p12)"
    ],
    project: "flag",
    options: ["json"]
  },
  "apply": {
    name: "apply",
    usage: "apply <file.docx>",
    summary: [
      "Write the text of an editor's returned Word file",
      "into the chapters' prose, paragraph by paragraph;",
      "--ref or --snapshot names the version sent, to",
      "keep edits made since; saves a snapshot first"
    ],
    project: "flag",
    options: ["tracked", "ref", "snapshot", ...WRITE_OPTIONS]
  },
  "similarity": {
    name: "similarity",
    usage: "similarity [path]",
    summary: [
      "Find passages of chapter prose that share a run of",
      "words with other text (--against a file, folder, or",
      "git ref, or --snapshot a saved snapshot); advisory,",
      "never proof of copying"
    ],
    project: "positional",
    options: ["against", "snapshot", "min-words", "json"]
  },
  "progress": {
    name: "progress",
    usage: "progress [path]",
    summary: [
      "Show words against target-words, deadline, chapter",
      "targets, logged sessions, the daily target, the",
      "writing streak, and weekly totals (--weeks);",
      "--log records today"
    ],
    project: "positional",
    options: ["log", "date", "weeks", ...WRITE_OPTIONS]
  },
  "submissions": {
    name: "submissions",
    usage: "submissions [path]",
    summary: [
      "List submission/tracker.md rows, count each status,",
      "check statuses and dates, and flag replies awaited",
      "--days days or more (default 90); never writes"
    ],
    project: "positional",
    options: ["date", "days", "json"]
  },
  "timeline": {
    name: "timeline",
    usage: "timeline [path]",
    summary: [
      "Show scenes in story-time order (marking scenes told",
      "out of order), POV balance, and character presence"
    ],
    project: "positional",
    options: ["json"]
  },
  "prose": {
    name: "prose",
    usage: "prose [path|-]",
    summary: [
      "Lint chapter prose: filter words, adverbs, dialogue",
      "tags, echoes, rhythm, repeated phrases, similar",
      "names, and style-sheet.md spellings and watch words;",
      "- lints a passage from stdin"
    ],
    project: "positional",
    options: ["json", "max-filter-words", "max-adverbs", "max-bookisms", "baseline"]
  },
  "diagram": {
    name: "diagram",
    usage: "diagram <kind>",
    summary: [
      "Print Mermaid source for relationships (family",
      "tree), locations (route map), timeline, clues, or",
      "arcs; --out writes it to a file"
    ],
    project: "flag",
    options: ["out", ...WRITE_OPTIONS]
  },
  "names": {
    name: "names",
    usage: "names <name...>",
    summary: [
      "Check candidate names against characters, places,",
      "factions, artifacts, systems, and glossary terms:",
      "clashes are errors, look-alikes are warnings"
    ],
    project: "flag",
    options: ["json"]
  },
  "mentions": {
    name: "mentions",
    usage: "mentions [<kind> <id>]",
    summary: [
      "List each place chapter prose names an entity, by",
      "name, given name, or alias; with no entity, warn",
      "about names a chapter does not list and mentions",
      "it never names"
    ],
    project: "flag",
    options: ["json"]
  },
  "pacing": {
    name: "pacing",
    usage: "pacing [path]",
    summary: [
      "Show words, scenes, sequels, scene outcomes, and",
      "chapter hooks per chapter; flag easy-win runs,",
      "missing sequels, and length outliers"
    ],
    project: "positional",
    options: ["json"]
  },
  "clues": {
    name: "clues",
    usage: "clues [path]",
    summary: [
      "Show the clue plant/reveal grid by chapter and flag",
      "fair-play problems: late plants, unplanted reveals,",
      "and red herrings never debunked"
    ],
    project: "positional",
    options: ["json"]
  },
  "grid": {
    name: "grid",
    usage: "grid [path]",
    summary: [
      "Print the plot grid: arcs by chapter from",
      "arcs-advanced, with each chapter's beat, hook,",
      "and scene outcomes, as a markdown table or",
      "--format csv"
    ],
    project: "positional",
    options: ["format", "from", "to", "json"]
  },
  "list": {
    name: "list",
    usage: "list [kind]",
    summary: [
      "List the chapters, scenes, characters, or other",
      "entities whose frontmatter matches every --where",
      "filter, or a story.md query, in book order"
    ],
    project: "flag",
    options: ["where", "query", "json"]
  },
  "voices": {
    name: "voices",
    usage: "voices [path|-]",
    summary: [
      "Fingerprint each character's tagged dialogue and flag",
      "voice-avoid words, unused voice-words, and",
      "characters who sound alike; - checks a passage",
      "from stdin"
    ],
    project: "positional",
    options: ["json"]
  },
  "series": {
    name: "series",
    usage: "series [path]",
    summary: ["Order linked prequels and sequels and check shared", "canon across books"],
    project: "positional",
    options: ["json"]
  },
  "translation": {
    name: "translation",
    usage: "translation [path]",
    summary: [
      "Compare a translation with the source project its",
      "story.md translation-of names: chapters, scenes,",
      "and ids in one only, paragraph counts, and source",
      "chapters changed since they were translated;",
      "--record notes the source-hash of each chapter"
    ],
    project: "positional",
    options: ["record", "chapter", ...WRITE_OPTIONS]
  },
  "passes": {
    name: "passes",
    usage: "passes [path]",
    summary: [
      "Show the named revision passes in story.md;",
      "--init adds the default ladder, --start and --done",
      "mark a pass. Use --chapter for a chapter review"
    ],
    project: "positional",
    options: ["init", "start", "done", "chapter", "expect-hash", ...WRITE_OPTIONS]
  },
  "snapshot": {
    name: "snapshot",
    usage: "snapshot <name>",
    summary: [
      "Save a named copy of the project's markdown in",
      ".snapshots/ to compare with later (compare",
      "--snapshot); --list shows the saved snapshots;",
      "--restore checks the saved hashes when available,",
      "saves the project and puts the snapshot back.",
      "Use --only to recover a single file"
    ],
    project: "flag",
    options: ["id", "list", "restore", "only", "force", ...WRITE_OPTIONS]
  },
  "report": {
    name: "report",
    usage: "report [path]",
    summary: ["Summarize project inventory, progress, and checks"],
    project: "positional",
    options: ["actionable", "json"]
  },
  "next": {
    name: "next",
    usage: "next [path]",
    summary: [
      "Recommend the next writing and maintenance actions,",
      "the next serial release (--date for today), and",
      "submissions due a follow-up (--days)"
    ],
    project: "positional",
    options: ["date", "days", "json"]
  },
  "doctor": {
    name: "doctor",
    usage: "doctor [path]",
    summary: ["Show health checks plus actionable repair steps;", "--fix applies the safe repairs first"],
    project: "positional",
    options: ["fix", ...WRITE_OPTIONS]
  },
  "migrate": {
    name: "migrate",
    usage: "migrate [path]",
    summary: ["Upgrade a project to the current schema"],
    project: "positional",
    options: WRITE_OPTIONS
  },
  "add": {
    name: "add",
    usage: "add <kind> <name>",
    summary: ["Create an entity file and reindex registries"],
    project: "flag",
    options: [...new Set(Object.values(ADD_KIND_OPTIONS).flat()), ...WRITE_OPTIONS]
  },
  "rename": {
    name: "rename",
    usage: "rename <kind> <id> <name>",
    summary: ["Rename an entity and update id references"],
    project: "flag",
    options: ["id", "prose", ...WRITE_OPTIONS]
  },
  "remove": {
    name: "remove",
    usage: "remove <kind> <id>",
    summary: ["Remove an entity and scrub id references"],
    project: "flag",
    options: WRITE_OPTIONS
  },
  "move": {
    name: "move",
    usage: "move <kind> <id>",
    summary: [
      "Renumber a chapter (--number) or move a scene",
      "(--chapter, --scene): renames files and rewrites",
      "references"
    ],
    project: "flag",
    options: ["number", "chapter", "scene", ...WRITE_OPTIONS]
  },
  "split": {
    name: "split",
    usage: "split <chapter-id>",
    summary: [
      "Split a chapter in two at --at (a scene break",
      "number, a heading, or a line of its text),",
      "renumbering the chapters after it"
    ],
    project: "flag",
    options: ["at", "title", ...WRITE_OPTIONS]
  },
  "merge": {
    name: "merge",
    usage: "merge <chapter-id> <next-chapter-id>",
    summary: [
      "Merge the next chapter into a chapter, rewriting",
      "references and renumbering the chapters after it"
    ],
    project: "flag",
    options: WRITE_OPTIONS
  },
  "impact": {
    name: "impact",
    usage: "impact <command> <args...>",
    summary: [
      "Test a change before making it: run rename, remove,",
      "move, split, merge, or die <character-id>",
      "<chapter-id> on a copy of the project and list the",
      "check findings it adds and clears; writes nothing"
    ],
    project: "flag",
    // Its own flags, then every flag a change it tests reads (see
    // impactOptions); impactParsed refuses one the change does not read.
    options: ["strict", "json", "id", "prose", "number", "chapter", "scene", "at", "title"]
  },
  "export": {
    name: "export",
    usage: "export [path]",
    summary: ["Combine front matter, chapters, and back matter into a", "manuscript markdown file"],
    project: "positional",
    options: ["out", "include-pending", ...WRITE_OPTIONS]
  },
  "build": {
    name: "build",
    usage: "build [path]",
    summary: [
      "Build a disposable book artifact in dist/: markdown,",
      "epub, docx, shunn, html (review copy with paragraph",
      "anchors), print (paged-media interior; --pdf",
      "renders print or shunn to PDF),",
      "narration (audiobook script), metadata (retailer",
      "sheet), fountain (screenplay scene skeleton),",
      "twee (Twine story from chapter choices), ink",
      "(ink story from chapter choices), ics (calendar of",
      "the deadline, release dates, and daily target),",
      "codex (story bible as linked HTML pages in",
      "dist/codex/), or post (each chapter as a serial",
      "episode to paste, HTML and text, in dist/posts/)"
    ],
    project: "positional",
    options: ["out", "format", "shunn", "anonymous", "trim", "paper", "stamp", "note-url", "pdf", "pdf-engine", "spoilers", "include-pending", "chapter", "from", "to", "max-words", ...WRITE_OPTIONS]
  },
  "synopsis": {
    name: "synopsis",
    usage: "synopsis [path]",
    summary: ["Build a deterministic 1- or 3-page synopsis from arcs"],
    project: "positional",
    options: ["pages", "out", ...WRITE_OPTIONS]
  },
  "lsp": {
    name: "lsp",
    usage: "lsp",
    summary: [
      "Run the language server for editors over stdin and",
      "stdout: live check diagnostics, go to definition,",
      "references, hover, id completion, rename, and",
      "quick fixes"
    ],
    project: "none",
    options: ["stdio"]
  }
};

const COMMAND_COLUMN = 21;

// test/cli.test.js checks that the help and dispatch tables agree in order.
export const HELP = [
  "Usage: story <command> [options]",
  "",
  "Commands:",
  ...formatCommandsHelp(),
  "",
  "Options:",
  ...formatOptionsHelp(),
  "",
  "Values beginning with a dash may also use the --option=value form.",
  ""
].join("\n");

function formatCommandsHelp() {
  const lines = [];
  for (const command of Object.values(COMMAND_HELP)) {
    const head = `  ${command.usage}`;
    const [first, ...rest] = command.summary;
    if (head.length < COMMAND_COLUMN - 1) {
      lines.push(`${head.padEnd(COMMAND_COLUMN)}${first}`);
    } else {
      lines.push(head, `${" ".repeat(COMMAND_COLUMN)}${first}`);
    }
    for (const line of rest) {
      lines.push(`${" ".repeat(COMMAND_COLUMN)}${line}`);
    }
  }
  return lines;
}
