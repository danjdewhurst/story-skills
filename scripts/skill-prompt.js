#!/usr/bin/env node
// Assemble a standalone Markdown prompt for a task without opening a book.
// The eval runner uses the same text with its own output instructions.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readMarkdown } from "./check-links.js";
import { extractSection } from "../src/markdown.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const SKILLS_DIR = path.join(here, "..", "skills");
const tasks = JSON.parse(fs.readFileSync(path.join(here, "skill-prompts.json"), "utf8"));

// Files a reference names only load while the reference text stays within
// this many characters. Files SKILL.md names itself always load.
export const MAX_REFERENCE_CHARS = 48_000;

// A link target or a code span: the text after `](` or a backtick, up to the
// backtick or `)` that closes it. The run cannot hold either closer, so a
// failed match gives back at most its own run and the scan stays linear.
const PATH_MENTION_RE = /(?:\]\(|`)([^\s`()]+)(?=[`)])/g;

// The `.md` paths a skill file names, in order, with any `#anchor` dropped.
function mentionedPaths(text) {
  const names = [];
  for (const m of text.matchAll(PATH_MENTION_RE)) {
    // Angle brackets delimit a Markdown link destination, but in code
    // spans they can mark a placeholder such as `<chapter>.md`.
    const target = m[0].startsWith("](<") && m[1].endsWith(">") ? m[1].slice(1, -1) : m[1];
    const hash = target.indexOf("#");
    const name = hash < 0 ? target : target.slice(0, hash);
    if (name.endsWith(".md") && !/[<>]/.test(name)) names.push(name);
  }
  return names;
}

function isInside(dir, target) {
  const rel = path.relative(dir, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// The real path of the reference file `name` points to, or null. It resolves
// from the naming file's folder, as a link would; else from that file's
// skill folder, for a reference that names a sibling as
// `references/x.md`; else from the skills folder, for the
// `chapter-writing/references/writing-guidelines.md` form some skills use
// for another skill's file. Only a regular file whose real path is inside
// the skills folder counts, so a symlink cannot pull a file from elsewhere
// into the prompt, and never a SKILL.md: a project path such as
// `chapters/chapter-{NN}.md` or another skill's instructions is not
// reference material.
function resolveNamed(file, name, realSkills) {
  const skillFolder = path.join(realSkills, path.relative(realSkills, file).split(path.sep)[0]);
  for (const base of [path.dirname(file), skillFolder, realSkills]) {
    let real;
    try {
      real = fs.realpathSync(path.resolve(base, name));
    } catch {
      continue;
    }
    if (!isInside(realSkills, real) || path.basename(real) === "SKILL.md") continue;
    if (fs.statSync(real).isFile()) return real;
  }
  return null;
}

/**
 * Without a focus list, load the full eval reference tree: the files
 * SKILL.md names (`references/x.md`, or another skill's
 * `../feedback-triage/references/feedback-template.md`), then the files
 * those name, breadth-first. Every file SKILL.md names loads. A file only a
 * reference names loads while the total reference text stays within `cap`
 * characters; past that it is left out, and so is every file that only
 * left-out files lead to. Each file has a label: its path from the skill
 * folder, as SKILL.md would write it. `unresolved` lists the names with a
 * `references/` folder in them that point to no file, with the file that
 * names each, so a reference named in a form the runner cannot follow shows
 * in the run log. With a focus list select only the requested direct
 * references and level-two sections, in list order.
 */
export function skillReferences(skillDir, options) {
  return loadSkill(skillDir, options).references;
}

function loadSkill(skillDir, { skillsDir = SKILLS_DIR, cap = MAX_REFERENCE_CHARS, focus } = {}) {
  const realSkills = fs.realpathSync(skillsDir);
  const home = fs.realpathSync(skillDir);
  const skillFile = path.join(home, "SKILL.md");
  // Use the same checked entry for link discovery and the final prompt.
  if (!isInside(realSkills, home) || !fs.lstatSync(skillFile).isFile()) {
    throw new Error("Expected a regular SKILL.md inside the skills folder");
  }
  const entry = readMarkdown(skillFile, realSkills);
  const label = (file) => path.relative(home, file).split(path.sep).join("/");
  const unresolved = [];
  const named = (file, text, noteMisses = true) => {
    const files = [];
    for (const name of mentionedPaths(text)) {
      const target = resolveNamed(file, name, realSkills);
      if (target) {
        files.push(target);
      } else if (noteMisses && /(?:^|\/)references\//.test(name)) {
        const miss = `${name} (in ${label(file)})`;
        if (!unresolved.includes(miss)) unresolved.push(miss);
      }
    }
    return files;
  };
  const seen = new Set([skillFile]);
  const loaded = [];
  const leftOut = [];
  let chars = 0;
  let level = named(skillFile, entry);
  // Select from resolved direct links only. A reading list cannot introduce
  // a new path or pull a linked guide's entire reference tree into a task.
  if (focus !== undefined) {
    const direct = new Map(level.map((file) => [label(file), file]));
    for (const target of focus) {
      const [name, heading, extra] = target.split("#");
      if (extra !== undefined || heading === "") throw new Error(`Invalid reference section: ${target}`);
      const file = direct.get(name);
      if (!file) throw new Error(`Not a direct skill reference: ${target}`);
      let text = readMarkdown(file, realSkills);
      if (heading !== undefined) {
        const section = extractSection(text, heading);
        if (!section) throw new Error(`Missing reference section: ${target}`);
        text = `## ${heading}\n\n${section}\n`;
      }
      loaded.push({ label: target, text });
      chars += text.length;
    }
    return { entry, references: { loaded, leftOut, unresolved, chars } };
  }
  for (let depth = 1; level.length > 0; depth++) {
    const next = [];
    for (const file of level) {
      if (seen.has(file)) continue;
      seen.add(file);
      const text = readMarkdown(file, realSkills);
      if (depth > 1 && chars + text.length > cap) {
        leftOut.push(file);
        continue;
      }
      chars += text.length;
      loaded.push({ label: label(file), text });
      next.push(...named(file, text));
    }
    level = next;
  }
  // Every loaded file is seen by now, so what a left-out file leads to and
  // nothing loaded names is left out with it.
  for (let i = 0; i < leftOut.length; i++) {
    for (const file of named(leftOut[i], readMarkdown(leftOut[i], realSkills), false)) {
      if (seen.has(file)) continue;
      seen.add(file);
      leftOut.push(file);
    }
  }
  return { entry, references: { loaded, leftOut: leftOut.map(label), unresolved, chars } };
}

export function taskReferences(task, skill) {
  if (!Object.hasOwn(tasks, task) || !Array.isArray(tasks[task]) || task.split("/")[0] !== skill) {
    throw new Error(`Unknown task "${task}" for skill "${skill}"`);
  }
  return tasks[task];
}

export function skillPrompt(skillName, focus) {
  const skillDir = path.join(SKILLS_DIR, skillName);
  if (!fs.existsSync(path.join(skillDir, "SKILL.md"))) {
    throw new Error(`unknown skill "${skillName}": no ${path.join("skills", skillName, "SKILL.md")}`);
  }
  const { entry, references } = loadSkill(skillDir, { focus });
  const parts = [entry];
  for (const ref of references.loaded) {
    parts.push(`\n\n<!-- ${ref.label} -->\n\n` + ref.text);
  }
  return { text: parts.join("\n"), references };
}

export function main(args) {
  if (args.length !== 1) throw new Error("Usage: node scripts/skill-prompt.js --list | <skill/task>");
  const [task] = args;
  if (task === "--list") return Object.keys(tasks).join("\n") + "\n";
  const skill = task.split("/")[0];
  return skillPrompt(skill, taskReferences(task, skill)).text;
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(main(process.argv.slice(2)));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
