import path from "node:path";
import { COMMAND_HELP } from "./help.js";
import { dismissByExemptions, readExemptionLog } from "./exemptions.js";
import { readTextFile } from "./files.js";
import { FINDING_CODES, PROJECTLESS_CODES, RETIRED_CODES, err, isCustomCode, severityCodes } from "./findings.js";
import { customCodeId, definedCheckLevels } from "./custom-checks.js";
import { parseFrontmatter } from "./frontmatter.js";
import { OPTIONS, normalizeBooleanValue, optionFamily, suggestion } from "./options.js";
import { PDF_ENGINES, isPdfEngineName } from "./pdf.js";
import { historyWeeks } from "./progress.js";
import { BUILD_FORMAT_ALIASES, SHUNN_PAPERS } from "./packaging.js";
import { proseThresholds } from "./prose.js";
import { similarityOptions } from "./similarity.js";
import { followUpDays } from "./submissions.js";

// Optional CLI configuration in story.md frontmatter:
//
//   cli-defaults:            default flags per command; a flag given on the
//     - command: prose       command line always wins
//       max-adverbs: 8
//   severity:                promote a named warning to an error, or turn it
//     - warning: todo-markers  off (it is then reported as dismissed)
//       level: error

export const SEVERITY_LEVELS = ["error", "warning", "off"];

// The warning codes a severity entry can name.
export { severityCodes };

// Commands that act on named entities: a default would send every run to the
// same target, so cli-defaults refuses them. Each run is about one entity, so
// their flags (split --at and --title, move --number, rename --id) are refused
// with the command rather than one by one: a story-wide default for them
// makes no sense, and story split chapter-01 with no --at still fails with a
// usage error instead of splitting where a default says.
const TARGETED_COMMANDS = new Set(["knowledge", "add", "rename", "move", "remove", "split", "merge", "impact"]);

// Flags that name one target or one moment rather than a habit.
const TARGETED_FLAGS = { passes: ["start", "done", "chapter", "expect-hash"], progress: ["date"], next: ["date"], submissions: ["date"], translation: ["chapter"], build: ["chapter", "from", "to"] };

// Flags that change what one run does rather than set a habit: a default
// --force would replace every snapshot whose name is taken, a default
// --list or --restore would stop snapshot taking one, a default
// --include-pending would put uncleared matter in every build, the
// published review copy too, a default --query would refuse every
// story list of another kind, an anonymous manuscript is for one
// blind market, not every submission, a default translation --record
// would record every source change as translated before the check saw it,
// and a default check --format would let a project's own story.md choose
// what a CI job prints and adds to the run's summary page, as a default
// check --since would let it choose which findings the job leaves out.
const ONE_RUN_FLAGS = { snapshot: ["force", "list", "id", "restore", "only"], export: ["include-pending"], build: ["include-pending", "anonymous", "max-words"], list: ["query"], translation: ["record"], check: ["format", "since"] };

// Flags that only make sense together. When the command line gives any of a
// group, the defaults for the whole group are dropped: `story build --format
// epub` must not pick up a default --trim meant for --format print, and
// `story compare --against` must not pick up a default --ref.
const LINKED_FLAGS = {
  apply: [["ref", "snapshot"]],
  build: [["format", "shunn", "trim", "stamp", "note-url", "pdf"]],
  compare: [["ref", "against", "snapshot"], ["anchor", "diff"]],
  similarity: [["against", "snapshot"]]
};

// Flags that build a sample or a part of the book, which every build but
// `post` writes under a name of its own.
const SAMPLE_FLAGS = ["chapter", "from", "to", "max-words"];

// Whether the command line asks for another file than the build a default
// `out` was set for: a build in another format, or a sample. A --format that
// names the usual format again is the usual build, unless it drops a default
// of its group (see LINKED_FLAGS), such as a stamp.
function buildsAnotherFile(commandName, defaults, given, options) {
  if (commandName !== "build") {
    return false;
  }
  const format = (value) => {
    const name = String(value ?? "markdown").trim().toLowerCase();
    return Object.hasOwn(BUILD_FORMAT_ALIASES, name) ? BUILD_FORMAT_ALIASES[name] : name;
  };
  const usual = format(defaults.format);
  const others = LINKED_FLAGS.build[0].filter((flag) => flag !== "format");
  const sameFormat = given("format") && format(options.format) === usual
    && !others.some((flag) => given(flag) || (defaults[flag] ?? false) !== false);
  return given("spoilers") || (!sameFormat && LINKED_FLAGS.build[0].some(given))
    || (usual !== "post" && SAMPLE_FLAGS.some(given));
}

const EMPTY_CONFIG = Object.freeze({ defaults: {}, severity: {}, exemptions: [], errors: [] });

// The config for a project, read from its story.md, with the usable entries
// of continuity/exemptions.md. A missing or unreadable story.md gives an
// empty config: the command reports that problem itself. It is read as
// validate reads it, so a story.md that is a FIFO or a symlink to /dev/zero
// is refused here too rather than hanging every command.
export function readCliConfig(root) {
  let data;
  try {
    data = parseFrontmatter(readTextFile(path.join(root, "story.md"))).data;
  } catch {
    return EMPTY_CONFIG;
  }
  return { ...parseCliConfig(data), exemptions: readExemptionLog(root) };
}

// The severity overrides and exemptions story.md sets, as story check
// applies them. Invalid cli-defaults or severity are a validate error, so
// the check still runs, with the exemptions alone, and reports them. check
// --since reads the settings the project had through this too, so an entry
// that was wrong then does not stop a check of the project now.
export function projectOverrides(root) {
  const config = readCliConfig(root);
  return findingOverrides(config.errors.length === 0 ? config : { severity: {}, exemptions: config.exemptions });
}

export function validateCliConfig(data, errors) {
  errors.push(...parseCliConfig(data).errors.map((message) => err("invalid-cli-config", message, "story.md")));
}

export function parseCliConfig(data) {
  const errors = [];
  const defaults = parseDefaults(data["cli-defaults"], errors);
  const severity = parseSeverity(data.severity, errors, definedCheckLevels(data));
  return { defaults, severity, errors };
}

function parseDefaults(raw, errors) {
  const defaults = {};
  for (const [index, item] of listItems(raw, "cli-defaults", errors)) {
    const label = `story.md cli-defaults[${index}]`;
    if (typeof item.command !== "string" || item.command.trim() === "") {
      errors.push(`${label} must name a command`);
      continue;
    }
    const name = item.command.trim();
    const command = Object.hasOwn(COMMAND_HELP, name) ? COMMAND_HELP[name] : undefined;
    if (command === undefined) {
      errors.push(`${label} names unknown command ${name}${suggestion(name, Object.keys(COMMAND_HELP))}`);
      continue;
    }
    if (command.project === "none") {
      errors.push(`${label} names ${name}, which creates a project and cannot take defaults from one`);
      continue;
    }
    if (TARGETED_COMMANDS.has(name)) {
      errors.push(`${label} names ${name}, which acts on named entities and cannot take defaults`);
      continue;
    }
    if (Object.hasOwn(defaults, name)) {
      errors.push(`${label} repeats command ${name}: put all its defaults in one entry`);
      continue;
    }
    defaults[name] = parseCommandDefaults(name, command.options, item, label, errors);
    // The prose and similarity thresholds, progress --weeks, and the
    // submissions and next --days are checked here too, so story validate
    // catches a bad one before a CI run of the command does.
    const thresholds = { prose: proseThresholds, similarity: similarityOptions, progress: historyWeeks, submissions: followUpDays, next: followUpDays }[name];
    if (thresholds !== undefined) {
      try {
        thresholds(defaults[name]);
      } catch (error) {
        errors.push(`${label}: ${error.message}`);
      }
    }
  }
  return defaults;
}

// An absolute path on any system, a drive-relative Windows path such as
// C:book.md, a path that climbs out with .., or one with a control
// character in it.
function isOutsidePath(value) {
  const text = String(value).trim();
  return path.isAbsolute(text) || path.win32.isAbsolute(text) || /^[A-Za-z]:/.test(text)
    || path.posix.normalize(text.replace(/\\/g, "/")).split("/")[0] === ".." || /\p{Cc}/u.test(text);
}

function parseCommandDefaults(name, accepted, item, label, errors) {
  const values = {};
  for (const [key, value] of Object.entries(item)) {
    if (key === "command") {
      continue;
    }
    const option = OPTIONS.find((entry) => entry.name === key);
    if (key === "json") {
      errors.push(`${label} sets json, which changes the output a script reads: pass --json on the command line`);
    } else if (key === "dry-run") {
      errors.push(`${label} sets dry-run, which would stop the command changing anything: pass --dry-run on the command line`);
    } else if (key === "path") {
      errors.push(`${label} sets path: the project is the folder story.md is in`);
    } else if (!accepted.includes(key)) {
      errors.push(`${label} sets ${key}, which story ${name} does not accept${suggestion(key, accepted)}`);
    } else if ((TARGETED_FLAGS[name] ?? []).includes(key)) {
      errors.push(`${label} sets ${key}, which names one target and cannot be a default`);
    } else if ((ONE_RUN_FLAGS[name] ?? []).includes(key)) {
      errors.push(`${label} sets ${key}, which belongs to one run: pass --${key} on the command line`);
    } else if (key === "pdf-engine" && !isPdfEngineName(value)) {
      // A path or command here would let a cloned project pick a program
      // for `story build` to run, so a default may only name an engine.
      errors.push(`${label} pdf-engine must name an engine (${PDF_ENGINES.map((engine) => engine.name).join(", ")}); give the path to one with --pdf-engine on the command line`);
    } else if (key === "out" && isOutsidePath(value)) {
      // An absolute --out is written where the user says, so only the
      // command line may give one: a project from another author must not
      // choose a file outside itself for story export or story build to
      // replace. A relative default is held to the project root when written.
      errors.push(`${label} out must be a path inside the project, such as dist/book.md; give any other path with --out on the command line`);
    } else if (key === "paper" && !SHUNN_PAPERS.has(String(value).trim().toLowerCase())) {
      errors.push(`${label} paper must be ${[...SHUNN_PAPERS.keys()].join(" or ")}`);
    } else if (option.value === undefined) {
      try {
        values[key] = normalizeBooleanValue(key, typeof value === "boolean" ? value : String(value));
      } catch {
        errors.push(`${label} ${key} must be true or false`);
      }
    } else if ((typeof value === "string" && value.trim() !== "") || typeof value === "number") {
      values[key] = String(value);
    } else {
      errors.push(`${label} ${key} needs a value, such as ${key}: ${option.value.replace(/^<|>$/g, "")}`);
    }
  }
  return values;
}

// `checks` maps each story.md check id to its level, so an entry can name
// the custom-<id> code of a check that reports a warning.
//
// A guess at the code meant compares the code with every candidate, so it
// is made only for a short code, against at most 100 check ids, and only
// for the first few unknown codes: story.md comes from the project, and
// every command reads it.
const MAX_GUESSES = 5;
const MAX_GUESSED_CODE = 64;

function parseSeverity(raw, errors, checks) {
  const severity = {};
  const codes = severityCodes();
  let guesses = 0;
  const guess = (code, candidates) => {
    if (code.length > MAX_GUESSED_CODE || guesses >= MAX_GUESSES) {
      return "";
    }
    guesses += 1;
    return suggestion(code, candidates.filter((candidate) => candidate.length <= MAX_GUESSED_CODE));
  };
  for (const [index, item] of listItems(raw, "severity", errors)) {
    const label = `story.md severity[${index}]`;
    const extra = Object.keys(item).filter((key) => key !== "warning" && key !== "level");
    if (extra.length > 0) {
      errors.push(`${label} has ${extra.join(", ")}: an entry takes only warning and level`);
    }
    const code = typeof item.warning === "string" ? item.warning.trim() : "";
    if (code === "") {
      errors.push(`${label} must name a warning`);
      continue;
    }
    // An error means the project is broken, not a matter of house style, so
    // severity cannot demote or silence one.
    if (FINDING_CODES[code] === "error") {
      errors.push(`${label} names ${code}, which is an error: severity changes only warnings`);
      continue;
    }
    if (isCustomCode(code)) {
      const id = customCodeId(code);
      if (!checks.has(id)) {
        const defined = [...checks.keys()].map((check) => `custom-${check}`);
        errors.push(`${label} names ${code}, but story.md checks has no check ${id}${guess(code, defined.slice(0, 100))}`);
        continue;
      }
      if (checks.get(id) === "error") {
        errors.push(`${label} names ${code}, whose check reports an error: severity changes only warnings, so set the check's level instead`);
        continue;
      }
    } else if (PROJECTLESS_CODES.includes(code)) {
      errors.push(`${label} names ${code}, which story init or story import reports before there is a story.md to read: severity cannot change it`);
      continue;
    }
    // A retired warning never fires, so an entry for it changes nothing.
    if (Object.hasOwn(RETIRED_CODES, code)) {
      continue;
    }
    if (!codes.includes(code) && !isCustomCode(code)) {
      errors.push(`${label} names unknown warning ${code}${guess(code, codes)}`);
      continue;
    }
    if (!SEVERITY_LEVELS.includes(item.level)) {
      errors.push(`${label} level must be one of ${SEVERITY_LEVELS.join(", ")}`);
      continue;
    }
    if (Object.hasOwn(severity, code)) {
      errors.push(`${label} repeats warning ${code}`);
      continue;
    }
    severity[code] = item.level;
  }
  return severity;
}

// The [index, mapping] entries of a list-of-mappings field, reporting a
// field that is not a list and items that are not mappings.
function listItems(raw, field, errors) {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    errors.push(`story.md frontmatter field ${field} must be a list`);
    return [];
  }
  const items = [];
  raw.forEach((item, index) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`story.md ${field}[${index}] must be a mapping, such as - ${field === "severity" ? "warning: todo-markers" : "command: prose"}`);
    } else {
      items.push([index, item]);
    }
  });
  return items;
}

// Fills in a command's configured defaults for the flags the command line did
// not give (an alias, or another flag of a linked group, given on the command
// line counts), and returns the names of the flags it filled in. Only the
// command line drops a group, so `format: html` with `stamp: draft-2` fills
// in both, not just the first. A default build `out` is dropped when the
// command line asks for another file, which would replace the usual build.
export function applyDefaults(config, commandName, options) {
  const filled = [];
  const commandLine = { ...options };
  const given = (name) => optionFamily(name).some((member) => commandLine[member] !== undefined);
  const defaults = config.defaults[commandName] ?? {};
  for (const [key, value] of Object.entries(defaults)) {
    if (key === "out" && buildsAnotherFile(commandName, defaults, given, commandLine)) {
      continue;
    }
    // A spoiler toggle keeps the configured format. Naming codex again
    // keeps the default spoiler setting, unlike switching to another format.
    if (commandName === "build" && key === "spoilers" && LINKED_FLAGS.build[0].some(given)
      && String(commandLine.format).trim().toLowerCase() !== "codex") {
      continue;
    }
    const group = (LINKED_FLAGS[commandName] ?? []).find((flags) => flags.includes(key)) ?? [key];
    if (!group.some(given)) {
      options[key] = value;
      filled.push(key);
    }
  }
  return filled;
}

export const NO_OVERRIDES = Object.freeze({ severity: [], exemptions: [] });

// What a project changes about the warnings every command reports: the
// story.md severity overrides, as [code, level] pairs, and the exemptions
// that name a code. A code names one rule wherever it is checked, so both
// apply to every command that reports that warning. Exemptions with no code
// apply only in story continuity, which dismisses with every entry.
export function findingOverrides(config) {
  return {
    severity: Object.entries(config.severity),
    exemptions: (config.exemptions ?? []).filter((exemption) => exemption.code !== undefined)
  };
}

// Applies a project's overrides to a result's warnings. An exemption that
// matches a warning dismisses it first, so one finding a writer exempted
// stays dismissed even when severity promotes the rest of its code. Then a
// severity override moves the warnings it names: `error` makes them errors
// (so the command exits 1) and `off` reports them as dismissed.
export function applySeverity(result, overrides = NO_OVERRIDES) {
  const exempted = dismissByExemptions(result, overrides.exemptions, { errors: false });
  if (overrides.severity.length === 0) {
    return exempted;
  }
  const levels = new Map(overrides.severity);
  const errors = [...exempted.errors];
  const warnings = [];
  const dismissed = [...(exempted.dismissed ?? [])];
  for (const warning of exempted.warnings) {
    const code = warning.code;
    const level = levels.get(code) ?? "warning";
    if (level === "warning") {
      warnings.push(warning);
    } else if (level === "error") {
      errors.push(warning);
    } else {
      // `reason` is the --json exemption; `note` replaces "exemption:" in text.
      const note = `severity ${code} is off in story.md`;
      dismissed.push({ finding: warning, reason: note, note });
    }
  }
  const promoted = errors.length > exempted.errors.length;
  return { ...exempted, ok: exempted.ok && !promoted, errors, warnings, dismissed };
}
