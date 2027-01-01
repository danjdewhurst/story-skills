// The story projects a collection's story.md `stories` list names, read and
// checked for story validate and story collect.
import fs from "node:fs";
import path from "node:path";
import { err, outputText } from "./findings.js";
import { isPathInside, readTextFile } from "./files.js";
import { parseFrontmatter } from "./frontmatter.js";
import { PATH_CONTROL_CHARACTERS } from "./scan-ids.js";
import { canonicalPath } from "./series.js";

// As many stories as import reads files from a folder.
const MAX_COLLECTION_STORIES = 500;

// The story projects a collection's `stories` names, in order, and the
// problems with the list, for story validate and story collect alike. Each
// entry is a path relative to the collection, with / separators, to a
// story project in the folder that holds the collection (or below it), but
// not the collection itself or a folder inside it. `root` is the
// collection's folder; `data` its story.md frontmatter. Returns { stories:
// [{ path, root, data }], errors }, where `path` is the entry as written.
// Entries that are not text are left to the field checks.
export function collectionStories(root, data) {
  const errors = [];
  const stories = [];
  const raw = data?.stories;
  if (!Array.isArray(raw)) {
    return { stories, errors };
  }
  const entries = raw.filter((value) => typeof value === "string" && value.trim() !== "");
  if (entries.length > MAX_COLLECTION_STORIES) {
    errors.push(err("collection-too-many-stories", `story.md stories names ${entries.length} stories, over the ${MAX_COLLECTION_STORIES} story limit`, "story.md"));
    return { stories, errors };
  }
  const collection = canonicalPath(root);
  const parent = path.dirname(collection);
  const seen = new Map();
  for (const value of entries) {
    const entry = value.trim();
    const label = `story.md stories ${outputText(entry)}`;
    // A control character cannot be part of a folder name a file system
    // looks up, and a NUL stops every file call.
    if (PATH_CONTROL_CHARACTERS.test(entry)) {
      errors.push(err("collection-story-not-project", `${label} holds a control character, so it names no story project folder`, "story.md"));
      continue;
    }
    if (entry.includes("\\")) {
      errors.push(err("collection-story-backslash", `${label} uses a backslash; write ${entry.replace(/\\/g, "/")} so the path works on every system`, "story.md"));
      continue;
    }
    if (path.isAbsolute(entry) || path.win32.isAbsolute(entry)) {
      errors.push(err("collection-story-outside", `${label} is an absolute path; name the story project relative to this collection, such as ../${path.basename(entry)}`, "story.md"));
      continue;
    }
    const target = path.resolve(collection, entry);
    // Compared by real path, so a link cannot lead out of the folder.
    const real = canonicalPath(target);
    if (real === collection || isPathInside(collection, real)) {
      errors.push(err("collection-story-self", `${label} is this collection or a folder inside it; a story is its own project beside the collection`, "story.md"));
      continue;
    }
    // As with series links, a story is a sibling folder, so collect reads
    // nothing further from the collection than the folder beside it.
    if (path.dirname(real) !== parent) {
      errors.push(err("collection-story-outside", `${label} is not a sibling folder of this collection; keep each story project in the folder that holds the collection, such as ../low-tide`, "story.md"));
      continue;
    }
    if (seen.has(real)) {
      errors.push(err("collection-story-duplicate", `${label} names the same story project as ${outputText(seen.get(real))}; list each story once`, "story.md"));
      continue;
    }
    seen.set(real, entry);
    const storyFile = path.join(target, "story.md");
    // A folder that cannot be read (EACCES), or a link that loops (ELOOP),
    // is unreadable, as a story.md that does not parse is.
    let story = null;
    try {
      if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory() === true && fs.lstatSync(storyFile, { throwIfNoEntry: false })?.isFile() === true) {
        story = parseFrontmatter(readTextFile(storyFile), storyFile).data;
      }
    } catch (error) {
      errors.push(err("collection-story-unreadable", `${label}: ${outputText(error.message.replace(storyFile, "story.md"))}`, "story.md"));
      continue;
    }
    if (story === null) {
      errors.push(err("collection-story-not-project", `${label} is not a story project: missing story.md`, "story.md"));
      continue;
    }
    stories.push({ path: entry, root: target, real, data: story });
  }
  return { stories, errors };
}
