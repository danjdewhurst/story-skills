import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAX_READ_BYTES, MAX_UNDO_LINE_BYTES, RENAME_MARKER, UNDO_LOG, fileIdentity, forEachLine, isPathInside, lstatIfExists, nearestExistingAncestor, readFileBytes, readFilePrefix, readTextFile, recordChanges } from "./files.js";
import { usageError } from "./exit-codes.js";
import { LOCK_FILE, TAKEOVER_FILE, lockedByAnother } from "./lock.js";
import { IMAGE_SIGNATURE_BYTES, MATTER_DIR, MAX_SCAN_DEPTH, MAX_SCAN_FILES, PATH_CONTROL_CHARACTERS, SKIPPED_SCAN_DIRECTORIES, existingStoryData, existingStyleData, extractMarkdownLinkTargets, requireStoryFile } from "./scan.js";
import { MAX_SERIES_BOOKS, readBookFrontmatter, seriesLinks } from "./series.js";
import { translationSourceToCopy } from "./translation.js";

// --dry-run: a write command runs unchanged on a scratch copy of the
// project, and the writes, renames, and deletes it records there (see
// recordChanges) are the preview. The preview is the real run, so it cannot
// drift from it, and the project itself is only read: no file is written,
// and its lock is not taken, so a preview never waits on a running command.
//
// The scratch folder stands in for the filesystem root: the copy sits at the
// project's own absolute path inside it, beside copies of the books it is
// linked to in a series, so a link such as `follows: ../book-one` resolves in
// the copy as it does in the project.

// Runs `run(copyRoot)` on a copy of the project at `root` and returns
// { result, changes }: the command's result with every path into the copy
// pointing back at the project, and the changes it made, relative to the
// project root. An error is rethrown the same way, so it names project
// files.
export function previewChanges(root, run) {
  const requested = path.resolve(root);
  requireStoryFile(requested);
  const projectRoot = realPath(requested);
  return inScratch(projectRoot, run, (copyRoot, mirror, atRoot, scratch, aliasParent) => {
    fs.mkdirSync(path.dirname(copyRoot), { recursive: true });
    // Mirror the physical folder for series backlinks. Use the caller's
    // alias for folder-derived ids, Markdown targets and reported paths.
    const alias = mirror(requested);
    const useAlias = !atRoot && !isPathInside(alias, copyRoot) && !isPathInside(copyRoot, alias);
    const runRoot = useAlias ? alias : copyRoot;
    if (useAlias) {
      // When only the parent is aliased, sibling paths must work through
      // both names (as with /var and /private/var on macOS).
      const parent = path.dirname(alias);
      const physical = path.dirname(copyRoot);
      const linkParent = path.basename(alias) === path.basename(copyRoot)
        && !isPathInside(parent, physical) && !isPathInside(physical, parent)
        && realPath(path.dirname(requested)) === path.dirname(projectRoot);
      const link = linkParent ? parent : alias;
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(linkParent ? physical : copyRoot, link, "junction");
    }
    // Each parent link can pass through a skipped folder. Keep the
    // remaining route from each physical parent to the requested name.
    const routes = new Set();
    if (alias !== copyRoot && isPathInside(copyRoot, alias)) {
      // A skipped folder copies just one route. Prefer the caller's
      // spelling, then resolve parent links from the outside in.
      routes.add(alias);
      let folder = projectRoot;
      for (const part of path.relative(projectRoot, path.dirname(requested)).split(path.sep)) {
        folder = path.join(folder, part);
        routes.add(path.join(mirror(realPath(folder)), path.relative(folder, requested)));
      }
    }
    // The editor keys unsaved buffers by the path it opened.
    copyProject(requested, copyRoot, { realSource: projectRoot, copyRoot: runRoot, aliasParent, aliases: [...routes], ...previewAssets(requested) });
    if (!atRoot) {
      copyLinkedBooks(projectRoot, mirror, scratch);
    }
    // A nested alias such as current -> . may be part of the copy.
    // Use it only when it resolves to the scratch project itself.
    if (!useAlias && alias !== copyRoot && realPath(alias) === copyRoot) return { runRoot: alias };
    return { runRoot };
  }, requested);
}

// Runs `read(copyRoot)` on another version of the project at `root` and
// returns its result, with every path into the copy pointing back at the
// project. `version` says what that version holds:
// - writeFiles(copyOf) writes its files, the project's own among them, each
//   where copyOf(path) puts it.
// - writeName(path, copy) makes `copy` an empty stand-in for a file or
//   folder that writeFiles leaves out, if the version has it.
// - writeSymlinks(copyOf, isInside) makes its symlinks. They come last, so
//   no copy is written through one.
// - holds(path) is true for a path the version answers for. What it did not
//   write there does not exist in it. Any other file, such as a linked book
//   in another repository, is read as it is now.
// - home(path) is that path as `root` names it, or null (see
//   copyLinkedBooks).
// - follow(path) is where the version's own symlinks lead it.
export function withProjectVersion(root, version, read) {
  const projectRoot = path.resolve(root);
  return inScratch(projectRoot, read, (copyRoot, mirror, atRoot, scratch) => {
    const copyOf = (file) => (isPathInside(projectRoot, file) ? path.join(copyRoot, path.relative(projectRoot, file)) : mirror(file));
    fs.mkdirSync(copyRoot, { recursive: true });
    version.writeFiles(copyOf);
    const listed = existingStyleData(copyRoot)?.samples;
    const samples = (Array.isArray(listed) ? listed : [])
      .filter((sample) => typeof sample === "string")
      .map((sample) => sample.trim())
      .filter((sample) => !path.isAbsolute(sample) && !PATH_CONTROL_CHARACTERS.test(sample));
    if (!atRoot) {
      for (const sample of samples) {
        const file = path.resolve(projectRoot, sample);
        version.writeName(file, copyOf(file));
      }
      copyLinkedBooks(projectRoot, mirror, scratch, version);
    }
    version.writeSymlinks(copyOf, (file) => isPathInside(scratch, realPath(nearestExistingAncestor(file, lookUp).ancestor)));
    return { isCurrent: (file) => !version.holds(file), targets: samples.map((sample) => path.resolve(copyRoot, sample)) };
  }).result;
}

// previewChanges for a command that makes a project, story import: `root`
// is the folder the project would be made in, which may not exist yet, or
// may be a project or other folder that --force fills. Whatever is there is
// copied as previewChanges copies a project, and the story.md of each
// folder above it too, so the check that refuses a project inside another
// project answers as in the real run. Of a folder that does not exist, only
// its nearest existing ancestor is made in the copy, with that ancestor's
// access, so the run makes (and lists) the same missing folders, or is
// refused the same way.
export function previewNewProject(root, run) {
  const target = path.resolve(root);
  if (target === path.parse(target).root) {
    throw usageError(`--dry-run cannot preview a project made at ${target}`);
  }
  return inScratch(target, run, (copyRoot, mirror) => {
    const stats = lstatIfExists(target);
    const ancestor = stats ? path.dirname(target) : nearestExistingAncestor(target).ancestor;
    // A dangling symlink in the way stays one, so making a folder through
    // it fails in the copy too.
    const isFolder = fs.statSync(ancestor, { throwIfNoEntry: false })?.isDirectory() === true;
    fs.mkdirSync(isFolder ? mirror(ancestor) : path.dirname(mirror(ancestor)), { recursive: true });
    if (!isFolder) {
      fs.symlinkSync(path.join(path.dirname(mirror(ancestor)), ".story-dry-run-link"), mirror(ancestor));
    }
    for (let folder = path.dirname(target); ; folder = path.dirname(folder)) {
      const story = path.join(folder, "story.md");
      // A symlinked story.md does not make a project, so it is not copied.
      if (lstatIfExists(story)?.isFile()) {
        fs.mkdirSync(mirror(folder), { recursive: true });
        copyRegularFile(story, mirror(story));
      }
      if (path.dirname(folder) === folder) {
        break;
      }
    }
    if (stats?.isSymbolicLink()) {
      // A symlinked project folder is refused; the copy is a link to
      // nowhere, so nothing can be written through it.
      fs.symlinkSync(path.join(path.dirname(copyRoot), ".story-dry-run-link"), copyRoot);
    } else if (stats?.isDirectory()) {
      copyProject(target, copyRoot, { realSource: realPath(target), copyRoot, ...previewAssets(target) });
    } else if (stats) {
      copyRegularFile(target, copyRoot);
    }
    if (isFolder) {
      fs.chmodSync(mirror(ancestor), copyMode(ancestor, true));
    }
  });
}

// Runs `run(copyRoot)` in a scratch folder that stands in for the
// filesystem root, after `prepare(copyRoot, mirror, atRoot, scratch, aliasParent)` copies into it
// what the command reads (and makes the folders above copyRoot), and
// removes the folder afterwards. `prepare` may return `isCurrent(path)`,
// false for a real path the copy must not take from the disk, and `targets`,
// more scratch paths to stage as link targets are.
function inScratch(target, run, prepare, requested = target) {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "story-dry-run-")));
  const fsRoot = path.parse(target).root;
  const atRoot = target === fsRoot;
  // A path's place in the scratch folder. A Windows drive or share becomes
  // the first folder: C:\book is scratch\C\book.
  const mirror = (file) => {
    const drive = path.parse(file).root;
    return path.join(scratch, drive.replace(/[:\\/]/g, ""), file.slice(drive.length));
  };
  const copyRoot = atRoot ? path.join(scratch, "project") : mirror(target);
  // Every path into the scratch folder maps back to the path it copies, so a
  // finding about a linked book names the real book too.
  // A junction may put the requested path and the book on different
  // Windows drives. Stage and translate paths for both roots.
  const drives = new Set([fsRoot, path.parse(requested).root]);
  const roots = atRoot ? [[copyRoot, target]] : [...drives].map((drive) => [mirror(drive), drive.replace(/[\\/]+$/, "")]);
  // Stage links beside an external alias against its real folder before
  // falling back to the general filesystem mirror.
  const aliasParent = (real) => {
    const parent = fs.mkdtempSync(path.join(scratch, "alias-"));
    roots.unshift([parent, real]);
    return parent;
  };
  try {
    const { isCurrent = () => true, targets = [], runRoot = copyRoot } = prepare(copyRoot, mirror, atRoot, scratch, aliasParent) ?? {};
    if (!atRoot) {
      // The real path a scratch path mirrors; null for an unrelated drive, and
      // for one the copy must not take from the disk.
      // A folder on the way to `target` is taken when the target is.
      const real = (copy) => {
        const root = roots.find(([from]) => isPathInside(from, copy));
        return root ? root[1] + copy.slice(root[0].length) : null;
      };
      const realOf = (file, target) => {
        const source = real(target);
        return source !== null && isCurrent(source) ? real(file) : null;
      };
      const standInLink = (copy, source, text) => {
        if (path.isAbsolute(text)) return mirror(text);
        // A relative link leaving a synthetic alias parent needs the real
        // folder hierarchy. Keep local links relative within the alias.
        const destination = path.resolve(path.dirname(source), text);
        if (real(path.resolve(path.dirname(copy), text)) === destination) return text;
        // Let the filesystem check every component, including missing/..
        // and intermediate links. A failed lookup leaves the target unstaged.
        return mirror(fs.realpathSync.native(source));
      };
      copyLinkTargets({ copyRoot, scratch, standInLink, realOf }, targets, runRoot);
    }
    const { result, changes } = recordChanges(runRoot, () => run(runRoot));
    return { result: mapPaths(result, roots), changes };
  } catch (error) {
    throw toProjectError(error, roots);
  } finally {
    removeScratch(scratch);
  }
}

// Copies the books the project links to through follows/precedes (and the
// source project its translation-of names), and those its sibling books
// link to, each to its own path in the scratch folder (mirror), since
// series checks and links read them there. A book is copied
// once, at its real path; a link that reaches it through a symlink stays a
// symlink to that copy, so checks that compare real paths (is it the same
// book, is it a sibling) answer as they do in the project. The copies are
// scratch files, so no write reaches a linked book, and copying stops at
// the series book limit, as `story series` does. With a `version` (see
// withProjectVersion) the links are the ones its books have, a book it holds
// is already written or did not exist, and the stories of a collection are
// staged too, since a check reads each one's story.md.
function copyLinkedBooks(projectRoot, mirror, scratch, version = null) {
  const parent = path.dirname(projectRoot);
  const realParent = realPath(parent);
  // A real path in the parent folder is named through the parent as the
  // project names it (on macOS /var links to /private/var), so a sibling's
  // copy shares the parent folder of the project's copy.
  const home = (real) => version?.home(real) ?? (isPathInside(realParent, real) ? path.join(parent, path.relative(realParent, real)) : real);
  const holds = (file) => version !== null && version.holds(file);
  // The book a link leads to: its real path, or its home when the version
  // holds it, since the disk may no longer have it.
  const locate = (link) => {
    const followed = version === null ? link : version.follow(link);
    return holds(followed) ? home(followed) : realPath(followed);
  };
  const alias = (link, book) => {
    const copy = mirror(link);
    // A version writes its own symlinks (see withProjectVersion).
    // lstat, so a dangling link already there is not made a second time.
    if (link === book || (holds(link) && home(link) === link) || lstatIfExists(copy) !== null) {
      return;
    }
    // A symlink copied from a book can lead out of the scratch folder, so
    // an alias is made only where its folder resolves inside it.
    if (!isPathInside(scratch, realPath(nearestExistingAncestor(path.dirname(copy)).ancestor))) {
      return;
    }
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.symlinkSync(mirror(book), copy);
  };
  const stageStories = (data) => {
    const stories = Array.isArray(data?.stories) ? data.stories.slice(0, MAX_SCAN_FILES) : [];
    for (const entry of stories) {
      if (typeof entry !== "string" || PATH_CONTROL_CHARACTERS.test(entry)) {
        continue;
      }
      const link = path.resolve(projectRoot, entry.trim());
      const real = locate(link);
      const story = path.join(real, "story.md");
      const target = mirror(home(real));
      // Only a folder beside the collection can be one of its stories.
      if (path.dirname(real) !== realParent || holds(real) || lookUp(story)?.isFile() !== true) {
        continue;
      }
      whereAllowed(() => {
        if (lstatIfExists(target) === null) {
          fs.mkdirSync(target, { recursive: true });
          copyRegularFile(story, path.join(target, "story.md"));
        }
        alias(link, home(real));
      });
    }
  };
  const projectReal = realPath(projectRoot);
  // Each book copied, by real path, and the path its copy mirrors.
  // The project has two entries when its path goes through a symlink, so the
  // limit counts only what is added to these.
  const copies = new Map([[projectReal, projectRoot], [projectRoot, projectRoot]]);
  const own = copies.size;
  alias(home(projectReal), projectRoot);
  const queued = new Set([projectReal]);
  const queue = [projectRoot];
  while (queue.length > 0) {
    const book = queue.shift();
    let data;
    try {
      // The initial copy includes unsaved edits opened through an alias.
      // Resolve its links from the physical book as usual.
      data = readBookFrontmatter(book === projectRoot || version !== null ? mirror(book) : book);
    } catch {
      continue;
    }
    if (version !== null && book === projectRoot) {
      stageStories(data);
    }
    // A translation's source project is read by links and translation, so
    // it is copied too, when the link is one they follow.
    const source = translationSourceToCopy(book, data);
    const links = ["follows", "precedes"].flatMap((field) => seriesLinks(book, data ?? {}, field))
      .concat(source === undefined ? [] : [source.real]);
    for (const link of links) {
      const real = locate(link);
      if (!copies.has(real)) {
        const target = mirror(home(real));
        // fs.existsSync(target): a folder the copies already sit in, such as
        // the parent folder.
        if (holds(real)) {
          // Already written, or not in this version.
          if (!fs.existsSync(path.join(target, "story.md"))) {
            continue;
          }
        } else if (copies.size - own >= MAX_SERIES_BOOKS || !fs.existsSync(path.join(real, "story.md")) || fs.existsSync(target)
          // A file of the version where the book's folder would go.
          || (version !== null && !isFolder(nearestExistingAncestor(target, lookUp).ancestor))) {
          continue;
        } else {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          copyProject(real, target, { realSource: real, copyRoot: target, ...previewAssets(real) });
        }
        copies.set(real, home(real));
      }
      alias(link, copies.get(real));
      if (version !== null) {
        alias(version.follow(link), copies.get(real));
      }
      // The copy of a project reached through a symlink sits at the path
      // given, not the real one, so its translation-of resolves from there.
      if (link === source?.real && copies.has(real)) {
        alias(source.typed, copies.get(real));
      }
      // Like `story series`, only sibling books' links are followed.
      if (path.dirname(link) === parent && !queued.has(real)) {
        queued.add(real);
        queue.push(link);
      }
    }
  }
}

// The most symlinks followed to stage one link target, as the system's own
// limit on a path stops a loop.
const MAX_LINK_HOPS = 40;

// A markdown link to a file outside the project is an error in its own
// right (link-outside-project), and one into a linked book is accepted when
// the file is there, so validate asks whether each target exists. Each part
// of a target's path that the scratch folder lacks outside the copy, but
// that exists in fact, is made there: an empty file or folder (only its
// being there is checked), or a symlink like the real one. Symlinks already
// in the copy are followed, so an in-project link that leads outside the
// project is staged too. The dry run then reports each link as the real run
// does rather than as a broken link.
function copyLinkTargets(context, targets, runRoot) {
  const { copyRoot } = context;
  if (!lstatIfExists(copyRoot)?.isDirectory()) {
    return;
  }
  const stage = (target) => {
    try {
      // A link beside a nested alias is outside the requested book even
      // when the physical copy contains its path in a skipped folder.
      const besideAlias = runRoot !== copyRoot && isPathInside(copyRoot, runRoot)
        && isPathInside(copyRoot, target) && !isPathInside(runRoot, target);
      // Match validation through the original junction. Resolving a relative
      // symlink from its physical parent can make a missing Windows link work.
      if (besideAlias && !fs.existsSync(context.realOf(target, target))) return;
      stageLinkTarget(target, context, 0, besideAlias);
    } catch {
      // A file where a folder would go: the link is reported as missing,
      // as in the real run.
    }
  };
  targets.forEach(stage);
  for (const file of linkSources(runRoot)) {
    // A file validate refuses to read has no links it checks: a symlink, a
    // folder, text that is not UTF-8, or an oversized file (a blank sparse
    // copy here).
    let body;
    try {
      body = readTextFile(file);
    } catch {
      continue;
    }
    for (const target of extractMarkdownLinkTargets(body)) {
      // An absolute target names the real file already.
      if (path.isAbsolute(target) || !path.basename(target).endsWith(".md")) {
        continue;
      }
      stage(path.resolve(path.dirname(file), target));
    }
  }
}

// The files whose markdown links validate checks (see checkBodyLinkTarget
// in validate-links.js): the timeline, the arcs, and the matter pages.
function linkSources(copyRoot) {
  const files = [path.join(copyRoot, "plot", "timeline.md")];
  for (const folder of [path.join("plot", "arcs"), MATTER_DIR]) {
    let entries = [];
    try {
      entries = fs.readdirSync(path.join(copyRoot, folder), { withFileTypes: true });
    } catch {
      continue;
    }
    files.push(...entries.filter((entry) => entry.name.endsWith(".md")).slice(0, MAX_SCAN_FILES).map((entry) => path.join(copyRoot, folder, entry.name)));
  }
  return files;
}

// Walks `file` from the scratch root as the system would, following
// symlinks, and makes each missing part outside the copy that exists in
// fact. Inside the copy, a missing part was left out on purpose (dist/, a
// nested project), and a link to it is broken in the real run too. Returns
// the path reached, or null where the walk stops: something missing, a
// symlink out of the scratch folder (to the real file, which the command
// reads directly), or too many symlinks.
function stageLinkTarget(file, context, hops, besideAlias) {
  const { copyRoot, scratch } = context;
  if (!isPathInside(scratch, file) || file === scratch) {
    return null;
  }
  const parts = path.relative(scratch, file).split(path.sep);
  let current = scratch;
  for (const [index, part] of parts.entries()) {
    const next = path.join(current, part);
    let stats = lstatIfExists(next);
    if (!stats) {
      if ((!besideAlias && isPathInside(copyRoot, next)) || !makeStandIn(next, file, context, index === parts.length - 1)) {
        return null;
      }
      stats = fs.lstatSync(next);
    }
    if (stats.isSymbolicLink()) {
      if (hops >= MAX_LINK_HOPS) {
        return null;
      }
      current = stageLinkTarget(path.resolve(path.dirname(next), fs.readlinkSync(next)), context, hops + 1, besideAlias);
      if (current === null) {
        return null;
      }
    } else {
      current = next;
    }
  }
  return current;
}

// Makes `copy` stand in for the real path it mirrors, and returns whether
// that path exists. A folder that is a project in fact gets an empty
// story.md, so a scan of a linked book still skips it as another project.
function makeStandIn(copy, target, { standInLink, realOf }, last) {
  const real = realOf(copy, target);
  const stats = real === null ? null : lstatIfExists(real);
  if (!stats || !(stats.isSymbolicLink() || stats.isDirectory() || (last && stats.isFile()))) {
    return false;
  }
  // A copied folder may be read-only, as its book is; the stand-in is
  // scratch, so it is made all the same.
  withWritable(path.dirname(copy), () => {
    if (stats.isSymbolicLink()) {
      const text = fs.readlinkSync(real);
      fs.symlinkSync(standInLink(copy, real, text), copy, isFolder(real) ? "dir" : "file");
    } else if (stats.isDirectory()) {
      fs.mkdirSync(copy);
      if (lstatIfExists(path.join(real, "story.md"))) {
        fs.writeFileSync(path.join(copy, "story.md"), "");
      }
    } else {
      fs.writeFileSync(copy, "");
    }
  });
  return true;
}

// Whether `target` leads to a folder; false for a dangling or looping link.
export function isFolder(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function withWritable(folder, make) {
  const mode = fs.statSync(folder).mode & 0o7777;
  if ((mode & 0o300) === 0o300) {
    make();
    return;
  }
  fs.chmodSync(folder, mode | 0o300);
  try {
    make();
  } finally {
    fs.chmodSync(folder, mode);
  }
}

// Recreate only the requested route through a skipped or external folder.
// This subtree is new, so no copied link can redirect these writes.
function copyAliasRoute(alias, copyRoot) {
  fs.mkdirSync(path.dirname(alias), { recursive: true });
  fs.symlinkSync(copyRoot, alias, "junction");
}

// Copies the folders a write command can read, as markdownFiles walks them:
// not dist/, node_modules/, hidden folders, a subfolder that is another
// project, or folders deeper than the scan limit.
function copyProject(source, target, roots, depth = 0) {
  fs.mkdirSync(target);
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && !SKIPPED_SCAN_DIRECTORIES.has(entry.name) && depth < MAX_SCAN_DEPTH && !fs.existsSync(path.join(from, "story.md"))) {
        copyProject(from, to, roots, depth + 1);
      } else {
        const alias = roots.aliases?.find((candidate) => isPathInside(to, candidate));
        if (!alias) continue;
        copyAliasRoute(alias, roots.copyRoot);
      }
    } else if (entry.isSymbolicLink()) {
      // Resolve parent links on the requested route too. Their relative
      // targets may rely on a directory that is absent from the copy.
      const alias = roots.aliases?.find((candidate) => isPathInside(to, candidate));
      if (alias) {
        const real = realPath(from);
        if (isPathInside(roots.realSource, real)) {
          fs.symlinkSync(path.join(roots.copyRoot, path.relative(roots.realSource, real)), to, "junction");
        } else {
          // Keep the parent a link so scans still reject symlinked project
          // directories. Only the requested route belongs in its scratch target.
          const parent = roots.aliasParent(real);
          copyAliasRoute(path.join(parent, path.relative(to, alias)), roots.copyRoot);
          fs.symlinkSync(parent, to, "junction");
        }
        continue;
      }
      // Typed as its target is: on Windows a folder link made before its
      // target exists would otherwise be a file link, and unusable.
      fs.symlinkSync(linkTarget(fs.readlinkSync(from), roots), to, isFolder(from) ? "dir" : "file");
    } else if (entry.isFile() && entry.name !== LOCK_FILE && entry.name !== TAKEOVER_FILE) {
      const image = IMAGE_EXTENSIONS.test(entry.name) || (Boolean(roots.cover) && realPath(from).toLowerCase() === roots.cover);
      const stylesheet = roots.css !== null && /\.css$/i.test(from) && fileIdentity(from) === roots.css;
      copyRegularFile(from, to, image, stylesheet);
    }
    // A FIFO, socket, or device is never read by a command, so it is not
    // copied (reading a FIFO would block).
  }
  // Set last, so a read-only folder still received its files.
  fs.chmodSync(target, copyMode(source, true));
}

// For a folder the copy leaves out (a dot-folder, such as .snapshots/)
// that a command reads only the names in: makes `copy` with an empty
// folder or file for each entry of `source`, and the access the original
// gives this user. A nested alias may already occupy one of these names.
// Leave it intact and never populate a symlink or a file as a directory.
export function mirrorFolderNames(source, copy) {
  const existing = lstatIfExists(copy);
  if (lstatIfExists(source)?.isDirectory() !== true || (existing && !existing.isDirectory())) {
    return;
  }
  if (!existing) fs.mkdirSync(copy);
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (existing && lstatIfExists(path.join(copy, entry.name))) continue;
    if (entry.isDirectory()) {
      fs.mkdirSync(path.join(copy, entry.name));
    } else {
      fs.writeFileSync(path.join(copy, entry.name), "", { flag: "wx" });
    }
  }
  fs.chmodSync(copy, copyMode(source, true));
}

// Write commands read markdown and the configured stylesheet (and import the
// .gitignore it keeps, and rename its marker), and no file over the read
// limit; of any other file (the story.md cover, an image in the prose) they
// check at most the size and, for an image, the first bytes, which say
// what kind of image it is. So only readable markdown, the stylesheet, the .gitignore, and
// the marker are copied whole, and the undo log a stopped command left (see
// copyUndoLog). Every other file is a sparse file of the same size, which
// takes no disk space, and only the cover and files named as images
// (`keepHead`) keep their first bytes, so no other file's contents reach
// the scratch folder. An unreadable file
// stays unreadable. The copy is read as a command reads it, so a file
// swapped for a FIFO or a symlink since the folder was listed is refused
// rather than followed or waited on.
function copyRegularFile(from, to, keepHead = false, stylesheet = false) {
  // The undo log of a command still running (it holds the project lock) is
  // its own, so the copy previews the project without it.
  if (path.basename(from) === UNDO_LOG && lockedByAnother(path.dirname(from))) {
    return;
  }
  const { size } = fs.statSync(from);
  const readable = allowed(from, fs.constants.R_OK);
  if (path.basename(from) === UNDO_LOG && readable) {
    copyUndoLog(from, to);
  } else if ((stylesheet || from.endsWith(".md") || [".gitignore", RENAME_MARKER].includes(path.basename(from))) && size <= MAX_READ_BYTES && readable) {
    fs.writeFileSync(to, readFileBytes(from));
  } else {
    fs.writeFileSync(to, keepHead && readable ? readFilePrefix(from, IMAGE_SIGNATURE_BYTES) : "");
    fs.truncateSync(to, size);
  }
  fs.chmodSync(to, copyMode(from, false));
}

// The commands that put back an interrupted change read its undo log a
// line at a time, so it is copied that way, with no limit on its size: each
// whole line, under the limit on one (MAX_UNDO_LINE_BYTES), up to one past
// it, which the copy holds as a line the commands refuse at the same
// number.
function copyUndoLog(from, to) {
  fs.writeFileSync(to, "");
  try {
    forEachLine(from, MAX_UNDO_LINE_BYTES, (line) => fs.appendFileSync(to, Buffer.concat([line, LINE_FEED])));
  } catch {
    fs.appendFileSync(to, LINE_FEED);
  }
}

const LINE_FEED = Buffer.from("\n");

// A file named as an image the prose or the cover may place (see
// proseImage), whose first bytes a check reads.
export const IMAGE_EXTENSIONS = /\.(?:gif|jpe?g|png|webp)$/i;

// Only the named build stylesheet needs its bytes for validation.
export function stylesheetOf(root, data = existingStoryData(root)) {
  const settings = data?.["build-style"];
  const css = Array.isArray(settings) && settings.find((entry) => entry?.css !== undefined)?.css;
  const name = typeof css === "string" ? css.trim() : "";
  if (!/\.css$/i.test(name) || PATH_CONTROL_CHARACTERS.test(name)) {
    return null;
  }
  const file = path.resolve(root, name);
  return isPathInside(root, file) ? file : null;
}

// The cover uses its lowercase real path, as coverImage resolves it.
function previewAssets(root) {
  const data = existingStoryData(root);
  const css = stylesheetOf(root, data);
  const cover = data?.cover;
  const text = typeof cover === "string" ? cover.trim() : "";
  return {
    cover: text === "" || PATH_CONTROL_CHARACTERS.test(text) ? null : realPath(path.resolve(root, text)).toLowerCase(),
    css: css && lookUp(css)?.isFile() ? fileIdentity(css) : null
  };
}

// The copy belongs to this user, so its permissions are set to give this
// user the access the original gives: a file owned by someone else, or on
// a read-only mount, is refused in the copy as it would be in the project.
function copyMode(source, directory) {
  let mode = fs.statSync(source).mode & 0o7777;
  const access = [[fs.constants.R_OK, 0o444, 0o400], [fs.constants.W_OK, 0o222, 0o200]];
  if (directory) {
    access.push([fs.constants.X_OK, 0o111, 0o100]);
  }
  for (const [check, all, owner] of access) {
    mode = allowed(source, check) ? mode | owner : mode & ~all;
  }
  return mode;
}

function allowed(file, check) {
  try {
    fs.accessSync(file, check);
    return true;
  } catch {
    return false;
  }
}

// An absolute symlink into the project points at the same file in the copy,
// so the command treats it as it would in the project.
function linkTarget(target, { realSource, copyRoot }) {
  if (!path.isAbsolute(target)) {
    return target;
  }
  const real = realPath(target);
  return isPathInside(realSource, real) ? path.join(copyRoot, path.relative(realSource, real)) : target;
}

// A folder copied read-only must be made writable again to delete it.
function removeScratch(scratch) {
  try {
    fs.rmSync(scratch, { recursive: true, force: true });
  } catch {
    makeWritable(scratch);
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function makeWritable(directory) {
  try {
    fs.chmodSync(directory, 0o700);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        makeWritable(path.join(directory, entry.name));
      }
    }
  } catch {
    // Left for the system to clean up with the rest of the temp folder.
  }
}

function mapPaths(value, roots) {
  if (typeof value === "string") {
    for (const [from, to] of roots) value = value.split(from).join(to);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapPaths(item, roots));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapPaths(item, roots)]));
  }
  return value;
}

function toProjectError(error, roots) {
  if (!error || typeof error !== "object") {
    return error;
  }
  for (const key of ["message", "hint", "path"]) {
    if (typeof error[key] === "string") {
      error[key] = mapPaths(error[key], roots);
    }
  }
  return error;
}

// lstatIfExists, with nothing at a path that cannot be looked up, such as one
// below a file.
export function lookUp(file) {
  try {
    return lstatIfExists(file);
  } catch {
    return null;
  }
}

// Makes a file this system can hold. One it cannot, such as a name Windows
// refuses, a second name that differs only in case, or a symlink this user
// may not make, is left out: at most a finding about it looks new.
const NOT_POSSIBLE = new Set(["EEXIST", "EINVAL", "EISDIR", "ENAMETOOLONG", "ENOENT", "ENOTDIR", "EPERM", "ERR_INVALID_ARG_VALUE"]);

export function whereAllowed(make) {
  try {
    make();
  } catch (error) {
    if (!NOT_POSSIBLE.has(error.code)) {
      throw error;
    }
  }
}

function realPath(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return target;
  }
}
