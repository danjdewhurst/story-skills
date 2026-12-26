#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { repoRoot, requirePinnedBun } from "./bun-pin.js";
import { isMain } from "./is-main.js";

// Shared with release preflight. test:coverage includes the suite and check:fallback.
export const PREFLIGHT = ["check:metadata", "check:evals", "check:links", "eval:selftest", "test:coverage", "test:examples", "check:node-help"];

export function verify(run = spawnSync, log = console.error) {
  for (const [index, script] of PREFLIGHT.entries()) {
    log(`[${index + 1}/${PREFLIGHT.length}] bun run ${script}`);
    const result = run("bun", ["run", script], { cwd: repoRoot, stdio: "inherit" });
    if (result.status !== 0) {
      const reason = result.error?.message ?? result.signal ?? `exit ${result.status}`;
      log(`Verification stopped (${reason}). Retry with: bun run ${script}`);
      return result.status ?? 1;
    }
  }
  log("All local checks passed.");
  return 0;
}

if (isMain(import.meta.url)) {
  requirePinnedBun();
  process.exitCode = verify();
}
