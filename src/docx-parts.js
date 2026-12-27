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
  // Older readers could open standard packages without reading either
  // relationship file. Keep that fallback, but never retry a damaged text part.
  function links(file, base, kinds, optional) {
    try {
      return relationships(read(file), base, kinds);
    } catch (error) {
      if (!optional || !(error instanceof ArchiveError)) throw error;
      return new Map();
    }
  }
  const root = links("_rels/.rels", "", ["officeDocument"], entries.has(DOCUMENT_PART));
  const target = root.get("officeDocument");
  // A stale link can name another Word part that also contains paragraphs.
  // Inspect only the root here. The reader still checks the full document.
  function readDocument(name) {
    const xml = read(name);
    if (xml === null) return null;
    for (const token of xmlTokens(xml)) {
      if (token.type === "text") continue;
      const rootName = /^(?:([^:]+):)?document$/.exec(token.name);
      if (!rootName) return null;
      const prefix = rootName[1];
      const namespace = token.attributes[prefix ? `xmlns:${prefix}` : "xmlns"];
      // Older exports can omit the declaration for the conventional w prefix.
      if (prefix === "w" && namespace === undefined) return xml;
      return namespace === "http://schemas.openxmlformats.org/wordprocessingml/2006/main" ||
        namespace === "http://purl.oclc.org/ooxml/wordprocessingml/main" ? xml : null;
    }
    return null;
  }
  let name = target ?? DOCUMENT_PART;
  let document = readDocument(name);
  if (document === null && name !== DOCUMENT_PART) {
    name = DOCUMENT_PART;
    document = readDocument(name);
  }
  if (document === null) {
    throw new ArchiveError(`it has no ${DOCUMENT_PART} or readable main part, so it is not a Word document`);
  }
  const split = name.lastIndexOf("/") + 1;
  const base = name.slice(0, split);
  const rels = `${base}_rels/${name.slice(split)}.rels`;
  const targets = links(rels, base, ["styles", "comments", "commentsExtended", "footnotes"], name === DOCUMENT_PART);
  return {
    document,
    related: (kind) => read(entries.has(targets.get(kind)) ? targets.get(kind) : `word/${kind}.xml`)
  };
}
