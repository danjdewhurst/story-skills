import { describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { formatLabelMapping, mapLabels } from "../src/compare.js";
import { openingWords, paragraphLabels, reviewHtml } from "../src/html.js";
import { buildBook, compareProject } from "../src/story.js";
import { expectLinearTime, git, makeTempDir, memoryIo, reusableFixture, writeMarkdown } from "./helpers.js";

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function writeChapter(root, number, body, extra = "", title = `Chapter ${number}`) {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: ${title}\nnumber: ${number}\nstatus: draft\n${extra}`, `## Chapter Text\n\n${body}\n`);
}

const REEF = "Mara heard it through thirty feet of water, not as sound exactly, but as a dull knock.";
const LATER = "The bell knocked again, and this time the silt answered it.";
const OPENING = `The bell was ringing under the reef.\n\n${REEF}\n\n---\n\n${LATER}\n\nShe surfaced.`;

// A story.md is all that compare and build need beside the pages they read.
function project(root, chapters) {
  writeMarkdown(path.join(root, "story.md"), "title: Label Story\nschema-version: 2");
  chapters.forEach((body, index) => writeChapter(root, index + 1, body));
  return root;
}

// Reads a commit's hash without starting git.
const headHash = (repo) => fs.readFileSync(path.join(repo, ".git", "refs", "heads", "main"), "utf8").trim();
const ODD_NAMES = ["..\\escape.md", "c:odd.md"];

// One repository for every test that reads a git ref; none of them writes to
// it. book/ is committed twice, tagged round-1 the first time, and its opening
// has changed again since. early/ has a story.md now but had none when committed.
const committed = reusableFixture("story-labels-", (repo) => {
  const root = project(path.join(repo, "book"), [OPENING, "Dock Six was quiet."]);
  // On Windows neither path makes a file of that name, so only the other
  // systems commit the odd entries.
  for (const name of ODD_NAMES) fs.writeFileSync(path.join(root, name), "x\n");
  const early = path.join(repo, "early");
  writeChapter(early, 1, "Morning.");
  const commit = (...args) => git(repo, "-c", "maintenance.auto=false", "commit", "-qm", ...args);
  git(repo, "init", "-q", "--template=");
  git(repo, "add", "-A");
  commit("round one");
  fs.mkdirSync(path.join(repo, ".git", "refs", "tags"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".git", "refs", "tags", "round-1"), `${headHash(repo)}\n`);
  writeChapter(root, 1, `The wind had fallen.\n\n${OPENING}`);
  commit("new opening", "-a");
  const second = headHash(repo).slice(0, 8);
  writeChapter(root, 1, `Mara dived.\n\nThe wind had fallen.\n\n${OPENING}`);
  project(early, []);
  return { repo, root, early, second };
});
let shared;
const rounds = () => (shared ??= committed().value);

// The old text in `old/` and the revised text in `book/`, side by side. Tests
// write nothing there but their builds, and each reads its own at once.
const revised = reusableFixture("story-labels-", (dir) => ({
  dir,
  old: project(path.join(dir, "old"), [OPENING, "Dock Six was quiet."]),
  root: project(path.join(dir, "book"), [
    `The bell was ringing under the reef.\n\nShe had been diving the reef for eleven years.\n\n${REEF}\n\n---\n\nThe bell knocked again, and this time the silt answered.`,
    "Dock Six was quiet."
  ])
}));
let pair;
const revisedPair = () => (pair ??= revised().value);

describe("story compare --anchor", () => {
  test("maps unchanged, edited, deleted, and unknown labels against another copy", () => {
    const { dir, root } = revisedPair();
    const result = compareProject(root, { against: "old", cwd: dir, anchors: ["ch01-p2", "CH01-P3", "#ch01-p4", "ch09-p3"] });
    expect(result.anchors).toEqual([
      { label: "ch01-p2", status: "unchanged", to: "ch01-p3", similarity: 1 },
      { label: "ch01-p3", status: "edited", to: "ch01-p4", similarity: expect.any(Number) },
      { label: "ch01-p4", status: "not-found", excerpt: "She surfaced." },
      { label: "ch09-p3", status: "unknown" }
    ]);
    const text = formatLabelMapping(result.anchors, result.label);
    expect(text).toBe([
      "ch01-p2 -> ch01-p3 (text unchanged)",
      "ch01-p3 -> ch01-p4 (edited, 95% similar)",
      "ch01-p4: not found in the current text (\"She surfaced.\")",
      `ch09-p3: no such label in ${path.join(dir, "old")}`,
      ""
    ].join("\n"));
  });

  test("the CLI prints only the mapping and exits 0", () => {
    const { dir, root } = revisedPair();
    const result = invoke(dir, ["compare", root, "--against", "old", "--anchor", "ch01-p2", "--anchor", "ch07-p1"]);
    expect(result.code).toBe(0);
    expect(result.out).toBe(`ch01-p2 -> ch01-p3 (text unchanged)\nch07-p1: no such label in ${path.join(dir, "old")}\n`);
    expect(result.out).not.toContain("Compared with");
    expect(invoke(dir, ["compare", root, "--anchor", "ch01-p2"]).err).toContain("exactly one of --ref");
    expect(invoke(dir, ["compare", root, "--against", "old", "--anchor", " "]).err).toContain("--anchor needs a paragraph label");
  });

  test("maps the same label in two git rounds to what each reader saw, without touching the repository", () => {
    const { repo, root, second } = rounds();
    // Tree entries with a backslash or colon could leave the temporary copy
    // on Windows, so they are never written.
    const writes = spyOn(fs, "writeFileSync");
    let result;
    let written;
    try {
      result = invoke(repo, ["compare", root, "--ref", "round-1", "--anchor", "ch01-p1", "--anchor", "ch02-p1", "--anchor", "ch01-p9"]);
      written = writes.mock.calls.map(([file]) => String(file));
    } finally {
      writes.mockRestore();
    }
    expect(result.code).toBe(0);
    expect(result.out).toBe([
      "ch01-p1 -> ch01-p3 (text unchanged)",
      "ch02-p1 -> ch02-p1 (text unchanged)",
      "ch01-p9: no such label in git ref round-1",
      ""
    ].join("\n"));
    expect(written.map((file) => path.basename(file)).sort()).toEqual(["chapter-01.md", "chapter-02.md", "story.md"]);
    // The short commit in a build's stamp names its round.
    expect(compareProject(root, { ref: second, anchors: ["ch01-p1"] }).anchors[0].to).toBe("ch01-p2");
    expect(git(repo, "status", "--porcelain")).toBe(" M book/chapters/chapter-01.md\n?? early/story.md\n");
    expect(fs.readdirSync(path.join(repo, ".git", "refs", "tags"))).toEqual(["round-1"]);
  });

  test("a ref where the project folder has no story.md is an error naming the ref", () => {
    expect(() => compareProject(rounds().early, { ref: "HEAD", anchors: ["ch01-p1"] })).toThrow("No story project (story.md) in git ref HEAD");
  });

  test("an unnumbered chapter's label maps by its title key", () => {
    const dir = makeTempDir();
    const book = (name, prologue) => {
      const root = project(path.join(dir, name), [prologue, "Morning."]);
      writeChapter(root, 1, prologue, "numbered: false", "Prologue");
      return root;
    };
    book("old", "The storm came first.\n\nThen the bell.");
    const root = book("book", "The storm came first, black off the shelf.\n\nA gull.\n\nThen the bell.");
    const result = compareProject(root, { against: "old", cwd: dir, anchors: ["prologue-p2", "ch01-p1"] });
    expect(result.anchors.map((entry) => [entry.label, entry.status, entry.to])).toEqual([
      ["prologue-p2", "unchanged", "prologue-p3"],
      ["ch01-p1", "unchanged", "ch01-p1"]
    ]);
  });

  test("labels match the review copy's anchors exactly", () => {
    const { root } = revisedPair();
    const html = fs.readFileSync(buildBook(root, { format: "html" }).outFile, "utf8");
    const anchors = [...html.matchAll(/<p id="([^"]+)">/g)].map((match) => match[1]);
    const book = { title: "T", authors: [], language: "en", parts: [{ key: "ch01", kind: "chapter", title: "One", heading: true, paragraphs: [{ html: "A", text: "A", quote: false }, null, { html: "B", text: "B", quote: false }] }] };
    expect(paragraphLabels(book)).toEqual([{ label: "ch01-p1", key: "ch01", text: "A" }, { label: "ch01-p2", key: "ch01", text: "B" }]);
    expect(anchors.filter((anchor) => anchor.startsWith("ch01"))).toEqual(["ch01-p1", "ch01-p2", "ch01-p3", "ch01-p4"]);
  });
});

describe("mapLabels", () => {
  const entry = (label, text) => ({ label, key: label.replace(/-p\d+$/, ""), text });

  test("a repeated paragraph maps to the nearest copy in the same part", () => {
    const previous = [entry("ch01-p1", "Yes."), entry("ch02-p1", "Intro."), entry("ch02-p2", "Yes.")];
    const current = [entry("ch01-p1", "Yes."), entry("ch02-p1", "New."), entry("ch02-p2", "Intro."), entry("ch02-p3", "Yes.")];
    expect(mapLabels(previous, current, ["ch02-p2", "ch01-p1"]).map((mapped) => mapped.to)).toEqual(["ch02-p3", "ch01-p1"]);
  });

  test("equally similar edits use positions within the chapter", () => {
    const previous = [entry("ch01-p1", "Gone."), entry("ch02-p1", "The tide came in.")];
    const current = [entry("ch02-p1", "The tide came in fast."), entry("ch02-p2", "The tide came in slowly.")];
    expect(mapLabels(previous, current, ["ch02-p1"])[0]).toMatchObject({ status: "edited", to: "ch02-p1" });
  });

  test("two copies of a paragraph never both claim the one that survived", () => {
    const previous = ["Yes.", "One.", "Two.", "Three.", "Yes."].map((text, index) => entry(`ch01-p${index + 1}`, text));
    const current = ["One.", "Two.", "Three.", "Yes."].map((text, index) => entry(`ch01-p${index + 1}`, text));
    expect(mapLabels(previous, current, ["ch01-p1", "ch01-p5"])).toEqual([
      { label: "ch01-p1", status: "not-found", excerpt: "Yes." },
      { label: "ch01-p5", status: "unchanged", to: "ch01-p4", similarity: 1 }
    ]);
  });

  test("an edit maps to the most similar paragraph, then the one in the same part", () => {
    const previous = [entry("ch01-p1", "The tide came in fast over the rocks.")];
    const best = [entry("ch02-p1", "The tide came in fast over the black rocks."), entry("ch01-p1", "The tide came in over the rocks.")];
    expect(mapLabels(previous, best, ["ch01-p1"])[0].to).toBe("ch02-p1");
    const tied = [entry("ch02-p1", "The tide came in fast over rocks."), entry("ch01-p1", "The tide came in fast over rocks.")];
    expect(mapLabels(previous, tied, ["ch01-p1"])[0].to).toBe("ch01-p1");
  });

  test("a punctuation-only edit reads as edited, never 100%", () => {
    const mapping = mapLabels([entry("ch01-p1", "Stop, she said.")], [entry("ch01-p1", "Stop! She said.")], ["ch01-p1"]);
    expect(mapping[0]).toMatchObject({ status: "edited", similarity: 1 });
    expect(formatLabelMapping(mapping, "x")).toBe("ch01-p1 -> ch01-p1 (edited, 99% similar)\n");
  });

  test("paragraphs are compared by the words story wordcount counts", () => {
    const mapping = mapLabels([entry("ch01-p1", "The <em>well-known</em> keeper&rsquo;s lamp.")], [entry("ch01-p1", "The well-known keeper’s lamp!")], ["ch01-p1"]);
    expect(mapping[0]).toMatchObject({ status: "edited", to: "ch01-p1", similarity: 1 });
  });

  test("paragraphs without words match nothing but their own text", () => {
    const mapping = mapLabels([entry("ch01-p1", "…")], [entry("ch01-p1", "—")], ["ch01-p1"]);
    expect(mapping[0]).toEqual({ label: "ch01-p1", status: "not-found", excerpt: "…" });
  });

  test("opening words stop at six with an ellipsis", () => {
    expect(openingWords("She had been diving the reef for eleven years.")).toBe("She had been diving the reef…");
    expect(openingWords("  Short   one. ")).toBe("Short one.");
  });

  test("opening words skip runs with no letter, in linear time (#587)", () => {
    expect(openingWords("*_*_ ![ Hello there, said the *_ keeper of the light.")).toBe("*_*_ ![ Hello there, said the *_ keeper of…");
    expectLinearTime((text) => openingWords(text), (n) => "*_".repeat(n / 2));
    expectLinearTime((text) => openingWords(text), (n) => "![".repeat(n / 2));
  });
});

describe("build --format html --note-url", () => {
  const FORM = "https://github.com/me/book/issues/new?template=manuscript-note.yml";

  test("each label gets a prefilled note link; builds without it are unchanged", () => {
    const { root } = revisedPair();
    const plain = fs.readFileSync(buildBook(root, { format: "html", stamp: "beta 1" }).outFile, "utf8");
    const linked = fs.readFileSync(buildBook(root, { format: "html", stamp: "beta 1", noteUrl: FORM }).outFile, "utf8");
    expect(plain).not.toContain("note-link");
    expect(linked).toContain(`<a class="note-link" href="${FORM}&amp;title=%5Bch01-p2%5D%20&amp;anchor=ch01-p2&amp;build=beta%201&amp;quote=She%20had%20been%20diving%20the%20reef%E2%80%A6" title="Write a note on ch01-p2" target="_blank" rel="noopener noreferrer">Note</a>She had been`);
    expect(linked).toContain(".note-link { position: absolute;");
    expect(linked).toContain("The Note link beside each label");
    // Removing the links and their rules gives back the plain build.
    const stripped = linked
      .replace(/<a class="note-link"[^>]*>Note<\/a>/g, "")
      .replace(/^.*note-link.*\n/gm, "")
      .replace(" The Note link beside each label opens a note with these filled in.", "");
    expect(stripped).toBe(plain);
  });

  test("a url without a query starts one; no stamp means no build field", () => {
    const book = { title: "T", authors: [], language: "ar", parts: [{ key: "ch01", kind: "chapter", title: "One", heading: true, paragraphs: [{ html: "<em>Hi</em> &amp; bye", text: "Hi & bye", quote: false }] }] };
    const html = reviewHtml(book, { noteUrl: "https://example.com/note" });
    expect(html).toContain(`href="https://example.com/note?title=%5Bch01-p1%5D%20&amp;anchor=ch01-p1&amp;quote=Hi%20%26%20bye"`);
    expect(html).toContain(`[dir="rtl"] .note-link { left: auto; right: -5.5rem; text-align: left; }`);
    expect(reviewHtml({ ...book, language: "en" }, { noteUrl: "https://example.com/note" })).not.toContain(`[dir="rtl"] .note-link`);
  });

  test("the prefill goes before a #fragment in the note url", () => {
    const book = { title: "T", authors: [], language: "en", parts: [{ key: "ch01", kind: "chapter", title: "One", heading: true, paragraphs: [{ html: "Hi", text: "Hi", quote: false }] }] };
    expect(reviewHtml(book, { noteUrl: "https://example.com/new?t=1#form" })).toContain(`href="https://example.com/new?t=1&amp;title=%5Bch01-p1%5D%20&amp;anchor=ch01-p1&amp;quote=Hi#form"`);
  });

  test("GitLab note links prefill the issue title and description on project and subgroup routes", () => {
    const skill = fs.readFileSync(path.join(import.meta.dir, "../skills/feedback-triage/references/review-copy.md"), "utf8");
    const urls = [...skill.matchAll(/--note-url '([^']+\/-\/[^']+)'/g)].map((match) => match[1]);
    expect(urls.map((url) => new URL(url).pathname.split("/-/").at(-1)).sort()).toEqual(["issues/new", "work_items/new"]);
    const root = revisedPair().old;
    for (const noteUrl of [
      ...urls,
      "https://forge.example.org/gitlab/group/subgroup/book/-/issues/new/?issue[confidential]=true#form"
    ]) {
      const result = invoke(root, ["build", "--format", "html", "--stamp", "beta 1 & 2", "--note-url", noteUrl]);
      expect(result.code, result.err).toBe(0);
      const html = fs.readFileSync(path.join(root, "dist", "label-story.html"), "utf8");
      expect(html).toContain('target="_blank" rel="noopener noreferrer">Note</a>');
      const links = [...html.matchAll(/<a class="note-link" href="([^"]+)"/g)].map((match) => new URL(match[1].replaceAll("&amp;", "&")));
      const { pathname, searchParams, hash } = links[1];
      expect(pathname).toBe(new URL(noteUrl).pathname);
      expect(hash).toBe(new URL(noteUrl).hash);
      expect(searchParams.get("issue[confidential]")).toBe(new URL(noteUrl).searchParams.get("issue[confidential]"));
      expect(searchParams.get("issue[title]")).toBe("[ch01-p2] ");
      expect(searchParams.get("issue[description]")).toBe("` ch01-p2 ` · ` beta 1 & 2 `\n\n> ` Mara heard it through thirty feet… `\n\n");
      expect(searchParams.has("anchor")).toBe(false);
      expect(links.at(-1).searchParams.get("issue[title]")).toBe("[ch02-p1] ");
    }
  });

  test("GitLab quotes are literal, and a route inside a query or fragment does not change a custom form", () => {
    const paragraph = { html: "Hi", text: "Été `word` & @reader\n/next", quote: false };
    const book = { title: "T", authors: [], language: "fr", parts: [{ key: "ch01", kind: "chapter", title: "One", heading: true, paragraphs: [paragraph] }] };
    const html = reviewHtml(book, { noteUrl: "https://example.com/group/book/-/issues/new" });
    const link = new URL(/class="note-link" href="([^"]+)"/.exec(html)[1].replaceAll("&amp;", "&"));
    expect(link.searchParams.get("issue[description]")).toBe("` ch01-p1 `\n\n> `` Été `word` & @reader /next ``\n\n");
    for (const noteUrl of ["https://example.com/new?next=/-/issues/new", "https://example.com/new#/-/work_items/new"]) {
      const custom = reviewHtml(book, { noteUrl });
      expect(custom).toContain("title=%5Bch01-p1%5D%20&amp;anchor=ch01-p1&amp;quote=");
      expect(custom).not.toContain("issue%5B");
    }
  });

  test("--note-url is refused with other formats or a non-web address", () => {
    const { root } = revisedPair();
    expect(() => buildBook(root, { format: "epub", noteUrl: FORM })).toThrow("--note-url applies only to --format html");
    expect(() => buildBook(root, { format: "html", noteUrl: "javascript:alert(1)" })).toThrow("--note-url needs an http or https address");
    expect(() => buildBook(root, { format: "html", noteUrl: " " })).toThrow("--note-url needs an http or https address");
  });

  test("the review-copy workflow links labels to the note form", () => {
    const workflow = fs.readFileSync(path.join(import.meta.dir, "..", "templates", "github", "review-copy.yml"), "utf8");
    expect(workflow).toContain("--note-url \"$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/issues/new?template=manuscript-note.yml\"");
  });
});

describe("#241 #240 review copy build stamp", () => {
  test("--stamp prints the build label; default builds carry none", () => {
    const { root } = revisedPair();
    const plain = fs.readFileSync(buildBook(root, { format: "html" }).outFile, "utf8");
    expect(plain).toContain("<p class=\"note\">Review copy. Every paragraph");
    expect(plain).toContain("first few words");
    const stamped = fs.readFileSync(buildBook(root, { format: "html", stamp: "beta <round> 1\n" }).outFile, "utf8");
    expect(stamped).toContain("Review copy, build <code>beta &lt;round&gt; 1</code>.");
    expect(stamped).toContain("Quote the label and the build");
  });

  test("--stamp is refused with other formats or empty", () => {
    const { root } = revisedPair();
    expect(() => buildBook(root, { format: "epub", stamp: "x" })).toThrow("--stamp applies only to --format html");
    expect(() => buildBook(root, { format: "html", stamp: " " })).toThrow("--stamp needs a label");
  });

  test("the issue form asks for the build and the first few words", () => {
    const form = fs.readFileSync(path.join(import.meta.dir, "..", "templates", "github", "ISSUE_TEMPLATE", "manuscript-note.yml"), "utf8");
    expect(form).toContain("id: build");
    expect(form).toContain("id: quote");
    const workflow = fs.readFileSync(path.join(import.meta.dir, "..", "templates", "github", "review-copy.yml"), "utf8");
    expect(workflow).toContain("--stamp");
  });

  test("docs and skills no longer call paragraph labels stable", () => {
    const repo = path.join(import.meta.dir, "..");
    for (const file of ["docs/cli-reference.md", "skills/feedback-triage/SKILL.md", "skills/feedback-triage/references/review-copy.md", "skills/story-maintenance/SKILL.md", "src/html.js"]) {
      expect(fs.readFileSync(path.join(repo, file), "utf8")).not.toMatch(/stable (?:label|anchor|paragraph anchor)/);
    }
  });
});

describe("review fixes", () => {
  test("matter section ids cannot collide with paragraph anchors in the review copy", () => {
    const root = project(makeTempDir(), ["Words."]);
    for (const id of ["note", "note-p1"]) {
      writeMarkdown(path.join(root, "matter", `${id}.md`), `title: ${id}\nplacement: front`, "\nText.\n");
    }
    const html = fs.readFileSync(buildBook(root, { format: "html" }).outFile, "utf8");
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
