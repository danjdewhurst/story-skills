"use strict";

// Starts `story lsp` for markdown files and restarts it when its command
// changes. Everything else is the server's: see docs/editors.md.
const os = require("os");
const vscode = require("vscode");
const { LanguageClient, State } = require("vscode-languageclient/node");

let client;
// Clients are replaced one at a time, each once the one before has stopped.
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
    queue = queue.then(replaceClient).catch((error) => {
      // The next change still gets its turn.
      vscode.window.showErrorMessage(`Story Skills could not start its server: ${error.message}`);
    });
  }
  return queue;
}

async function replaceClient() {
  waiting = false;
  await stopClient();
  client = undefined;
  if (!deactivated) {
    client = createClient();
    // Not waited for, since a server may never answer. The client shows the
    // error itself.
    client.start().catch(() => {});
  }
}

// Disposed rather than stopped, so the client does not restart a server that
// crashed. Disposing a client that is still starting rejects, but ends its
// server about two seconds later, so it is disposed again until it was not
// starting. One that failed to start rejects too, with nothing left to stop.
async function stopClient() {
  const stopping = client;
  for (let starting = true; stopping && starting;) {
    // Read first: a start that finishes meanwhile needs one more dispose.
    starting = stopping.state === State.Starting;
    await stopping.dispose().catch(() => {});
    if (starting) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

async function activate(context) {
  // One channel for every client: a client that failed to start would leave
  // its own behind.
  channel = vscode.window.createOutputChannel("Story Skills", { log: true });
  context.subscriptions.push(channel, vscode.workspace.onDidChangeConfiguration((event) => (
    event.affectsConfiguration("story.server") ? restart() : undefined
  )));
  await restart();
}

function deactivate() {
  deactivated = true;
  return stopClient();
}

module.exports = { activate, deactivate };
