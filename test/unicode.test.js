import { describe, expect, test } from "bun:test";
import path from "node:path";
import { languagePack } from "../src/languages/index.js";
import { withStyleLists } from "../src/languages/style.js";
import { splitSentences } from "../src/sentences.js";
import { quoteMatches } from "../src/voices.js";
import { checkNames, nameWords } from "../src/names.js";
import { analyzeChapter, proseRules } from "../src/prose.js";
import { checkProjectContinuity, createStoryProject, mentionsReport, voicesReport } from "../src/story.js";
import { beatText } from "../src/scan.js";
import { composedText, displayWidth, graphemeCount, nfc, oneLine } from "../src/unicode.js";
import { wordMatcher } from "../src/words.js";
import { expectLinearTime, makeTempDir, messages, writeMarkdown } from "./helpers.js";

// The same letters in two Unicode forms: NFC writes é and が as one code
// point, NFD as a base letter and a combining mark.
const RENEE = "Ren\u00e9e";
const RENEE_NFD = "Rene\u0301e";
const KAGAMI = "か\u304cみ";
const KAGAMI_NFD = "かか\u3099み";

function project(language = "en") {
  const cwd = makeTempDir();
  const { root } = createStoryProject({ cwd, title: "Forms", dir: "forms", force: false, language });
  return root;
}

function character(root, id, name, extra = "") {
  writeMarkdown(path.join(root, "characters", `${id}.md`), `name: ${name}\nrole: supporting\nstatus: alive\n${extra}`, `# ${id}\n`);
}

function chapter(root, number, frontmatter, text) {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: Chapter ${number}\nnumber: ${number}\nstatus: draft\n${frontmatter}`, `## Chapter Text\n\n${text}\n`);
}

describe("composedText", () => {
  test("text already in NFC is returned as it is", () => {
    const same = composedText("Ren\u00e9e");
    expect(same.text).toBe("Ren\u00e9e");
    expect(same.original(0, 5)).toEqual([0, 5]);
  });

  test("composes NFD text and maps spans back to the text as written", () => {
    const text = `Cafe\u0301 ${RENEE_NFD} ${KAGAMI_NFD}`;
    const composed = composedText(text);
    expect(composed.text).toBe(nfc(text));
    expect(composed.text).toBe(`Caf\u00e9 ${RENEE} ${KAGAMI}`);
    // "Renée" in the composed text, then in the text as written.
    const start = composed.text.indexOf(RENEE);
    expect(composed.original(start, start + RENEE.length)).toEqual([text.indexOf(RENEE_NFD), text.indexOf(RENEE_NFD) + RENEE_NFD.length]);
    const kana = composed.text.indexOf(KAGAMI);
    expect(composed.original(kana, kana + KAGAMI.length)).toEqual([text.indexOf(KAGAMI_NFD), text.length]);
    // A span ending inside a composed letter takes in the whole letter.
    expect(composed.original(0, 4)).toEqual([0, 5]);
    expect(composed.original(3, 4)).toEqual([3, 5]);
  });

  test("Hangul jamo and compatibility ideographs map back whole", () => {
    const text = "\u1100\u1161\u11a8 \u{2f800}!";
    const composed = composedText(text);
    expect(composed.text).toBe("\uac01 \u4e3d!");
    expect(composed.original(0, 1)).toEqual([0, 3]);
    expect(composed.original(2, 3)).toEqual([4, 6]);
    expect(composed.original(3, 4)).toEqual([6, 7]);
  });

  test("a run whose code points change length both ways maps code point by code point", () => {
    // U+FA6C composes to U+242EE (one unit to two) and U+2F800 to U+4E3D
    // (two units to one), so the run keeps its length overall.
    const text = "\ufa6c Ana \u{2f800}";
    const composed = composedText(text);
    expect(composed.text).toBe("\u{242ee} Ana \u4e3d");
    expect(composed.text.length).toBe(text.length);
    expect(composed.original(3, 6)).toEqual([2, 5]);
    expect(wordMatcher(text)(/Ana/gu)).toEqual([[2, 5]]);
  });

  test("wordMatcher finds an NFC pattern in NFD text, at offsets in the text as written", () => {
    const text = `Ask ${RENEE_NFD}.`;
    expect(wordMatcher(text)(new RegExp(RENEE, "gu"))).toEqual([[4, 4 + RENEE_NFD.length]]);
    // か alone is not the か of が.
    expect(wordMatcher(KAGAMI_NFD)(/か(?!\p{M})/gu)).toEqual([[0, 1]]);
  });
});

describe("names and prose in different Unicode forms", () => {
  test("story mentions finds an NFC name in NFD prose, with the column and excerpt as written", () => {
    const root = project();
    character(root, "renee", RENEE);
    chapter(root, 1, "characters:\n  - renee", `Cafe\u0301 talk: ${RENEE_NFD} waited.`);
    const report = mentionsReport(root, { kind: "character", id: "renee" });
    expect(report.matches.map(({ line, column, text, excerpt }) => [line, column, text, excerpt])).toEqual([[10, 13, RENEE_NFD, `Cafe\u0301 talk: ${RENEE_NFD} waited.`]]);
  });

  test("story mentions gives the column and excerpt of a name between compatibility ideographs", () => {
    const root = project();
    character(root, "ana", "Ana");
    chapter(root, 1, "characters:\n  - ana", "\ufa6c Ana \u{2f800} waited.");
    const report = mentionsReport(root, { kind: "character", id: "ana" });
    expect(report.matches.map(({ column, text, excerpt }) => [column, text, excerpt])).toEqual([[3, "Ana", "\ufa6c Ana \u{2f800} waited."]]);
  });

  test("an NFD name in frontmatter finds NFC prose, and continuity sees it", () => {
    const root = project();
    character(root, "renee", RENEE_NFD);
    chapter(root, 1, "", `Caf\u00e9 talk: ${RENEE} waited.`);
    const report = mentionsReport(root, { kind: "character", id: "renee" });
    expect(report.matches.map(({ column, text }) => [column, text])).toEqual([[12, RENEE]]);
    expect(messages(checkProjectContinuity(root).warnings).filter((message) => message.includes("names character renee"))).toHaveLength(1);
  });

  test("Japanese voiced kana match in either form, and a shorter name does not match inside one", () => {
    const root = project("ja");
    character(root, "kagami", KAGAMI);
    character(root, "nfd-kagami", KAGAMI_NFD.replace("み", "こ"));
    character(root, "kaka", "かか");
    chapter(root, 1, "characters:\n  - kagami\n  - nfd-kagami", `ある日、${KAGAMI_NFD}\u304c来た。${"か\u304cこ"}もいた。`);
    const nfdProse = mentionsReport(root, { kind: "character", id: "kagami" });
    expect(nfdProse.matches.map(({ column, text }) => [column, text])).toEqual([[5, KAGAMI_NFD]]);
    const nfdName = mentionsReport(root, { kind: "character", id: "nfd-kagami" });
    expect(nfdName.matches.map(({ column, text }) => [column, text])).toEqual([[13, "か\u304cこ"]]);
    expect(mentionsReport(root, { kind: "character", id: "kaka" }).matches).toEqual([]);
  });

  test("story names compares a candidate in one form with names in the other", () => {
    expect(nameWords(KAGAMI_NFD)).toEqual([KAGAMI]);
    expect(nameWords(`${RENEE_NFD} Hale`)).toEqual([RENEE, "Hale"]);
    const names = [{ kind: "character", id: "kagami", name: KAGAMI, full: KAGAMI, role: "supporting", given: true, file: "characters/kagami.md" }];
    expect(checkNames([KAGAMI_NFD], names, languagePack("ja")).results[0].status).toBe("taken");
  });

  test("watch words and avoided spellings match across forms, and names are still names", () => {
    const style = { "watch-words": [`cafe\u0301`, KAGAMI], preferred: [{ use: "naive", avoid: "na\u00efve" }] };
    const analysis = analyzeChapter(`The caf\u00e9 was nai\u0308ve. ${KAGAMI_NFD}。`, proseRules(style, []));
    expect(analysis.watch).toEqual([{ word: "cafe\u0301", count: 1 }, { word: KAGAMI, count: 1 }]);
    expect(analysis.variants.map((entry) => entry.count)).toEqual([1]);
    // A capitalised avoided spelling that is part of a name in the other
    // form is not counted.
    const named = analyzeChapter(`Na\u00efve Hale met the nai\u0308ve one.`, proseRules({ preferred: [{ use: "naive", avoid: "na\u00efve" }] }, ["Nai\u0308ve Hale"]));
    expect(named.variants.map((entry) => entry.count)).toEqual([1]);
  });

  test.each(["NFC", "NFD"])("%s style lists, initials and dialogue tags match without changing excerpts", (form) => {
    const italian = withStyleLists(languagePack("it"), { "add-words": [{ "filter-words": "sentì".normalize(form) }] });
    expect(analyzeChapter("Marco sentì il vento. Lei sentì freddo.", proseRules({}, [], italian)).filterWords).toEqual([{ word: "sentì", count: 2 }]);

    const pack = languagePack("fr");
    const first = "Il vit É. Zola.".normalize(form);
    expect(splitSentences(first + " Puis rien.", { pack })).toEqual([first, "Puis rien."]);
    const speech = "— Écoute, répondit Émile. On part.".normalize(form);
    expect(quoteMatches(speech, pack)).toEqual([{ start: 0, end: speech.indexOf(",") + 1, text: "Écoute".normalize(form) }]);
    const root = project("fr");
    character(root, "emile", "Émile");
    chapter(root, 1, "", speech);
    expect(voicesReport(root).profiles.map(({ id, lines }) => [id, lines])).toEqual([["emile", 1]]);
  });

  test("voices attribute an NFD name and find voice phrases in either form", () => {
    const root = project();
    character(root, "renee", RENEE, `voice-avoid:\n  - cafe\u0301`);
    chapter(root, 1, "", [`"I want a caf\u00e9," ${RENEE_NFD} said.`, `"Again," ${RENEE_NFD} said.`].join("\n\n"));
    const report = voicesReport(root);
    expect(report.profiles.map((entry) => [entry.id, entry.lines])).toEqual([["renee", 2]]);
    expect(messages(report.warnings)).toContain(`renee says "cafe\u0301", which is in their voice-avoid list (chapter-01)`);
  });
});

describe("one-line text, grapheme counts, and display widths", () => {
  test("oneLine folds a run of whitespace that holds a line break, and keeps other runs", () => {
    expect(oneLine("  Break into \n    Two  \r\n")).toBe("Break into Two");
    expect(oneLine("All  Is \t Lost")).toBe("All  Is \t Lost");
    expect(oneLine("a\u2028b\u0085c\vd")).toBe("a b c d");
    expect(beatText("Mid\u001bpoint\tnow\u009b")).toBe("Mid\ufffdpoint now\ufffd");
  });

  // A pattern such as /\s*[\r\n]\s*/ backtracks over every space of a long run
  // with no line break.
  test("a long run of spaces costs time in proportion to its length", () => {
    for (const fold of [oneLine, beatText]) {
      expectLinearTime(fold, (length) => `a${" ".repeat(length)}b`);
    }
  });

  test("graphemeCount counts what a reader sees, after NFC", () => {
    expect(graphemeCount("Midpoint")).toBe(8);
    expect(graphemeCount("e\u0301".repeat(3))).toBe(3);
    expect(graphemeCount("कि".repeat(4))).toBe(4);
    expect(graphemeCount("กิ".repeat(4))).toBe(4);
    expect(graphemeCount("🔥👩‍👩‍👧🇬🇧")).toBe(3);
  });

  test("displayWidth gives wide characters two columns and marks none", () => {
    expect(displayWidth("Arc")).toBe(3);
    expect(displayWidth("中点")).toBe(4);
    expect(displayWidth("カタカナ한국어")).toBe(14);
    expect(displayWidth("Ａ\u3000B")).toBe(5);
    expect(displayWidth("Cafe\u0301")).toBe(4);
    expect(displayWidth("\u0301")).toBe(0);
    expect(displayWidth("🔥 👩‍👩‍👧 🇬🇧 ❤️ 1️⃣")).toBe(14);
  });
});
