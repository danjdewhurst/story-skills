import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runCli } from "../src/cli.js";
import { languagePack } from "../src/languages/index.js";
import { analyzeChapter, chapterFindings, contentWords, proseRules, repeatedPhrases, similarNames } from "../src/prose.js";
import { splitSentences } from "../src/sentences.js";
import { computeWordCounts, createEntity, createStoryProject, proseReport, validateProject } from "../src/story.js";
import { expectLinearGrowth, expectLinearGrowthFresh, startTimer, expectLinearTime, memoryIo, NODE_ON_PATH, reusableFixture, writeMarkdown, messages } from "./helpers.js";

const proseStory = reusableFixture("story-skills-", (cwd) => path.basename(createStoryProject({ cwd, title: "Prose Story", force: false }).root));

function proseProject() {
  const { copy: cwd, value } = proseStory();
  return { root: path.join(cwd, value), cwd };
}

function writeChapter(root, number, body) {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `
title: Chapter ${number}
number: ${number}
status: draft
word-count: 0
`, `## Chapter Text\n\n${body}\n`);
}

function writeStyleSheet(root, frontmatter) {
  writeMarkdown(path.join(root, "style-sheet.md"), `type: style-sheet\n${frontmatter.trim()}`, "# Style Sheet\n");
}

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function analyze(prose, style = {}, names = []) {
  return analyzeChapter(prose, proseRules(style, names));
}

const chapterStory = reusableFixture("story-skills-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Sweep" });
  createEntity(root, { kind: "chapter", name: "One", number: 1 });
  return path.basename(root);
});

// A project with one empty chapter.
function chapterProject() {
  const { copy, value } = chapterStory();
  return path.join(copy, value);
}

function appendProse(root, file, prose) {
  fs.appendFileSync(path.join(root, file), `\n${prose}\n`);
}

describe("style sheet", () => {
  test("init scaffolds a valid style-sheet.md without a stray-file warning", () => {
    const { root } = proseProject();
    const text = fs.readFileSync(path.join(root, "style-sheet.md"), "utf8");

    expect(text).toContain("type: style-sheet");
    expect(text).toContain("dialect: unspecified");
    expect(text).toContain("## Character Voices");
    const validation = validateProject(root);
    expect(messages(validation.errors)).toEqual([]);
    expect(messages(validation.warnings).join("\n")).not.toContain("style-sheet.md");
  });

  test("init --force adds a missing style sheet and keeps an existing one", () => {
    const { root, cwd } = proseProject();
    fs.rmSync(path.join(root, "style-sheet.md"));
    createStoryProject({ cwd, title: "Prose Story", force: true });
    expect(fs.existsSync(path.join(root, "style-sheet.md"))).toBe(true);

    writeStyleSheet(root, "dialect: british");
    createStoryProject({ cwd, title: "Prose Story", force: true });
    expect(fs.readFileSync(path.join(root, "style-sheet.md"), "utf8")).toContain("dialect: british");
  });

  test("a project without a style sheet is still valid", () => {
    const { root } = proseProject();
    fs.rmSync(path.join(root, "style-sheet.md"));
    expect(messages(validateProject(root).errors)).toEqual([]);
  });

  test("validate rejects malformed style-sheet frontmatter", () => {
    const { root } = proseProject();
    writeMarkdown(path.join(root, "style-sheet.md"), `
type: notes
dialect: klingon
preferred:
  - use: grey
    avoid: Grey
  - use: OK
  - nope
watch-words: suddenly
allow-words:
  - ""
`);
    const errors = messages(validateProject(root).errors);

    expect(errors).toContain("style-sheet.md type must be style-sheet");
    expect(errors).toContain("style-sheet.md frontmatter field dialect has unsupported value klingon");
    expect(errors).toContain("style-sheet.md preferred[0] use and avoid must differ");
    expect(errors).toContain("style-sheet.md preferred[1] requires a non-empty avoid");
    expect(errors).toContain("style-sheet.md frontmatter field preferred must contain objects");
    expect(errors).toContain("style-sheet.md frontmatter field watch-words must be a list");
    expect(errors).toContain("style-sheet.md frontmatter field allow-words must contain only non-empty strings");
  });

  test("validate reports an unparsable style sheet", () => {
    const { root } = proseProject();
    fs.writeFileSync(path.join(root, "style-sheet.md"), "# no frontmatter\n", "utf8");
    expect(messages(validateProject(root).errors).join("\n")).toContain("style-sheet.md:");
  });
});

describe("prose analysis", () => {
  test("counts filter words and adverbs in narration only", () => {
    const analysis = analyze(`She felt the cold slowly. "I felt nothing, honestly," she said.`);

    expect(analysis.filterWords).toEqual([{ word: "felt", count: 1 }]);
    expect(analysis.adverbs).toEqual([{ word: "slowly", count: 1 }]);
    expect(analysis.narrationWords).toBeLessThan(analysis.words);
  });

  test("skips -ly words that are not adverbs, character names, and allow-words", () => {
    const analysis = analyze("The only family ran early. Emily walked quickly and quietly.", { "allow-words": ["quietly"] }, ["Emily Hart"]);
    expect(analysis.adverbs).toEqual([{ word: "quickly", count: 1 }]);
  });

  test("skips common -ly adjectives and nouns", () => {
    const analysis = analyze("The unruly, cowardly, leisurely crowd watched a grizzly, a firefly, and a worldly, fatherly man in timely, steely, heavenly light. The scholarly, motherly, ungainly priest bodily and unfriendlily slowly rose.");
    expect(analysis.adverbs.map((entry) => entry.word)).toEqual(["bodily", "slowly", "unfriendlily"]);
  });

  test("titles and initials do not cut off dialogue tags (#1103)", () => {
    const analysis = analyze('"Now?" Mr. Hale asked. "Go," Mrs. Dunn hissed. "Up," Dr. Hale said. "Run," J. Hale hissed.');
    expect(analysis.plainTags).toEqual([{ word: "asked", count: 1 }, { word: "said", count: 1 }]);
    expect(analysis.bookisms).toEqual([{ word: "hissed", count: 2 }]);
    expect(analyze('"Go," he paused. She hissed.').bookisms).toEqual([]);
  });

  test("typed ellipses allow a tag but still distinguish a beat (#1102)", () => {
    expect(analyze('"I thought..." she sighed. "No..." She sighed.').bookisms).toEqual([{ word: "sighed", count: 1 }]);
  });

  test("classifies dialogue tags after curly and straight closing quotes", () => {
    const analysis = analyze([
      "“Go,” she hissed.",
      "\"Why?\" asked Tom.",
      "\"Because,\" he snapped, \"I said so.\"",
      "Mara hissed, \"No.\""
    ].join("\n\n"));

    expect(analysis.bookisms).toEqual([{ word: "hissed", count: 1 }, { word: "snapped", count: 1 }]);
    expect(analysis.plainTags).toEqual([{ word: "asked", count: 1 }]);
  });

  test("long runs of stops or closing marks lint in linear time (#587)", () => {
    const rules = proseRules({}, []);
    expect(analyzeChapter("\"Go!**\" she hissed.", rules).bookisms).toEqual([{ word: "hissed", count: 1 }]);
    expectLinearTime((prose) => analyzeChapter(prose, rules), (n) => `${".".repeat(n)}x`);
    expectLinearTime((prose) => analyzeChapter(prose, rules), (n) => `"${"*".repeat(n)}x" she said.`);
  });

  test("counts echoes inside the window but not across it", () => {
    const near = analyze("The lantern swung. The lantern dimmed.");
    expect(near.echoes).toEqual([{ word: "lantern", count: 1 }]);

    const far = analyze(`The lantern swung. ${"word ".repeat(40)}The lantern dimmed.`);
    expect(far.echoes).toEqual([]);
  });

  test("reports sentence statistics and ignores headings and scene breaks", () => {
    const analysis = analyze("# Heading\n\nOne two three. Four five.\n\n* * *\n\n<!-- note -->Six.");
    expect(analysis.sentences.count).toBe(3);
    expect(analysis.sentences.longest).toBe(3);
    expect(analysis.words).toBe(6);
  });

  test("a scene break with no blank lines around it ends a sentence and a paragraph", () => {
    for (const mark of ["* * *", "---", "~~~", "\\* \\* \\*", "#"]) {
      for (const [before, after] of [["\n", "\n"], ["\n\n", "\n\n"], ["\r\n", "\r\n"]]) {
        const { paragraphs, sentences } = analyze(`She slept${before}${mark}${after}The bell rang.`);
        expect([mark, paragraphs, sentences.count, sentences.mean]).toEqual([mark, 2, 2, 2.5]);
      }
    }
    // The words between code fences stay prose, with no break among them, and
    // with the lines that would be a heading or a quote elsewhere.
    expect(analyze("```\nShe slept\n---\nand woke.\n```").sentences.count).toBe(1);
    expect(analyze("```\n# Station log\n> lamp out\n```").words).toBe(4);
    expect(analyze("> ```\n> # Station log\n> 03:10 lamp out\n> ```").words).toBe(analyze("```\n# Station log\n03:10 lamp out\n```").words);
    // A fence line in a deeper quote is code, not the end of the fence.
    expect(analyze("> ```\n> > ```\n> # Station\n> > log\n> ```").words).toBe(2);
    // A scene break ends the quote, so the next quote opens a paragraph.
    expect(analyze("> She slept\n> ***\nThe bell rang\n> He woke.").paragraphs).toBe(3);
  });

  test("a block quote is read as the builds print it", () => {
    const { paragraphs, sentences, words } = analyze("Mara read:\n> She slept\n> * * *\n> The bell\nrang.\n>\n>> # Signed\n>> Ada.");
    expect([paragraphs, sentences.count, words]).toEqual([4, 4, 8]);
    expectLinearTime(analyze, (n) => "> ".repeat(n / 2), { length: 100000 });
  });

  test("footnotes are not prose, and a marker does not hide the end of a sentence", () => {
    const analysis = analyze("He ran.[^1] She hid.[^two]\nMara slept.[^3]\n[^1]: The old harbour town was gone. The old harbour town was lost.\nThe old harbour town was mud, he really whispered.\n[^TWO]: Note.\n\n[^3]: \"Never,\" Mara snarled.\n\nShe woke.");
    expect(analysis.words).toBe(8);
    expect(analysis.paragraphs).toBe(2);
    expect(analysis.sentences).toMatchObject({ count: 4, mean: 2, longest: 2 });
    expect([analysis.adverbs, analysis.bookisms, repeatedPhrases([analysis])]).toEqual([[], [], []]);
    // A marker with no definition prints as written, and so does one in code.
    expect(analyze("He ran.[^9] She hid.[^1]\n\n[^1]: Note.").sentences.count).toBe(1);
    expect(analyze("Type `[^1]` here.\n\n[^1]: Note.").words).toBe(analyze("Type `[^1]` here.").words);
  });

  test("counts a sentence that ends at I. or a capital alone, but not at an initial (#586)", () => {
    const analysis = analyze("So do I. She laughed. He wanted plan B. Nobody agreed. J. R. Hale left.");
    expect(analysis.sentences.count).toBe(5);
    expect(analysis.sentences.longest).toBe(4);
  });

  test("drops ATX headings only, so a line of prose that opens with # is analysed", () => {
    const analysis = analyze("#1 on the list was Mara, she said quietly.\n\nShe ran.");
    expect(analysis.words).toBe(11);
    expect(analysis.paragraphs).toBe(2);
    expect(analysis.adverbs).toEqual([{ word: "quietly", count: 1 }]);
    const headings = analyze("# One\n###### Six\n#\n####### seven is prose\n#hashtag too\n\nText.");
    expect(headings.words).toBe(6);
    expect(headings.paragraphs).toBe(2);
  });

  test("empty prose yields zeroed statistics", () => {
    const analysis = analyze("");
    expect(analysis.sentences).toEqual({ count: 0, mean: 0, longest: 0, spread: 0 });
    expect(analysis.words).toBe(0);
  });

  test("flags style-sheet variants and dialect spellings on whole words", () => {
    const analysis = analyze("The colour was okay. Okay, the grey-haired man went towards the colourful harbor. Colours.", {
      dialect: "american",
      preferred: [{ use: "OK", avoid: "okay" }, { use: "toward", avoid: "towards" }]
    });
    const byAvoid = Object.fromEntries(analysis.variants.map((entry) => [entry.avoid, entry]));

    expect(byAvoid.okay).toEqual({ use: "OK", avoid: "okay", source: "style sheet", count: 2 });
    expect(byAvoid.towards.count).toBe(1);
    expect(byAvoid.towards.source).toBe("style sheet");
    expect(byAvoid.colour.count).toBe(1);
    expect(byAvoid.colourful.count).toBe(1);
    expect(byAvoid.colours.count).toBe(1);
    expect(byAvoid.grey.count).toBe(1);
    expect(analysis.variants.filter((entry) => entry.avoid === "towards")).toHaveLength(1);
  });

  test("allow-words and style-sheet entries override a dialect pair", () => {
    const analysis = analyze("Harbor Street ran toward the gray sea.", {
      dialect: "british",
      preferred: [{ use: "toward", avoid: "towards" }],
      "allow-words": ["harbor"]
    });
    expect(analysis.variants.map((entry) => entry.avoid)).toEqual(["gray"]);
  });

  test("matches multi-word watch words", () => {
    const analysis = analyze("A beat of silence. Then another beat  of silence. Very well.", { "watch-words": ["beat of silence", "very"] });
    expect(analysis.watch).toEqual([{ word: "beat of silence", count: 2 }, { word: "very", count: 1 }]);
  });

  test("matches watch words and avoided spellings in the story's casing", () => {
    const turkish = analyzeChapter("ILIK bir rüzgâr. İnce bir ses, ınce değil. Ilık su.", proseRules({
      "watch-words": ["ılık", "ince"],
      preferred: [{ use: "ince", avoid: "ılık" }]
    }, [], languagePack("tr")));
    expect(turkish.watch).toEqual([{ word: "ılık", count: 2 }, { word: "ince", count: 1 }]);
    expect(turkish.variants.map((entry) => entry.count)).toEqual([2]);
    // Turkish drops a dot written after I, so the text matched is shorter;
    // the capital of a name is still read from the text as written.
    const shorter = analyzeChapter("I\u0307zmir had Gray Morn at the gray sea.", proseRules({
      preferred: [{ use: "grey", avoid: "gray" }]
    }, ["Gray Morn"], languagePack("tr")));
    expect(shorter.variants.map((entry) => entry.count)).toEqual([1]);
  });

  test("matches watch words and avoided spellings inside scripts written without spaces", () => {
    // Chinese and Japanese: any run of characters is whole words.
    const japanese = analyzeChapter("彼女はとても静かだった。とてもOKだ。", proseRules({ "watch-words": ["とても", "ok"] }, [], languagePack("ja")));
    expect(japanese.watch).toEqual([{ word: "とても", count: 2 }, { word: "ok", count: 1 }]);
    const chinese = analyzeChapter("他突然笑了。他在家裡，突然安静。", proseRules({
      "watch-words": ["突然"],
      preferred: [{ use: "里", avoid: "裡" }]
    }, [], languagePack("zh")));
    expect(chinese.watch).toEqual([{ word: "突然", count: 2 }]);
    expect(chinese.variants).toEqual([{ use: "里", avoid: "裡", source: "style sheet", count: 1 }]);
    // Thai matches at the segmenter's word boundaries (ฉัน รัก แมว), so
    // แม is not found inside แมว.
    const thai = analyzeChapter("ฉันรักแมว ฉันรักแมว", proseRules({ "watch-words": ["รัก", "แม", "แมว"] }, [], languagePack("th")));
    expect(thai.watch).toEqual([{ word: "รัก", count: 2 }, { word: "แมว", count: 2 }]);
  });

  test("a joiner or combining mark inside an unspaced word hides no edge", () => {
    // A soft hyphen or zero-width joiner keeps แ­มว and รัก‍แมว one word each,
    // as story wordcount counts them, so neither มว nor แมว is in them.
    const thai = analyzeChapter("แ­มว ฉันรัก‍แมว แมว", proseRules({ "watch-words": ["มว", "แมว"] }, [], languagePack("th")));
    expect(thai.watch).toEqual([{ word: "แมว", count: 1 }]);
    // A Chinese or Japanese character is a word, joiner or not.
    const japanese = analyzeChapter("東‍京へ行く。", proseRules({ "watch-words": ["東", "京"] }, [], languagePack("ja")));
    expect(japanese.watch).toEqual([{ word: "東", count: 1 }, { word: "京", count: 1 }]);
    // か followed by a combining dakuten is が, not か.
    const kana = analyzeChapter("がか", proseRules({ "watch-words": ["か"] }, [], languagePack("ja")));
    expect(kana.watch).toEqual([{ word: "か", count: 1 }]);
  });

  test("matches unspaced watch words in long chapters quickly", () => {
    const rules = proseRules({ "watch-words": ["とても", "รัก", "แม", "静か"] }, [], languagePack("ja"));
    const chapter = (count) => "彼女はとても静かだった。ฉันรักแมว ".repeat(count);
    expect(expectLinearGrowth((prose) => analyzeChapter(prose, rules), chapter, 1600, { limit: 10000 }).watch)
      .toEqual([{ word: "とても", count: 1600 }, { word: "รัก", count: 1600 }, { word: "静か", count: 1600 }]);
  });

  test("matches other languages' watch words as the case-insensitive regex always has", () => {
    // Dotted İ is its own letter outside Turkish, as before.
    const english = analyze("ince İnce INCE", { "watch-words": ["İnce", "ince"] });
    expect(english.watch).toEqual([{ word: "İnce", count: 1 }, { word: "ince", count: 2 }]);
    // Lithuanian lower-casing adds a dot to I before an accent; matching
    // does not.
    const lithuanian = analyzeChapter("ÌR ir ìr", proseRules({ "watch-words": ["ìr"] }, [], languagePack("lt")));
    expect(lithuanian.watch).toEqual([{ word: "ìr", count: 2 }]);
  });

  test("matches watch words in long chapters quickly, with or without dotted capitals", () => {
    const russian = proseRules({ "watch-words": ["вдруг"] }, [], languagePack("ru"));
    const cyrillic = (count) => "Ирина шла к морю, и вдруг ветер стих. İ ".repeat(count);
    expect(expectLinearGrowth((prose) => analyzeChapter(prose, russian), cyrillic, 4000, { limit: 10000 }).watch).toEqual([{ word: "вдруг", count: 4000 }]);
    const turkish = proseRules({ "watch-words": ["ince", "ılık"] }, [], languagePack("tr"));
    const dotted = (count) => "Ilık rüzgâr birden durdu, I\u0307nce bir ses geldi. ".repeat(count);
    expect(expectLinearGrowth((prose) => analyzeChapter(prose, turkish), dotted, 4000, { limit: 10000 }).watch)
      .toEqual([{ word: "ince", count: 4000 }, { word: "ılık", count: 4000 }]);
  });

  test("finds repeated phrases that are not all stopwords", () => {
    const sentence = "She stood at the edge of the pier. ";
    const phrases = repeatedPhrases([analyze(sentence.repeat(2)), analyze(sentence)]);
    expect(phrases[0]).toEqual({ phrase: "at the edge of", count: 3 });
    expect(phrases.map((entry) => entry.phrase)).not.toContain("of the");
  });

  test("pairs similar character first names", () => {
    const pairs = similarNames([
      { id: "mara-quill", name: "Mara Quill" },
      { id: "maren-voss", name: "Maren Voss" },
      { id: "tom-reed", name: "Tom Reed" },
      { id: "tim-bell", name: "Tim Bell" },
      { id: "jo", name: "Jo" },
      { id: "alexandra-a", name: "Alexandra" },
      { id: "alejandro-b", name: "Zlexandro" }
    ]);
    expect(pairs.map(([a, b]) => `${a.id}/${b.id}`)).toEqual(["alejandro-b/alexandra-a", "mara-quill/maren-voss", "tim-bell/tom-reed"]);
  });
});

describe("proseReport", () => {
  test("raises findings for spellings, bookisms, rates, rhythm, and names", () => {
    const { root } = proseProject();
    writeStyleSheet(root, "dialect: british");
    createEntity(root, { kind: "character", name: "Mara Quill" });
    createEntity(root, { kind: "character", name: "Maren Voss" });
    const flat = "She felt the wind and saw the gray sea today. ".repeat(40);
    writeChapter(root, 1, `${flat}\n\n"Go," she hissed. "Now," he snapped. "Fine," she retorted.`);

    const report = proseReport(root);
    const warnings = messages(report.warnings).join("\n");

    expect(report.ok).toBe(true);
    expect(report.styleSheet).toBe(true);
    expect(warnings).toContain('chapters/chapter-01.md uses "gray" 40 times; british dialect prefers "grey"');
    expect(warnings).toContain("chapters/chapter-01.md has 3 said-bookism dialogue tags: hissed 1, retorted 1, snapped 1");
    expect(warnings).toMatch(/chapters\/chapter-01\.md has [\d.]+ filter words per 1,000 narration words \(over 10\): felt 40, saw 40/);
    expect(warnings).toContain("chapters/chapter-01.md sentence lengths are uniform");
    expect(warnings).toContain("characters mara-quill and maren-voss have similar first names (Mara Quill / Maren Voss)");
  });

  test("rate findings wait for enough narration", () => {
    const { root } = proseProject();
    writeChapter(root, 1, "She felt it. She saw it. She knew it slowly.");
    expect(messages(proseReport(root).warnings)).toEqual([]);
  });

  test("reports adverb density over the threshold", () => {
    const { root } = proseProject();
    writeChapter(root, 1, "He moved quickly across the long wide field toward the old grey barn and home. ".repeat(30));
    expect(messages(proseReport(root).warnings).join("\n")).toMatch(/-ly adverbs per 1,000 narration words \(over 12\): quickly 30/);
  });

  test("collects unreadable chapters as errors", () => {
    const { root } = proseProject();
    writeChapter(root, 1, "Fine prose.");
    const report = proseReport(root);
    fs.writeFileSync(path.join(root, "chapters", "chapter-01.md"), "no frontmatter", "utf8");
    const broken = proseReport(root);

    expect(report.ok).toBe(true);
    expect(broken.ok).toBe(false);
    expect(messages(broken.errors).join("\n")).toContain("chapters/chapter-01.md");
  });

  test("story prose prints the report and exits 0 with warnings", () => {
    const { root, cwd } = proseProject();
    fs.rmSync(path.join(root, "style-sheet.md"));
    writeChapter(root, 1, "\"Go,\" she said. The lantern swung. The lantern dimmed.");

    const result = invoke(cwd, ["prose", "--path", root]);

    expect(result.code).toBe(0);
    expect(result.out).toContain("Prose report: 1 chapter, 9 words");
    expect(result.out).toContain("No style-sheet.md: spelling and watch-word checks are off");
    expect(result.out).toContain("chapters/chapter-01.md: Chapter 1 (9 words)");
    expect(result.out).toContain("Dialogue tags: said 1; said-bookisms: none");
    expect(result.out).toContain("Echoes within 30 words: lantern 1");
    expect(result.out).toContain("Repeated 4-word phrases: none");
    expect(result.err).toContain("Prose check complete: 0 errors, 0 warnings");
  });

  test("story prose accepts a positional project path", () => {
    const { root, cwd } = proseProject();
    writeChapter(root, 1, "Positional prose.");
    const result = invoke(cwd, ["prose", root]);
    expect(result.out).toContain("Prose report: 1 chapter, 2 words");
  });

  test("story prose lists watch words, spellings, phrases, and similar names", () => {
    const { root, cwd } = proseProject();
    writeStyleSheet(root, "dialect: american\nwatch-words:\n  - suddenly");
    createEntity(root, { kind: "character", name: "Mara Quill" });
    createEntity(root, { kind: "character", name: "Maren Voss" });
    writeChapter(root, 1, "Suddenly the colour went. She stood at the edge of it. She stood at the edge of it. She stood at the edge of it.");
    writeChapter(root, 2, "Another chapter here.");

    const result = invoke(cwd, ["prose", "--path", root]);

    expect(result.out).toContain("Prose report: 2 chapters");
    expect(result.out).toContain("Watch words: suddenly 1");
    expect(result.out).toContain("Spelling: colour 1 (use color)");
    expect(result.out).toContain('"at the edge of" 3');
    expect(result.out).toContain("Similar character names: Mara Quill / Maren Voss");
  });
});

function writeChapterWith(root, number, body, extra = "") {
  const id = `chapter-${String(number).padStart(2, "0")}`;
  writeMarkdown(path.join(root, "chapters", `${id}.md`), `title: Chapter ${number}\nnumber: ${number}\nstatus: draft${extra ? `\n${extra}` : ""}`, `## Chapter Text\n\n${body}\n`);
}

function setStyleSheet(root, replace) {
  const file = path.join(root, "style-sheet.md");
  let text = fs.readFileSync(file, "utf8");
  for (const [from, to] of replace) {
    text = text.replace(from, to);
  }
  fs.writeFileSync(file, text, "utf8");
}

const rules = (style = {}, names = []) => proseRules(style, names);

describe("prose (#81, #126, #210, #211, #212, #213, #216)", () => {
  test("#81 honorifics are skipped when comparing first names", () => {
    expect(similarNames([{ id: "a", name: "Captain Mara Dole" }, { id: "b", name: "Captain Theo Quill" }, { id: "c", name: "Lord Ash" }, { id: "d", name: "Lord Wren" }])).toEqual([]);
  });

  test("#126 a preferred entry whose use equals avoid is skipped", () => {
    const analysis = analyzeChapter("The sky was grey.", rules({ preferred: [{ use: "grey", avoid: "Grey" }] }));
    expect(analysis.variants).toEqual([]);
  });

  test("#210 titles, initials, and stammers do not end sentences", () => {
    expect(analyzeChapter("Mr. Smith arrived. Dr. Jones left. Mrs. Brown stayed.", rules()).sentences.count).toBe(3);
    expect(splitSentences("J. R. Hale wrote to St. Mary at 9 a.m. Monday. The U.S. Navy answered.")).toHaveLength(2);
    expect(splitSentences("I… I don’t know what to say. She waited at 3 p.m. Then she left.")).toHaveLength(3);
  });

  test("#211 aliases, place names, and possessive names are not adverbs, echoes, or dialect spellings", () => {
    const { root } = proseProject();
    createEntity(root, { kind: "character", name: "Katherine Moss" });
    const katherine = path.join(root, "characters", "katherine-moss.md");
    fs.writeFileSync(katherine, fs.readFileSync(katherine, "utf8").replace("aliases: []", "aliases:\n  - Kelly"), "utf8");
    createEntity(root, { kind: "character", name: "Maren" });
    createEntity(root, { kind: "location", name: "Sicily" });
    createEntity(root, { kind: "character", name: "Dorian Gray" });
    createEntity(root, { kind: "location", name: "Center Point" });
    setStyleSheet(root, [[/^dialect: .*$/m, "dialect: british"]]);
    writeChapterWith(root, 1, `${Array(25).fill("Kelly went back to Sicily and waited. Maren’s hand shook.").join(" ")}\n\nDorian Gray smiled. Gray walked from Center Point to the harbour. The gray sky.`);
    const report = proseReport(root);
    const analysis = report.chapters[0].analysis;
    expect(analysis.adverbs).toEqual([]);
    expect(analysis.echoes.map((entry) => entry.word)).not.toContain("kelly");
    expect(analysis.echoes.map((entry) => entry.word)).not.toContain("maren's");
    expect(analysis.echoes.map((entry) => entry.word)).not.toContain("sicily");
    expect(analysis.variants).toEqual([{ use: "grey", avoid: "gray", source: "british dialect", count: 1 }]);
  });

  test("#212 straight-apostrophe style entries match curly text", () => {
    const style = { preferred: [{ use: "OK", avoid: "o'clock" }], "watch-words": ["don't"], "allow-words": ["couldn't"] };
    const analysis = analyzeChapter("I don’t know. I don't. At ten o’clock she left.", rules(style));
    expect(analysis.watch).toEqual([{ word: "don't", count: 2 }]);
    expect(analysis.variants.map((entry) => entry.count)).toEqual([1]);
    const echoes = analyzeChapter(Array(25).fill("She couldn’t move. He wouldn’t stay.").join(" "), rules()).echoes;
    expect(echoes).toEqual([]);
    const mixed = analyzeChapter("I don't know what. I don’t know what.", rules());
    expect(mixed.phraseSentences[0]).toEqual(mixed.phraseSentences[1]);
  });

  test("#213 action beats are not dialogue tags", () => {
    const beats = analyzeChapter("\"We leave at dawn.\" She smiled.\n\n\"Fine.\" He sighed and sat down.\n\n\"No!\" Mara laughed.\n\n\"Go.\" He said nothing more.", rules());
    expect(beats.bookisms).toEqual([]);
    expect(beats.plainTags).toEqual([]);
    const tags = analyzeChapter("\"Yes,\" she smiled.\n\n\"Now?\" Mara asked.\n\n\"No!\" she laughed.", rules());
    expect(tags.bookisms).toEqual([{ word: "laughed", count: 1 }, { word: "smiled", count: 1 }]);
    expect(tags.plainTags).toEqual([{ word: "asked", count: 1 }]);
  });

  test("#216 a warning's figure sits on the warned side of its threshold", () => {
    const findings = chapterFindings("ch", {
      variants: [], narrationWords: 0, filterWords: [], adverbs: [], bookisms: [],
      sentences: { count: 20, mean: 5, longest: 12, spread: 4.975 }
    });
    expect(messages(findings)[0]).toContain("spread 4.97 words");
    const rate = chapterFindings("ch", {
      variants: [], narrationWords: 1000, filterWords: [{ word: "felt", count: 10.04 }], adverbs: [], bookisms: [],
      sentences: { count: 0, mean: 0, longest: 0, spread: 0 }
    });
    expect(messages(rate)[0]).toContain("has 10.04 filter words");
  });
});

describe("prose findings", () => {
  test("a spread too close to the threshold to round below it prints in full", () => {
    const findings = chapterFindings("Chapter 1", {
      variants: [],
      narrationWords: 0,
      filterWords: [],
      adverbs: [],
      bookisms: [],
      sentences: { count: 50, spread: 4.9999999 }
    });
    expect(messages(findings)).toEqual(["Chapter 1 sentence lengths are uniform (spread 4.9999999 words over 50 sentences); vary the rhythm"]);
  });
});

describe("prose lint", () => {
  test("British single-quoted dialogue is dialogue, and its tags count", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "‘I really felt it,’ Bob said. ‘I saw it. Honestly.’");
    const analysis = proseReport(root).chapters[0].analysis;
    expect(analysis.filterWords).toEqual([]);
    expect(analysis.adverbs).toEqual([]);
    expect(analysis.plainTags).toEqual([{ word: "said", count: 1 }]);
  });

  test("prose right after a heading line still counts", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "### Part One\nThe tide came in over the harbour wall at dusk.");
    expect(proseReport(root).chapters[0].analysis.words).toBe(10);
  });
});

describe("sweep fixes", () => {
  test("prose and voices stay linear on long unclosed quotes", () => {
    // Each run checks a fresh chapter with `units` unclosed curly quotes.
    // The straight quotes and tags are fewer, as they cost more for each one
    // and would hide how the curly run grows.
    const timeRun = (units) => {
      const root = chapterProject();
      appendProse(root, "chapters/chapter-01.md", `${"“".repeat(units)} ${"\"".repeat(units / 2)} ${"\"a,\" said Bob. ".repeat(units / 30)}`);
      const stop = startTimer();
      proseReport(root);
      invoke(path.dirname(root), ["voices", root]);
      return stop();
    };
    expectLinearGrowthFresh(timeRun, 30000, { limit: 5000 });
  });

  test("prose treats unclosed straight and single quotes as speech to the end", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "He walked. \"I really felt it\n\nShe ran. ‘I truly saw it");
    const analysis = proseReport(root).chapters[0].analysis;
    expect(analysis.filterWords).toEqual([]);
    expect(analysis.adverbs).toEqual([]);
  });

  test("prose keeps words apart across a comment", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "It was really<!--x-->quiet.");
    expect(proseReport(root).chapters[0].analysis.adverbs).toEqual([{ word: "really", count: 1 }]);
  });

  test("prose and wordcount agree when a chapter has code fences", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "Words before.\n\n```\ncode words here\n```\n\nWords after.");
    expect(proseReport(root).chapters[0].analysis.words).toBe(computeWordCounts(root).total);
  });

  test("repeated phrases are found at any word offset", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "x the grey tide rose. y z the grey tide rose. w the grey tide rose.");
    expect(proseReport(root).phrases).toContainEqual({ phrase: "the grey tide rose", count: 3 });
  });
});

describe("#708 long chapters", () => {
  test.skipIf(!NODE_ON_PATH)("a chapter with 40,000 sentences reports its longest sentence without overflowing the stack", () => {
    // Bun's stack takes far more spread arguments than Node's, so this runs
    // the analysis under Node, where Math.max over 200,000 values threw. A
    // fifth of Node's usual stack overflows on a fifth as many.
    const prose = pathToFileURL(path.join(import.meta.dirname, "..", "src", "prose.js")).href;
    const script = `import(${JSON.stringify(prose)}).then(({ analyzeChapter, proseRules }) => {
      const analysis = analyzeChapter("Go. ".repeat(40000), proseRules({}, []));
      console.log(JSON.stringify(analysis.sentences));
    })`;
    const result = spawnSync("node", ["--stack-size=200", "-e", script], { encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({ count: 40000, mean: 1, longest: 1, spread: 0 });
  });
});

test("#1113 cut characters do not trigger similar-name warnings", () => {
  const root = chapterProject();
  createEntity(root, { kind: "character", name: "Seren Vale" });
  createEntity(root, { kind: "character", name: "Sera Voss", status: "cut" });
  const report = proseReport(root);
  expect(report.similarNames).toEqual([]);
  expect(report.warnings.some(({ code }) => code === "prose-similar-names")).toBe(false);
});

test("#1114 adjacent reference definitions and their labels are not prose", () => {
  const root = chapterProject();
  writeChapter(root, 1, "See [the mill][a].\n\n[a]: https://a.example/mill\n[b]: https://b.example/inn\n\nThen [the inn][b].");
  expect(computeWordCounts(root).total).toBe(6);
  const analysis = proseReport(root).chapters[0].analysis;
  expect(analysis.words).toBe(6);
  expect(analysis.sentences.count).toBe(2);
  expect(analyze("[Mira]: Hello?").words).toBe(2);
});

test("#1111 formatted numbers are not echoes or baseline content words", () => {
  const line = "10,000 3.14159 10:30 １２３４ B1234";
  expect(analyze(line + " " + line).echoes).toEqual([{ word: "b1234", count: 1 }]);
  expect(contentWords(line, proseRules({}, []))).toEqual(["b1234"]);
});

test("#1161 Japanese filter words match several characters in narration", () => {
  const { cwd } = proseProject();
  const { root } = createStoryProject({ cwd, title: "Mist", language: "ja" });
  writeStyleSheet(root, "add-words:\n  - filter-words: 見えた, 感じた");
  writeChapter(root, 1, "窓の外に光が見えた。遠くに山が見えた。彼女は寒さを感じた。");
  expect(proseReport(root).chapters[0].analysis.filterWords).toEqual([{ word: "見えた", count: 2 }, { word: "感じた", count: 1 }]);
});

test("#1161 Chinese filter words exclude speech and allowed words", () => {
  const { cwd } = proseProject();
  const { root } = createStoryProject({ cwd, title: "Light", language: "zh" });
  writeStyleSheet(root, "replace-words:\n  - filter-words: 看见, 感觉, 光\nallow-words:\n  - 感觉");
  writeChapter(root, 1, '我看见光，感觉很冷。"看见光。"');
  expect(proseReport(root).chapters[0].analysis.filterWords).toEqual([{ word: "光", count: 1 }, { word: "看见", count: 1 }]);
});

test("#1161 Japanese filter words prefer the longest match and skip overlapping suffixes", () => {
  const { cwd } = proseProject();
  const { root } = createStoryProject({ cwd, title: "Mountain", language: "ja" });
  writeStyleSheet(root, "add-words:\n  - filter-words: 見え, えた, 見えた, た");
  writeChapter(root, 1, "山が見えた。見えた。見え。");
  expect(proseReport(root).chapters[0].analysis.filterWords).toEqual([{ word: "見えた", count: 2 }, { word: "見え", count: 1 }]);
});

test("#1161 Chinese single characters only count outside longer filter words", () => {
  const { cwd } = proseProject();
  const { root } = createStoryProject({ cwd, title: "Sight", language: "zh" });
  writeStyleSheet(root, "replace-words:\n  - filter-words: 看, 看见, 见, 见光, 感觉\nallow-words:\n  - 感觉");
  writeChapter(root, 1, "看见光，看看见。感觉。");
  expect(proseReport(root).chapters[0].analysis.filterWords).toEqual([{ word: "看见", count: 2 }, { word: "看", count: 1 }]);
});

test("#1161 Thai filter words choose the longest complete word", () => {
  const { cwd } = proseProject();
  const { root } = createStoryProject({ cwd, title: "Winter", language: "th" });
  writeStyleSheet(root, "replace-words:\n  - filter-words: รู้สึก, รู้สึกว่า");
  writeChapter(root, 1, "เขารู้สึกว่างเปล่า");
  expect(proseReport(root).chapters[0].analysis.filterWords).toEqual([{ word: "รู้สึก", count: 1 }]);
});

test("#1161 large overlapping filter lists resume immediately after each match", () => {
  const pack = languagePack("zh");
  const filterWords = Array.from({ length: 800 }, (_, i) => "看" + String.fromCharCode(0x5000 + i));
  filterWords.push("看", "看见", "见见");
  const rules = proseRules({}, [], { ...pack, checks: { ...pack.checks, filterWords } });
  const report = analyzeChapter("看见见见。".repeat(1000), rules);
  expect(report.filterWords).toHaveLength(2);
  expect(report.filterWords).toContainEqual({ word: "看见", count: 1000 });
  expect(report.filterWords).toContainEqual({ word: "见见", count: 1000 });
});
