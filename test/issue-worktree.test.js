import { describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitEnv, reusableFixture } from "./helpers.js";

const SCRIPT = path.resolve(import.meta.dir, "..", "scripts", "issue-worktree.sh");
const TEMP_PREFIX = "issue-worktree-";

// Every child process runs in a folder this file made. An empty cwd would
// mean the test process's own folder, which is this repository's checkout.
function inTemp(cwd) {
  const top = cwd ? path.relative(os.tmpdir(), path.resolve(cwd)).split(path.sep)[0] : "";
  if (!top.startsWith(TEMP_PREFIX)) {
    throw new Error(`refusing to run outside a test folder: ${JSON.stringify(cwd)}`);
  }
  return cwd;
}

function git(cwd, args, input) {
  return execFileSync("git", args, { cwd: inTemp(cwd), encoding: "utf8", stdio: "pipe", env: gitEnv(), input }).trim();
}

// A git command expected to fail, such as a rebase that stops.
function gitStatus(cwd, ...args) {
  return spawnSync("git", args, { cwd: inTemp(cwd), encoding: "utf8", env: gitEnv() }).status;
}

// The HEAD file of a worktree, and the branches of a repository, read without
// starting git. `ref: refs/heads/x` is branch x; a bare hash is detached.
const gitFolder = (folder) => /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(folder, ".git"), "utf8"))[1];
const head = (folder) => fs.readFileSync(path.join(gitFolder(folder), "HEAD"), "utf8").trim();
const hasBranch = (shared, branch) => fs.existsSync(path.join(shared, ".git", "refs", "heads", branch));

// A repository whose main branch has one commit, and a bare copy of it as its
// origin, laid out as `git clone` leaves them.
const clonedOrigin = reusableFixture(TEMP_PREFIX, (dir) => {
  const clone = path.join(dir, "clone");
  const folder = path.join(clone, ".git");
  const origin = path.join(dir, "origin.git");
  fs.mkdirSync(clone);
  git(clone, ["init", "--quiet", "--template="]);
  git(clone, ["-c", "maintenance.auto=false", "commit", "--allow-empty", "--quiet", "-m", "start"]);
  fs.cpSync(folder, origin, { recursive: true });
  const config = fs.readFileSync(path.join(folder, "config"), "utf8");
  fs.writeFileSync(path.join(origin, "config"), config.replace("bare = false", "bare = true"));
  fs.writeFileSync(path.join(folder, "config"), `${config}[remote "origin"]\n\turl = ORIGIN\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[maintenance]\n\tauto = false\n`);
  const remote = path.join(folder, "refs", "remotes", "origin");
  fs.mkdirSync(remote, { recursive: true });
  fs.copyFileSync(path.join(folder, "refs", "heads", "main"), path.join(remote, "main"));
  fs.writeFileSync(path.join(remote, "HEAD"), "ref: refs/remotes/origin/main\n");
});

// A shared checkout at <root>/<checkout>, cloned from an origin of its own.
function sharedCheckout(checkout, into) {
  const { copy } = clonedOrigin();
  const root = into ?? copy;
  const shared = path.join(root, checkout);
  fs.mkdirSync(path.dirname(shared), { recursive: true });
  fs.renameSync(path.join(copy, "clone"), shared);
  const config = path.join(shared, ".git", "config");
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("url = ORIGIN", () => `url = ${path.join(copy, "origin.git")}`));
  return { root, shared };
}

// Runs the script as an agent whose project checkout is `shared`. Git gets
// gitEnv(), and bash gets no startup file or exported functions, so nothing
// from the developer's shell or git setup reaches the script.
function run(shared, args, env = {}, cwd = shared) {
  const { ISSUE_WORKTREE_ROOT, BASH_ENV, ENV, ...rest } = gitEnv();
  const inherited = Object.fromEntries(Object.entries(rest).filter(([key]) => !key.startsWith("BASH_FUNC_")));
  const result = spawnSync("bash", [SCRIPT, ...args], {
    cwd: inTemp(cwd),
    encoding: "utf8",
    env: { ...inherited, PWD: cwd, PAPERCLIP_WORKSPACE_CWD: shared, PAPERCLIP_AGENT_ID: "agent-1", ...env }
  });
  return { status: result.status, out: result.stdout.trim(), err: result.stderr };
}

// Runs the script and returns the worktree it made, failing the test unless
// it made one.
function worktree(shared, args, env) {
  const result = run(shared, args, env);
  expect(result.status, result.err).toBe(0);
  expect(result.out).not.toBe("");
  return inTemp(result.out);
}

// The script starts three processes for each folder of a path that is missing.
// Tests make the parents first where a missing one is not the point.
const makeFolder = (...parts) => fs.mkdirSync(path.join(...parts), { recursive: true });

const PAPERCLIP = path.join("instance", "projects", "proj-1", "story-skills");

// The worktree the script would make for an issue, on a new branch, made with
// one git command for a test about what the script does next.
function provisioned(root, shared, issue, branch, start = "main") {
  const folder = path.join(root, "instance", "workspaces", "agent-1", "worktrees", `story-skills-${issue}`);
  git(shared, ["worktree", "add", "--quiet", "-b", branch, folder, start]);
  return folder;
}

// The script is tooling for the Linux and macOS hosts automated agents run
// on; Git Bash on Windows would see the temp paths in another form.
describe.skipIf(process.platform === "win32")("scripts/issue-worktree.sh (#572)", () => {
  test("puts the worktree in the instance's workspaces folder, and a rerun returns it only for its own branch and checkout", () => {
    const { root, shared } = sharedCheckout(PAPERCLIP);
    const args = [".", "FOR-1", "fix/1-thing"];
    const first = worktree(shared, args);
    expect(first).toBe(path.join(root, "instance", "workspaces", "agent-1", "worktrees", "story-skills-FOR-1"));
    expect(head(first)).toBe("ref: refs/heads/fix/1-thing");
    expect(run(shared, args)).toMatchObject({ status: 0, out: first });
    expect(git(shared, ["status", "--porcelain"])).toBe("");

    // Leaving the branch out asks for the default, work/for-1. The rebase
    // test below asks for another branch by name.
    const other = run(shared, [".", "FOR-1"]);
    expect(other.status).toBe(1);
    expect(other.out).toBe("");
    expect(other.err).toContain("already holds branch 'fix/1-thing'");
    expect(hasBranch(shared, "work/for-1")).toBe(false);

    // Another checkout of the same name shares the worktree folder.
    const { shared: twin } = sharedCheckout(path.join("instance", "projects", "proj-2", "story-skills"), root);
    const foreign = run(twin, args);
    expect(foreign.status).toBe(1);
    expect(foreign.out).toBe("");
    expect(foreign.err).toContain(`${first} is not a worktree of ${twin}`);

    fs.copyFileSync(path.join(shared, ".git", "refs", "heads", "fix", "1-thing"), path.join(gitFolder(first), "HEAD"));
    const detached = run(shared, args);
    expect(detached.status).toBe(1);
    expect(detached.out).toBe("");
    expect(detached.err).toContain("has a detached HEAD, not branch 'fix/1-thing'");
  });

  test("the last projects folder counts, in any letter case, a symlinked path is kept, and a developer's git config, hooks and shell startup do not reach the script", () => {
    const { root } = sharedCheckout(path.join("real", "instance", "PROJECTS", "proj-1", "story-skills"));
    fs.symlinkSync(path.join(root, "real"), path.join(root, "projects"));
    const shared = path.join(root, "projects", "instance", "PROJECTS", "proj-1", "story-skills");
    makeFolder(root, "real", "instance", "workspaces", "agent-1", "worktrees");
    const home = path.join(root, "home");
    const hooks = path.join(home, "hooks");
    fs.mkdirSync(hooks, { recursive: true });
    const marker = path.join(root, "hook-ran");
    for (const name of ["post-checkout", "reference-transaction"]) {
      fs.writeFileSync(path.join(hooks, name), `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
    }
    fs.writeFileSync(path.join(home, ".gitconfig"), `[core]\n\thooksPath = ${hooks}\n[init]\n\tdefaultBranch = trunk\n`);
    const startup = path.join(home, "startup.sh");
    fs.writeFileSync(startup, `touch "${marker}"\n`);
    const saved = { BASH_ENV: process.env.BASH_ENV, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
    process.env.BASH_ENV = startup;
    process.env.GIT_CONFIG_GLOBAL = path.join(home, ".gitconfig");
    let made;
    try {
      made = worktree(shared, [".", "FOR-3"], { HOME: home, XDG_CONFIG_HOME: home });
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    expect(fs.existsSync(marker)).toBe(false);
    expect(made).toBe(path.join(root, "projects", "instance", "workspaces", "agent-1", "worktrees", "story-skills-FOR-3"));
    expect(head(made)).toBe("ref: refs/heads/work/for-3");
    expect(run(shared, [".", "FOR-3"])).toMatchObject({ status: 0, out: made });
  });

  test("a checkout under no projects folder needs ISSUE_WORKTREE_ROOT, which may be relative and start with the checkout's name", () => {
    const { root, shared } = sharedCheckout(path.join("checkouts", "story-skills"));
    // A temporary folder that is itself under a projects folder needs none.
    if (!/[/\\]projects[/\\]/i.test(shared)) {
      const refused = run(shared, [".", "FOR-6"]);
      expect(refused.status).toBe(1);
      expect(refused.out).toBe("");
      expect(refused.err).toContain("set ISSUE_WORKTREE_ROOT");
      expect(hasBranch(shared, "work/for-6")).toBe(false);
    }
    makeFolder(`${shared}-worktrees`, "agent-1");
    const made = run(shared, [".", "FOR-6"], { ISSUE_WORKTREE_ROOT: path.join("checkouts", "story-skills-worktrees") }, root);
    expect(made.status, made.err).toBe(0);
    expect(made.out).toBe(path.join(`${shared}-worktrees`, "agent-1", "story-skills-FOR-6"));
    expect(head(made.out)).toBe("ref: refs/heads/work/for-6");
  });

  test("refuses a worktree path inside the checkout however it gets there", () => {
    const { root, shared } = sharedCheckout(PAPERCLIP);
    makeFolder(shared, "sub");
    makeFolder(shared, "used", "agent-1");
    // Where outside/sub/../used leads if .. is read as text: a real folder, so
    // that wrong reading gives an answer and the script would accept it.
    makeFolder(root, "outside", "used", "agent-1");
    fs.symlinkSync(shared, path.join(root, "outside", "checkout"));
    fs.symlinkSync(path.join(shared, "sub"), path.join(root, "outside", "sub"));
    fs.symlinkSync(path.join(shared, "missing"), path.join(root, "outside", "dangling"));
    fs.symlinkSync(path.join(root, "instance"), path.join(root, "alias"));
    const tries = [
      ["from a checkout reached through a symlink", { PAPERCLIP_WORKSPACE_CWD: path.join(root, "alias", "projects", "proj-1", "story-skills"), ISSUE_WORKTREE_ROOT: path.join(shared, "used") }, "is inside the shared checkout"],
      ["through a symlink", { ISSUE_WORKTREE_ROOT: path.join(root, "outside", "checkout", "workspaces") }, "is inside the shared checkout"],
      ["through a symlink and ..", { ISSUE_WORKTREE_ROOT: `${path.join(root, "outside", "sub")}/../used` }, "is inside the shared checkout"],
      ["through .. below a missing folder", { ISSUE_WORKTREE_ROOT: `${shared}-missing/../story-skills` }, "cannot tell where"],
      ["through a dangling symlink", { ISSUE_WORKTREE_ROOT: path.join(root, "outside", "dangling") }, "cannot tell where"],
      ["through the agent id", { PAPERCLIP_AGENT_ID: `x/../../${path.join("projects", "proj-1", "story-skills")}` }, "cannot be a folder name"],
      ["through the agent id ..", { PAPERCLIP_AGENT_ID: "..", ISSUE_WORKTREE_ROOT: path.join(shared, "a", "b") }, "cannot be a folder name"]
    ];
    for (const [name, env, message] of tries) {
      const result = run(shared, [".", "FOR-9"], env);
      expect(result.status, name).toBe(1);
      expect(result.out, name).toBe("");
      expect(result.err, name).toContain(message);
    }
    const key = run(shared, [".", "FOR/../../9"]);
    expect(key.status).toBe(1);
    expect(key.err).toContain("cannot be a folder name");

    expect(fs.existsSync(`${shared}-missing`)).toBe(false);
    expect(fs.readdirSync(shared).sort()).toEqual([".git", "sub", "used"]);
    expect(fs.readdirSync(path.join(shared, "used", "agent-1"))).toEqual([]);
    expect(hasBranch(shared, "work")).toBe(false);
  });

  test("a worktree stopped in a rebase still holds the branch being rebased", () => {
    const { root, shared } = sharedCheckout(PAPERCLIP);
    // One commit on main for each side of a conflict over notes.txt.
    const commit = (branch, text) => `commit refs/heads/${branch}\ncommitter Test <test@example.com> 0 +0000\ndata 5\nnotes\nfrom refs/heads/main^0\nM 100644 inline notes.txt\ndata ${text.length}\n${text}\n`;
    git(shared, ["fast-import", "--quiet"], commit("ours", "branch\n") + commit("theirs", "main\n"));
    const merge = provisioned(root, shared, "FOR-12", "fix/12-merge", "ours");
    expect(gitStatus(merge, "rebase", "--exec", "false", "HEAD~1")).not.toBe(0);

    // The apply backend stops only on a conflict.
    const apply = provisioned(root, shared, "FOR-13", "fix/13-apply", "ours");
    expect(gitStatus(apply, "rebase", "--apply", "theirs")).not.toBe(0);

    for (const [stopped, issue, branch, state] of [[merge, "FOR-12", "fix/12-merge", "rebase-merge"], [apply, "FOR-13", "fix/13-apply", "rebase-apply"]]) {
      expect(fs.existsSync(path.join(gitFolder(stopped), state, "head-name")), state).toBe(true);
      expect(head(stopped), state).toMatch(/^[0-9a-f]{40,64}$/);
      expect(run(shared, [".", issue, branch]), state).toMatchObject({ status: 0, out: stopped });
    }
    const other = run(shared, [".", "FOR-12", "fix/other"]);
    expect(other.status).toBe(1);
    expect(other.err).toContain("already holds branch 'fix/12-merge'");
  });

  test("a worktree whose folder is moved away keeps its registration (#686) and its branch, whose name is matched literally (#685)", () => {
    const { root, shared } = sharedCheckout(PAPERCLIP);
    const args = [".", "FOR-21", "feat/aXb"];
    const made = provisioned(root, shared, "FOR-21", "feat/aXb");
    fs.writeFileSync(path.join(made, "wip.txt"), "unsaved\n");
    // What an unmounted ISSUE_WORKTREE_ROOT does to a worktree's folder.
    const parked = path.join(root, "unmounted-21");
    fs.renameSync(made, parked);
    // A rerun for the same issue stops, so the moved folder keeps its git folder.
    const moved = run(shared, args);
    expect(moved.status).toBe(1);
    expect(moved.err).toContain(`${made} is registered as a worktree of ${shared}, but its folder is missing`);
    expect(moved.err).toContain(`git -C ${shared} worktree remove --force ${made}`);
    expect(fs.existsSync(made)).toBe(false);
    // A worktree for another issue leaves the registration alone. The dot in
    // its branch is not a wildcard, so feat/a.b is free though feat/aXb is taken.
    const second = worktree(shared, [".", "FOR-16", "feat/a.b"]);
    expect(head(second)).toBe("ref: refs/heads/feat/a.b");
    const duplicate = run(shared, [".", "FOR-17", "feat/a.b"]);
    expect(duplicate.status).toBe(1);
    expect(duplicate.err).toContain("branch 'feat/a.b' is already checked out in another worktree");
    fs.renameSync(parked, made);
    expect(git(made, ["status", "--porcelain", "--branch"])).toBe("## feat/aXb\n?? wip.txt");

    // After a deleted folder, a rerun works once the stale registration is removed.
    fs.rmSync(made, { recursive: true, force: true });
    git(shared, ["worktree", "remove", "--force", made]);
    expect(run(shared, args)).toMatchObject({ status: 0, out: made });
    expect(head(made)).toBe("ref: refs/heads/feat/aXb");
  });
});
