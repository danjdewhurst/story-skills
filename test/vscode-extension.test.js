import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const source = fs.readFileSync(path.join(import.meta.dir, "..", "editors", "vscode", "extension.js"), "utf8");

// The extension with stand-ins for VS Code and its language client. As in
// vscode-languageclient 9, a client starts once, and rejects a stop unless
// it is running, stopped, or was never started. `settings.command` "missing"
// fails to start, and "hung" never answers, so its start settles only once a
// dispose has ended the server.
function load() {
  const settings = { command: "missing" };
  const clients = [];
  const shown = [];
  let changed;
  class LanguageClient {
    constructor(id, name, { run }) {
      this.command = run.command;
      this.state = "initial";
      clients.push(this);
    }

    async start() {
      this.state = "starting";
      await new Promise((resolve) => {
        if (this.command === "hung") {
          this.kill = resolve;
        } else {
          setTimeout(resolve, 5);
        }
      });
      if (this.command === "missing" || this.command === "hung") {
        this.state = "startFailed";
        throw new Error("couldn't create connection to server");
      }
      this.state = "running";
    }

    // As in the library, a disposed client is marked so even when its stop
    // is rejected.
    async dispose() {
      this.disposed = true;
      this.kill?.();
      if (this.state === "startFailed" || this.state === "starting") {
        throw new Error(`Client is not running and can't be stopped. It's current state is: ${this.state}`);
      }
      this.state = "stopped";
    }
  }
  const vscode = {
    window: {
      createOutputChannel: () => ({ dispose() {} }),
      showErrorMessage: (message) => shown.push(message)
    },
    workspace: {
      getConfiguration: () => ({ get: (key, fallback) => settings[key] ?? fallback }),
      onDidChangeConfiguration: (listener) => {
        changed = listener;
        return { dispose() {} };
      }
    }
  };
  const modules = { "vscode-languageclient/node": { LanguageClient }, vscode, os: { homedir: () => "/home/writer" } };
  const module = { exports: {} };
  new Function("require", "module", source)((name) => modules[name], module);
  const change = (value, section = "story.server") => {
    Object.assign(settings, value);
    return changed({ affectsConfiguration: (name) => name === section });
  };
  return { ...module.exports, clients, shown, change };
}

const states = (extension) => extension.clients.map((client) => [client.command, client.state]);
const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

test("a corrected command starts the server after a failed start", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  expect(states(extension)).toEqual([["missing", "startFailed"]]);
  await extension.change({ command: "story" });
  expect(states(extension)).toEqual([["missing", "startFailed"], ["story", "running"]]);
  expect(extension.clients[0].disposed).toBe(true);
});

test("changes made while a server starts wait for it, and only the last one runs", async () => {
  const extension = load();
  const started = extension.activate({ subscriptions: [] });
  await tick();
  expect(states(extension)).toEqual([["missing", "starting"]]);
  await Promise.all([started, extension.change({ command: "npx" }), extension.change({ command: "story" })]);
  expect(states(extension)).toEqual([["missing", "startFailed"], ["story", "running"]]);
});

test("a server that never answers does not hold up the corrected one", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  const hung = extension.change({ command: "hung" });
  await tick();
  expect(states(extension)).toEqual([["missing", "startFailed"], ["hung", "starting"]]);
  await Promise.all([hung, extension.change({ command: "story" })]);
  expect(states(extension)).toEqual([["missing", "startFailed"], ["hung", "startFailed"], ["story", "running"]]);
});

test("a setting of the wrong type is reported, and the corrected one starts", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  await extension.change({ command: "story", args: "lsp" });
  expect(extension.shown).toHaveLength(1);
  expect(extension.shown[0]).toBe('Story Skills could not start its server: story.server.args must be a list of strings, such as ["lsp"].');
  await extension.change({ args: ["lsp"] });
  expect(states(extension)).toEqual([["missing", "startFailed"], ["story", "running"]]);
});

test("other settings start nothing, and nothing starts after deactivate", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  await extension.change({ command: "story" }, "editor");
  expect(extension.clients).toHaveLength(1);
  await extension.change({});
  const queued = extension.change({ command: "npx" });
  await extension.deactivate();
  await queued;
  expect(states(extension)).toEqual([["missing", "startFailed"], ["story", "stopped"]]);
});
