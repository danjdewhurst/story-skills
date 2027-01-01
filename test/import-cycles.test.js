import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const SRC = path.join(import.meta.dir, "..", "src");
// Each static `import ... from "./x.js"`, `export ... from "./x.js"` and
// `import "./x.js"`. A statement starts a line in src/, and its names may run
// over several lines.
const STATIC_IMPORT = /^(?:import|export)\b(?:[^"';]*?\bfrom)?\s*["'](\.[^"']+)["']/gm;

function importGraph(folder) {
  return new Map(readdirSync(folder, { recursive: true })
    .filter((name) => name.endsWith(".js"))
    .map((name) => {
      const file = path.join(folder, name);
      return [file, [...readFileSync(file, "utf8").matchAll(STATIC_IMPORT)].map(([, target]) => path.resolve(path.dirname(file), target))];
    }));
}

// The first cycle found, as the modules along it with the first repeated at
// the end, or null.
function findCycle(graph) {
  const done = new Set();
  const trail = [];
  const visit = (file) => {
    if (trail.includes(file)) {
      return [...trail.slice(trail.indexOf(file)), file];
    }
    if (done.has(file)) {
      return null;
    }
    trail.push(file);
    for (const target of graph.get(file) ?? []) {
      const cycle = visit(target);
      if (cycle !== null) {
        return cycle;
      }
    }
    trail.pop();
    done.add(file);
    return null;
  };
  for (const file of graph.keys()) {
    const cycle = visit(file);
    if (cycle !== null) {
      return cycle;
    }
  }
  return null;
}

test("finds a cycle and names the modules along it", () => {
  const graph = new Map([["a", ["b"]], ["b", ["c", "d"]], ["c", []], ["d", ["b"]]]);
  expect(findCycle(graph)).toEqual(["b", "d", "b"]);
});

test("src modules have no static import cycle", () => {
  const graph = importGraph(SRC);
  // Every import resolves to a module, so the scan reads the real graph.
  const missing = [...graph].flatMap(([file, targets]) => targets.filter((target) => !graph.has(target)).map((target) => `${file} -> ${target}`));
  expect(missing).toEqual([]);
  const cycle = findCycle(graph);
  expect(cycle === null ? "no cycle" : cycle.map((file) => path.relative(SRC, file).split(path.sep).join("/")).join(" -> ")).toBe("no cycle");
});
