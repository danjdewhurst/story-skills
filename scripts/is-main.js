import fs from "node:fs";
import { fileURLToPath } from "node:url";

// Node normally resolves symlinks in import.meta.url but leaves argv[1]
// as invoked. The direct match also covers --preserve-symlinks-main.
export function isMain(url) {
  const entry = process.argv[1];
  const file = fileURLToPath(url);
  return file === entry || (Boolean(entry) && fs.existsSync(entry) && file === fs.realpathSync(entry));
}
