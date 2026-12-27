// Word import, notes and apply share the same package layout and XML limits.
import { ArchiveError, archivePath, xmlText, xmlTokens } from "./archive.js";

const DOCUMENT_PART = "word/document.xml";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const STRICT = "http://purl.oclc.org/ooxml/officeDocument/relationships/";
const EXTENDED = "http://schemas.microsoft.com/office/2011/relationships/commentsExtended";

// Keep only the requested internal relationships. A leading slash names
// the package root. Every lookup is in the zip's central directory.
function relationships(xml, base, kinds) {
  const targets = new Map();
  if (xml === null) return targets;
  for (const token of xmlTokens(xml)) {
    if ((token.type !== "start" && token.type !== "empty") || !/(?:^|:)Relationship$/.test(token.name)) continue;
    const { Type, Target, TargetMode = "Internal" } = token.attributes;
    if (TargetMode !== "Internal" || !Target) continue;
    const kind = kinds.find((name) => Type === OFFICE + name || Type === STRICT + name || (name === "commentsExtended" && Type === EXTENDED));
    if (!kind || targets.has(kind)) continue;
    const absolute = Target.startsWith("/");
    targets.set(kind, archivePath(absolute ? "" : base, absolute ? Target.slice(1) : Target));
  }
  return targets;
}

// Some writers omit relationships for parts with the usual Word names.
export function wordParts(bytes, entries) {
  const read = (name) => entries.has(name) ? xmlText(bytes, entries.get(name)) : null;
  const root = relationships(read("_rels/.rels"), "", ["officeDocument"]);
  const name = root.has("officeDocument") ? root.get("officeDocument") : DOCUMENT_PART;
  if (!entries.has(name)) {
    throw new ArchiveError(`it has no ${DOCUMENT_PART} or readable main part, so it is not a Word document`);
  }
  const split = name.lastIndexOf("/") + 1;
  const base = name.slice(0, split);
  const rels = read(`${base}_rels/${name.slice(split)}.rels`);
  const targets = relationships(rels, base, ["styles", "comments", "commentsExtended", "footnotes"]);
  return {
    document: read(name),
    related: (kind) => read(targets.has(kind) ? targets.get(kind) : `word/${kind}.xml`)
  };
}
