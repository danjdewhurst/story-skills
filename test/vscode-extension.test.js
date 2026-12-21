import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const source = fs.readFileSync(path.join(import.meta.dir, "..", "editors", "vscode", "extension.js"), "utf8");

// The extension with stand-ins for VS Code and its language client. As in
// vscode-languageclient 9, a client starts once, and rejects a stop unless
// it is running, stopped, or was never started. `settings.command` "missing"
// fails to start.
function load() {
  const settings = { command: "missing" };
  const clients = [];
  let changed;
  class LanguageClient {
    constructor(id, name, { run }) {
      this.command = run.command;
      this.state = "initial";
      clients.push(this);
    }

    async start() {
      this.state = "starting";
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (this.command === "missing") {
        this.state = "startFailed";
        throw new Error("couldn't create connection to server");
      }
      this.state = "running";
    }

    async stop() {
      if (this.state === "startFailed" || this.state === "starting") {
        throw new Error(`Client is not running and can't be stopped. It's current state is: ${this.state}`);
      }
      this.state = "stopped";
    }
  }
  const vscode = {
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
  const change = (command, section = "story.server") => {
    settings.command = command;
    return changed({ affectsConfiguration: (name) => name === section });
  };
  return { ...module.exports, clients, change };
}

test("a corrected command starts the server after a failed start", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  expect(extension.clients.map((client) => client.state)).toEqual(["startFailed"]);
  await extension.change("story");
  expect(extension.clients.map((client) => [client.command, client.state])).toEqual([["missing", "startFailed"], ["story", "running"]]);
});

test("changes made while a server starts leave only the last one running", async () => {
  const extension = load();
  const started = extension.activate({ subscriptions: [] });
  await Promise.all([started, extension.change("npx"), extension.change("story")]);
  expect(extension.clients.filter((client) => client.state === "running").map((client) => client.command)).toEqual(["story"]);
  expect(extension.clients.map((client) => client.state)).not.toContain("starting");
});

test("other settings start nothing, and deactivate stops the server or a failed start", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  await extension.deactivate();
  await extension.change("story", "editor");
  expect(extension.clients).toHaveLength(1);
  await extension.change("story");
  await extension.deactivate();
  expect(extension.clients.at(-1).state).toBe("stopped");
});
