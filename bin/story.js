#!/usr/bin/env node
import { handleOutputError } from "../src/output-error.js";
import { VERSION } from "../src/version.js";

// A closed pipe (`story prose | head`) or a full disk surfaces as an 'error'
// event on the stream (Node) or an uncaught throw (Bun). Either way, exit
// quietly on a closed pipe and with a one-line message otherwise.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error) => handleOutputError(error, process));
}
process.on("uncaughtException", (error) => handleOutputError(error, process));

// Version probes need no command modules. Leave all combinations of
// options, including explicit boolean values, to the regular parser.
const argv = process.argv.slice(2);
if (argv.length === 1 && (argv[0] === "--version" || argv[0] === "-v")) {
  process.stdout.write(`${VERSION}\n`);
} else if (argv.length === 0 || (argv.length === 1 && ["--help", "-h", "help"].includes(argv[0]))) {
  import("../src/help.js").then(({ HELP }) => {
    process.stdout.write(HELP);
  }).catch((error) => handleOutputError(error, process));
} else {
  import("../src/cli.js").then(({ runCli }) => {
    process.exitCode = runCli(argv, {
      cwd: process.cwd(),
      stdout: process.stdout,
      stderr: process.stderr
    });
  }).catch((error) => handleOutputError(error, process));
}
