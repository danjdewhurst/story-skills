import { warn } from "./findings.js";
import { projectPath } from "./files.js";
import { checkList, languagePack } from "./languages/index.js";
import { lowerCase, upperCase } from "./languages/locale.js";
import { breaksParagraph, escaped, escapeRegExp, isHeadingLine, maskLinkTargets, maskMarkup, proseStart } from "./markdown.js";
import { existingNames, givenName, isInitial, isTitleWord } from "./names.js";
import { punctuation, SENTENCE_OPENERS } from "./punctuation.js";
import { readMarkdown } from "./scan.js";
import { nfc } from "./unicode.js";
import { wordMatcher } from "./words.js";

// Where chapter prose names the bible's entities: `story mentions` lists
// each place, and `story continuity` compares them with each chapter's
// `characters`, `mentions`, and `locations`.
//
// A name matches as written, so a character called Rose is not found in
// "a rose", and as whole words, which in Chinese, Japanese, and Thai are
// found as story prose finds watch words. Only the first letter of a name
// of two or more words may differ in case ("The Hollow" matches "the
// Hollow"); a one-word name written in lower case also matches with a
// capital. Possessives (Maren's) and hyphenated compounds (Vale-born) count.
// Each place in the text goes to the longest name found there, so "Edran
// Vale" is not also a mention of a location called Vale; a name two entities
// share counts for both. Names and prose
// are compared in NFC, so a name typed with é or が finds prose written
// with e + U+0301 or か + U+3099, and the other way round; lines, columns,
// and excerpts are those of the file as written.

// The entity kinds with a name to look for, as story mentions takes them.
export const MENTION_KINDS = ["character", "location", "faction", "artifact", "system", "term"];

const BLANKED = "\u0000";

// Every name and alias to look for, cut characters included, each once per
// entity, in NFC, with its pattern. A name that opens with titles or articles (the
// pack's `titleWords`) is also looked for without them, so "The Hollow" is
// found in "the whole Hollow" and "Captain Edran Vale" as "Edran Vale". A
// given name that is an initial (see isInitial) is not looked for alone.
export function mentionNames(project) {
  const pack = project.pack ?? languagePack();
  const seen = new Set();
  const names = [];
  const add = (kind, id, name) => {
    const key = `${kind} ${id} ${name}`;
    if (name !== "" && !seen.has(key)) {
      seen.add(key);
      names.push({ kind, id, name, pattern: namePattern(name, pack) });
    }
  };
  for (const entry of existingNames(project, { cut: true })) {
    // A given name is a word of a longer name; a one-word name is itself.
    if (entry.given && entry.name !== entry.full && isInitial(entry.name)) {
      continue;
    }
    const name = nfc(entry.name);
    add(entry.kind, entry.id, name);
    add(entry.kind, entry.id, withoutTitles(name, pack));
  }
  return names;
}

// A character's given name (see givenName) as prose uses it alone, or ""
// when it has none or it is an initial.
function proseGivenName(name, pack) {
  const given = givenName(name, pack);
  return given === "" || isInitial(given) ? "" : given;
}

// `name` without the titles and articles it opens with (the
// pack's `titleWords`), or `name` itself when it has none or is all titles.
function withoutTitles(name, pack) {
  const words = name.split(/\s+/);
  const first = words.findIndex((word) => !isTitleWord(word, pack));
  return first > 0 ? words.slice(first).join(" ") : name;
}

// Share the gap with rename so it keeps CRLF and block quote markers.
const NAME_GAP = /(?:[^\S\n]*\n[^\S\n]*(?:>[^\S\n]*)*|[^\S\n]+)/gu;

function quoteDepth(line) {
  const prefix = line.match(/^(?:[ \t]*>)+/u);
  return prefix ? prefix[0].split(">").length - 1 : 0;
}

// A name as a pattern for wordMatcher. Its words are apart by spaces, or by
// one line break as in a wrapped paragraph, never by a blank line that ends
// the paragraph.
function namePattern(name, pack) {
  const words = name.split(/\s+/);
  const body = words.map((word, index) => {
    const escape = (part) => escapeRegExp(part).replace(/['’]/g, "['’]");
    const [first, ...others] = Array.from(word);
    if (index > 0 || /['’]/.test(first)) {
      return escape(word);
    }
    const rest = escape(others.join(""));
    const upper = upperCase(first, pack);
    const lower = lowerCase(first, pack);
    // A lower-case one-word name may open a sentence; the first word of a
    // longer name may be either case. Otherwise the case is as written.
    const variants = words.length > 1 ? [first, upper, lower] : first === lower ? [first, upper] : [first];
    const unique = [...new Set(variants)].map(escapeRegExp);
    return `${unique.length === 1 ? unique[0] : `(?:${unique.join("|")})`}${rest}`;
  }).join(NAME_GAP.source);
  return new RegExp(body, "gu");
}

// The chapter's prose as it sits in its file, and `offset`, where the
// prose starts in the file. Comments and code fences are blanked with a
// character that is neither a letter nor a space, keeping line breaks, so
// offsets and line numbers still match the file and no name runs across
// one. Null when the file cannot be read, which the scan has already
// reported.
export function chapterText(project, chapter) {
  let markdown;
  try {
    markdown = readMarkdown(chapter.file, project.root);
  } catch {
    return null;
  }
  const { body } = markdown;
  const masked = maskMarkup(body);
  const start = proseStart(body, masked);
  let text = "";
  for (let index = start; index < body.length; index += 1) {
    text += masked[index] === body[index] ? body[index] : BLANKED;
  }
  return { raw: markdown.rawMarkdown, text, offset: markdown.rawMarkdown.length - body.length + start };
}

// The names `names` finds in `text`, as { start, end, text, entities },
// in text order. Overlapping matches go to the longest; a span two names
// match exactly goes to every entity they belong to.
export function findMentions(text, names) {
  const find = wordMatcher(text);
  const spans = new Map();
  // Reject a newly opened quote before the matcher consumes any words
  // inside it. In "Bora\n> Bora Bora" the second Bora starts a valid name.
  const sameBlock = (start, end) => {
    const written = text.slice(start, end);
    if (!written.includes("\n")) {
      return true;
    }
    const prefix = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
    if (isHeadingLine((prefix + written.split("\n", 1)[0]).replace(/^(?:[ \t]*>)+[ \t]?/u, ""))) return false;
    const depth = quoteDepth(prefix);
    return written.split("\n").slice(1).every((line) => {
      // An unmarked line can continue the quote lazily.
      const next = quoteDepth(line);
      return next === 0 || next === depth;
    });
  };
  for (const entry of names) {
    for (const [start, end] of find(entry.pattern, { name: entry.name, accept: sameBlock })) {
      const key = `${start}:${end}`;
      const span = spans.get(key) ?? { start, end, entities: [] };
      if (!span.entities.some((entity) => entity.kind === entry.kind && entity.id === entry.id)) {
        span.entities.push({ kind: entry.kind, id: entry.id });
      }
      spans.set(key, span);
    }
  }
  const ordered = [...spans.values()].sort((left, right) => (right.end - right.start) - (left.end - left.start) || left.start - right.start);
  // Mark occupied offsets rather than comparing each match against all
  // earlier matches. A chapter can repeat a name thousands of times.
  const taken = new Uint8Array(text.length);
  const kept = [];
  for (const span of ordered) {
    if (taken.subarray(span.start, span.end).includes(1)) {
      continue;
    }
    taken.fill(1, span.start, span.end);
    kept.push({ ...span, text: text.slice(span.start, span.end) });
  }
  return kept.sort((left, right) => left.start - right.start);
}

// Whether a one-word name at `start` opens a sentence while the chapter
// also uses it as an ordinary lower-case word ("Rose from her chair" in a
// chapter with "a rose"), so the capital may be the sentence's, not the
// name's. Used by the continuity check and rename --prose; story mentions
// lists every match. `uses` is wordUse(text), shared by every mention in
// the text.
export function ambiguousMention(text, mention, pack, uses = wordUse(text), verse = false) {
  if (/\s/u.test(mention.text)) {
    return false;
  }
  const written = nfc(mention.text);
  const lower = lowerCase(written, pack);
  return lower !== written && opensSentence(text, mention.start, pack, verse) && uses(lower);
}

// Whether `text` uses a word (in NFC) as a whole word, as written: the
// text is searched once for each word, however often it is asked.
function wordUse(text) {
  const find = wordMatcher(text);
  const known = new Map();
  return (word) => {
    if (!known.has(word)) {
      known.set(word, find(new RegExp(escapeRegExp(word), "gu"), { first: true, name: word }).length > 0);
    }
    return known.get(word);
  };
}

function startsBlock(text, newline, end) {
  const previous = text.slice(text.lastIndexOf("\n", newline - 1) + 1, newline).replace(/\r$/, "");
  if (previous.endsWith("  ") || escaped(previous, previous.length)) return true;
  const prefix = text.slice(newline + 1, end);
  const quote = /^(?:[ \t]*>)+[ \t]?/u;
  const content = previous.trimEnd().replace(quote, "");
  const depth = quoteDepth(prefix);
  return !content || content.endsWith(BLANKED) || isHeadingLine(content) || breaksParagraph(content)
    || (depth > 0 && depth !== quoteDepth(previous)) || /^\s*[-*+#]\s/u.test(prefix.replace(quote, ""));
}

function hasSpeechOpener(text, end, quote, pack) {
  for (let i = end - 1; i >= 0; i -= 1) {
    if (text[i] === "\n") {
      if (startsBlock(text, i, end)) return false;
      end = i;
      continue;
    }
    if (text[i] !== quote) continue;
    if (quote === "'" || quote === "’") {
      if (i > 0 && /[\p{L}\p{N}]/u.test(text[i - 1]) && /[\p{L}\p{N}]/u.test(text[i + 1])) continue;
      // A dropped g inside speech, as in "I'm goin' now".
      // Do not skip a closing quote on ordinary words such as 'again'.
      if (/\s/u.test(text[i + 1]) && checkList(pack, "droppedG")?.some((word) => {
        const start = i - word.length;
        return start > 0 && /\s/u.test(text[start - 1]) && lowerCase(text.slice(start, i), pack) === word;
      })) continue;
      // An abbreviated year or an elision can look like an opening quote.
      const word = text.slice(i + 1, end).match(/^[\p{L}\p{N}]+/u)?.[0] ?? "";
      if (/^[0-9]{2}s?$/iu.test(word) || checkList(pack, "elisions")?.includes(lowerCase(word, pack))) return false;
    }
    return (i === 0 || /[\s,:—–(>]/u.test(text[i - 1])) && /\S/u.test(text[i + 1]);
  }
  return false;
}

function opensSentence(text, start, pack = languagePack(), verse) {
  const { openers, closers, spacedEnds, fullWidthEnds } = punctuation(pack);
  let quoted = false;
  let wrapped = false;
  for (let index = start - 1; index >= 0; index -= 1) {
    const mark = text[index];
    if (mark === "\n") {
      // Look back across one soft wrap, never across a blank quote line.
      if (wrapped) {
        return true;
      }
      wrapped = true;
      if (verse || startsBlock(text, index, start)) {
        return true;
      }
    } else if (openers.includes(mark)) {
      // In '"Wait," Rose said' the quote touches the comma and closes
      // speech. In 'said, "Rose petals."' it opens speech, even if the
      // first word wraps onto the next line.
      const closesSpeech = closers.includes(mark) && ",:".includes(text[index - 1]) && /\s/u.test(text[index + 1])
        && hasSpeechOpener(text, index, mark, pack);
      if (!closesSpeech) {
        quoted = true;
      }
    } else if (!closers.includes(mark) && !/[\s"'“”‘’«»„()[\]*_>#—–-]/u.test(mark)) {
      return SENTENCE_OPENERS.includes(mark) || spacedEnds.includes(mark) || fullWidthEnds.includes(mark) || (quoted && ",:".includes(mark));
    }
  }
  return true;
}

// Mentions with the line and column they are on in the chapter file, and
// the line itself, trimmed.
export function locateMentions(chapterProse, mentions) {
  const { raw, offset } = chapterProse;
  let line = 1;
  let lineStart = 0;
  let position = 0;
  return mentions.map((mention) => {
    const at = offset + mention.start;
    for (; position < at; position += 1) {
      if (raw[position] === "\n") {
        line += 1;
        lineStart = position + 1;
      }
    }
    const lineEnd = raw.indexOf("\n", at);
    const lineText = raw.slice(lineStart, lineEnd === -1 ? raw.length : lineEnd).replace(/\r$/, "");
    return { ...mention, line, column: at - lineStart + 1, excerpt: excerpt(lineText, at - lineStart, mention.text.length) };
  });
}

const EXCERPT_RADIUS = 60;

// The line around a match, with each control character (a tab, or an
// escape sequence that would drive the terminal) printed as a space or
// U+FFFD.
function excerpt(lineText, column, length) {
  const from = Math.max(0, column - EXCERPT_RADIUS);
  const to = Math.min(lineText.length, column + length + EXCERPT_RADIUS);
  const text = lineText.slice(from, to).trim().replace(/\t/g, " ").replace(/[\u0000-\u001f\u007f-\u009f]/g, "\ufffd");
  return `${from > 0 ? "…" : ""}${text}${to < lineText.length ? "…" : ""}`;
}

// The ids a chapter's frontmatter lists for an entity kind, or null for a
// kind chapters do not list.
export function listedIds(chapter, kind) {
  if (kind === "character") {
    return new Set([chapter.pov, ...chapter.characters, ...chapter.mentions].filter(Boolean));
  }
  if (kind === "location") {
    return new Set(chapter.locations);
  }
  if (kind === "artifact") {
    return new Set(chapter.mentions);
  }
  return null;
}

// Findings on names in each drafted chapter's prose. `named-not-listed`:
// the prose names a character its frontmatter lists in none of `pov`,
// `characters`, or `mentions`. With `unnamed`, also `mention-not-named`: a
// character or artifact in its `mentions` that the prose never names.
// story continuity runs only the first; story mentions with no entity runs
// both, since a mention by relationship alone ("her father") is common.
// Characters in `characters` are never checked for a name, since a POV "I"
// or a pronoun is often all the page gives them. Locations are named in
// passing more often than they are visited, and artifacts have no list
// for being present, so neither is checked for a missing listing. Cut
// characters are left to the cut-character checks.
export function auditMentions(project, { unnamed = false } = {}) {
  const warnings = [];
  const drafted = project.chapters.filter((chapter) => chapter.status !== "outline");
  if (drafted.length === 0) {
    return warnings;
  }
  const pack = project.pack ?? languagePack();
  const cut = new Set(project.characters.filter((character) => character.status === "cut").map((character) => character.id));
  const names = mentionNames(project);
  const known = new Set(names.map((entry) => `${entry.kind} ${entry.id}`));
  for (const chapter of drafted) {
    const prose = chapterText(project, chapter);
    if (prose === null || prose.text.trim() === "") {
      continue;
    }
    const label = projectPath(project.root, chapter.file);
    const uses = wordUse(prose.text);
    const mentions = findMentions(prose.text, names);
    const named = new Set();
    const unlisted = new Map();
    const listed = listedIds(chapter, "character");
    for (const mention of mentions) {
      for (const entity of mention.entities) {
        named.add(`${entity.kind} ${entity.id}`);
      }
      // A name two entities share does not say which one is meant.
      if (mention.entities.length !== 1) {
        continue;
      }
      const [{ kind, id }] = mention.entities;
      if (kind !== "character" || cut.has(id) || listed.has(id) || unlisted.has(id)) {
        continue;
      }
      if (!ambiguousMention(prose.text, mention, pack, uses, chapter.verse)) {
        unlisted.set(id, mention.text);
      }
    }
    for (const id of [...unlisted.keys()].sort()) {
      warnings.push(warn("named-not-listed", `${label} names character ${id} ("${unlisted.get(id)}") but does not list them in characters or mentions`, label, chapter.id));
    }
    if (!unnamed) {
      continue;
    }
    for (const id of [...new Set(chapter.mentions)].sort()) {
      if (id === chapter.pov || cut.has(id)) {
        continue;
      }
      const kind = known.has(`character ${id}`) ? "character" : known.has(`artifact ${id}`) ? "artifact" : null;
      // A missing id is a links error, not this check's.
      if (kind !== null && !named.has(`${kind} ${id}`)) {
        warnings.push(warn("mention-not-named", `${label} lists ${kind} ${id} in mentions but never names it; add the name the chapter uses as an alias, or drop the mention`, label, chapter.id));
      }
    }
  }
  return warnings;
}

// story mentions: every place drafted chapter prose names one entity. An
// outline chapter's body is planning notes, which auditMentions skips too.
export function entityMentions(project, kind, id) {
  const entries = mentionNames(project);
  const own = entries.filter((entry) => entry.kind === kind && entry.id === id);
  const chapters = [];
  const matches = [];
  for (const chapter of project.chapters.filter((entry) => entry.status !== "outline")) {
    const prose = chapterText(project, chapter);
    if (prose === null) {
      continue;
    }
    const file = projectPath(project.root, chapter.file);
    const found = locateMentions(prose, findMentions(prose.text, entries).filter((mention) => mention.entities.some((entity) => entity.kind === kind && entity.id === id)));
    const listed = listedIds(chapter, kind);
    if (found.length > 0 || listed?.has(id)) {
      chapters.push({ chapter: chapter.id, file, count: found.length, listed: listed === null ? null : listed.has(id) });
    }
    for (const mention of found) {
      matches.push({ chapter: chapter.id, file, line: mention.line, column: mention.column, text: mention.text, excerpt: mention.excerpt });
    }
  }
  return { names: own.map((entry) => entry.name), chapters, matches };
}

// Print a wrapped name on one line without the quote continuation.
export function inlineName(text) {
  return text.replace(/\n(?:[ \t]*>)+/gu, " ").replace(/\s+/gu, " ");
}

export function formatMentions(report) {
  const lines = report.matches.map((match) => `${match.file}:${match.line}:${match.column}: ${inlineName(match.text)}: ${match.excerpt}`);
  const heading = `${report.kind} ${report.id} (${report.names.join(", ")})`;
  if (report.matches.length === 0) {
    lines.push(`No mentions of ${heading} in chapter prose`);
  } else {
    const chapters = report.chapters.filter((chapter) => chapter.count > 0).length;
    lines.push(`${report.matches.length} ${report.matches.length === 1 ? "mention" : "mentions"} of ${heading} in ${chapters} ${chapters === 1 ? "chapter" : "chapters"}`);
  }
  for (const chapter of report.chapters) {
    if (chapter.listed === false) {
      lines.push(`${chapter.file} names it but does not list it`);
    } else if (chapter.listed && chapter.count === 0) {
      lines.push(`${chapter.file} lists it but its prose never names it`);
    }
  }
  return `${lines.join("\n")}\n`;
}

const RENAME_COLLECTIONS = {
  character: ["characters", "name"],
  location: ["locations", "name"],
  faction: ["factions", "name"],
  artifact: ["artifacts", "name"],
  system: ["systems", "name"],
  term: ["glossaryTerms", "term"]
};

// story rename --prose: the forms of entity `kind` `id`'s name that prose
// may use, each with the form of `newName` it becomes, the longest first.
// The full name and the name without its titles ("Edran Vale" for "Captain
// Edran Vale") become the new name in the same form, and a character's
// given name alone becomes the new given name, or the new name without its
// titles when that has no given name prose uses alone (see
// proseGivenName). An old
// given name that is an initial is not a form, so renaming "J. R. Dunn"
// leaves "the letter J" alone. An old name with no titles becomes the new
// name without its titles too, since a title the prose puts before it
// ("Captain Edran Vale" for a character named "Edran Vale") stays in the
// prose.
function renameForms(project, kind, id, newName, pack) {
  const [collection, field] = RENAME_COLLECTIONS[kind];
  const entity = project[collection].find((entry) => entry.id === id);
  const oldName = nfc(String(entity?.[field] ?? "").trim());
  const target = String(newName).trim();
  const oldBare = withoutTitles(oldName, pack);
  const targetBare = withoutTitles(target, pack);
  const forms = [[oldName, oldBare === oldName ? targetBare : target], [oldBare, targetBare]];
  const given = kind === "character" ? proseGivenName(oldName, pack) : "";
  if (given !== "") {
    forms.push([given, proseGivenName(target, pack) || targetBare]);
  }
  // `part`: a form shorter than the whole name, such as a given name.
  return forms.map(([from, to]) => ({ pattern: new RegExp(`^(?:${namePattern(from, pack).source})$`, "u"), from, to, part: from !== oldName }));
}

// The first name a rename would write into the prose that is already a
// name, alias, or given name of another entity, as { name, kind, id }, or
// null. A form the rename leaves as it is (a surname-only change keeps the
// given name) is not checked, since the prose already shares it.
function renameClash(forms, names, kind, id, pack) {
  const others = new Map();
  for (const entry of names) {
    if (entry.kind !== kind || entry.id !== id) {
      others.set(lowerCase(entry.name, pack), entry);
    }
  }
  for (const { from, to } of forms) {
    const other = nfc(to) === from ? undefined : others.get(lowerCase(nfc(to), pack));
    if (other) {
      return { name: to, kind: other.kind, id: other.id };
    }
  }
  return null;
}

// story rename --prose: the edits that rename entity `kind` `id` to
// `newName` in drafted chapter prose, found as story mentions finds them
// outside link destinations, reference definitions, HTML tags, and URLs
// (see maskLinkTargets), so no link or address changes, with each form of
// the name replaced as renameForms gives it. Aliases are left as written,
// since a nickname usually outlives a change of name, and so is a span the
// name shares with another entity, which `shared` lists. A match in the
// text of a reference link whose label is defined (reason
// "reference-label"), and a one-word match that may be an ordinary word
// (reason "ordinary-word", see uncertainRename), are left as written too,
// and `review` lists them. A possessive or hyphenated suffix stays, since
// it lies outside the match. Returns { clash } when the new name would be
// another entity's in the prose (see renameClash), and otherwise { files,
// edits, aliases, shared, review }: `files` maps each chapter file to {
// original, next }, `edits` lists each replacement as { file, line,
// endLine, column, from, to }, where endLine is the last line of a name
// wrapped across lines, `aliases` counts the alias mentions left, `shared`
// lists the shared spans as { file, line, column, text }, and `review` the
// matches to check as { file, line, column, text, excerpt, reason }.
export function proseRenames(project, kind, id, newName) {
  const pack = project.pack ?? languagePack();
  const forms = renameForms(project, kind, id, newName, pack);
  const names = mentionNames(project);
  const clash = renameClash(forms, names, kind, id, pack);
  if (clash) {
    return { clash };
  }
  const calendar = new Set((checkList(pack, "calendarWords") ?? []).map((word) => lowerCase(nfc(word), pack)));
  const result = { files: new Map(), edits: [], aliases: 0, shared: [], review: [] };
  // A chapter that cannot be read is left out; the scan has reported it.
  const drafted = project.chapters.filter((entry) => entry.status !== "outline")
    .map((chapter) => [chapter, chapterText(project, chapter)])
    .filter(([, prose]) => prose !== null);
  for (const [chapter, prose] of drafted) {
    const file = projectPath(project.root, chapter.file);
    const { text, references } = maskLinkTargets(prose.text, BLANKED);
    const uses = wordUse(text);
    const own = findMentions(text, names).filter((mention) => mention.entities.some((entry) => entry.kind === kind && entry.id === id));
    const located = locateMentions(prose, own);
    let next = "";
    let copied = 0;
    own.forEach((mention, index) => {
      const where = { file, line: located[index].line, column: located[index].column };
      if (mention.entities.length > 1) {
        result.shared.push({ ...where, text: mention.text });
        return;
      }
      const written = nfc(mention.text);
      const form = forms.find(({ pattern }) => pattern.test(written));
      if (!form) {
        result.aliases += 1;
        return;
      }
      const replacement = renamedText(written, form.from, form.to, pack);
      if (replacement === mention.text) {
        return;
      }
      const reason = references.some(([start, end]) => mention.start < end && start < mention.end) ? "reference-label"
        : uncertainRename(text, mention, form, pack, uses, calendar, chapter.verse) ? "ordinary-word" : null;
      if (reason !== null) {
        result.review.push({ ...where, text: mention.text, excerpt: located[index].excerpt, reason });
        return;
      }
      const start = prose.offset + mention.start;
      next += `${prose.raw.slice(copied, start)}${replacement}`;
      copied = prose.offset + mention.end;
      const endLine = where.line + (mention.text.match(/\n/gu)?.length ?? 0);
      result.edits.push({ file, line: where.line, endLine, column: where.column, from: mention.text, to: replacement });
    });
    if (copied > 0) {
      result.files.set(chapter.file, { original: prose.raw, next: `${next}${prose.raw.slice(copied)}` });
    }
  }
  return result;
}

// Whether a one-word match of name form `form` may be an ordinary word
// rather than the name, so rename --prose lists it instead of rewriting
// it: a capitalised name opening a sentence while the chapter also uses it
// in lower case (ambiguousMention, "Rose from her chair"), or part of a
// longer name that is a day or month of the pack's calendarWords ("May I
// come in?", "late in May" for a character called May Dunn). A name
// written in lower case (a term called aether) is the word itself, and a
// one-word name that is a month (a character called April) is the name.
function uncertainRename(text, mention, form, pack, uses, calendar, verse) {
  const [first] = Array.from(form.from);
  return (form.part && !/\s/u.test(mention.text) && calendar.has(lowerCase(nfc(mention.text), pack)))
    || (first !== lowerCase(first, pack) && ambiguousMention(text, mention, pack, uses, verse));
}

// `to` in the shape of `written`, the prose's match for name form `from`:
// with `written`'s gaps between words, so a name wrapped across lines
// keeps its line break where the new name has words to keep it between,
// and with its first letter cased as `written`'s when that differs from
// `from`'s ("the Hollow", or "Rose" opening a sentence for a name written
// "rose"). Only the first letter can differ, since a name matches as
// written otherwise, and its case carries over only when `from` and `to`
// both open with a title or article or neither does, so "the Hollow"
// renamed to "Deep" is "Deep", not "deep".
function renamedText(written, from, to, pack) {
  const gaps = written.match(NAME_GAP) ?? [];
  const words = to.split(/\s+/u);
  let text = words.map((word, index) => (index === 0 ? word : `${gaps[index - 1] ?? " "}${word}`)).join("");
  const [first] = Array.from(written);
  const [named] = Array.from(from);
  const opensWithTitle = (name) => isTitleWord(name.split(/\s+/u)[0], pack);
  if (first !== named && opensWithTitle(from) === opensWithTitle(to)) {
    const [lead] = Array.from(text);
    const cased = first === upperCase(first, pack) ? upperCase(lead, pack) : lowerCase(lead, pack);
    text = `${cased}${text.slice(lead.length)}`;
  }
  return text;
}
