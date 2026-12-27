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

  test("block quotes separate speakers and allow dash dialogue (#1108)", () => {
    const { root } = voiceProject();
    const passage = 'Tom looked up.\n> "Go home," Mara said.\n>\n> "No," Tom said.\n>\n> — Wait, Mara said.';
    writeChapter(root, 1, [passage]);
    for (const report of [voicesReport(root), voicesReport(root, { passage })]) {
      expect(report.unattributed).toBe(0);
      expect(report.profiles.map(({ id, lines }) => [id, lines])).toEqual([["mara-quill", 2], ["tom-reed", 1]]);
    }
  });

  test("straight single quotes can open with punctuation or emphasis (#1107)", () => {
    const paragraphs = ["'...and then he left,' said Mara.", "'*Run!*' said Mara."];
    expect(buildVoices(project(["Mara"]), [{ paragraphs }]).profiles[0]).toMatchObject({ lines: 2, words: 5 });
    expect(analyzeChapter(paragraphs.join("\n\n"), rules()).plainTags).toEqual([{ word: "said", count: 2 }]);
    expect(quotedSpans("'Go!'—Mara shouted.")).toEqual(["Go!"]);
    expect(splitOpenSpeech("'—Wait").open).toBe("—Wait");
    expect(splitOpenSpeech("The dogs'—both of them—bowls.").open).toBeNull();
  });

  test("emphasis can close questions and exclamations (#1105)", () => {
    const paragraphs = ['"You did *what?*" Mara said.', '"**Run!**" Mara said.', '"_Why?_" Mara said.'];
    expect(buildVoices(project(["Mara"]), [{ paragraphs }]).profiles[0]).toMatchObject({ questions: 2 / 3, exclamations: 1 / 3 });
  });

  test("a repeated capitalised elision stays inside the same speech", () => {
    expect(quotedSpans("‘Tis late. ‘Tis true,’ said Mara.")).toEqual(["Tis late. ‘Tis true,"]);
    expect(quotedSpans("'Tis late. 'Tis true,' said Mara.")).toEqual(["Tis late. 'Tis true,"]);
  });

  test("an elision before completed dialogue leaves the speech tag intact", () => {
    const paragraphs = ["‘Til dawn she waited. “Go,” said Mara, and then…"];
    expect(buildVoices(project(["Mara"]), [{ paragraphs }]).profiles[0]).toMatchObject({ lines: 1, words: 1 });
  });

  test("a pronoun in a relative clause does not replace the possessive subject", () => {
    const paragraphs = ['Mara’s mother knew he lied and said, "Go."', '"Go," Mara’s mother, whom he loved, said.'];
    expect(buildVoices(project(["Mara"]), [{ paragraphs }]).unattributed).toBe(2);
  });

  test("a later quotation does not absorb an earlier elision", () => {
    expect(quotedSpans("‘It is late. ‘Tis true,’ said Mara.")).toEqual(["It is late. ‘Tis true,"]);
    expect(splitOpenSpeech("‘98 was a strange year…").open).toBeNull();
    expect(quotedSpans("Mara said 'til dawn. 'Go,' said Mara.")).toEqual(["Go,"]);
    expect(quotedSpans("Mara said 'til dawn. 'Till then,' said Mara.")).toEqual(["Till then,"]);
  });

  test("an unfinished opening elision can start a multi-paragraph speech", () => {
    for (const first of ["‘Tis late, and…", "‘Til morning, we…"]) {
      expect(splitOpenSpeech(first).open).toBe(first.slice(1));
      const paragraphs = [first, "‘Go,’ Mara said."];
      expect(buildVoices(project(["Mara"]), [{ paragraphs }]).profiles[0].lines).toBe(2);
    }
  });

  test("contractions and subordinate speech verbs keep the action beat", () => {
    const paragraphs = [`Mara grinned. "Coward." That's what they called him.`,
      '"Go." Mara’s hand shook as she said it.', 'Mara grinned. "Go." It’s what I said.'];
    expect(buildVoices(project(["Mara"]), [{ paragraphs }]).profiles[0]).toMatchObject({ lines: 3 });
  });

  test("a closing quote distinguishes speech from an elision (#1104)", () => {
    const paragraphs = ["‘50 men,’ said Mara.", "'20 miles,' said Mara.", "‘Till tomorrow,’ said Mara.",
      "‘Round the back,’ said Mara.", "Mara said, 'Till tomorrow.'", "'Round the back,' said Mara."];
    for (const line of paragraphs) {
      expect(quotedSpans(line)).toHaveLength(1);
    }
    expect(buildVoices(project(["Mara"]), [{ paragraphs }]).profiles[0]).toMatchObject({ lines: 6 });
    expect(quotedSpans("'Till '98,' said Mara.")).toEqual(["Till '98,"]);
    expect(splitOpenSpeech("‘Til dawn she waited.").open).toBeNull();
    expect(quotedSpans("‘Til dawn she waited. ‘Go,’ Mara said.")).toEqual(["Go,"]);
  });

  test("an elision needs a real closer and can follow a speech verb (#1104)", () => {
    const text = "'Til dawn the dogs' barking kept Mara awake.";
    expect(splitOpenSpeech(text)).toEqual({ narration: text, open: null });
    expect(quotedSpans("Mara whispered '20 miles.'")).toEqual(["20 miles."]);
    expect(quotedSpans("‘Till dawn, ‘til dusk,’ said Mara.")).toEqual(["Till dawn, ‘til dusk,"]);
  });

  test("a later pronoun tag preserves a named speaker in either order", () => {
    for (const tag of ["said Mara", "Mara said"]) {
      const paragraphs = [`"Go," ${tag}. "Now," she added.`, `"Go," ${tag}. "Now," she told Tom.`,
        `"Go," ${tag}. "Now," Mara’s mother told Tom.`];
      const report = buildVoices(project(["Mara", "Tom"]), [{ paragraphs }]);
      expect(report.profiles).toMatchObject([{ id: "mara", lines: 6 }]);
      expect(report.unattributed).toBe(0);
    }
  });

  test("a pronoun subject does not credit the listener on either side of speech", () => {
    const paragraphs = ['"Go," she told Tom.', 'She asked Tom, "Ready?"'];
    expect(buildVoices(project(["Tom"]), [{ paragraphs }]).unattributed).toBe(2);
  });

  test("a possessive subject takes priority over the listener (#1101)", () => {
    const paragraphs = ['"Go," Mara’s mother told Tom.', 'Mara’s mother asked Tom, "Ready?"',
      'With a smile, "Go," Mara’s mother told Tom.'];
    expect(buildVoices(project(["Mara", "Tom"]), [{ paragraphs }]).unattributed).toBe(3);
  });

  test("a possessive subject can have words before or after the verb (#1101)", () => {
    const paragraphs = ['Mara’s mother said softly, "Darling."', 'Mara’s mother said to her, "Go."',
      'Mara’s mother looked up and said, "Go."'];
    expect(buildVoices(project(["Mara"]), [{ paragraphs }]).unattributed).toBe(3);
  });

  test("a possessive object does not block attribution (#1101)", () => {
    const paragraphs = ['Mara took her sister’s hand and said, "Go."', 'Mara wiped her mother’s face and whispered, "Sleep."'];
    expect(buildVoices(project(["Mara"]), [{ paragraphs }]).profiles[0]).toMatchObject({ id: "mara", lines: 2 });
  });

  test("possessive action beats and background clauses preserve the speaker (#1101)", () => {
    const paragraphs = ['Mara’s hands began to shake. "Go."', '"Go," said Tom as Mara’s brother called.'];
    const report = buildVoices(project(["Mara", "Tom"]), [{ paragraphs }]);
    expect(report.profiles.map(({ id }) => id)).toEqual(["mara", "tom"]);
  });

  test("possessive tags allow modifiers and a bare apostrophe after s (#1101)", () => {
    const paragraphs = ['"Darling," Mara’s older sister said.', '"Darling," said James’ mother.',
      'James’ older brother said, "Go."', '"Go," James\' father said.'];
    expect(buildVoices(project(["Mara", "James"]), [{ paragraphs }]).unattributed).toBe(4);
  });

  test("elisions and short years are not quote openers (#1104)", () => {
    const text = "Mara waited ‘til dawn and felt the cold.";
    expect(splitOpenSpeech(text).open).toBeNull();
    expect(analyzeChapter(text, rules()).filterWords).toEqual([{ word: "felt", count: 1 }]);
    expect(quotedSpans("Tell ‘em to wait. ‘Go,’ said Mara.")).toEqual(["Go,"]);
    for (const year of ["'98", "'90s"]) {
      expect(quotedSpans(`'I remember ${year},' said Mara.`)).toEqual([`I remember ${year},`]);
    }
  });

  test("dash tags allow titles and initials before the verb (#1103)", () => {
    const paragraphs = ["— Go home, Mr. Hale said.", "— No, J. Dunn asked."];
    expect(buildVoices(project(["Mr. Hale", "J. Dunn"]), [{ paragraphs }]).unattributed).toBe(0);
    expect(quotedSpans(paragraphs[0])).toEqual(["Go home"]);
  });

  test("possessives in tags name someone else, unlike action beats (#1101)", () => {
    const cast = project(["Mara"]);
    cast.characters[0].voiceAvoid = ["darling"];
    const paragraphs = ["’", "'"].flatMap((mark) => [
      `"Darling," said Mara${mark}s mother.`, `"Darling," Mara${mark}s mother said.`
    ]);
    paragraphs.push('Mara’s hands shook. "Go."');
    const report = buildVoices(cast, [{ paragraphs }]);
    expect(report.unattributed).toBe(4);
    expect(report.warnings).toEqual([]);
    expect(report.profiles[0]).toMatchObject({ lines: 1, words: 1 });
  });

  test("apostrophe style can vary in names and aliases (#1100)", () => {
    const cast = project(["D'Arcy"]);
    cast.characters[0].aliases = ["O’Brien"];
    const paragraphs = ['"Go," said D’Arcy.', '"Wait," O\'Brien said.', 'D’Arcy nodded. "Yes."'];
    expect(buildVoices(cast, [{ paragraphs }]).profiles[0]).toMatchObject({ lines: 3 });
  });

  test("full names disambiguate shared short names in tags and beats (#1098)", () => {
    const cast = project(["Mr. Bennet", "Mrs. Bennet", "John Smith", "John Dunn"]);
    const paragraphs = ['"Go," Mr. Bennet said.', 'Mrs. Bennet nodded. "No."', '"Wait," said John Smith.',
      '"Why?" Bennet asked.', 'John nodded. "Yes."', 'John Smith looked at John Dunn. "Well?"'];
    const report = buildVoices(cast, [{ paragraphs }]);
    expect(report.unattributed).toBe(3);
    expect(report.profiles.map(({ id }) => id)).toEqual(["john smith", "mr. bennet", "mrs. bennet"]);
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
