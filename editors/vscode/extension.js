"use strict";

// Starts `story lsp` for markdown files and restarts it when its command
// changes. Everything else is the server's: see docs/editors.md.
const os = require("os");
const vscode = require("vscode");
const { LanguageClient } = require("vscode-languageclient/node");

let client;
// Clients are replaced one at a time, so two servers never run at once.
let queue = Promise.resolve();
let waiting = false;
let deactivated = false;
let channel;

function createClient() {
  const settings = vscode.workspace.getConfiguration("story.server");
  // No `transport`: the client then talks over stdio and adds no --stdio
  // argument, so the configured arguments are the whole command line.
  const command = settings.get("command", "story");
  const args = settings.get("args", ["lsp"]);
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string")) {
    throw new Error('story.server.args must be a list of strings, such as ["lsp"].');
  }
  // The server learns its folders from the editor, so it runs from the home
  // folder: on Windows a bare command is looked up in the working folder
  // first, and a story.exe in an opened project must not be the one found.
  // npm installs story and npx there as .cmd files, which only a shell
  // runs, so on Windows the command goes through one, with each part that
  // holds a space quoted.
  const windows = process.platform === "win32";
  const quote = (part) => (windows && /\s/.test(part) ? `"${part}"` : part);
  const server = { command: quote(command), args: args.map(quote), options: { cwd: os.homedir(), shell: windows } };
  return new LanguageClient("story", "Story Skills", { run: server, debug: server }, {
    documentSelector: [{ scheme: "file", language: "markdown" }],
    outputChannel: channel
  });
}

// Replaces the client with one for the current settings. Changes that arrive
// before a waiting restart begins are part of it.
function restart() {
  if (!waiting) {
    waiting = true;
    // Outside the queue, so a server that never answers does not hold it up:
    // disposing a client that is still starting ends its server after about
    // two seconds, which settles the start.
    client?.dispose().catch(() => {});
    queue = queue.then(replaceClient).catch((error) => {
      // The next change still gets its turn.
      vscode.window.showErrorMessage(`Story Skills could not start its server: ${error.message}`);
    });
  }
  return queue;
}

async function replaceClient() {
  waiting = false;
  // A client that failed to start rejects a stop, and there is nothing left
  // to stop then. Disposed rather than stopped, so it does not restart a
  // server that crashed.
  await client?.dispose().catch(() => {});
  client = undefined;
  if (!deactivated) {
    client = createClient();
    // The client shows the error itself.
    await client.start().catch(() => {});
  }
}

async function activate(context) {
  // One channel for every client: a client that failed to start would leave
  // its own behind.
  channel = vscode.window.createOutputChannel("Story Skills");
  context.subscriptions.push(channel, vscode.workspace.onDidChangeConfiguration((event) => (
    event.affectsConfiguration("story.server") ? restart() : undefined
  )));
  await restart();
}

function deactivate() {
  deactivated = true;
  return client?.dispose().catch(() => {});
}

module.exports = { activate, deactivate };
