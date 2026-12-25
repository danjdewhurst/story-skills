import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { createStoryProject } from "../src/story.js";
import { VERSION } from "../src/version.js";
import { REPEATS_LINUX_CI, compiledStory, git, gitEnv, makeTempDir, memoryIo, writeMarkdown } from "./helpers.js";

const replayBin = compiledStory();
const repo = path.resolve(import.meta.dir, "..");
const pipeline = Bun.YAML.parse(fs.readFileSync(path.join(repo, "templates/gitlab/.gitlab-ci.yml"), "utf8"));
const cli = pipeline[".story-cli"];
const checks = pipeline["story-checks"];
const review = pipeline[".story-review-copy"];

// The last YAML block of a guide section. Its YAML tags, such as !reference,
// are dropped.
function guideExample(heading) {
  const guide = fs.readFileSync(path.join(repo, "docs/automation.md"), "utf8").replaceAll("\r\n", "\n");
  const section = guide.split(`### ${heading}\n`)[1].split("\n### ")[0];
  return Bun.YAML.parse(section.split("```yaml\n").at(-1).split("```")[0]);
}

// Run the template itself offline. Stand in for npm only: require the
// pinned install in a fresh directory and put this checkout's CLI there.
function runJob(job, cwd, storyDir = ".", env = {}) {
  const temp = makeTempDir("story-gitlab-");
  fs.writeFileSync(path.join(temp, "npm"), `#!/bin/sh
set -eu
test "$PWD" != "$CI_PROJECT_DIR"
test "$*" = "install --global --prefix $PWD --cache $PWD/.npm-cache --ignore-scripts --no-audit --no-fund story-skills@${VERSION}"
mkdir bin
cp "$TMPDIR/cli" bin/story
`, { mode: 0o755 });
  fs.writeFileSync(path.join(temp, "cli"), '#!/bin/sh\nexec "$RUNTIME" "$ENTRY" "$@"\n', { mode: 0o755 });
  return spawnSync(Bun.which("sh"), ["-ec", [...(job.before_script ?? cli.before_script), ...job.script].join("\n")], {
    cwd,
    encoding: "utf8",
    env: {
      ...gitEnv(),
      ...pipeline.variables,
      STORY_DIR: storyDir,
      CI_PROJECT_DIR: cwd,
      CI_COMMIT_SHORT_SHA: "1234abcd",
      RUNTIME: process.execPath,
      ENTRY: replayBin(),
      TMPDIR: temp,
      ...env,
      PATH: `${temp}${path.delimiter}${env.PATH ?? process.env.PATH}`
    }
  });
}

// The jobs run in a Linux container.
describe.skipIf(REPEATS_LINUX_CI)("GitLab CI template", () => {
  test("checks merge requests and default branch pushes with one shared, pinned install per job", () => {
    expect(pipeline.variables).toEqual({ STORY_DIR: ".", STORY_VERSION: VERSION });
    const image = /^node:(\d+)-bookworm-slim@sha256:[a-f0-9]{64}$/.exec(cli.image);
    expect(image).not.toBeNull();
    const ci = Bun.YAML.parse(fs.readFileSync(path.join(repo, ".github/workflows/ci.yml"), "utf8"));
    expect(ci.jobs.node.strategy.matrix.node).toContain(image[1]);
    expect(cli.timeout).toBe("15 minutes");
    expect(checks.extends).toBe(".story-cli");
    expect(checks.interruptible).toBe(true);
    expect(checks.rules).toEqual([
      { if: '$CI_PIPELINE_SOURCE == "merge_request_event"' },
      { if: '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH' }
    ]);
  });

  test("Pages is opt-in and needs a passing check, a default branch push and a chapter in this book", () => {
    expect(Object.keys(pipeline).filter((name) => !name.startsWith(".") && name !== "variables")).toEqual(["story-checks"]);
    expect(review.extends).toBe(".story-cli");
    expect(review.needs).toEqual([{ job: "story-checks", artifacts: false }]);
    expect(review.rules).toEqual([
      { if: '$CI_PIPELINE_SOURCE != "push" || $CI_COMMIT_BRANCH != $CI_DEFAULT_BRANCH', when: "never" },
      { if: '$STORY_DIR == "."', exists: ["chapters/chapter-*.md"] },
      { if: '$STORY_DIR != "."', exists: ["$STORY_DIR/chapters/chapter-*.md"] }
    ]);
    expect(review.pages.publish).toBe("story-review-site");
    expect(review.artifacts).toEqual({ access: "none" });
  });

  test.skipIf(process.platform === "win32")("a new book passes and gets a report, in a folder that looks like a flag", () => {
    const cwd = makeTempDir();
    createStoryProject({ cwd, dir: "--version", title: "New book" });
    const clean = runJob(checks, cwd, "--version");
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stderr).toContain("Checks passed");
    expect(clean.stdout).toContain("New book");
  });

  test.skipIf(process.platform === "win32")("the Code Quality job uploads valid reports, even for a failed check", () => {
    const job = guideExample("GitLab Code Quality");
    const artifact = job.artifacts.reports.codequality;
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Clean" });
    const clean = runJob(job, root);
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stdout).toContain("Clean");
    expect(fs.readFileSync(path.join(root, artifact), "utf8")).toBe("[]\n");

    const cwd = makeTempDir();
    fs.cpSync(path.join(repo, "examples/the-unraveled-thread"), path.join(cwd, "--help"), { recursive: true });
    const result = runJob(job, cwd, "--help");
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("Checks failed:");
    const report = JSON.parse(fs.readFileSync(path.join(cwd, artifact), "utf8"));
    expect(report).toContainEqual(expect.objectContaining({
      check_name: "posthumous-appearance",
      location: { path: "--help/chapters/chapter-04.md", lines: { begin: 9 } }
    }));

    // GitLab tries to parse any file at the report path, even after a
    // project error. An empty file is neither a report nor a passing check.
    const empty = makeTempDir();
    const missing = runJob(job, empty);
    expect(missing.status).toBe(3);
    expect(missing.stderr).toContain("missing story.md");
    expect(fs.existsSync(path.join(empty, artifact))).toBe(false);
  });

  test.skipIf(process.platform === "win32")("the --since job installs the git its image lacks, then fails only on new findings", () => {
    const job = guideExample("Failing only on new findings");
    const install = job.before_script.findIndex((step) => step.includes("apt-get install"));
    const reference = job.before_script.findIndex((step) => Array.isArray(step));
    expect(job.before_script[reference]).toEqual([".story-cli", "before_script"]);
    expect(job.variables).toEqual({ GIT_DEPTH: 0 });

    // The image's PATH: the tools the job uses, and no git until apt-get
    // puts one there.
    const image = makeTempDir("story-image-");
    const wrap = (target) => `#!/bin/sh\nexec "${target}" "$@"\n`;
    for (const name of ["cp", "mkdir", "mktemp"]) {
      fs.writeFileSync(path.join(image, name), wrap(Bun.which(name)), { mode: 0o755 });
    }
    fs.writeFileSync(path.join(image, "git.package"), wrap(Bun.which("git")), { mode: 0o755 });
    fs.writeFileSync(path.join(image, "apt-get"), `#!/bin/sh\nif [ "$1" = install ]; then cp "${image}/git.package" "${image}/git"; fi\n`, { mode: 0o755 });

    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Old Book" });
    const chapter = path.join(root, "chapters", "chapter-01.md");
    writeMarkdown(chapter, "title: Arrival\nnumber: 1\nstatus: draft\ncharacters:\n  - nobody-here", "\n## Chapter Text\n\nHer boat sank.\n");
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "Start with an old error");
    const env = { PATH: image, CI_PIPELINE_SOURCE: "merge_request_event", CI_MERGE_REQUEST_DIFF_BASE_SHA: git(root, "rev-parse", "HEAD").trim() };
    const run = (steps, source = {}) => runJob({ ...job, before_script: steps.flatMap((step) => (Array.isArray(step) ? cli.before_script : [step])) }, root, ".", { ...env, ...source });

    const without = run(job.before_script.filter((step, index) => index !== install));
    expect(without.status).toBe(3);
    expect(without.stderr).toContain("check --since needs git, which was not found on PATH");

    const clean = run(job.before_script);
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stdout).toContain("Old Book");
    // A push checks the whole book, which the old error fails. The CLI's
    // stand-in prints its arguments and fails, and the job stops there.
    const failing = path.join(makeTempDir(), "failing");
    fs.writeFileSync(failing, '#!/bin/sh\necho "$@"\nexit 1\n', { mode: 0o755 });
    const push = run(job.before_script, { CI_PIPELINE_SOURCE: "push", RUNTIME: failing, ENTRY: "story" });
    expect(push).toMatchObject({ status: 1, stdout: "story check --path=.\n" });
    const whole = memoryIo(root);
    expect(runCli(["check", "--path=."], whole)).toBe(1);
    expect(whole.error()).toContain("nobody-here");

    fs.writeFileSync(chapter, fs.readFileSync(chapter, "utf8").replace("  - nobody-here\n", "  - nobody-here\n  - someone-new\n"));
    const added = run(job.before_script);
    expect(added.status).toBe(1);
    expect(added.stderr).toContain("someone-new");
    expect(added.stderr).not.toContain("nobody-here");
  });

  test.skipIf(process.platform === "win32")("the series matrix checks a book with its sibling available", () => {
    const { parallel } = guideExample("Check a series on GitLab");
    const dirs = parallel.matrix[0].STORY_DIR;
    expect(dirs).toEqual(["books/the-fall-of-the-citadel", "books/the-last-ember"]);
    const [prequel, sequel] = dirs;
    const cwd = makeTempDir();
    fs.cpSync(path.join(repo, "examples", path.basename(sequel)), path.join(cwd, sequel), { recursive: true });
    const missing = runJob(checks, cwd, sequel);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Checks failed:");
    expect(missing.stderr).toContain("follows ../the-fall-of-the-citadel is not a story project");
    // The job stops at the failed check, before the report.
    expect(missing.stdout).toBe("");

    fs.cpSync(path.join(repo, "examples", path.basename(prequel)), path.join(cwd, prequel), { recursive: true });
    // The job must check and report on the nested book in place, next to its
    // sibling. The CLI's stand-in prints its folder and arguments.
    const asked = path.join(makeTempDir(), "asked");
    fs.writeFileSync(asked, '#!/bin/sh\necho "$(pwd -P) $*"\n', { mode: 0o755 });
    const passing = runJob(checks, cwd, sequel, { RUNTIME: asked, ENTRY: "story" });
    expect(passing.status, passing.stderr).toBe(0);
    const folder = fs.realpathSync(cwd);
    expect(passing.stdout).toBe(`${folder} story check --path=${sequel}\n${folder} story report --path=${sequel} --actionable\n`);
    const io = memoryIo(cwd);
    expect(runCli(["check", `--path=${sequel}`], io), io.error()).toBe(0);
  });

  test.skipIf(process.platform === "win32")("builds only the stamped HTML copy from a nested book under a flag-like folder, without pending matter", () => {
    const cwd = makeTempDir();
    const dir = "--version/First draft";
    const { root } = createStoryProject({ cwd, dir, title: "Salt" });
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: Arrival\nnumber: 1\nstatus: draft", "\n## Chapter Text\n\nHer boat sank.\n");
    writeMarkdown(path.join(root, "matter", "epigraph.md"), "title: Epigraph\nplacement: front\npermission: pending", "\nUncleared words.\n");
    const result = runJob(review, cwd, dir);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("permission-pending-left-out");
    const site = path.join(cwd, review.pages.publish);
    expect(fs.readdirSync(site)).toEqual(["index.html"]);
    const html = fs.readFileSync(path.join(site, "index.html"), "utf8");
    expect(html).toContain("Her boat sank.");
    expect(html).toContain("ch01-p1");
    expect(html).toMatch(/\d{4}-\d{2}-\d{2} 1234abcd/);
    expect(html).not.toContain("Uncleared words.");

    // A pre-existing folder could contain private files. Fail the job
    // instead of adding them to the site.
    fs.writeFileSync(path.join(site, "notes.md"), "Private notes");
    expect(runJob(review, cwd, dir).status).not.toBe(0);
  });
});
