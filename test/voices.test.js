import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { analyzeChapter, proseRules } from "../src/prose.js";
import { createEntity, createStoryProject, validateProject, voicesReport } from "../src/story.js";
import { buildVoices, formatVoices, quotedSpans, splitOpenSpeech } from "../src/voices.js";
import { makeTempDir, memoryIo, reusableFixture, writeMarkdown, messages } from "./helpers.js";

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function writeCharacter(root, id, name, extra = "", status = "alive") {
  writeMarkdown(path.join(root, "characters", `${id}.md`), `
name: ${name}
role: supporting
status: ${status}
${extra}
`, `# ${name}\n`);
}

function writeChapter(root, number, paragraphs) {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `
title: Chapter ${number}
number: ${number}
status: draft
`, `## Chapter Text\n\n${paragraphs.join("\n\n")}\n`);
}

const voiceBook = reusableFixture("story-voices-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Voices", force: false });
  writeCharacter(root, "mara-quill", "Mara Quill", "aliases:\n  - The Diver\nvoice-words:\n  - tide\n  - reckon\nvoice-avoid:\n  - okay");
  writeCharacter(root, "tom-reed", "Tom Reed");
  writeCharacter(root, "old-cut", "Oldcut", "", "cut");
});

function voiceProject() {
  const cwd = voiceBook().copy;
  return { root: path.join(cwd, "voices"), cwd };
}

const emptyBook = reusableFixture("story-voices-", (cwd) => {
  createStoryProject({ cwd, title: "Sweep" });
});

function newProject() {
  return path.join(emptyBook().copy, "sweep");
}

function appendProse(root, file, prose) {
  fs.appendFileSync(path.join(root, file), `\n${prose}\n`);
}

describe("story voices", () => {
  test("attributes tagged lines, action beats, and aliases; counts the rest", () => {
    const { root } = voiceProject();
    writeChapter(root, 1, [
      "“The tide turns at nine,” Mara said.",
      "“You can’t be sure,” said Tom. “Can you?”",
      "The Diver shrugged. \"The tide never lies. Okay?\"",
      "\"Nobody knows,\" someone called.",
      "Mara looked at Tom. \"Well?\"",
      "No dialogue here."
    ]);
    const report = voicesReport(root);
    expect(report.ok).toBe(true);
    expect(report.unattributed).toBe(2);
    const mara = report.profiles.find((entry) => entry.id === "mara-quill");
    const tom = report.profiles.find((entry) => entry.id === "tom-reed");
    expect(mara.lines).toBe(2);
    expect(mara.words).toBe(10);
    expect(mara.signature).toEqual(["tide"]);
    expect(tom.lines).toBe(2);
    expect(tom.contractions).toBeCloseTo(100 / 6, 5);
    expect(tom.questions).toBe(0.5);
    expect(messages(report.warnings)).toEqual([
      "mara-quill says \"okay\", which is in their voice-avoid list (chapter-01)"
    ]);
  });

  test("counts the words of a line as story wordcount counts them", () => {
    const { root } = voiceProject();
    writeChapter(root, 1, ["“The well-known <em>tide</em> turns&hellip;” Mara said."]);
    expect(voicesReport(root).profiles.find((entry) => entry.id === "mara-quill").words).toBe(4);
  });

  test("flags unused voice-words and characters who sound alike once they have five lines", () => {
    const { root } = voiceProject();
    const lines = [];
    for (let index = 0; index < 5; index += 1) {
      lines.push(`"We go now. We go fast." Mara said.`, `"We go now. We go fast," Tom said.`);
    }
    writeChapter(root, 1, lines);
    expect(messages(voicesReport(root).warnings)).toEqual([
      "mara-quill does not say \"tide\" from their voice-words list in 5 attributed lines of dialogue",
      "mara-quill does not say \"reckon\" from their voice-words list in 5 attributed lines of dialogue",
      "mara-quill and tom-reed may sound alike: similar sentence length, contractions, questions, and exclamations"
    ]);
  });

  test("two tagged speakers leave a line unattributed, nameless characters are skipped, and signature words rank", () => {
    const { root } = voiceProject();
    writeCharacter(root, "nameless", "\"\"");
    writeChapter(root, 1, [
      "\"Enough,\" Mara said, and Tom said nothing.",
      "\"Brine and brine and kelp and kelp and kelp,\" Tom said."
    ]);
    const report = voicesReport(root);
    expect(report.unattributed).toBe(1);
    expect(report.profiles.map((entry) => [entry.id, entry.signature])).toEqual([["tom-reed", ["kelp", "brine"]]]);
  });

  test("matches voice-words and voice-avoid in the story's casing", () => {
    const cwd = makeTempDir();
    const { root } = createStoryProject({ cwd, title: "Sesler", force: false, language: "tr" });
    writeCharacter(root, "mara", "Mara", "voice-words:\n  - ince\nvoice-avoid:\n  - ılık");
    writeCharacter(root, "tom", "Tom", "voice-words:\n  - ince");
    const lines = [];
    for (let index = 0; index < 5; index += 1) {
      lines.push("Mara güldü. \"ILIK bir gün, ınce değil.\"", "Tom baktı. \"İnce bir ses mi?\"");
    }
    writeChapter(root, 1, lines);
    const warnings = messages(voicesReport(root).warnings);
    expect(warnings).toContain("mara says \"ılık\", which is in their voice-avoid list (chapter-01)");
    expect(warnings).toContain("mara does not say \"ince\" from their voice-words list in 5 attributed lines of dialogue");
    expect(warnings.filter((message) => message.startsWith("tom "))).toEqual([]);
  });

  test("counts a vowel sign as part of a name", () => {
    const cwd = makeTempDir();
    const { root } = createStoryProject({ cwd, title: "Kahani", force: false, language: "hi" });
    writeCharacter(root, "ram", "राम");
    writeChapter(root, 1, ["“चलो।” रामू ने दरवाज़ा खोला।", "“रुको।” राम ने कहा।"]);
    const alone = voicesReport(root);
    expect(alone.profiles.map((entry) => [entry.id, entry.lines])).toEqual([["ram", 1]]);
    expect(alone.unattributed).toBe(1);

    writeCharacter(root, "ramu", "रामू");
    const both = voicesReport(root);
    expect(both.profiles.map((entry) => [entry.id, entry.lines]).sort()).toEqual([["ram", 1], ["ramu", 1]]);
    expect(both.unattributed).toBe(0);
  });

  test("counts a vowel sign as part of a name beside a speech verb", () => {
    const cwd = makeTempDir();
    const { root } = createStoryProject({ cwd, title: "Kahani", force: false, language: "hi" });
    writeMarkdown(path.join(root, "style-sheet.md"), "type: style-sheet\nadd-words:\n  - speech-verbs: बोला\n  - speech-pronouns: []", "# Style Sheet\n");
    writeCharacter(root, "ram", "राम");
    writeCharacter(root, "nil", "नील");
    // रामू holds राम at its start, and सुनील holds नील at its end.
    writeChapter(root, 1, ["“चलो।” बोला रामू।", "“चलो।” सुनील बोला।", "“चलो।” बोला राम।", "“चलो।” नील बोला।"]);
    const report = voicesReport(root);
    expect(report.profiles.map((entry) => [entry.id, entry.lines]).sort()).toEqual([["nil", 1], ["ram", 1]]);
    expect(report.unattributed).toBe(2);
  });

  test("quotedSpans pairs curly and straight quotes and skips empty ones", () => {
    expect(quotedSpans("“One,” she said, \"two\" and \"\" “ ”")).toEqual(["One,", "two"]);
  });

  test("validate checks voice lists; the CLI prints profiles and an empty state", () => {
    const { root, cwd } = voiceProject();
    const empty = invoke(cwd, ["voices", root]);
    expect(empty.code).toBe(0);
    expect(empty.out).toContain("- None: tag dialogue with a character's name and a speech verb");

    writeChapter(root, 1, ["\"Wait!\" Tom shouted."]);
    const result = invoke(cwd, ["voices", root]);
    expect(result.out).toContain("tom-reed: 1 line, 1 word");
    expect(result.out).toContain("exclamations 100%");
    expect(result.out).toContain("Signature words: none yet");
    expect(result.err).toContain("Voice check complete");
    expect(formatVoices({ profiles: [], unattributed: 3, warnings: [] })).toContain("0 speaking characters, 3 unattributed lines");

    writeCharacter(root, "bad", "Bad", "voice-words: nope");
    expect(messages(validateProject(root).errors)).toContain("characters/bad.md frontmatter field voice-words must be a list");
  });
});

function writeChapterWith(root, number, body, extra = "") {
  const id = `chapter-${String(number).padStart(2, "0")}`;
  writeMarkdown(path.join(root, "chapters", `${id}.md`), `title: Chapter ${number}\nnumber: ${number}\nstatus: draft${extra ? `\n${extra}` : ""}`, `## Chapter Text\n\n${body}\n`);
}

const rules = (style = {}, names = []) => proseRules(style, names);

describe("voices (#83, #210, #214, #215, #216, #217)", () => {
  const project = (names) => ({ characters: names.map((name) => ({ id: name.toLowerCase(), name, aliases: [], status: "alive" })) });

  test("#1111 formatted numbers are not signature words", () => {
    const line = "10,000 3.14159 10:30 １２３４ B123";
    const report = buildVoices(project(["Mara"]), [{ id: "chapter-01", paragraphs: [`"${line} ${line}," Mara said.`] }]);
    expect(report.profiles[0].signature).toEqual(["b123"]);
  });

  test("#83 single quotes, dash dialogue, and possessives inside British quotes", () => {
    const report = buildVoices(project(["Bo", "Cy"]), [{
      id: "chapter-01",
      paragraphs: [
        "\"Double quoted line here,\" Bo said.",
        "'Single quoted line here,' Cy said.",
        "— Dash dialogue line here, said Cy.",
        "‘The dogs’ bowls are empty,’ Bo said."
      ]
    }]);
    const byId = Object.fromEntries(report.profiles.map((entry) => [entry.id, entry]));
    expect(byId.cy.lines).toBe(2);
    expect(byId.bo.words).toBe(4 + 5);
    expect(quotedSpans("‘The dogs’ bowls are empty,’ Bo said.")).toEqual(["The dogs’ bowls are empty,"]);
    expect(quotedSpans("She didn't say 'tis the season.")).toEqual([]);
  });

  test("#83 multi-paragraph speech goes to the tagged speaker", () => {
    const report = buildVoices(project(["Bo"]), [{
      id: "chapter-01",
      paragraphs: ["Bo said, \"The first part runs on.", "\"And the last part ends here.\""]
    }]);
    expect(report.profiles[0]).toMatchObject({ id: "bo", lines: 2 });
    const unknown = buildVoices(project(["Bo"]), [{ id: "chapter-01", paragraphs: ["\"Nobody tagged this.", "\"Or this.\""] }]);
    expect(unknown.unattributed).toBe(2);
  });

  test("#83 prose sees said-bookisms in single-quoted lines", () => {
    expect(analyzeChapter("'Stop that,' she snapped.", rules()).bookisms).toEqual([{ word: "snapped", count: 1 }]);
  });

  test("#210 voices sentences survive titles", () => {
    const report = buildVoices(project(["Mara"]), [{ id: "chapter-01", paragraphs: ["\"Mr. Reed is waiting. He's patient,\" Mara said."] }]);
    expect(report.profiles[0].sentenceLength).toBe(3);
  });

  test("#214 's contractions count, possessives do not", () => {
    const report = buildVoices(project(["Mara"]), [{ id: "chapter-01", paragraphs: ["\"It's late. That's fine. Let's go. He's here. Where's Tom?\" Mara said.", "\"Tom's boat,\" Mara said."] }]);
    expect(report.profiles[0].contractions).toBeCloseTo((5 * 100) / 12, 5);
  });

  test("#215 dialogue in closed code fences is ignored", () => {
    const root = newProject();
    createEntity(root, { kind: "character", name: "Mara" });
    writeChapterWith(root, 1, "\"Run it,\" Mara said.\n\n```\n$ echo \"Access denied, Mara said the system.\"\n> \"Retry?\" Mara asked.\n```");
    expect(voicesReport(root).profiles[0]).toMatchObject({ id: "mara", lines: 1, words: 2 });
  });

  test("a quote in a footnote is no one's speech, in a chapter or a passage", () => {
    const { root } = voiceProject();
    const text = ['"I know,[^1] I do," Mara said.[^2]', '[^1]: "Never," Mara said, is what the diary has. "Not once."\n[^2]: "No."'];
    writeChapter(root, 1, text);
    for (const report of [voicesReport(root), voicesReport(root, { passage: text.join("\n\n") })]) {
      expect(report.profiles.find((entry) => entry.id === "mara-quill")).toMatchObject({ lines: 1, words: 4 });
      expect(report.unattributed).toBe(0);
    }
  });

  test("#217 shares exactly 10 points apart are treated alike", () => {
    const lines = (name, questions) => Array.from({ length: 10 }, (_, index) => `"${index < questions ? "Where are we going now?" : "We are going home now."}" ${name} said.`);
    const report = buildVoices(project(["Anna", "Bert", "Cara"]), [{ id: "chapter-01", paragraphs: [...lines("Anna", 3), ...lines("Bert", 2), ...lines("Cara", 4)] }]);
    expect(messages(report.warnings).filter((warning) => warning.includes("may sound alike") && warning.includes("anna"))).toEqual([]);
  });
});

describe("sentence and speech edge cases", () => {
  test("a straight single quote opening a paragraph opens speech", () => {
    expect(splitOpenSpeech("'Come here and wait")).toEqual({ narration: "", open: "Come here and wait" });
  });
});

describe("sweep fixes", () => {
  test("voices says a voice word is missing only from attributed lines", () => {
    const root = newProject();
    writeMarkdown(path.join(root, "characters", "mara.md"), "name: Mara\nrole: protagonist\nstatus: alive\nvoice-words:\n  - reckon");
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    appendProse(root, "chapters/chapter-01.md", Array.from({ length: 5 }, () => "\"Fine,\" Mara said.").join("\n\n"));
    const result = invoke(path.dirname(root), ["voices", root]);
    expect(result.err).toContain("mara does not say \"reckon\" from their voice-words list in 5 attributed lines of dialogue");
  });

  test("voices leaves a pronoun-tagged line unattributed", () => {
    const root = newProject();
    writeMarkdown(path.join(root, "characters", "tam.md"), "name: Tam\nrole: minor\nstatus: alive");
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    appendProse(root, "chapters/chapter-01.md", "\u2018It\u2019s nothing,\u2019 she said, holding it the way Tam used to hold shells.");
    const report = invoke(path.dirname(root), ["voices", root]);
    expect(report.out).toContain("Voices: 0 speaking characters, 1 unattributed line\n");
  });

  test("voices only treats a pronoun as a tag next to a quote", () => {
    const root = newProject();
    createEntity(root, { kind: "character", name: "Mara" });
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    appendProse(root, "chapters/chapter-01.md", [
      "\"Not yet.\" Mara shook her head. She said nothing more for a while.",
      "\"The tide.\" Mara pointed. What she said next was lost to the wind.",
      "\"It is nothing,\" she said, and Mara looked away."
    ].join("\n\n"));
    expect(invoke(path.dirname(root), ["voices", root]).out).toContain("Voices: 1 speaking character, 1 unattributed line\n");
  });

  test("voices sees a pronoun tag across an ellipsis or bracket", () => {
    const root = newProject();
    createEntity(root, { kind: "character", name: "Mara" });
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    appendProse(root, "chapters/chapter-01.md", "\"Hold on\"\u2026 she said, and Mara looked away.\n\n\"Wait\" (she said) and Mara nodded.");
    expect(invoke(path.dirname(root), ["voices", root]).out).toContain("Voices: 0 speaking characters, 2 unattributed lines");
  });

  test("British single quotes pair exactly, apostrophes included", async () => {
    const { quotedSpans } = await import("../src/voices.js");
    expect(quotedSpans("\u2018Don\u2019t,\u2019 she said. Tam\u2019s boat.")).toEqual(["Don\u2019t,"]);
  });

  test("two-letter given names are matched in attributions", () => {
    const root = newProject();
    createEntity(root, { kind: "character", name: "Al Reed" });
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    appendProse(root, "chapters/chapter-01.md", "\"Hi,\" Al said.");
    expect(invoke(path.dirname(root), ["voices", root]).out).toContain("al-reed: 1 line,");
  });
});
