import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { TARGETS, archiveName } from "../scripts/build-binaries.js";
import { ALL_SKILLS_ZIP, MAX_DESCRIPTION_LENGTH, buildSkillZips, listFiles, parseArgs, skillEntries, skillNames } from "../scripts/build-skill-zips.js";
import { CHMOD_IGNORED, makeTempDir, UNZIP_ON_PATH } from "./helpers.js";

const repoRoot = path.resolve(import.meta.dir, "..");
const skillsDir = path.join(repoRoot, "skills");
const readRepo = (relativePath) => fs.readFileSync(path.join(repoRoot, relativePath), "utf8");

// Reads a zip through its central directory, as an unzip tool does, and
// inflates each entry, so the test needs no unzip binary.
function readZip(file) {
  const zip = fs.readFileSync(file);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(-1);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const method = zip.readUInt16LE(at + 10);
    const date = zip.readUInt16LE(at + 14);
    const compressedSize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const localOffset = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const dataStart = localOffset + 30 + zip.readUInt16LE(localOffset + 26) + zip.readUInt16LE(localOffset + 28);
    const body = zip.subarray(dataStart, dataStart + compressedSize);
    entries.set(name, { date, content: method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body) });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function writeSkill(root, name, files) {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, name, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

const skillMd = (name, description = "Use when testing.") => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

describe("skill zips for claude.ai and release downloads (#394)", () => {
  // One build of the repository's skills, which the tests below only read.
  let out;
  let written;
  beforeAll(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "story-skills-zips-"));
    written = buildSkillZips(skillsDir, out);
  });
  afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

  test("each zip holds one skill folder at its top, with every file in it", () => {
    const names = skillNames(skillsDir);
    expect(names).toContain("story-maintenance");
    expect(written).toEqual([...names.map((name) => `${name}.zip`), ALL_SKILLS_ZIP]);
    for (const name of names) {
      const entries = readZip(path.join(out, `${name}.zip`));
      for (const [entry, { date }] of entries) {
        expect(entry.startsWith(`${name}/`)).toBe(true);
        expect(date).toBe(33);
      }
      const files = listFiles(path.join(skillsDir, name));
      expect([...entries.keys()].filter((entry) => !entry.endsWith("/"))).toEqual(files.map((file) => `${name}/${file}`));
      for (const file of files) {
        expect(entries.get(`${name}/${file}`).content.equals(fs.readFileSync(path.join(skillsDir, name, file)))).toBe(true);
      }
    }
    // The bundled CLI and its package.json travel with story-maintenance.
    const maintenance = readZip(path.join(out, "story-maintenance.zip"));
    expect(maintenance.has("story-maintenance/scripts/story.js")).toBe(true);
    expect(maintenance.has("story-maintenance/scripts/package.json")).toBe(true);
    expect(maintenance.has("story-maintenance/references/conventions.md")).toBe(true);
  });

  test("all-skills.zip holds every skill folder side by side, so cross-skill links resolve", () => {
    const entries = readZip(path.join(out, ALL_SKILLS_ZIP));
    for (const name of skillNames(skillsDir)) {
      expect(entries.has(`${name}/SKILL.md`)).toBe(true);
    }
    expect(entries.has("story-maintenance/references/conventions.md")).toBe(true);
  });

  test("the zips are byte-identical from one build to the next", () => {
    const root = makeTempDir();
    for (const name of ["one", "two"]) {
      writeSkill(root, name, { "SKILL.md": skillMd(name), "references/a.md": `${name} `.repeat(500), "references/deep/b.md": "note" });
    }
    const first = makeTempDir();
    const second = makeTempDir();
    buildSkillZips(root, first);
    // Other file times and another creation order must not reach the zips.
    for (const name of ["one", "two"]) {
      const files = listFiles(path.join(root, name)).map((file) => [file, fs.readFileSync(path.join(root, name, file))]);
      fs.rmSync(path.join(root, name), { recursive: true });
      writeSkill(root, name, Object.fromEntries(files.reverse()));
      for (const [file] of files) {
        fs.utimesSync(path.join(root, name, file), 1e9, 1e9);
      }
    }
    expect(buildSkillZips(root, second)).toEqual(["one.zip", "two.zip", ALL_SKILLS_ZIP]);
    for (const file of fs.readdirSync(first)) {
      expect(fs.readFileSync(path.join(first, file)).equals(fs.readFileSync(path.join(second, file))), file).toBe(true);
    }
  });

  test.skipIf(!UNZIP_ON_PATH)("unzip accepts the archives when it is installed", () => {
    for (const file of ["chapter-writing.zip", "story-maintenance.zip", ALL_SKILLS_ZIP]) {
      const result = spawnSync("unzip", ["-t", path.join(out, file)], { encoding: "utf8" });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("No errors detected");
    }
    const target = makeTempDir();
    expect(spawnSync("unzip", ["-q", path.join(out, "chapter-writing.zip"), "-d", target]).status).toBe(0);
    expect(fs.readFileSync(path.join(target, "chapter-writing", "SKILL.md"), "utf8")).toBe(readRepo("skills/chapter-writing/SKILL.md"));
  });

  test("dotfiles are left out and nested folders get directory entries", () => {
    const root = makeTempDir();
    writeSkill(root, "demo", { "SKILL.md": skillMd("demo"), ".DS_Store": "x", "references/deep/note.md": "note", "references/.hidden": "x" });
    expect(skillEntries("demo", path.join(root, "demo")).map((entry) => entry.name)).toEqual([
      "demo/",
      "demo/SKILL.md",
      "demo/references/",
      "demo/references/deep/",
      "demo/references/deep/note.md"
    ]);
  });

  test("a skill claude.ai would reject on upload stops the build", () => {
    const root = makeTempDir();
    writeSkill(root, "no-skill-md", { "README.md": "x" });
    expect(() => skillEntries("no-skill-md", path.join(root, "no-skill-md"))).toThrow("skills/no-skill-md has no SKILL.md");
    writeSkill(root, "mismatch", { "SKILL.md": skillMd("other") });
    expect(() => skillEntries("mismatch", path.join(root, "mismatch"))).toThrow("it must match the folder name");
    writeSkill(root, "Bad_Name", { "SKILL.md": skillMd("Bad_Name") });
    expect(() => skillEntries("Bad_Name", path.join(root, "Bad_Name"))).toThrow("lowercase letters, numbers, and hyphens");
    writeSkill(root, "long", { "SKILL.md": skillMd("long", "x".repeat(MAX_DESCRIPTION_LENGTH + 1)) });
    expect(() => skillEntries("long", path.join(root, "long"))).toThrow(`the limit is ${MAX_DESCRIPTION_LENGTH}`);
    writeSkill(root, "linked", { "SKILL.md": skillMd("linked") });
    fs.symlinkSync(path.join(root, "linked", "SKILL.md"), path.join(root, "linked", "copy.md"));
    expect(() => skillEntries("linked", path.join(root, "linked"))).toThrow("copy.md is a symlink");
    expect(() => buildSkillZips(makeTempDir(), makeTempDir())).toThrow("no skills found");
  });

  test("a rebuild removes the zip of a skill that is gone, and leaves release archives alone", () => {
    const root = makeTempDir();
    const out = makeTempDir();
    writeSkill(root, "kept", { "SKILL.md": skillMd("kept") });
    writeSkill(root, "dropped", { "SKILL.md": skillMd("dropped") });
    writeSkill(root, "edited", { "SKILL.md": skillMd("edited") });
    buildSkillZips(root, out);
    fs.appendFileSync(path.join(out, "edited.zip"), "user edit");
    fs.rmSync(path.join(root, "edited"), { recursive: true });
    const foreign = makeTempDir();
    writeSkill(foreign, "backup", { "SKILL.md": skillMd("backup"), "other.txt": "mine" });
    writeSkill(foreign, "foreign", { "SKILL.md": skillMd("foreign") });
    const elsewhere = makeTempDir();
    buildSkillZips(foreign, elsewhere);
    for (const file of ["backup.zip", "foreign.zip"]) {
      fs.copyFileSync(path.join(elsewhere, file), path.join(out, file));
    }
    fs.writeFileSync(path.join(out, "thesis.zip"), "mine");
    const preserved = ["backup.zip", "foreign.zip", "edited.zip", "thesis.zip"];
    const contents = () => preserved.map((file) => fs.readFileSync(path.join(out, file)));
    const before = contents();
    fs.writeFileSync(path.join(out, "story-skills_1.2.3_windows_x64.zip"), "binary");
    fs.writeFileSync(path.join(out, "notes.txt"), "keep");
    fs.rmSync(path.join(root, "dropped"), { recursive: true });
    expect(buildSkillZips(root, out)).toEqual(["kept.zip", ALL_SKILLS_ZIP]);
    expect(contents()).toEqual(before);
    expect(fs.readdirSync(out).sort()).toEqual([".story-skill-zips.json", ALL_SKILLS_ZIP, "kept.zip", "notes.txt", "story-skills_1.2.3_windows_x64.zip", ...preserved].sort());
  });

  test("a failed combined archive still records the individual zips", () => {
    const root = makeTempDir();
    const out = makeTempDir();
    writeSkill(root, "kept", { "SKILL.md": skillMd("kept") });
    writeSkill(root, "dropped", { "SKILL.md": skillMd("dropped") });
    fs.mkdirSync(path.join(out, ALL_SKILLS_ZIP));
    expect(() => buildSkillZips(root, out)).toThrow();
    expect(fs.existsSync(path.join(out, "dropped.zip"))).toBe(true);
    fs.rmdirSync(path.join(out, ALL_SKILLS_ZIP));
    fs.rmSync(path.join(root, "dropped"), { recursive: true });
    buildSkillZips(root, out);
    expect(fs.existsSync(path.join(out, "dropped.zip"))).toBe(false);
  });

  test.skipIf(CHMOD_IGNORED)("an unreadable stale zip is retried on the next build", () => {
    const root = makeTempDir();
    const out = makeTempDir();
    for (const name of ["blocked", "dropped", "kept"]) {
      writeSkill(root, name, { "SKILL.md": skillMd(name) });
    }
    buildSkillZips(root, out);
    for (const name of ["blocked", "dropped"]) fs.rmSync(path.join(root, name), { recursive: true });
    const kept = path.join(out, "kept.zip");
    fs.chmodSync(kept, 0o200);
    const blocked = path.join(out, "blocked.zip");
    fs.chmodSync(blocked, 0);
    try {
      buildSkillZips(root, out);
      expect(fs.existsSync(blocked)).toBe(true);
      expect(fs.existsSync(path.join(out, "dropped.zip"))).toBe(false);
    } finally {
      fs.chmodSync(kept, 0o600);
      fs.chmodSync(blocked, 0o600);
    }
    fs.rmSync(path.join(root, "kept"), { recursive: true });
    writeSkill(root, "new", { "SKILL.md": skillMd("new") });
    buildSkillZips(root, out);
    expect(fs.existsSync(kept)).toBe(false);
    expect(fs.existsSync(blocked)).toBe(false);
  });

  test("a stale zip is removed even when it exceeds the manuscript reader's entry limit", () => {
    const root = makeTempDir();
    const out = makeTempDir();
    writeSkill(root, "kept", { "SKILL.md": skillMd("kept") });
    const files = { "SKILL.md": skillMd("large") };
    for (let i = 1; i < 10000; i += 1) files[`${i}.txt`] = "";
    writeSkill(root, "large", files);
    buildSkillZips(root, out);
    const zip = path.join(out, "large.zip");
    expect(fs.existsSync(zip)).toBe(true);
    fs.rmSync(path.join(root, "large"), { recursive: true });
    buildSkillZips(root, out);
    expect(fs.existsSync(zip)).toBe(false);
  }, 60000);

  test("arguments take an output folder", () => {
    expect(parseArgs(["--out", "x"]).out).toBe(path.resolve("x"));
    expect(parseArgs([]).out).toBe(path.join(repoRoot, "dist", "skills"));
    expect(() => parseArgs(["--out"])).toThrow("--out needs a folder");
    expect(() => parseArgs(["--zip"])).toThrow("unknown argument --zip");
  });

  test("the publish workflow attaches, checksums, and attests the skill zips", () => {
    const publish = readRepo(".github/workflows/publish.yml");
    const pack = publish.indexOf("node scripts/build-skill-zips.js --out dist/binaries");
    expect(pack).toBeGreaterThan(publish.indexOf("pattern: binary-*"));
    const cleanup = publish.indexOf("rm dist/binaries/.story-skill-zips.json");
    expect(cleanup).toBeGreaterThan(pack);
    expect(cleanup).toBeLessThan(publish.indexOf("sha256sum story-skills_"));
    expect(publish).toContain('sha256sum story-skills_"$version"_* *.zip');
    // One line per binary, one per skill folder, all-skills.zip and the VSIX.
    expect(publish).toContain(`[ "$(wc -l < "$sums")" -eq "$((${TARGETS.length} + skills + 1 + VSIX))" ]`);
    expect(publish).toContain("subject-path: dist/binaries/*\n");
  });

  test.skipIf(process.platform !== "linux")("repairing an old tag skips the VSIX, but a new release needs it", () => {
    const publish = readRepo(".github/workflows/publish.yml");
    const step = (name) => publish.split(`- name: ${name}\n`)[1].split("run: |\n")[1].match(/^(?: {10}.*\n)+/)[0];
    const root = makeTempDir();
    const cwd = path.join(root, "dist/binaries");
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(path.join(root, "skills"));
    fs.mkdirSync(path.join(root, "editors/vscode"), { recursive: true });
    const output = path.join(root, "output");
    const run = (name, dir, env = {}) => spawnSync("bash", ["-eo", "pipefail", "-c", step(name)], {
      cwd: dir, env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, TAG: "v1.2.3", RUNNER_TEMP: root, ...env }
    }).status;
    for (const target of TARGETS) fs.writeFileSync(path.join(cwd, archiveName("1.2.3", target)), "");
    fs.writeFileSync(path.join(cwd, "all-skills.zip"), "");
    const lock = "editors/vscode/package-lock.json";
    for (const vsix of ["0", "1"]) {
      fs.writeFileSync(path.join(root, lock), vsix === "1" ? readRepo(lock) : '{"packages":{}}');
      fs.writeFileSync(output, "");
      expect(run("Check whether the release includes a VSIX", root)).toBe(0);
      expect(fs.readFileSync(output, "utf8")).toBe(`vsix=${vsix}\n`);
      expect(run("Write the checksums", cwd, { VSIX: vsix })).toBe(Number(vsix));
    }
    fs.writeFileSync(path.join(cwd, "story-skills_1.2.3_vscode.vsix"), "extension");
    expect(run("Write the checksums", cwd, { VSIX: "1" })).toBe(0);
  });

  test("the writers' start page links the zips and is linked from the README and docs index", () => {
    const page = readRepo("docs/writers-start-here.md");
    expect(page).toContain("https://github.com/danjdewhurst/story-skills/releases/latest");
    expect(page).toContain("Customize > Skills");
    expect(readRepo("README.md")).toContain("docs/writers-start-here.md");
    expect(readRepo("docs/README.md")).toContain("(writers-start-here.md)");
  });
});
