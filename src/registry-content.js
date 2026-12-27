// Validation and reindex use the same generators and preserve the same notes.
import { FRONTMATTER_PATTERN, parseFrontmatter, replaceFrontmatter } from "./frontmatter.js";
import { extractSection, maskMarkup } from "./markdown.js";
import { MATTER_DIR, RESEARCH_DIR } from "./scan-schema.js";
import {
  characterIndex, worldIndex, plotIndex, chapterIndex, sceneIndex, questionIndex,
  promiseIndex, clueIndex, glossaryIndex, matterIndex, researchIndex
} from "./scan-registries.js";

export function registryBuilders(project, plotStructure) {
  return new Map([
    ["characters/_index.md", (existing) => characterIndex(
      project.storyId,
      project.characters,
      extractSection(existing, "Relationship Map"),
      extractSection(existing, "Family Trees")
    )],
    ["worldbuilding/_index.md", (existing) => worldIndex(
      project.storyId,
      project.locations,
      project.systems,
      project.factions,
      project.artifacts,
      extractSection(existing, "World Overview")
    )],
    ["plot/_index.md", (existing) => plotIndex(
      project.storyId,
      plotStructure,
      project.arcs,
      extractSection(existing, "Story Structure"),
      extractSection(existing, "Theme Tracking")
    )],
    ["chapters/_index.md", () => chapterIndex(project.storyId, project.chapters, project.unit)],
    ["scenes/_index.md", () => sceneIndex(project.storyId, project.scenes)],
    ["continuity/questions/_index.md", () => questionIndex(project.storyId, project.questions)],
    ["continuity/promises/_index.md", () => promiseIndex(project.storyId, project.promises)],
    ["continuity/clues/_index.md", () => clueIndex(project.storyId, project.clues)],
    ["glossary/_index.md", () => glossaryIndex(project.storyId, project.glossaryTerms)],
    [`${MATTER_DIR}/_index.md`, () => matterIndex(project.storyId, project.matter)],
    [`${RESEARCH_DIR}/_index.md`, () => researchIndex(project.storyId, project.research)]
  ]);
}

export function registryContent(existing, build) {
  const generated = build(existing);
  if (existing === generated) return existing;
  return keepRegistryFrontmatter(existing, keepRegistryText(existing, generated, build));
}

// The generator owns only the frontmatter fields it writes; other fields and
// comment lines in the existing registry frontmatter are kept verbatim.
function keepRegistryFrontmatter(existing, contents) {
  let current;
  let next;
  try {
    current = parseFrontmatter(existing).data;
    next = parseFrontmatter(contents);
  } catch {
    return contents;
  }
  return replaceFrontmatter(existing, { ...current, ...next.data }, next.body);
}

// Generated value headings that replace each other: the chapter registry's
// total is in the book's count unit, so switching units must not keep the
// old total as a hand-written section.
const VALUE_HEADING_ALIASES = [["Total Word Count", "Total Character Count"]];

// The hand-written sections the generators carry over from the existing
// registry (see registryBuilders), in lower case.
const CARRIED_SECTIONS = new Set(["relationship map", "family trees", "world overview", "story structure", "theme tracking"]);

// The generated registry with the existing registry's own text kept, so a
// reindex never drops a note. The generator owns its `## ` headings, the
// hand-written sections it carries over (kept as this split reads them, so
// a section above the title never takes the title with it), and its
// tables: every table with a generated header row (see
// registryTableLines) under the title, above it, or in a section it
// writes. Everything else stays where it was: the title line and the text
// under it, text above the title, and text before or after a generated
// table, `#` and `###` headings and other tables included. A `## ` section
// the generator does not write is appended after the generated ones.
// `build("")` gives the default text of an empty carried section.
function keepRegistryText(existing, generated, build) {
  // Headings match without regard to case, as extractSection reads them.
  // Only a generated heading that carries a value (`## Total Word Count:
  // 993`) is matched without it; every other heading must match in full, so
  // a hand-written `## Registry: 2` stays custom. Each generated heading
  // claims one existing section. A stale copy of a value heading (left by
  // 0.10.0) loses its heading, and its text joins the generated total.
  const valuePattern = /:\s*\d[\d,]*$/;
  const frontmatter = FRONTMATTER_PATTERN.exec(generated)[0];
  const fresh = registryParts(generated.slice(frontmatter.length));
  const freshTitle = fresh.sections.find((section) => section.title);
  const body = existing.replace(FRONTMATTER_PATTERN, "");
  const defaults = new Map(registryParts(build("").replace(FRONTMATTER_PATTERN, "")).sections.map((section) => [section.text.toLowerCase(), section.body]));
  const carried = (section) => section.level === 2 && CARRIED_SECTIONS.has(section.text.toLowerCase());
  const headers = fresh.sections.filter((section) => !carried(section)).map((section) => tableHeader(section.body)).filter((header) => header !== null);
  const old = registryParts(frontmatter.includes("type: chapter-registry") ? withoutTotalConflicts(body, headers) : body, freshTitle.text);
  const valueKeys = new Map();
  const unclaimed = new Map();
  const kept = new Map();
  for (const section of fresh.sections) {
    kept.set(section, { body: carried(section) ? defaults.get(section.text.toLowerCase()) ?? section.body : section.body, before: [], after: [] });
    const text = section.text.toLowerCase();
    const hasValue = valuePattern.test(text);
    const key = hasValue ? text.replace(valuePattern, "") : text;
    if (hasValue) {
      const aliases = VALUE_HEADING_ALIASES.map((group) => group.map((alias) => alias.toLowerCase())).find((group) => group.includes(key)) ?? [key];
      aliases.forEach((alias) => valueKeys.set(alias, section));
    }
    if (section.level === 2) {
      unclaimed.set(key, [...(unclaimed.get(key) ?? []), section]);
    }
  }
  const custom = [];
  for (const section of old.sections) {
    const text = section.text.toLowerCase();
    const stripped = text.replace(valuePattern, "");
    const key = valueKeys.has(stripped) ? stripped : text;
    const target = section.title ? freshTitle : unclaimed.get(key)?.shift();
    if (target && carried(target)) {
      kept.get(target).body = section.body || kept.get(target).body;
    } else if (target || key !== text) {
      const { before, after } = withoutRegistryTables(section, headers);
      const place = kept.get(target ?? valueKeys.get(key));
      (target ? place.before : place.after).push(before);
      place.after.push(after);
    } else {
      custom.push(section.whole);
    }
  }
  const oldTitle = old.sections.find((section) => section.title);
  const preamble = withoutRegistryTables(old.preamble, headers);
  const blocks = fresh.sections.map((section) => {
    const { body, before, after } = kept.get(section);
    return [section.title && oldTitle ? oldTitle.heading : section.heading, ...before, body, ...after].filter((block) => block !== "").join("\n\n");
  });
  return `${frontmatter}\n${[preamble.before, preamble.after, ...blocks, ...custom].filter((block) => block !== "").join("\n\n")}\n`;
}

// A conflict over the final rows can include the total on either side.
// Resolve it before headings split the table from the total. Match only
// generated lines, so a note or comment keeps the conflict visible.
function withoutTotalConflicts(body, headers) {
  if (!body.includes("<<<<<<<")) return body;
  const lines = body.split("\n");
  const masked = maskMarkup(body).split("\n");
  let start = -1;
  let separator = false;
  let total = null;
  let registry = false;
  let generatedTable = false;
  for (const [index, line] of masked.entries()) {
    if (start === -1 && /^ {0,3}##[ \t]/.test(line)) {
      generatedTable = false;
      registry = /^## Registry[ \t]*$/.test(line);
    }
    if (!registry) continue;
    if (index > 0 && isDelimiterRow(line)) {
      const cells = tableCells(masked[index - 1]);
      generatedTable = headers.some((header) => sameHeader(cells, header));
    }
    if (/^<<<<<<<(?:\s|$)/.test(line)) {
      start = index;
      separator = false;
      total = null;
    } else if (start !== -1) {
      if (/^>>>>>>>(?:\s|$)/.test(line)) {
        if (separator && total && generatedTable) {
          // Keep the section boundary for notes after the closing marker.
          lines.fill("", start, index);
          lines[index] = total;
        }
        start = -1;
      } else if (line !== lines[index]) {
        start = -1;
      } else if (line === "=======") {
        separator = true;
      } else if (/^## Total (?:Word|Character) Count: [\d,]+$/.test(line)) {
        total = line;
      } else if (line.trim() && !/^\|{7}(?:\s|$)/.test(line) && !chapterTableLine(line)) {
        start = -1;
      }
    }
  }
  return lines.join("\n");
}

function chapterTableLine(line) {
  if (line === "| *No chapters yet* | | | | | |") return true;
  if (/^\| # \| Title \| POV \| Status \| (?:Word|Character) Count \| File \|$/.test(line)) return true;
  const cells = tableCells(line.replaceAll("\\|", ""));
  return cells.length === 6 && (isDelimiterRow(line)
    || (/^\d+$/.test(cells[0]) && /^\d+$/.test(cells[4]) && /^\[(chapter-\d+)\]\(\1\.md\)$/.test(cells[5])));
}

// A registry body split at its `## ` headings and its title: the first
// level 1 heading (`# ` or `===` underlined) reading `titleText`, else the
// first one. Any other level 1 heading belongs to the section it is in.
// Each part keeps its lines, and the same lines with comments and code
// fences masked, for withoutRegistryTables.
function registryParts(body, titleText) {
  const lines = body.split("\n");
  const masked = maskMarkup(body).split("\n");
  const headings = markdownHeadings(masked);
  const title = headings.find((heading) => heading.level === 1 && heading.text.toLowerCase() === titleText?.toLowerCase())
    ?? headings.find((heading) => heading.level === 1);
  const starts = headings.filter((heading) => heading.level === 2 || heading === title);
  const part = (from, to) => ({ body: linesText(lines, from, to), lines: lines.slice(from, to), masked: masked.slice(from, to) });
  return {
    preamble: part(0, starts[0]?.line ?? lines.length),
    sections: starts.map((heading, index) => {
      const end = starts[index + 1]?.line ?? lines.length;
      return {
        level: heading.level,
        text: heading.text,
        title: heading === title,
        heading: lines.slice(heading.line, heading.last + 1).join("\n"),
        whole: linesText(lines, heading.line, end),
        ...part(heading.last + 1, end)
      };
    })
  };
}

// Lines `from` to `to` without the blank lines around them.
function linesText(lines, from, to) {
  return lines.slice(from, to).join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
}

// A part of a registry split around its registry tables: the text before
// the first, and the text after it with the others taken out.
function withoutRegistryTables(part, headers) {
  const { lines } = part;
  const owned = registryTableLines(lines, part.masked, headers);
  const first = lines.findIndex((line, index) => owned.has(index));
  if (first === -1) {
    return { before: "", after: part.body };
  }
  const gaps = [];
  for (let line = first; line < lines.length; line += 1) {
    if (owned.has(line)) {
      gaps.push([]);
    } else {
      gaps[gaps.length - 1].push(lines[line]);
    }
  }
  const after = gaps.map((gap) => linesText(gap, 0, gap.length)).filter((gap) => gap !== "");
  return { before: linesText(lines, 0, first), after: after.join("\n\n") };
}

// The table header row's cells at the start of a generated section, or null.
function tableHeader(body) {
  const lines = body.split("\n");
  return lines.length > 1 && isDelimiterRow(lines[1]) ? tableCells(lines[0]) : null;
}

function tableCells(line) {
  return line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim().toLowerCase());
}

function isDelimiterRow(line) {
  return /^ {0,3}\|?[ \t:|-]*$/.test(line) && line.includes("-") && line.includes("|");
}

// The lines of the registry tables in `lines` (`masked` hides comments and
// fences): each table whose header row is one of `headers`, or differs
// from one in a single column name (`Word Count` that became `Character
// Count`), with or without its outer pipes. A table runs over the lines
// with a `|` after it; rows a blank line cut off, and a second registry
// table on the far side of a git conflict, belong to it, as do the
// conflict's markers when the conflict starts and ends among them. Any
// other table, such as one with a column added by hand, is left as text.
function registryTableLines(lines, masked, headers) {
  const blank = (index) => lines[index].trim() === "";
  const marker = (index) => /^(?:<{7}|={7}|>{7}|\|{7})(?:[ \t]|$)/.test(masked[index]);
  const piped = (index) => !blank(index) && !marker(index) && masked[index].includes("|");
  const starts = (index) => piped(index) && index + 1 < lines.length && isDelimiterRow(masked[index + 1]);
  const registry = (index) => starts(index) && headers.some((header) => sameHeader(tableCells(masked[index]), header));
  const runEnd = (index) => {
    let end = index + 1;
    while (end < lines.length && piped(end)) {
      end += 1;
    }
    return end;
  };
  const owned = new Set();
  let done = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (!starts(index)) {
      continue;
    }
    let end = runEnd(index);
    if (!registry(index)) {
      index = end - 1;
      continue;
    }
    let first = index;
    for (let above = index - 1; above >= done && (blank(above) || marker(above)); above -= 1) {
      first = marker(above) ? above : first;
    }
    for (;;) {
      let next = end;
      while (next < lines.length && (blank(next) || marker(next))) {
        next += 1;
      }
      if (next === lines.length || !(registry(next) || (/^ {0,3}\|/.test(masked[next]) && piped(next) && !starts(next)))) {
        break;
      }
      end = runEnd(next);
    }
    let depth = 0;
    let balanced = true;
    for (let line = first; line < lines.length && (line < end || (depth > 0 && (blank(line) || marker(line)))); line += 1) {
      if (marker(line)) {
        depth += { "<": 1, ">": -1 }[masked[line][0]] ?? 0;
        balanced &&= depth >= 0 && (depth > 0 || masked[line][0] !== "=" && masked[line][0] !== "|");
        end = Math.max(end, line + 1);
      }
    }
    for (let line = first; line < end; line += 1) {
      // An incomplete conflict may continue across a heading. Its rows
      // can contain handwritten notes even when they look like table data.
      if (marker(line) && (!balanced || depth !== 0)) break;
      owned.add(line);
    }
    done = end;
    index = end - 1;
  }
  return owned;
}

function sameHeader(cells, header) {
  return cells.length === header.length && cells.filter((cell, index) => cell !== header[index]).length <= 1;
}

// Level 1 and 2 headings in masked lines, with their first and last line
// numbers and their text, found as extractSection finds them: ATX headings
// with up to three spaces of indent and no closing run of `#`, none inside
// a closed code fence or an HTML comment. A paragraph underlined with `=`
// is a level 1 heading too, but not above the `=======` between the two
// sides of a git conflict.
function markdownHeadings(lines) {
  const atx = (line) => /^ {0,3}(#{1,6})(?=[ \t]|$)/.exec(line);
  let conflict = false;
  const underline = (line) => /^ {0,3}=+[ \t]*$/.test(line) && !(conflict && /^={7}[ \t]*$/.test(line));
  const headings = [];
  let paragraph = null;
  for (const [index, line] of lines.entries()) {
    conflict = /^<{7}(?:[ \t]|$)/.test(line) || (conflict && !/^>{7}(?:[ \t]|$)/.test(line));
    const heading = atx(line);
    if (heading && heading[1].length <= 2) {
      headings.push({ level: heading[1].length, text: headingText(line.slice(heading[0].length)), line: index, last: index });
    } else if (paragraph !== null && underline(line)) {
      headings.push({ level: 1, text: lines.slice(paragraph, index).map((text) => text.trim()).join(" "), line: paragraph, last: index });
    }
    const prose = line.trim() !== "" && !heading && !underline(line) && !/^ {0,3}\|/.test(line);
    paragraph = prose ? paragraph ?? index : null;
  }
  return headings;
}

// An ATX heading's text without its closing run of `#`.
function headingText(rest) {
  const text = rest.trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") {
    end -= 1;
  }
  return end === 0 || text[end - 1] === " " || text[end - 1] === "\t" ? text.slice(0, end).trim() : text;
}
