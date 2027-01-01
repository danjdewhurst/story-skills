// Small readers of frontmatter values, shared by every check.

// Hand-written ids such as `47` or `true` parse as numbers or booleans; they
// name the same entity as the string id.
export function idText(value) {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

export function isMapping(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// The `key: value` pairs of a `- key: value` list, or [] when the field is
// not a list. The frontmatter has no nested maps, so story.md `labels` and
// the style sheet's word lists are written this way. Items that are not
// entries are left to validate.
export function mappingEntries(value) {
  return Array.isArray(value) ? value.filter(isMapping).flatMap((entry) => Object.entries(entry)) : [];
}

// A name as the calendar and the travel modes compare names: trimmed, each
// run of spaces as one, in lower case.
export function foldText(value) {
  return String(value).trim().replace(/\s+/g, " ").toLowerCase();
}
