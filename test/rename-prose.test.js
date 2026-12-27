import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { proseRenames } from "../src/mentions.js";
import { createStoryProject, scanProject } from "../src/story.js";
import { makeTempDir, memoryIo, reusableFixture, writeMarkdown } from "./helpers.js";

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function chapter(root, number, text, { status = "draft", outline = "" } = {}) {
  const id = `chapter-${String(number).padStart(2, "0")}`;
  const body = `# Chapter ${number}\n\n${outline === "" ? "" : `## Outline\n\n${outline}\n\n`}## Chapter Text\n\n${text}\n`;
  writeMarkdown(path.join(root, "chapters", `${id}.md`), `title: Chapter ${number}\nnumber: ${number}\nstatus: ${status}`, body);
  return path.join(root, "chapters", `${id}.md`);
}

function character(root, id, frontmatter) {
  writeMarkdown(path.join(root, "characters", `${id}.md`), `${frontmatter}\nrole: supporting\nstatus: alive`, "\n# Character\n");
}

function location(root, id, frontmatter) {
  writeMarkdown(path.join(root, "worldbuilding", "locations", `${id}.md`), `${frontmatter}\ntype: valley`, "\n# Location\n");
}

const copyEmpty = reusableFixture("story-rename-", (cwd) => path.basename(createStoryProject({ cwd, title: "Prose Rename" }).root));
function emptyProject() {
  const { copy, value } = copyEmpty();
  return path.join(copy, value);
}

function project() {
  const root = emptyProject();
  edranAndVale(root);
  return root;
}

function edranAndVale(root) {
  character(root, "edran-vale", "name: Captain Edran Vale\naliases:\n  - The Grey Man");
  location(root, "vale", "name: Vale");
}

function prose(file) {
  return fs.readFileSync(file, "utf8").split("## Chapter Text\n\n")[1];
}

// What story rename --prose would do to a chapter of `text` in a project
// that holds only what `entities` writes: the plan the command writes and
// prints, with `next` the new text of the chapter.
function planned(entities, text, kind, id, name, options) {
  const root = makeTempDir("story-prose-");
  fs.writeFileSync(path.join(root, "story.md"), "---\ntitle: Prose Rename\nschema-version: 2\n---\n");
  entities(root);
  const file = chapter(root, 1, text, options);
  const before = fs.readFileSync(file, "utf8");
  const plan = proseRenames(scanProject(root), kind, id, name);
  // Only the chapter's file, from the text it holds.
  expect([...plan.files?.values() ?? []].map(({ original }) => original)).toEqual(plan.edits?.length > 0 ? [before] : []);
  const [renamed] = plan.files?.values() ?? [];
  return { ...plan, next: (renamed?.next ?? before).split("## Chapter Text\n\n")[1] };
}

const EDRAN = ["character", "edran-vale"];

describe("story rename --prose", () => {
  test("renames the full name, the name without titles, the given name, possessives, and a name wrapped across lines", () => {
    const root = project();
    const file = chapter(root, 1, [
      "Captain Edran Vale rode in. Edran's horse was lame, and Vale-born men",
      "stared. Later Edran",
      "Vale slept by the Grey Man's fire in the Vale.",
      "",
      "<!-- Edran is a note -->",
      "",
      "```",
      "Edran in a fence",
      "```"
    ].join("\n"), { outline: "1. Edran arrives" });
    const { code, out } = invoke(root, ["rename", "character", "edran-vale", "Captain Mara Holt", "--prose"]);
    expect(code).toBe(0);
    expect(prose(file)).toBe([
      "Captain Mara Holt rode in. Mara's horse was lame, and Vale-born men",
      "stared. Later Mara",
      "Holt slept by the Grey Man's fire in the Vale.",
      "",
      "<!-- Edran is a note -->",
      "",
      "```",
      "Edran in a fence",
      "```",
      ""
    ].join("\n"));
    expect(fs.readFileSync(file, "utf8")).toContain("1. Edran arrives");
    expect(out).toContain("chapters/chapter-01.md:14:1: Captain Edran Vale → Captain Mara Holt\n");
    expect(out).toContain("chapters/chapter-01.md:14:29: Edran → Mara\n");
    expect(out).toContain("chapters/chapter-01.md:15:15: Edran Vale → Mara Holt (wraps to line 16)\n");
    expect(out).toContain("Renamed 3 names in 1 chapter; left 1 alias as written\n");
  });

  test("a name wrapped after spaces, or between compatibility ideographs that change length, keeps what is around it (#731)", () => {
    const wrapped = planned(edranAndVale, "Later Edran  \nVale slept.", ...EDRAN, "Mara Holt");
    expect(wrapped.next).toBe("Later Mara  \nHolt slept.\n");
    expect(wrapped.edits).toEqual([{ file: "chapters/chapter-01.md", line: 10, endLine: 11, column: 7, from: "Edran  \nVale", to: "Mara  \nHolt" }]);

    const ideographs = planned(edranAndVale, "\ufa6c Edran \u{2f800} waited.", ...EDRAN, "Mara Holt");
    expect(ideographs.edits).toMatchObject([{ line: 10, column: 3, from: "Edran", to: "Mara" }]);
    expect(ideographs.next).toBe("\ufa6c Mara \u{2f800} waited.\n");
  });

  test("a name wrapped across a CRLF line break keeps its CRLF line break, and --id keeps the id (#731)", () => {
    const root = project();
    const file = chapter(root, 1, "Later Edran\nVale slept.\n");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/\n/g, "\r\n"));
    const { code, out } = invoke(root, ["rename", ...EDRAN, "Mara Holt", "--id", "edran-vale", "--prose"]);
    expect(code).toBe(0);
    expect(out).toContain("Renamed character edran-vale to edran-vale");
    expect(fs.readFileSync(file, "utf8")).toContain("Later Mara\r\nHolt slept.\r\n");
    expect(out).toContain("chapters/chapter-01.md:10:7: Edran Vale → Mara Holt (wraps to line 11)\n");
  });

  test("without --prose the text is left alone, and outline chapters are never changed", () => {
    const root = project();
    character(root, "ann-lee", "name: Ann Lee");
    const drafted = chapter(root, 1, "Edran waited.");
    const outline = chapter(root, 2, "Ann waited.", { status: "outline" });
    // Another entity has the given name, which only --prose refuses.
    expect(invoke(root, ["rename", ...EDRAN, "Ann Marsh"]).code).toBe(0);
    expect(prose(drafted)).toBe("Edran waited.\n");
    expect(invoke(root, ["rename", "character", "ann-lee", "Ilse Marrow", "--prose"]).out).toContain("No names to rename in chapter prose\n");
    expect(prose(outline)).toBe("Ann waited.\n");
  });

  test("renames CJK names and names written in decomposed Unicode", () => {
    const names = (root) => {
      character(root, "li-ming", "name: 李明");
      character(root, "jose", "name: Jos\u00e9");
    };
    const text = "李明说，李明的猫睡了。Jose\u0301's hat fell.";
    expect(planned(names, text, "character", "li-ming", "王芳").next).toBe("王芳说，王芳的猫睡了。Jose\u0301's hat fell.\n");
    expect(planned(names, text, "character", "jose", "Iñigo").next).toBe("李明说，李明的猫睡了。Iñigo's hat fell.\n");
  });

  test("keeps the case of a first letter that differs from the name, and renames a location without its article", () => {
    const hollow = (root) => location(root, "the-hollow", "name: The Hollow");
    expect(planned(hollow, "The Hollow was cold; they left the Hollow. Hollow winds blew.", "location", "the-hollow", "The Deep").next).toBe("The Deep was cold; they left the Deep. Deep winds blew.\n");
  });

  test("refuses a new name or given name another entity has, changing nothing, and chapters and scenes", () => {
    const root = project();
    character(root, "ann-lee", "name: Ann Lee");
    const file = chapter(root, 1, "Edran nodded.");
    const before = fs.readFileSync(file, "utf8");
    const whole = invoke(root, ["rename", ...EDRAN, "Vale", "--prose"]);
    expect(whole.code).toBe(4);
    expect(whole.err).toContain("\"Vale\" is already a name of location vale, so --prose would give two entities one name in the text");
    const titled = invoke(root, ["rename", "chapter", "chapter-01", "Slack Water", "--prose"]);
    expect(titled.code).toBe(2);
    expect(titled.err).toContain("--prose does not apply to a chapter");
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(fs.existsSync(path.join(root, "characters", "edran-vale.md"))).toBe(true);
    expect(proseRenames(scanProject(root), ...EDRAN, "Ann Marsh")).toEqual({ clash: { name: "Ann", kind: "character", id: "ann-lee" } });
  });

  test("refuses a name the prose would share with a cut character or with another name's title-less form", () => {
    const names = (root) => {
      edranAndVale(root);
      writeMarkdown(path.join(root, "characters", "old-tom.md"), "name: Tom Reed\nrole: minor\nstatus: cut\naliases:\n  - Tommo", "\n# Tom\n");
      location(root, "the-deep", "name: The Deep");
      location(root, "the-hollow", "name: The Hollow");
    };
    expect(planned(names, "Edran nodded.", ...EDRAN, "Tommo").clash).toEqual({ name: "Tommo", kind: "character", id: "old-tom" });
    // "Old" is a title word, so the prose would also call it "Deep".
    expect(planned(names, "Edran nodded.", "location", "the-hollow", "Old Deep").clash).toEqual({ name: "Deep", kind: "location", id: "the-deep" });
  });

  test("allows a name whose unchanged given name, or first word, another entity shares", () => {
    const names = (root) => {
      edranAndVale(root);
      character(root, "ann-lee", "name: Ann Lee");
      character(root, "ann-moss", "name: Ann Moss");
      character(root, "mara-holt", "name: Mara Holt");
    };
    const text = "Ann Lee waved from Vale.";
    expect(planned(names, text, "character", "ann-lee", "Ann Leigh").next).toBe("Ann Leigh waved from Vale.\n");
    expect(planned(names, text, "location", "vale", "Mara Point").next).toBe("Ann Lee waved from Mara Point.\n");
  });

  test("never doubles a title the prose adds, and does not lower-case a new name that drops an article", () => {
    const names = (root) => {
      character(root, "edran-vale", "name: Edran Vale");
      location(root, "hollow", "name: Hollow");
      location(root, "the-marsh", "name: The Marsh");
    };
    const text = "Captain Edran Vale crossed the Hollow and the Marsh.";
    expect(planned(names, text, ...EDRAN, "Captain Mara Holt").next).toBe("Captain Mara Holt crossed the Hollow and the Marsh.\n");
    expect(planned(names, text, "location", "hollow", "The Deep").next).toBe("Captain Edran Vale crossed the Deep and the Marsh.\n");
    expect(planned(names, text, "location", "the-marsh", "Fenwick").next).toBe("Captain Edran Vale crossed the Hollow and Fenwick.\n");
  });

  test("leaves a name two entities share as written, with a warning", () => {
    const root = project();
    character(root, "ann-lee", "name: Ann Lee");
    character(root, "ann-moss", "name: Ann Moss");
    const file = chapter(root, 1, "Ann Lee waved. Ann waved back.");
    const { code, out, err } = invoke(root, ["rename", "character", "ann-lee", "Bea Lee", "--prose"]);
    expect(code).toBe(0);
    expect(prose(file)).toBe("Bea Lee waved. Ann waved back.\n");
    expect(out).toContain("Renamed 1 name in 1 chapter\n");
    expect(err).toContain("--prose left 1 name that character ann-lee shares with another entity as written: chapters/chapter-01.md:10:16. Check them [prose-name-shared]");
  });

  test("leaves link and image targets, HTML tags, URLs, and reference definitions as written, and lists a reference's text", () => {
    const names = (root) => character(root, "ines-holt", "name: Ines Holt");
    const plan = planned(names, [
      "![Ines](img/Ines.png) waved. [Ines](https://en.wikipedia.org/wiki/Ines_Holt) wrote from <https://example.com/Ines>, Ines@example.com.",
      "<img src=\"img/Ines.png\" alt=\"Ines\"> <a href=\"Ines.html\">Ines</a> smiled.",
      "",
      "She opened [Ines Holt]'s file and [Ines][] waved, said Ines.",
      "",
      "[ines holt]: files/ines.md",
      "[ines]: https://example.com/Ines"
    ].join("\n"), "character", "ines-holt", "Ruth Holt");
    expect(plan.edits).toHaveLength(4);
    const excerpt = "She opened [Ines Holt]'s file and [Ines][] waved, said Ines.";
    expect(plan.review).toEqual([
      { file: "chapters/chapter-01.md", line: 13, column: 13, text: "Ines Holt", excerpt, reason: "reference-label" },
      { file: "chapters/chapter-01.md", line: 13, column: 36, text: "Ines", excerpt, reason: "reference-label" }
    ]);
    expect(plan.next).toBe([
      "![Ruth](img/Ines.png) waved. [Ruth](https://en.wikipedia.org/wiki/Ines_Holt) wrote from <https://example.com/Ines>, Ines@example.com.",
      "<img src=\"img/Ines.png\" alt=\"Ines\"> <a href=\"Ines.html\">Ruth</a> smiled.",
      "",
      "She opened [Ines Holt]'s file and [Ines][] waved, said Ruth.",
      "",
      "[ines holt]: files/ines.md",
      "[ines]: https://example.com/Ines",
      ""
    ].join("\n"));
  });

  test("leaves an address in any script as written", () => {
    const names = (root) => character(root, "ines-holt", "name: Ines Holt");
    const addresses = "https://example.org/A東京/Ines www.東京.jp/Ines Ines@東京.jp https://ja.wikipedia.org/wiki/東京（Ines） Ines@ตัวอย่าง.ไทย Ines@उदाहरण.भारत Jose\u0301.Ines@example.com --https://example.com/Ines 1.http://example.com/Ines --www.東京.jp/Ines --Ines@example.org ...Ines@example.org --ftp://a.org/Ines";
    expect(planned(names, `Ines wrote ${addresses} twice.`, "character", "ines-holt", "Ruth Holt").next).toBe(`Ruth wrote ${addresses} twice.\n`);
  });

  test("never renames an initial as a given name, nor writes one", () => {
    const names = (root) => {
      edranAndVale(root);
      character(root, "j-r-dunn", "name: J. R. Dunn\naliases:\n  - J");
      character(root, "ines-holt", "name: Ines Holt");
    };
    const dunn = planned(names, "J. R. Dunn wrote the letter J. J smiled.", "character", "j-r-dunn", "Kim Dunn");
    expect(dunn.next).toBe("Kim Dunn wrote the letter J. J smiled.\n");
    expect(dunn.edits).toHaveLength(1);
    expect(dunn.aliases).toBe(2);
    // A new given name that is an initial gives the new name without its
    // titles, as the full name does.
    expect(planned(names, "Ines Holt waved, and Ines's horse neighed.", "character", "ines-holt", "Dr K. Holt").next).toBe("K. Holt waved, and K. Holt's horse neighed.\n");
    expect(planned(names, "Edran nodded.", ...EDRAN, "K. Vale").next).toBe("K. Vale nodded.\n");
  });

  test("--dry-run lists every replacement and each match left for the writer with its reason, writes nothing, and matches the real run", () => {
    const root = project();
    character(root, "may-dunn", "name: May Dunn\naliases:\n  - Maisie");
    character(root, "rose-hale", "name: Rose Hale");
    const file = chapter(root, 1, "\"May I come in?\" May Dunn asked. It was late in May.\u001b]52;c;eA==\u0007\n\nShe cut a rose. Rose from her chair, she told Rose.\n\n[May Dunn][] sang. Maisie bowed, and Maisie left.\n\n[may dunn]: files/may.md");
    const before = fs.readFileSync(file, "utf8");
    const preview = invoke(root, ["rename", "character", "may-dunn", "June Dunn", "--prose", "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    // A control character in the line prints as U+FFFD.
    const excerpt = "\"May I come in?\" May Dunn asked. It was late in May.\ufffd]52;c;eA==\ufffd";
    const reference = "[May Dunn][] sang. Maisie bowed, and Maisie left.";
    expect(preview.out).toBe([
      "chapters/chapter-01.md:10:18: May Dunn → June Dunn",
      "Renamed 1 name in 1 chapter; left 2 aliases as written",
      "Left 3 matches as written; check each and rename it by hand if it is the name:",
      `chapters/chapter-01.md:10:2: May (may be an ordinary word): ${excerpt}`,
      `chapters/chapter-01.md:10:49: May (may be an ordinary word): ${excerpt}`,
      `chapters/chapter-01.md:14:2: May Dunn (also the label of a reference link): ${reference}`,
      "update  chapters/_index.md",
      "update  chapters/chapter-01.md",
      "update  characters/_index.md",
      "create  characters/june-dunn.md",
      "delete  characters/may-dunn.md",
      "update  worldbuilding/_index.md",
      "Dry run: story rename would make 6 changes; nothing was written",
      ""
    ].join("\n"));
    const real = JSON.parse(invoke(root, ["rename", "character", "may-dunn", "June Dunn", "--prose", "--json"]).out);
    expect(real.data.prose).toEqual({
      edits: [{ file: "chapters/chapter-01.md", line: 10, endLine: 10, column: 18, from: "May Dunn", to: "June Dunn" }],
      aliases: 2,
      shared: 0,
      review: [
        { file: "chapters/chapter-01.md", line: 10, column: 2, text: "May", excerpt, reason: "ordinary-word" },
        { file: "chapters/chapter-01.md", line: 10, column: 49, text: "May", excerpt, reason: "ordinary-word" },
        { file: "chapters/chapter-01.md", line: 14, column: 2, text: "May Dunn", excerpt: reference, reason: "reference-label" }
      ]
    });
    // "Rose" opening a sentence in a chapter that also says "a rose".
    const rose = invoke(root, ["rename", "character", "rose-hale", "Iris Hale", "--prose"]);
    expect(rose.out).toContain([
      "Renamed 1 name in 1 chapter",
      "Left 1 match as written; check it and rename it by hand if it is the name:",
      "chapters/chapter-01.md:12:17: Rose (may be an ordinary word): She cut a rose. Rose from her chair, she told Rose.",
      ""
    ].join("\n"));
    expect(prose(file)).toBe("\"May I come in?\" June Dunn asked. It was late in May.\u001b]52;c;eA==\u0007\n\nShe cut a rose. Rose from her chair, she told Iris.\n\n[May Dunn][] sang. Maisie bowed, and Maisie left.\n\n[may dunn]: files/may.md\n");
  });

  test("renames a one-word name that is a month, and a name written in lower case that opens a sentence", () => {
    const names = (root) => {
      character(root, "april", "name: April");
      writeMarkdown(path.join(root, "glossary", "terms", "aether.md"), "term: aether", "\n# aether\n");
    };
    expect(planned(names, "April smiled. Later April left. It was April.", "character", "april", "Iris").next).toBe("Iris smiled. Later Iris left. It was Iris.\n");
    expect(planned(names, "The aether hummed. Aether flowed.", "term", "aether", "ether").next).toBe("The ether hummed. Ether flowed.\n");
  });
});

test("a soft wrap keeps a name mid-sentence, including in a quote (#1109)", () => {
  const text = "She cut a rose and gave it to\nRose.\n\n> She told\n> Rose.\n## Garden\nRose petals\n***\nRose petals";
  const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
  expect(plan.next).toBe(text.replaceAll("Rose.", "Lily.") + "\n");
  expect(plan.review).toHaveLength(2);
});

test("inverted marks and speech after a tag can open sentences (#1162)", () => {
  const text = 'Una luz. —¿Luz del pasillo? —¡Luz! Dijo, "Luz del día." Dijo: “Luz.” Luego, Luz salió.';
  const plan = planned((root) => character(root, "luz-ortega", "name: Luz Ortega"), text, "character", "luz-ortega", "Clara Ortega");
  expect(plan.next).toBe(text.replace("Luz salió", "Clara salió") + "\n");
  expect(plan.review.map(({ reason }) => reason)).toEqual(Array(4).fill("ordinary-word"));
});

test("mentions and rename preserve a wrapped name inside one block quote (#1110)", () => {
  const root = emptyProject();
  location(root, "port-kestrel", "name: Port Kestrel");
  character(root, "ann-lee", "name: Ann Lee");
  const file = chapter(root, 1, "> Port\n> Kestrel.\n> Ann\n> Lee.\n> Port\n>\n> Kestrel.\n\nPort\n> Kestrel.");
  const mentions = invoke(root, ["mentions", "location", "port-kestrel"]);
  expect(mentions.out).toContain("1 mention of location");
  expect(mentions.out).toContain(": Port Kestrel:");
  expect(invoke(root, ["rename", "location", "port-kestrel", "Port Osprey", "--prose"]).code).toBe(0);
  expect(invoke(root, ["rename", "character", "ann-lee", "Ruth Dale", "--prose"]).code).toBe(0);
  expect(prose(file)).toBe("> Port\n> Osprey.\n> Ruth\n> Dale.\n> Port\n>\n> Kestrel.\n\nPort\n> Kestrel.\n");
});

test("sentence starts include the first word and a paragraph after a standalone dash", () => {
  const text = "Rose petals fell. She picked a rose\n—\nRose petals again.";
  const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
  expect(plan.review).toHaveLength(2);
  expect(plan.edits).toEqual([]);
});

test("a straight quote can close speech before a name or open quoted prose", () => {
  const text = 'She picked a rose. "Wait," Rose said. Tom said, "Rose petals."';
  const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
  expect(plan.next).toBe(text.replace("Rose said", "Lily said") + "\n");
  expect(plan.review).toHaveLength(1);
});

test("a speech opener can be on an earlier line of the same paragraph", () => {
  const text = 'She picked a rose. "Please\nwait," Rose said.';
  const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
  expect(plan.next).toBe(text.replace("Rose said", "Lily said") + "\n");
});

test("an opening quote touching a comma before a wrap protects ordinary words", () => {
  const text = 'She picked a rose. Tom said,"\nRose petals."';
  const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
  expect(plan.edits).toEqual([]);
  expect(plan.review).toHaveLength(1);
});

test("an abbreviated year or a quote in another paragraph cannot open speech", () => {
  for (const text of [
    "'Twill be a rose. Tom said,'\nRose petals.'",
    "She picked a rose in the '90s.\nTom said,'\nRose petals.'",
    'She picked a rose. "Please wait.\n\nTom said,"\nRose petals."',
    'Tom said,"\nRose petals." She picked a rose.',
  ]) {
    const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
    expect(plan.edits).toEqual([]);
    expect(plan.review).toHaveLength(1);
  }
});

test("sentence endings from the language pack protect ordinary words across soft wraps", () => {
  const text = "She picked a rose。\nRose petals fell。Rose petals fell۔ Rose petals fell۔\nRose petals fell.";
  const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
  expect(plan.edits).toEqual([]);
  expect(plan.review).toHaveLength(4);
});

test("a rejected match across blocks can overlap a name inside the quote", () => {
  const root = emptyProject();
  location(root, "bora-bora", "name: Bora Bora");
  const file = chapter(root, 1, "Bora\n> Bora Bora");
  expect(invoke(root, ["mentions", "location", "bora-bora"]).out).toContain("1 mention of location");
  expect(invoke(root, ["rename", "location", "bora-bora", "Port Kestrel", "--prose"]).code).toBe(0);
  expect(prose(file)).toBe("Bora\n> Port Kestrel\n");
});

test.each([
  "She picked a rose and passed it\nover to the\nRose.",
  'She picked a rose. Tom said, "Wait, Rose is here."',
  "She picked a rose. 'I'm goin' now,' Rose said."
])("rename keeps a name in context in %j", (text) => {
  const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
  expect(plan.next).toBe(text.replace("Rose", "Lily") + "\n");
});

test.each([
  ["> She picked a rose\n> - Rose petals fell.", ""],
  ["She picked a rose  \nRose petals fell.", ""],
  ["She picked a rose\\\nRose petals fell.", ""],
  ["She picked a rose\nRose petals fell.", "verse: true"]
])("ordinary words at line boundaries stay for review in %j", (text, fields) => {
  const root = emptyProject();
  character(root, "rose-hale", "name: Rose Hale");
  const file = chapter(root, 1, text);
  if (fields) fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("status: draft", "status: draft\n" + fields));
  expect(invoke(root, ["continuity"]).err).not.toContain("named-not-listed");
  expect(invoke(root, ["rename", "character", "rose-hale", "Lily Hale", "--prose"]).code).toBe(0);
  expect(prose(file)).toBe(text + "\n");
});

test("rename does not join the end of a nested quote with its parent", () => {
  const root = emptyProject();
  location(root, "port-kestrel", "name: Port Kestrel");
  const text = ">> Port\n> Kestrel.";
  const file = chapter(root, 1, text);
  expect(invoke(root, ["rename", "location", "port-kestrel", "Port Osprey", "--prose"]).code).toBe(0);
  expect(prose(file)).toBe(text + "\n");
});

test("a closing quote after again cannot turn a later speech opener into a closer", () => {
  const text = "She picked a rose. He whispered 'again' and said,'\nRose petals fell.'";
  const plan = planned((root) => character(root, "rose-hale", "name: Rose Hale"), text, "character", "rose-hale", "Lily Hale");
  expect(plan.edits).toEqual([]);
  expect(plan.review).toHaveLength(1);
});

test("a lazy quote continuation keeps the original depth across a name", () => {
  const root = emptyProject();
  location(root, "new-york-city", "name: New York City");
  const text = "> New\nYork\n> City\n\n> # New\nYork\n> City";
  const file = chapter(root, 1, text);
  expect(invoke(root, ["mentions", "location", "new-york-city"]).out).toContain("1 mention of location");
  expect(invoke(root, ["rename", "location", "new-york-city", "New York Town", "--prose"]).code).toBe(0);
  expect(prose(file)).toBe(text.replace("City", "Town") + "\n");
});

test("the style sheet can add a dropped-g spelling for dialogue", () => {
  const root = emptyProject();
  character(root, "rose-hale", "name: Rose Hale");
  writeMarkdown(path.join(root, "style-sheet.md"), "type: style-sheet\nadd-words:\n  - dropped-g: swimmin", "# Style Sheet\n");
  const text = "She picked a rose. 'I was swimmin' yesterday,' Rose said.";
  const file = chapter(root, 1, text);
  expect(invoke(root, ["continuity"]).err).toContain("named-not-listed");
  expect(invoke(root, ["rename", "character", "rose-hale", "Lily Hale", "--prose"]).code).toBe(0);
  expect(prose(file)).toBe(text.replace("Rose said", "Lily said") + "\n");
});
