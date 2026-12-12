import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createStoryProject } from "../src/story.js";
import { VERSION } from "../src/version.js";
import { makeTempDir, writeMarkdown } from "./helpers.js";

const repo = path.resolve(import.meta.dir, "..");
const pipeline = Bun.YAML.parse(fs.readFileSync(path.join(repo, "templates/gitlab/.gitlab-ci.yml"), "utf8"));
const cli = pipeline[".story-cli"];
const checks = pipeline["story-checks"];
const review = pipeline[".story-review-copy"];

// Run the template itself offline. Stand in for npm only: require the
// pinned install in a fresh directory and put this checkout's CLI there.
function runJob(job, cwd, storyDir = ".") {
  const temp = makeTempDir("story-gitlab-");
  fs.writeFileSync(path.join(temp, "npm"), `#!/bin/sh
set -eu
test "$PWD" != "$CI_PROJECT_DIR"
test "$*" = "install --global --prefix $PWD --ignore-scripts --no-audit --no-fund story-skills@${VERSION}"
mkdir bin
cp "$TMPDIR/cli" bin/story
`, { mode: 0o755 });
  fs.writeFileSync(path.join(temp, "cli"), '#!/bin/sh\nexec "$RUNTIME" "$ENTRY" "$@"\n', { mode: 0o755 });
  return spawnSync("sh", ["-ec", [...cli.before_script, ...job.script].join("\n")], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      ...pipeline.variables,
      STORY_DIR: storyDir,
      CI_PROJECT_DIR: cwd,
      CI_COMMIT_SHORT_SHA: "1234abcd",
      RUNTIME: process.execPath,
      ENTRY: path.join(repo, "bin/story.js"),
      TMPDIR: temp,
      PATH: `${temp}${path.delimiter}${process.env.PATH}`
    }
  });
}

describe("GitLab CI template", () => {
  test("checks merge requests and default branch pushes with one shared, pinned install per job", () => {
    expect(pipeline.variables).toEqual({ STORY_DIR: ".", STORY_VERSION: VERSION });
    expect(cli.image).toMatch(/^node:24-bookworm-slim@sha256:[a-f0-9]{64}$/);
    expect(cli.timeout).toBe("15 minutes");
    expect(checks.extends).toBe(".story-cli");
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

  test.skipIf(process.platform === "win32")("a new book passes and gets a report, a broken book stops at check", () => {
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "New book" });
    const clean = runJob(checks, root);
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stderr).toContain("Checks passed");
    expect(clean.stdout).toContain("New book");

    const broken = runJob(checks, repo, "examples/the-unraveled-thread");
    expect(broken.status).toBe(1);
    expect(broken.stderr).toContain("Checks failed: 4 errors, 3 warnings");
    expect(broken.stdout).toBe("");
  });

  test.skipIf(process.platform === "win32")("builds only the stamped HTML copy from a nested book, without pending matter", () => {
    const cwd = makeTempDir();
    const dir = "books/First draft";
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
