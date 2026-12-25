import { describe, expect, spyOn, test } from "bun:test";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ALPINE_IMAGE, ALPINE_SMOKE_SCRIPT, COMPILE_SAFETY_FLAGS, TARGETS, alpineSpawn, archiveName, buildTarget, checksumsName, checksumsText, executableName, hostTarget, main as buildBinaries, parseArgs, sha256File, smokeRunner, smokeTest, verifyZip } from "../scripts/build-binaries.js";
import { formula, parseChecksums } from "../scripts/homebrew-formula.js";
import { writeZip } from "../src/packaging.js";
import { VERSION } from "../src/version.js";
import { git, gitEnv, makeTempDir, NODE_ON_PATH } from "./helpers.js";

const repoRoot = path.resolve(import.meta.dir, "..");
const readRepo = (relativePath) => fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
const HASH = (digit) => String(digit).repeat(64);
// Bytes deflate cannot shrink, the same on every run.
const noise = (blocks) => Buffer.concat(Array.from({ length: blocks }, (_, index) => crypto.createHash("sha256").update(String(index)).digest()));

function fakeArchive(command, args, options) {
  if (command === "bun") fs.writeFileSync(args.find((arg) => arg.startsWith("--outfile=")).slice(10), "binary");
  if (command === "tar" && args[0] === "-cf") fs.writeFileSync(args[1], "archive");
  if (command === "tar" && args[0] === "-xzf") fs.writeFileSync(path.join(options.cwd, args[2]), "binary");
}

describe("standalone binaries (#296)", () => {
  test("rejects a tarball that contains a different executable", () => {
    const spawn = (command, args, options) => {
      fakeArchive(command, args, options);
      if (args[0] === "-xzf") fs.writeFileSync(path.join(options.cwd, args[2]), "wrong");
      return { status: 0 };
    };
    expect(() => buildTarget(TARGETS[0], VERSION, makeTempDir(), { spawn })).toThrow("does not unpack to story");
  });

  test("a failed manifest rename rolls back replaced and newly created archives", async () => {
    const out = makeTempDir();
    const [first, second] = TARGETS;
    const archive = archiveName(VERSION, first);
    const manifest = checksumsName(VERSION);
    fs.writeFileSync(path.join(out, archive), "previous archive");
    fs.writeFileSync(path.join(out, manifest), "previous manifest");
    const rename = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to === path.join(out, manifest) && path.basename(path.dirname(from)).startsWith(".story-build-")) {
        throw new Error("manifest rename failed");
      }
      rename(from, to);
    });
    try {
      await expect(buildBinaries(["--target", first.name, "--target", second.name, "--out", out], {
        spawn: (...args) => { fakeArchive(...args); return { status: 0 }; }, log: () => {}
      })).rejects.toThrow("manifest rename failed");
    } finally {
      spy.mockRestore();
    }
    expect(fs.readdirSync(out).sort()).toEqual([archive, manifest].sort());
    expect(fs.readFileSync(path.join(out, archive), "utf8")).toBe("previous archive");
    expect(fs.readFileSync(path.join(out, manifest), "utf8")).toBe("previous manifest");
  });

  test("an interrupted rollback retains the backups and excludes a retry", async () => {
    const out = makeTempDir();
    const manifest = checksumsName(VERSION);
    const lock = path.join(out, ".story-publish.lock");
    fs.writeFileSync(path.join(out, manifest), "previous manifest");
    const run = () => buildBinaries(["--target", TARGETS[0].name, "--out", out], {
      spawn: (...args) => { fakeArchive(...args); return { status: 0 }; }, log: () => {}
    });
    const rename = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (path.dirname(to) === out) throw new Error("destination busy");
      rename(from, to);
    });
    try {
      await expect(run()).rejects.toThrow("Publication and rollback failed");
    } finally {
      spy.mockRestore();
    }
    await expect(run()).rejects.toThrow(".story-publish.lock");
    expect(fs.readFileSync(path.join(lock, manifest), "utf8")).toBe("previous manifest");
  });

  // Exercise the real worker entry point and tar with a tiny local compiler.
  test.skipIf(!NODE_ON_PATH || process.platform === "win32")("parallel workers preserve verified files on failure and exclude a competing publisher", async () => {
    const bin = makeTempDir();
    const out = makeTempDir();
    fs.writeFileSync(path.join(bin, "bun"), `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    --target=bun-linux-arm64) if [ "$GENERATION" = second ]; then exit 71; fi ;;
    --outfile=*) printf '%s' "$GENERATION" > "\${arg#--outfile=}" ;;
  esac
done
`, { mode: 0o755 });
    const targets = ["linux-x64", "linux-arm64"];
    const run = (generation, names = targets) => spawnSync("node", ["scripts/build-binaries.js", "--out", out, ...names.flatMap((name) => ["--target", name])], {
      cwd: repoRoot, encoding: "utf8", env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, GENERATION: generation }
    });
    const first = run("first");
    expect(first.status, first.stderr).toBe(0);
    const files = targets.map((name) => archiveName(VERSION, TARGETS.find((target) => target.name === name)));
    const manifest = checksumsName(VERSION);
    const sums = checksumsText(files.map((file) => ({ file, sha256: sha256File(path.join(out, file)) })));
    expect(fs.readFileSync(path.join(out, manifest), "utf8")).toBe(sums);
    const second = run("second");
    expect(second.status).toBe(1);
    expect(second.stderr).toContain("bun-linux-arm64");
    expect(fs.readdirSync(out).sort()).toEqual([...files, manifest].sort());
    expect(fs.readFileSync(path.join(out, manifest), "utf8")).toBe(sums);
    expect(checksumsText(files.map((file) => ({ file, sha256: sha256File(path.join(out, file)) })))).toBe(sums);

    // Pause publication between renames while another process tries to
    // publish a different set of binaries into the same folder.
    let competing;
    const rename = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename(from, to);
      if (to === path.join(out, files[0])) competing = run("competing", targets.slice(0, 1));
    });
    try {
      await buildBinaries(["--out", out, ...targets.flatMap((name) => ["--target", name])], {
        spawn: (...args) => { fakeArchive(...args); return { status: 0 }; }, log: () => {}
      });
    } finally {
      spy.mockRestore();
    }
    expect(competing.status).toBe(1);
    expect(competing.stderr).toContain(".story-publish.lock");
    expect(fs.readdirSync(out).sort()).toEqual([...files, manifest].sort());
    expect(fs.readFileSync(path.join(out, manifest), "utf8")).toBe(
      checksumsText(files.map((file) => ({ file, sha256: sha256File(path.join(out, file)) })))
    );
  }, 30000);

  test("every release target has an archive name the formula and release share", () => {
    expect(TARGETS.map((target) => target.name)).toEqual(["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64", "linux-x64-musl", "linux-arm64-musl", "windows-x64"]);
    expect(TARGETS.map((target) => archiveName("1.2.3", target))).toEqual([
      "story-skills_1.2.3_darwin_arm64.tar.gz",
      "story-skills_1.2.3_darwin_x64.tar.gz",
      "story-skills_1.2.3_linux_x64.tar.gz",
      "story-skills_1.2.3_linux_arm64.tar.gz",
      "story-skills_1.2.3_linux_x64_musl.tar.gz",
      "story-skills_1.2.3_linux_arm64_musl.tar.gz",
      "story-skills_1.2.3_windows_x64.zip"
    ]);
    // The workflows find a target's archive by its name with - as _.
    for (const target of TARGETS) {
      expect(archiveName("1.2.3", target)).toStartWith(`story-skills_1.2.3_${target.name.replaceAll("-", "_")}.`);
    }
    expect(TARGETS.map(executableName)).toEqual(["story", "story", "story", "story", "story", "story", "story.exe"]);
    expect(checksumsName("1.2.3")).toBe("story-skills_1.2.3_checksums.txt");
  });

  test("the checksums file is sha256sum format, sorted, and reads back", () => {
    const text = checksumsText([{ file: "b.zip", sha256: HASH(2) }, { file: "a.tar.gz", sha256: HASH(1) }]);
    expect(text).toBe(`${HASH(1)}  a.tar.gz\n${HASH(2)}  b.zip\n`);
    expect(parseChecksums(text)).toEqual({ "a.tar.gz": HASH(1), "b.zip": HASH(2) });
    const file = path.join(makeTempDir(), "x");
    fs.writeFileSync(file, "abc");
    expect(sha256File(file)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  test("arguments pick targets, the host, and refuse a smoke test the host cannot run", () => {
    expect(parseArgs([]).targets).toEqual(TARGETS);
    expect(parseArgs(["--target", "linux-arm64"]).targets.map((target) => target.name)).toEqual(["linux-arm64"]);
    expect(parseArgs(["--host"], "win32", "x64").targets.map((target) => target.name)).toEqual(["windows-x64"]);
    expect(parseArgs(["--target", "darwin-arm64", "--smoke"], "darwin", "arm64").smoke).toBe(true);
    expect(() => parseArgs(["--target", "darwin-x64", "--smoke"], "darwin", "arm64")).toThrow("--smoke runs the binary here, so it needs this machine's target (darwin-arm64)");
    expect(() => parseArgs(["--target", "sparc"])).toThrow("unknown target sparc");
    expect(() => parseArgs(["--host"], "freebsd", "x64")).toThrow("no release target for freebsd-x64");
    expect(() => parseArgs(["--out"])).toThrow("--out needs a folder");
    expect(hostTarget("linux", "arm64").name).toBe("linux-arm64");
    expect(hostTarget("linux", "x64").name).toBe("linux-x64");
  });

  test("musl builds use Bun's musl targets and smoke-test in Alpine on a Linux machine of their architecture (#893)", () => {
    const named = (name) => TARGETS.find((target) => target.name === name);
    expect(named("linux-x64-musl").bun).toBe("bun-linux-x64-musl-baseline");
    expect(named("linux-arm64-musl").bun).toBe("bun-linux-arm64-musl");
    expect(smokeRunner(named("linux-x64"), "linux", "x64")).toBe("host");
    expect(smokeRunner(named("linux-x64-musl"), "linux", "x64")).toBe("alpine");
    expect(smokeRunner(named("linux-arm64-musl"), "linux", "x64")).toBeNull();
    expect(smokeRunner(named("linux-arm64-musl"), "linux", "arm64")).toBe("alpine");
    expect(smokeRunner(named("linux-x64-musl"), "darwin", "x64")).toBeNull();
    expect(parseArgs(["--target", "linux-x64-musl", "--smoke"], "linux", "x64").smoke).toBe(true);
    expect(() => parseArgs(["--target", "linux-arm64-musl", "--smoke"], "linux", "x64")).toThrow("needs this machine's target (linux-x64 or linux-x64-musl)");
    expect(() => parseArgs(["--target", "linux-x64-musl", "--smoke"], "darwin", "arm64")).toThrow("needs this machine's target (darwin-arm64)");
    expect(ALPINE_IMAGE).toMatch(/^alpine:\d+\.\d+@sha256:[0-9a-f]{64}$/);
  });

  test("a musl build smoke-tests in Alpine, and a target the machine cannot run is not smoke-tested", () => {
    const build = (name, platform, arch) => {
      const calls = [];
      const spawn = (command, args, options) => {
        calls.push({ command, args });
        fakeArchive(command, args, options);
        const stdout = args.includes("--help") ? "Usage: story <command> [options]\n" : `${VERSION}\n`;
        return { status: 0, stdout, stderr: "" };
      };
      const log = [];
      buildTarget(TARGETS.find((target) => target.name === name), VERSION, makeTempDir(), { smoke: true, spawn, log: (line) => log.push(line), platform, arch });
      return { calls, log };
    };
    const musl = build("linux-arm64-musl", "linux", "arm64");
    const runs = musl.calls.filter((call) => call.command === "docker");
    expect(runs.map((call) => call.args.slice(call.args.indexOf(ALPINE_IMAGE) + 5))).toEqual([["--version"], ["validate", path.join(repoRoot, "examples", "the-last-ember")], ["--help"], ["--version"]]);
    expect(musl.calls.some((call) => call.command.endsWith("story"))).toBe(false);
    expect(musl.log).toEqual([`Smoke-tested linux-arm64-musl in ${ALPINE_IMAGE}: --version ${VERSION}, validate and --help passed`]);
    const elsewhere = build("linux-arm64-musl", "linux", "x64");
    expect(elsewhere.calls.map((call) => call.command)).toEqual(["bun", "tar", "tar"]);
    expect(elsewhere.log).toEqual([]);
  });

  test("the Alpine runner mounts the executable, the arguments' paths, and the working folder", () => {
    const calls = [];
    const spawn = (command, args) => {
      calls.push({ command, args });
      return { status: 0, stdout: "", stderr: "" };
    };
    const run = alpineSpawn(TARGETS.find((target) => target.name === "linux-arm64-musl"), spawn);
    run("/work/story", ["validate", "/repo/examples/x"]);
    run("/work/story", ["--version"], { cwd: "/tmp/folder" });
    expect(calls[0].command).toBe("docker");
    expect(calls[0].args).toEqual([
      "run", "--rm", "--platform", "linux/arm64",
      "--mount", "type=bind,source=/work,target=/work,readonly", "--mount", "type=bind,source=/repo/examples/x,target=/repo/examples/x,readonly",
      ALPINE_IMAGE, "sh", "-c", ALPINE_SMOKE_SCRIPT, "/work/story", "validate", "/repo/examples/x"
    ]);
    expect(calls[1].args).toEqual([
      "run", "--rm", "--platform", "linux/arm64",
      "--mount", "type=bind,source=/work,target=/work,readonly", "--mount", "type=bind,source=/tmp/folder,target=/tmp/folder", "--workdir", "/tmp/folder",
      ALPINE_IMAGE, "sh", "-c", ALPINE_SMOKE_SCRIPT, "/work/story", "--version"
    ]);
    alpineSpawn(TARGETS.find((target) => target.name === "linux-x64-musl"), spawn)("/w/story", []);
    expect(calls[2].args.slice(0, 4)).toEqual(["run", "--rm", "--platform", "linux/amd64"]);
    expect(ALPINE_SMOKE_SCRIPT).toContain("apk add --no-cache --quiet libstdc++");
    expect(ALPINE_SMOKE_SCRIPT).toEndWith('exec "$0" "$@"');
  });

  test("the smoke test checks the version, a validate run, and the usage", () => {
    const ok = (stdout) => (command, args) => ({ status: 0, stdout: args[0] === "--help" ? "Usage: story <command> [options]\n" : stdout, stderr: "" });
    expect(() => smokeTest("story", VERSION, ok(`${VERSION}\n`))).not.toThrow();
    expect(() => smokeTest("story", VERSION, ok("0.0.1\n"))).toThrow(`--version printed "0.0.1\\n" (exit 0), expected ${VERSION}`);
    // A loader error, such as a missing libstdc++, is in the message.
    expect(() => smokeTest("story", VERSION, () => ({ status: 127, stdout: "", stderr: "Error loading shared library libstdc++.so.6\n" }))).toThrow("(exit 127), expected " + VERSION + ": Error loading shared library libstdc++.so.6");
    let calls = 0;
    const failingValidate = () => (calls++ === 0 ? { status: 0, stdout: `${VERSION}\n` } : { status: 1, stdout: "", stderr: "boom" });
    expect(() => smokeTest("story", VERSION, failingValidate)).toThrow("validate");
    const noUsage = (command, args) => ({ status: 0, stdout: args[0] === "--help" ? "" : `${VERSION}\n`, stderr: "" });
    expect(() => smokeTest("story", VERSION, noUsage)).toThrow("--help did not print the usage");
  });

  test("the binary is compiled without bunfig.toml or .env autoload, and the smoke test checks it", () => {
    const calls = [];
    const spawn = (command, args, options) => {
      calls.push({ command, args });
      fakeArchive(command, args, options);
      return { status: 0, stdout: "", stderr: "" };
    };
    const out = makeTempDir();
    const target = TARGETS.find((entry) => entry.name === "linux-x64");
    buildTarget(target, VERSION, path.relative(process.cwd(), out), { spawn });
    const extract = calls.find((call) => call.command === "tar" && call.args[0] === "-xzf");
    expect(extract.args[1]).toBe(path.join(out, archiveName(VERSION, target)));
    const compile = calls.find((call) => call.command === "bun");
    expect(compile.args).toContain("--bytecode");
    expect(COMPILE_SAFETY_FLAGS).toEqual(["--no-compile-autoload-bunfig", "--no-compile-autoload-dotenv"]);
    for (const flag of COMPILE_SAFETY_FLAGS) {
      expect(compile.args).toContain(flag);
    }

    // A binary that runs the working folder's preload fails the smoke test.
    const preloading = (command, args, options) => {
      if (options.cwd && fs.existsSync(path.join(options.cwd, "bunfig.toml"))) {
        const script = fs.readFileSync(path.join(options.cwd, "preload.js"), "utf8");
        const marker = JSON.parse(script.match(/writeFileSync\((".*?"),/)[1]);
        fs.writeFileSync(marker, "ran");
      }
      return { status: 0, stdout: args[0] === "--help" ? "Usage: story <command>\n" : `${VERSION}\n`, stderr: "" };
    };
    expect(() => smokeTest("story", VERSION, preloading)).toThrow("ran the preload script");
  });

  test("the Windows zip is read back and must unpack to the executable (#589)", () => {
    const dir = makeTempDir();
    const archive = path.join(dir, "story.zip");
    // Compressible, so the entry is deflated, with an incompressible tail.
    const executable = Buffer.concat([Buffer.from("MZ story executable ".repeat(4000)), noise(128)]);
    writeZip(archive, [{ name: "story.exe", content: executable }]);
    expect(fs.readFileSync(archive).readUInt16LE(8)).toBe(8);
    expect(() => verifyZip(archive, "story.exe", executable)).not.toThrow();
    expect(() => verifyZip(archive, "story", executable)).toThrow(`${archive} does not unpack to story`);
    expect(() => verifyZip(archive, "story.exe", Buffer.from("other"))).toThrow("does not unpack to story.exe");

    // A wrong byte in the deflated data fails to inflate or unpacks to
    // something else.
    const zip = fs.readFileSync(archive);
    zip[100] ^= 0xff;
    fs.writeFileSync(archive, zip);
    expect(() => verifyZip(archive, "story.exe", executable)).toThrow(`${archive} does not unpack to story.exe`);

    // A stored entry is compared as it is.
    const random = noise(64);
    writeZip(archive, [{ name: "story.exe", content: random }]);
    expect(fs.readFileSync(archive).readUInt16LE(8)).toBe(0);
    expect(() => verifyZip(archive, "story.exe", random)).not.toThrow();
  });

  test("the formula installs story from the release for each macOS and Linux target, and tests its version", () => {
    const sums = Object.fromEntries(TARGETS.map((target, index) => [archiveName("1.2.3", target), HASH(index + 1)]));
    const ruby = formula("1.2.3", sums);
    expect(ruby).toContain("class StorySkills < Formula");
    expect(ruby).toContain('version "1.2.3"');
    for (const [index, target] of TARGETS.entries()) {
      if (target.os === "windows" || target.libc === "musl") {
        expect(ruby).not.toContain(archiveName("1.2.3", target));
        continue;
      }
      expect(ruby).toContain(`url "https://github.com/danjdewhurst/story-skills/releases/download/v1.2.3/${archiveName("1.2.3", target)}"\n      sha256 "${HASH(index + 1)}"`);
    }
    expect(ruby).toContain('bin.install "story"');
    expect(ruby).toContain('assert_equal "1.2.3", shell_output("#{bin}/story --version").strip');
    expect(() => formula("1.2.3", {})).toThrow("no entry for story-skills_1.2.3_darwin_arm64.tar.gz");
    expect(() => formula("v1.2.3", sums)).toThrow("version must be X.Y.Z");
  });

  test("SECURITY.md names the archive extensions the release writes (#680)", () => {
    // The extension follows the architecture: .tar.gz, or .zip for Windows.
    const extensionOf = (name) => name.slice(name.indexOf(".", name.lastIndexOf("_")));
    const security = readRepo("SECURITY.md");
    const windows = archiveName("1.2.3", TARGETS.find((target) => target.os === "windows"));
    const unix = archiveName("1.2.3", TARGETS.find((target) => target.os === "linux"));
    expect(extensionOf(windows)).toBe(".zip");
    expect(security).toContain(`\`${extensionOf(windows)}\``);
    expect(security).toContain(extensionOf(unix));
  });

  test("CI and the publish workflow build and smoke-test each target on its own OS", () => {
    for (const file of [".github/workflows/ci.yml", ".github/workflows/publish.yml"]) {
      const workflow = readRepo(file);
      for (const [target, runner] of [["darwin-arm64", "macos-latest"], ["darwin-x64", "macos-15-intel"], ["linux-x64", "ubuntu-latest"], ["linux-arm64", "ubuntu-24.04-arm"], ["linux-x64-musl", "ubuntu-latest"], ["linux-arm64-musl", "ubuntu-24.04-arm"], ["windows-x64", "windows-latest"]]) {
        // CI's macOS entries go on with a shard.
        const entry = `- { target: ${target}, runner: ${runner}`;
        expect([" }", ", "].some((end) => workflow.includes(`${entry}${end}`)), entry).toBe(true);
      }
      expect(workflow).toContain('bun scripts/build-binaries.js --target "${{ matrix.target }}" --smoke');
    }
    const publish = readRepo(".github/workflows/publish.yml");
    expect(publish).toContain('gh release upload "$TAG" dist/binaries/* --repo "$GITHUB_REPOSITORY" --clobber');
    expect(publish).toContain("sha256sum story-skills_");
    // The tap update is skipped, successfully, without its token.
    expect(publish).toContain("TAP_KEY: ${{ secrets.HOMEBREW_TAP_DEPLOY_KEY }}");
    expect(publish).toContain("StrictHostKeyChecking=yes");
    expect(publish).toContain("if: steps.token.outputs.present == 'true'");
    expect(publish).toContain('node scripts/homebrew-formula.js "$version"');
  });

  // Needs GNU sort, as the workflow's Ubuntu runner has.
  test.skipIf(process.platform !== "linux" || !NODE_ON_PATH)("the tap update never moves the formula back a version", () => {
    const publish = readRepo(".github/workflows/publish.yml");
    const start = publish.indexOf("- name: Update the formula in the tap");
    expect(start).toBeGreaterThan(0);
    const step = publish.slice(start);
    const script = step.slice(step.indexOf("run: |\n") + 7).match(/^(?: {10}.*\n|\n)+/)[0].replace(/^ {10}/gm, "");
    const sums = (version) => TARGETS.map((target) => `${"a".repeat(64)}  ${archiveName(version, target)}`).join("\n");
    const cases = [["0.29.0", "0.28.0", "0.29.0"], ["0.9.0", "0.10.0", "0.10.0"], ["0.28.0", "0.28.0", "0.28.0"], [null, "0.28.0", "0.28.0"], ["1..0", "0.28.0", "1..0"]];
    // The first case that writes a formula runs the real script. The others get
    // the same text from a stand-in, which wants the same arguments.
    const real = "0.10.0";
    const isBroken = (version) => version !== null && !/^\d+\.\d+\.\d+$/.test(version);
    // One bare tap with a branch for each case. HEAD names the branch the
    // step clones and pushes to.
    const tap = path.join(makeTempDir("tap-"), "tap.git");
    git(path.dirname(tap), "init", "-q", "--bare", tap);
    const file = (name, text) => `M 100644 inline ${name}\ndata ${Buffer.byteLength(text)}\n${text}\n`;
    const seed = spawnSync("git", ["fast-import", "--quiet"], {
      cwd: tap,
      encoding: "utf8",
      env: gitEnv(),
      input: cases.map(([current], index) => `commit refs/heads/case-${index}\ncommitter Test <test@example.com> 1 +0000\ndata 4\nSeed\n${file("README.md", "Tap\n")}`
        + (current === null ? "" : file("story-skills.rb", isBroken(current) ? `  version "${current}"\n` : formula(current, parseChecksums(sums(current)))))).join("")
    });
    expect(seed.status, seed.stderr).toBe(0);
    for (const [index, [current, next]] of cases.entries()) {
      const broken = isBroken(current);
      fs.writeFileSync(path.join(tap, "HEAD"), `ref: refs/heads/case-${index}\n`);
      const temp = makeTempDir("tap-");
      fs.mkdirSync(path.join(temp, "checksums"));
      fs.writeFileSync(path.join(temp, "checksums", `story-skills_${next}_checksums.txt`), sums(next));
      fs.writeFileSync(path.join(temp, "formula"), formula(next, parseChecksums(sums(next))));
      if (next !== real) {
        fs.mkdirSync(path.join(temp, "bin"));
        fs.writeFileSync(path.join(temp, "bin", "node"), `#!/bin/sh\n[ "$*" = "scripts/homebrew-formula.js ${next} $RUNNER_TEMP/checksums/story-skills_${next}_checksums.txt" ] || exit 9\ncat "$RUNNER_TEMP/formula"\n`, { mode: 0o755 });
      }
      const result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-c", script], {
        cwd: repoRoot,
        encoding: "utf8",
        env: { ...process.env, PATH: `${path.join(temp, "bin")}${path.delimiter}${process.env.PATH}`, HOME: temp, XDG_CONFIG_HOME: temp, TAG: `v${next}`, TAP_KEY: "unused", RUNNER_TEMP: temp, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${tap}.insteadOf`, GIT_CONFIG_VALUE_0: "git@github.com:danjdewhurst/homebrew-tap.git" }
      });
      expect(result.status, result.stderr).toBe(broken ? 1 : 0);
      expect(result.stdout.includes("::error::")).toBe(broken);
      expect(result.stdout.includes("::notice::")).toBe(current === "0.29.0");
    }
    const formulas = git(tap, "show", ...cases.map((_, index) => `case-${index}:story-skills.rb`));
    expect([...formulas.matchAll(/^  version "(.*)"$/gm)].map((match) => match[1])).toEqual(cases.map(([, , kept]) => kept));
  });
});
