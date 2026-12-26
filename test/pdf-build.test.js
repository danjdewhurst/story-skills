import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { findCommand, PDF_ENGINES, renderPdf, resolvePdfEngine, windowsScriptCommand } from "../src/pdf.js";
import { languagePack } from "../src/languages/index.js";
import { formatNumber } from "../src/languages/locale.js";
import { shunnHtml } from "../src/packaging.js";
import { buildLabels } from "../src/publishing.js";
import { createStoryProject } from "../src/story.js";
import { makeTempDir, memoryIo, processRunning, writeMarkdown } from "./helpers.js";

// The fake engines are scripts with a shebang, which Windows cannot run.
const posix = process.platform !== "win32";

function pdfProject(extra = "") {
  const cwd = makeTempDir();
  const { root } = createStoryProject({ cwd, title: "Paper Lanterns", force: false });
  const storyPath = path.join(root, "story.md");
  const raw = fs.readFileSync(storyPath, "utf8");
  fs.writeFileSync(storyPath, raw.replace("title: Paper Lanterns\n", `title: Paper Lanterns\nauthor: Mara Quill\ncontact:\n  - Mara Quill\n  - mara@example.com\n${extra}`), "utf8");
  writeMarkdown(path.join(root, "chapters", "chapter-01.md"), `
title: First Light
number: 1
status: draft
word-count: 0
`, "## Chapter Text\n\nThe lanterns rose over the *harbour*.\n\nNobody counted them.\n");
  return root;
}

// A fake engine: records its name, arguments, and the HTML it was given in
// $FAKE_PDF_LOG, then writes a tiny PDF where its kind of engine is told to.
// FAKE_PDF_MODE=fail exits 3 with a message; nopdf exits 0 and writes nothing.
// It is a shell script, which starts far faster than Bun. PATH holds only the
// fake engines, so cat goes by its full path. In the log, a unit separator
// ends the name and each argument, and a record separator ends the call. A
// file URL is decoded as Chrome would, and an input it cannot read is an error.
function fakeEngine(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh
in=$1
out=$2
[ "$2" = -o ] && out=$3
for arg; do
  case $arg in
    --print-to-pdf=*) out=\${arg#*=} ;;
    file://*)
      in=
      rest=\${arg#file://}
      while case $rest in *%*) ;; *) false ;; esac; do
        after=\${rest#*%}
        code=\${after%"\${after#??}"}
        in=$in\${rest%%%*}$(printf "\\\\$(printf %03o "0x$code")")
        rest=\${after#??}
      done
      in=$in$rest ;;
  esac
done
{ printf '%s\\037' '${name}' "$@"; /bin/cat "$in" || exit 9; printf '\\036'; } >> "$FAKE_PDF_LOG"
case $FAKE_PDF_MODE in
  fail) echo "fake engine: font not found" >&2; exit 3 ;;
  crash)
    echo "[1:2:FATAL:zygote_host_impl_linux.cc(127)] No usable sandbox!" >&2
    for n in 0 1 2 3 4 5 6 7 8 9 10 11; do echo "#$n 0x7f4e18a2a1ca" >&2; done
    exit 5 ;;
  nopdf) ;;
  *) printf '%%PDF-1.7\\n%% fake\\n' > "$out" ;;
esac
`, { mode: 0o755 });
  return file;
}

function runWith(env, argv, cwd) {
  const saved = {};
  for (const key of Object.keys(env)) {
    saved[key] = process.env[key];
    process.env[key] = env[key];
  }
  try {
    const io = memoryIo(cwd);
    const code = runCli(argv, io);
    return { code, out: io.output(), err: io.error() };
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

function readLog(log) {
  return fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\x1e").slice(0, -1).map((call) => {
    const [name, ...args] = call.split("\x1f");
    return { name, html: args.pop(), args };
  }) : [];
}

describe.skipIf(!posix)("build --pdf with a stub engine", () => {
  test("renders the print interior with the first engine found and removes its temp files", () => {
    const root = pdfProject();
    const bin = makeTempDir();
    fakeEngine(bin, "weasyprint");
    fakeEngine(bin, "chromium");
    const log = path.join(makeTempDir(), "log.jsonl");
    const result = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" }, ["build", root, "--format", "print", "--pdf", "--trim", "6x9"], root);

    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    const outFile = path.join(root, "dist", "paper-lanterns.pdf");
    expect(result.out).toBe(`Built 1 chapters as print PDF (weasyprint) to ${outFile}\n`);
    expect(fs.readFileSync(outFile, "utf8")).toStartWith("%PDF-1.7");
    const [call] = readLog(log);
    expect(call.name).toBe("weasyprint");
    expect(call.args).toHaveLength(2);
    expect(path.basename(call.args[0])).toBe("book.html");
    expect(path.basename(call.args[1])).toBe("book.pdf");
    expect(call.html).toContain("@page { size: 6in 9in;");
    expect(call.html).toContain("The lanterns rose over the <em>harbour</em>.");
    expect(fs.existsSync(path.dirname(call.args[0]))).toBe(false);
    expect(fs.existsSync(path.join(root, "dist", "paper-lanterns.print.html"))).toBe(false);
  });

  test("PDF samples preserve the full Shunn word count and ordinary print matter", () => {
    const root = pdfProject();
    writeMarkdown(path.join(root, "matter", "dedication.md"), "title: Dedication\nplacement: front\norder: 1", "For Ruth.");
    const bin = makeTempDir();
    fakeEngine(bin, "prince");
    const log = path.join(makeTempDir(), "log.jsonl");
    for (const format of ["print", "shunn"]) {
      const result = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" },
        ["build", root, "--format", format, "--pdf", "--max-words", "6"], root);
      expect(result.code).toBe(0);
      expect(result.out).toContain("paper-lanterns.sample.");
      const { html } = readLog(log).at(-1);
      expect(html).toContain("The lanterns rose");
      expect(html).not.toContain("Nobody counted them.");
      if (format === "shunn") expect(html).toContain("Approximately 9 words");
      else expect(html).toContain("For Ruth.");
    }
  });

  test("renders a Shunn manuscript to .shunn.pdf, with Prince ahead of everything else", () => {
    // A missing print stylesheet must not block a fixed-format submission.
    const root = pdfProject("build-style:\n  - css: missing.css\n");
    const bin = makeTempDir();
    fakeEngine(bin, "pagedjs-cli");
    fakeEngine(bin, "prince");
    const log = path.join(makeTempDir(), "log.jsonl");
    const result = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" }, ["build", root, "--format", "shunn", "--pdf"], root);

    expect(result.code).toBe(0);
    expect(result.out).toContain(`as shunn PDF (prince) to ${path.join(root, "dist", "paper-lanterns.shunn.pdf")}`);
    const [call] = readLog(log);
    expect(call.name).toBe("prince");
    expect(call.args[1]).toBe("-o");
    expect(call.html).toContain("@page { size: letter; margin: 1in;");
    expect(call.html).toContain(`content: "Quill / " "Paper Lanterns / " counter(page)`);
    expect(call.html).toContain("Approximately 9 words");
    expect(call.html).toContain("<p>mara@example.com</p>");
    expect(call.html).toContain("<h2>Chapter 1: First Light</h2>");
  });

  test("a print PDF warns about a [TODO marker on a matter page it prints; a Shunn PDF prints no matter (#557)", () => {
    const root = pdfProject();
    writeMarkdown(path.join(root, "matter", "copyright.md"), "title: Copyright\nplacement: front\norder: 0\nheading: false", "Copyright © 2026 Mara Quill\n\nISBN [TODO: author to supply]\n");
    const bin = makeTempDir();
    fakeEngine(bin, "prince");
    const log = path.join(makeTempDir(), "log.jsonl");
    const env = { PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" };

    const print = runWith(env, ["build", root, "--format", "print", "--pdf"], root);
    expect(print.code).toBe(0);
    expect(print.err).toBe("warning: matter/copyright.md still has 1 [TODO marker, which this build prints: ask the author to supply the text before you publish [matter-todo-markers]\n");
    const shunn = runWith(env, ["build", root, "--format", "shunn", "--pdf"], root);
    expect(shunn.code).toBe(0);
    expect(shunn.err).toBe("");
  });

  test("--anonymous leaves every name out of the Shunn PDF, the running head included", () => {
    const root = pdfProject("short-title: Lanterns\n");
    const bin = makeTempDir();
    fakeEngine(bin, "prince");
    const log = path.join(makeTempDir(), "log.jsonl");
    const result = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" }, ["build", root, "--format", "shunn", "--pdf", "--anonymous"], root);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    const [call] = readLog(log);
    expect(call.html).toContain(`@top-right { content: "Lanterns / " counter(page);`);
    expect(call.html).not.toContain("Mara");
    expect(call.html).not.toContain("Quill");
    expect(call.html).toContain("Approximately 9 words");
  });

  test("--paper a4 sets the Shunn PDF on A4, from the command line or a story.md default", () => {
    const bin = makeTempDir();
    fakeEngine(bin, "prince");
    const log = path.join(makeTempDir(), "log.jsonl");
    const root = pdfProject();
    const flagged = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" }, ["build", root, "--format", "shunn", "--pdf", "--paper", "A4"], root);
    expect(flagged.err).toBe("");
    expect(flagged.code).toBe(0);

    const defaulted = pdfProject("cli-defaults:\n  - command: build\n    paper: a4\n");
    const fromDefault = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" }, ["build", defaulted, "--format", "shunn", "--pdf"], defaulted);
    expect(fromDefault.err).toBe("");
    expect(fromDefault.code).toBe(0);

    const calls = readLog(log);
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.html).toContain("@page { size: A4; margin: 1in;");
    }
  });

  test("falls back to Chrome's headless print to PDF with a file URL and a profile of its own", () => {
    const root = pdfProject();
    const bin = makeTempDir();
    fakeEngine(bin, "google-chrome");
    const log = path.join(makeTempDir(), "log.jsonl");
    // A temp folder whose name a file URL has to escape.
    const temp = path.join(makeTempDir(), "tmp 5%25");
    fs.mkdirSync(temp);
    const result = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "", TMPDIR: temp }, ["build", root, "--format", "print", "--pdf", "--out", "dist/proof.pdf"], root);

    expect(result.code).toBe(0);
    expect(result.out).toContain("as print PDF (chrome)");
    const [call] = readLog(log);
    expect(call.args).toContain("--headless");
    expect(call.args).toContain("--no-pdf-header-footer");
    expect(call.args.some((arg) => arg.startsWith("--user-data-dir="))).toBe(true);
    expect(call.args.some((arg) => arg.startsWith("--print-to-pdf=") && arg.endsWith("book.pdf"))).toBe(true);
    expect(call.args[call.args.length - 1]).toMatch(/^file:\/\/.*\/tmp%205%2525\/.*book\.html$/);
    expect(call.html).toContain("The lanterns rose over the <em>harbour</em>.");
    expect(fs.readFileSync(path.join(root, "dist", "proof.pdf"), "utf8")).toStartWith("%PDF-");
  });

  test("--pdf-engine picks an engine by name or by path, wherever it is", () => {
    const root = pdfProject();
    const bin = makeTempDir();
    fakeEngine(bin, "prince");
    fakeEngine(bin, "weasyprint");
    const elsewhere = fakeEngine(path.join(makeTempDir(), "tools"), "pagedjs-cli");
    const log = path.join(makeTempDir(), "log.jsonl");
    const env = { PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" };

    expect(runWith(env, ["build", root, "--format", "print", "--pdf", "--pdf-engine", "WeasyPrint"], root).code).toBe(0);
    expect(runWith(env, ["build", root, "--format", "print", "--pdf", "--pdf-engine", elsewhere], root).out).toContain("(pagedjs-cli)");
    expect(readLog(log).map((call) => call.name)).toEqual(["weasyprint", "pagedjs-cli"]);
  });

  test("no title or output name reaches the engine's command line", () => {
    const root = pdfProject();
    const bin = makeTempDir();
    fakeEngine(bin, "weasyprint");
    const log = path.join(makeTempDir(), "log.jsonl");
    const out = "dist/$(touch pwned); rm -rf x \"q\".pdf";
    const result = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" }, ["build", root, "--format", "print", "--pdf", "--out", out], root);

    expect(result.code).toBe(0);
    expect(fs.existsSync(path.join(root, out))).toBe(true);
    expect(fs.existsSync(path.join(root, "pwned"))).toBe(false);
    const [call] = readLog(log);
    expect(call.args.every((arg) => !arg.includes("pwned") && !arg.includes("Paper"))).toBe(true);
  });

  test("a failing engine, or one that writes no PDF, is a refused write that leaves nothing behind", () => {
    const root = pdfProject();
    const bin = makeTempDir();
    fakeEngine(bin, "weasyprint");
    const log = path.join(makeTempDir(), "log.jsonl");
    const outFile = path.join(root, "dist", "paper-lanterns.pdf");

    const failed = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "fail" }, ["build", root, "--format", "print", "--pdf"], root);
    expect(failed.code).toBe(4);
    expect(failed.err).toContain("PDF engine weasyprint");
    expect(failed.err).toContain("exited with code 3:\nfake engine: font not found");

    const crashed = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "crash" }, ["build", root, "--format", "print", "--pdf"], root);
    expect(crashed.code).toBe(4);
    expect(crashed.err).toContain("exited with code 5:\n[1:2:FATAL:zygote_host_impl_linux.cc(127)] No usable sandbox!\n...\n#2 0x7f4e18a2a1ca\n");
    expect(crashed.err).toContain("#11 0x7f4e18a2a1ca");

    const empty = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "nopdf" }, ["build", root, "--format", "print", "--pdf"], root);
    expect(empty.code).toBe(4);
    expect(empty.err).toContain("wrote no PDF");
    expect(fs.existsSync(outFile)).toBe(false);
  });

  test("--json names the engine that rendered the PDF, or would have, and a failed engine is the JSON error", () => {
    const root = pdfProject();
    const bin = makeTempDir();
    fakeEngine(bin, "pagedjs-cli");
    const log = path.join(makeTempDir(), "log.jsonl");
    const outFile = path.join(root, "dist", "paper-lanterns.shunn.pdf");
    const run = (mode, extra = []) => {
      const result = runWith({ PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: mode }, ["build", root, "--format", "shunn", "--pdf", "--json", ...extra], root);
      expect(result.err).toBe("");
      return { code: result.code, envelope: JSON.parse(result.out) };
    };

    const preview = run("", ["--dry-run"]);
    expect(preview.envelope.data).toEqual({ format: "shunn", outFile, chapters: 1, pages: null, events: null, posts: null, pdf: true, engine: "pagedjs-cli", dryRun: true, changes: [{ action: "mkdir", path: "dist" }, { action: "create", path: "dist/paper-lanterns.shunn.pdf" }] });
    expect(preview.envelope.writes).toEqual([]);
    expect(readLog(log)).toEqual([]);

    const built = run("");
    expect(built.code).toBe(0);
    expect(built.envelope.data).toEqual({ ...preview.envelope.data, dryRun: false });
    expect(built.envelope.writes).toEqual([outFile]);
    expect(readLog(log)).toHaveLength(1);

    const failed = run("fail");
    expect(failed.code).toBe(4);
    expect(failed.envelope).toMatchObject({ command: "build", ok: false, data: null, writes: [] });
    expect(failed.envelope.diagnostics[0]).toMatchObject({ code: "write-refused", message: expect.stringContaining("fake engine: font not found") });
  });

  test("a story.md default engine applies to PDF builds and waits out the others", () => {
    const root = pdfProject("cli-defaults:\n  - command: build\n    pdf-engine: prince\n");
    const bin = makeTempDir();
    fakeEngine(bin, "prince");
    fakeEngine(bin, "weasyprint");
    const log = path.join(makeTempDir(), "log.jsonl");
    const env = { PATH: bin, FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" };

    expect(runWith(env, ["build", root, "--format", "epub"], root).code).toBe(0);
    expect(runWith(env, ["build", root, "--format", "print", "--pdf"], root).out).toContain("(prince)");
    expect(runWith(env, ["build", root, "--format", "print", "--pdf", "--pdf-engine", "weasyprint"], root).out).toContain("(weasyprint)");
  });

  test("a story.md default cannot name a program for build to run", () => {
    const root = pdfProject("cli-defaults:\n  - command: build\n    format: print\n    pdf: true\n    pdf-engine: ./tools/prince\n");
    const tools = path.join(root, "tools");
    const log = path.join(makeTempDir(), "log.jsonl");
    fakeEngine(tools, "prince");

    const build = runWith({ PATH: makeTempDir(), FAKE_PDF_LOG: log, FAKE_PDF_MODE: "" }, ["build", root], root);
    expect(build.code).toBe(3);
    expect(build.err).toContain("cli-defaults[0] pdf-engine must name an engine (prince, weasyprint, pagedjs-cli, chrome)");
    expect(readLog(log)).toEqual([]);

    const validate = runWith({}, ["validate", root], root);
    expect(validate.code).toBe(1);
    expect(validate.err).toContain("pdf-engine must name an engine");
  });

  test("the engine's output is kept when it times out, and helpers it left running are ended", () => {
    const dir = makeTempDir();
    const pidFile = path.join(dir, "helper.pid");
    const doneFile = path.join(dir, "helper.done");
    const file = path.join(dir, "chromium");
    // Starts a helper that would outlive it by 30 seconds, holding the log
    // open, then exits after writing a PDF. The helper writes doneFile if it
    // lives to the end, so renderPdf returned without waiting for it only
    // if that file is never written: no wall-clock limit decides. The paths
    // reach the engine in its environment, so the script has none in it.
    fs.writeFileSync(file, `#!/bin/sh
set -C
(sleep 30; echo done > "$HELPER_DONE") &
echo $! > "$HELPER_PID"
for arg; do
  case $arg in --print-to-pdf=*) printf '%%PDF-1.7\\n' > "\${arg#*=}" ;; esac
done
`, { mode: 0o755 });
    const env = { ...process.env, HELPER_PID: pidFile, HELPER_DONE: doneFile };
    expect(renderPdf("<p>x</p>", { name: "chrome", file }, { env }).subarray(0, 5).toString()).toBe("%PDF-");
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    // processRunning, not process.kill(pid, 0): a zombie the parent has not
    // reaped still answers kill(pid, 0), as when bun is pid 1 and reaps nothing.
    let alive = processRunning(pid);
    for (let tries = 0; tries < 50 && alive; tries += 1) {
      Bun.sleepSync(20);
      alive = processRunning(pid);
    }
    expect(alive).toBe(false);
    expect(fs.existsSync(doneFile)).toBe(false);

    const slow = path.join(dir, "weasyprint");
    fs.writeFileSync(slow, "#!/bin/sh\necho 'loading fonts' >&2\nexec sleep 10\n", { mode: 0o755 });
    // A quarter of a second is long enough for a shell to print one line; a
    // loaded runner that has not started it by then gets longer.
    const timedOut = (timeout) => {
      try {
        renderPdf("<p>x</p>", { name: "weasyprint", file: slow }, { timeout });
      } catch (error) {
        return error.message;
      }
      return "rendered";
    };
    const message = timedOut(250);
    expect(message).toContain("did not finish within 0.25 seconds");
    if (!message.endsWith("loading fonts")) {
      expect(timedOut(2000)).toEndWith("did not finish within 2 seconds:\nloading fonts");
    }
    // As Windows runs it: taskkill ends the tree (and, missing here, fails
    // harmlessly), and the timeout is still reported.
    expect(() => renderPdf("<p>x</p>", { name: "weasyprint", file: slow }, { timeout: 100, platform: "win32" })).toThrow("did not finish within 0.1 seconds");
  });
});

describe("build --pdf errors", () => {
  // Chrome or Edge in the usual Windows install folders, or in
  // /Applications on macOS (as on CI runners), would count as an engine.
  test.skipIf(process.platform === "darwin")("no engine installed stops with install hints and exit 4", () => {
    const root = pdfProject();
    const result = runWith({ PATH: makeTempDir(), ProgramFiles: "", "ProgramFiles(x86)": "", LOCALAPPDATA: "" }, ["build", root, "--format", "print", "--pdf"], root);

    expect(result.code).toBe(4);
    expect(result.err).toContain("No PDF engine found on PATH (looked for prince, weasyprint, pagedjs-cli, chrome)");
    expect(result.err).toContain("pip install weasyprint");
    expect(result.err).toContain("npm install -g pagedjs-cli");
    expect(result.err).toContain("--pdf-engine <name|path>");
    expect(fs.existsSync(path.join(root, "dist"))).toBe(false);
  });

  test("a system with no engine on PATH and no usual browser folder names every engine to install", () => {
    // Runs on a Mac too, where the build above may find Chrome.
    const lookup = () => resolvePdfEngine(undefined, { env: { PATH: makeTempDir() }, platform: "linux" });
    expect(lookup).toThrow("No PDF engine found on PATH (looked for prince, weasyprint, pagedjs-cli, chrome)");
    expect(lookup).toThrow("pip install weasyprint");
  });

  test("a named engine that is not installed is exit 4; an unknown one is a usage error", () => {
    const root = pdfProject();
    const missing = runWith({ PATH: makeTempDir() }, ["build", root, "--format", "shunn", "--pdf", "--pdf-engine", "prince"], root);
    expect(missing.code).toBe(4);
    expect(missing.err).toContain("PDF engine prince was not found on PATH");

    const unknown = runWith({ PATH: makeTempDir() }, ["build", root, "--format", "shunn", "--pdf", "--pdf-engine", "wkhtmltopdf"], root);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain("Unknown PDF engine: wkhtmltopdf");
  });

  test("--pdf only goes with print and shunn, and --pdf-engine only with --pdf", () => {
    const root = pdfProject();
    for (const format of ["epub", "docx", "html", "markdown"]) {
      const result = runWith({}, ["build", root, "--format", format, "--pdf"], root);
      expect(result.code).toBe(2);
      expect(result.err).toContain("--pdf applies only to --format print and --format shunn");
    }
    const engineOnly = runWith({}, ["build", root, "--format", "print", "--pdf-engine", "prince"], root);
    expect(engineOnly.code).toBe(2);
    expect(engineOnly.err).toContain("--pdf-engine applies only with --pdf");
  });

  test("build --help lists the PDF flags", () => {
    const result = runWith({}, ["build", "--help"], makeTempDir());
    expect(result.out).toContain("--pdf ");
    expect(result.out).toContain("--pdf-engine <name|path>");
  });
});

describe("PDF engine lookup", () => {
  test("Windows lookup tries each PATHEXT extension, reading Path in any case", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "pagedjs-cli.CMD"), "");
    expect(findCommand("pagedjs-cli", { Path: dir, PATHEXT: ".EXE;.CMD" }, "win32")).toBe(path.join(dir, "pagedjs-cli.CMD"));
    expect(findCommand("pagedjs-cli", { Path: dir, PATHEXT: ".EXE" }, "win32")).toBe(null);
    expect(resolvePdfEngine(undefined, { env: { PATH: dir, PATHEXT: ".CMD" }, platform: "win32" })).toEqual({ name: "pagedjs-cli", file: path.join(dir, "pagedjs-cli.CMD") });
  });

  test.skipIf(!posix)("a file that is not executable is not an engine on POSIX", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "weasyprint"), "", { mode: 0o644 });
    expect(findCommand("weasyprint", { PATH: dir }, "linux")).toBe(null);
  });

  test("a .cmd engine runs through cmd.exe with every argument quoted, refusing what cmd would expand", () => {
    const run = windowsScriptCommand("C:\\npm\\pagedjs-cli.cmd", ["C:\\Temp\\story-pdf-1\\book.html", "-o", "C:\\Temp\\story-pdf-1\\book.pdf"], { ComSpec: "C:\\Windows\\system32\\cmd.exe" });
    expect(run.command).toBe("C:\\Windows\\system32\\cmd.exe");
    expect(run.args).toEqual(["/d", "/s", "/c", "\"\"C:\\npm\\pagedjs-cli.cmd\" \"C:\\Temp\\story-pdf-1\\book.html\" \"-o\" \"C:\\Temp\\story-pdf-1\\book.pdf\"\""]);
    expect(run.options.windowsVerbatimArguments).toBe(true);
    expect(() => windowsScriptCommand("C:\\npm\\pagedjs-cli.cmd", ["C:\\Users\\100%\\book.html"], {})).toThrow("cmd.exe");
  });

  test("Chrome and Edge are found in their Windows install folders when PATH has none", () => {
    const programs = makeTempDir();
    const chrome = path.join(programs, "Google", "Chrome", "Application", "chrome.exe");
    fs.mkdirSync(path.dirname(chrome), { recursive: true });
    fs.writeFileSync(chrome, "");
    expect(resolvePdfEngine(undefined, { env: { PATH: "", ProgramFiles: programs }, platform: "win32" })).toEqual({ name: "chrome", file: chrome });
    expect(() => resolvePdfEngine("chrome", { env: { PATH: "" }, platform: "win32" })).toThrow("PDF engine chrome was not found");
    expect(() => resolvePdfEngine("edge", { env: { PATH: "" }, platform: "win32" })).toThrow("Unknown PDF engine: edge");
    // macOS looks in /Applications, where a Mac (or CI runner) may have Chrome.
    if (process.platform !== "darwin") {
      expect(() => resolvePdfEngine(undefined, { env: { PATH: "" }, platform: "darwin" })).toThrow("No PDF engine found");
    }
  });

  test.skipIf(!posix)("--pdf-engine reads the engine from an executable's file name, as a path or a command", () => {
    const dir = makeTempDir();
    const make = (name) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, "", { mode: 0o755 });
      return file;
    };
    expect(resolvePdfEngine(make("prince-15")).name).toBe("prince");
    expect(resolvePdfEngine(make("weasyprint3")).name).toBe("weasyprint");
    expect(resolvePdfEngine(make("Google Chrome")).name).toBe("chrome");
    make("chromium-snap");
    expect(resolvePdfEngine("chromium-snap", { env: { PATH: dir } })).toEqual({ name: "chrome", file: path.join(dir, "chromium-snap") });
    expect(resolvePdfEngine("./prince-15", { cwd: dir })).toEqual({ name: "prince", file: path.join(dir, "prince-15") });

    fs.mkdirSync(path.join(dir, "bin", "weasyprint"), { recursive: true });
    expect(findCommand("weasyprint", { PATH: path.join(dir, "bin") }, "linux")).toBe(null);
    expect(() => resolvePdfEngine(path.join(dir, "missing", "prince"))).toThrow("or is not an executable file");
    expect(() => resolvePdfEngine("pagedjs-cli-9", { env: { PATH: dir } })).toThrow("PDF engine pagedjs-cli-9 was not found on PATH");
    expect(() => resolvePdfEngine("  ")).toThrow("--pdf-engine needs an engine name");
    // Keys inherited from Object.prototype are not aliases of an engine.
    expect(() => resolvePdfEngine("constructor", { env: { PATH: dir } })).toThrow("Unknown PDF engine: constructor");
    expect(() => resolvePdfEngine("__proto__", { env: { PATH: dir } })).toThrow("Unknown PDF engine: __proto__");
  });

  test("an engine that cannot be started or runs too long is a refused write", () => {
    let error;
    try {
      renderPdf("<p>x</p>", { name: "weasyprint", file: path.join(makeTempDir(), "weasyprint") });
    } catch (caught) {
      error = caught;
    }
    expect(error.exitCode).toBe(4);
    expect(error.message).toContain("could not be run");
  });

  test("engines are tried in the documented order", () => {
    expect(PDF_ENGINES.map((engine) => engine.name)).toEqual(["prince", "weasyprint", "pagedjs-cli", "chrome"]);
  });
});

describe("Shunn manuscript HTML", () => {
  const manuscript = (chapters) => ({ meta: { language: "en" }, chapters });
  const meta = { title: "A \"Quoted\" </style> Title", author: "Mara Quill", labels: undefined, contact: ["Mara"], words: 12, pack: undefined, shortForm: true };

  test("a short story runs on after the byline with # between sections and skips empty chapters", () => {
    const html = shunnHtml(manuscript([
      { heading: "Chapter 1", body: "One.\n\n***\n\nTwo." },
      { heading: "Chapter 2", body: "" },
      { heading: "Chapter 3", body: "Three." }
    ]), { ...meta, labels: { by: "by", "approximate-words": "Approximately {words} words" } });

    expect(html).not.toContain("Chapter 1");
    expect(html).toContain("<p>One.</p>\n<p class=\"break\">#</p>\n<p>Two.</p>\n<p class=\"break\">#</p>\n<p>Three.</p>");
    expect(html).toContain("<div class=\"short-form\">");
  });

  // The length line follows "около", "близько", and "około" with the genitive:
  // the singular for 1 (and 21 in Russian and Ukrainian), and the plural for
  // the rest. The noun follows the rounded count, so 1,001 words print as
  // 1 000 and take the plural.
  test("the length line takes the genitive its count needs", () => {
    const lengthLine = (language, counts) => {
      const html = shunnHtml({ meta: { language }, chapters: [] }, { ...meta, ...counts, pack: languagePack(language), labels: buildLabels({ language }) });
      return /<p class="length">([^<]*)<\/p>/.exec(html)[1];
    };
    expect(lengthLine("ru", { words: 1 })).toBe("Около 1 слова");
    expect(lengthLine("ru", { words: 2 })).toBe("Около 2 слов");
    expect(lengthLine("ru", { words: 11 })).toBe("Около 11 слов");
    expect(lengthLine("ru", { words: 21 })).toBe("Около 21 слова");
    expect(lengthLine("ru", { words: 523 })).toBe("Около 523 слов");
    expect(lengthLine("ru", { words: 1001 })).toBe(`Около ${formatNumber(1000, languagePack("ru"))} слов`);
    expect(lengthLine("ru", { characters: 1 })).toBe("Около 1 знака");
    expect(lengthLine("ru", { characters: 523 })).toBe("Около 523 знаков");
    expect(lengthLine("ru", { characters: 1001 })).toBe(`Около ${formatNumber(1000, languagePack("ru"))} знаков`);
    expect(lengthLine("uk", { words: 4 })).toBe("Близько 4 слів");
    expect(lengthLine("uk", { words: 14 })).toBe("Близько 14 слів");
    expect(lengthLine("uk", { words: 21 })).toBe("Близько 21 слова");
    expect(lengthLine("uk", { characters: 2 })).toBe("Близько 2 знаків");
    expect(lengthLine("pl", { words: 1 })).toBe("Około 1 słowa");
    expect(lengthLine("pl", { words: 3 })).toBe("Około 3 słów");
    expect(lengthLine("pl", { words: 12 })).toBe("Około 12 słów");
    expect(lengthLine("pl", { words: 22 })).toBe("Około 22 słów");
    expect(lengthLine("pl", { characters: 1 })).toBe("Około 1 znaku");
    expect(lengthLine("pl", { characters: 3 })).toBe("Około 3 znaków");
  });

  test("a book's own length label gives the same wording for every count", () => {
    const labels = buildLabels({ language: "ru", labels: [{ "approximate-words": "Roughly {words} words" }] });
    const lines = [2, 21, 523, 700].map((words) => {
      const html = shunnHtml({ meta: { language: "ru" }, chapters: [] }, { ...meta, words, pack: languagePack("ru"), labels });
      return /<p class="length">([^<]*)<\/p>/.exec(html)[1];
    });
    expect(lines).toEqual(["Roughly 2 words", "Roughly 21 words", "Roughly 523 words", "Roughly 700 words"]);
  });

  test("the page is US Letter by default and A4 on request, with 1in margins on both", () => {
    const labels = { by: "by", "approximate-words": "Approximately {words} words" };
    const book = manuscript([{ heading: "Chapter 1", body: "One." }]);
    expect(shunnHtml(book, { ...meta, labels })).toContain("@page { size: letter; margin: 1in;");
    expect(shunnHtml(book, { ...meta, labels }, "letter")).toContain("@page { size: letter; margin: 1in;");
    expect(shunnHtml(book, { ...meta, labels }, "a4")).toContain("@page { size: A4; margin: 1in;");
    expect(() => shunnHtml(book, { ...meta, labels }, "a3")).toThrow("Unsupported paper: a3");
  });

  test("the running head escapes the title for CSS", () => {
    const html = shunnHtml(manuscript([{ heading: "Chapter 1", body: "One." }]), { ...meta, labels: { by: "by", "approximate-words": "Approximately {words} words" } });
    expect(html).toContain("\"A \\\"Quoted\\\" \\3C /style\\3E  Title / \"");
    expect(html).toContain("<h1>A &quot;Quoted&quot; &lt;/style&gt; Title</h1>");
  });

  // CSS reads a form feed as a line break, which ended the author's string
  // in the running head and let the text after it add CSS rules.
  test("a form feed in the surname stays inside the running head's CSS string", () => {
    const html = shunnHtml(manuscript([{ heading: "Chapter 1", body: "One." }]), { ...meta, surname: "Ann\f}} body {", labels: { by: "by", "approximate-words": "Approximately {words} words" } });
    // The head's CSS string tokens, each a quote, then anything but a quote,
    // backslash, or line break, or a backslash and the character it escapes.
    const head = /@top-right \{ content: ((?:"(?:[^"\\\n\r\f]|\\[\s\S])*" )*)counter\(page\);/.exec(html);
    expect(head?.[1]).toBe('"Ann }} body { / " "A \\"Quoted\\" \\3C /style\\3E  Title / " ');
  });
});

// A real paged-media engine, when this machine has one: the PDF it writes
// is a PDF. Browsers are left out: whether headless Chrome runs at all
// depends on the machine's sandbox and first-run state (CI runners crash or
// hang), which the stub engine tests cover instead.
let realEngine = null;
try {
  realEngine = resolvePdfEngine();
} catch {
  realEngine = null;
}
if (realEngine?.name === "chrome") {
  realEngine = null;
}

describe.skipIf(realEngine === null)("build --pdf with an installed engine", () => {
  test("renders the print interior and the Shunn manuscript", () => {
    const root = pdfProject();
    for (const format of ["print", "shunn"]) {
      const io = memoryIo(root);
      const code = runCli(["build", root, "--format", format, "--pdf"], io);
      expect(`${code} ${realEngine.file} ${io.error()}`).toBe(`0 ${realEngine.file} `);
      const file = path.join(root, "dist", format === "print" ? "paper-lanterns.pdf" : "paper-lanterns.shunn.pdf");
      expect(fs.readFileSync(file).subarray(0, 5).toString()).toBe("%PDF-");
    }
  }, 120000);
});
