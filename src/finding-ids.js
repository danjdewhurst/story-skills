const CHAPTER_OR_SCENE_ID = /(?<![\p{L}\p{N}-])(chapter-\d+)(-scene-\d+)?(?![\p{L}\p{N}])/gu;

const CURRENT_ID = new RegExp(String.raw`(?<![\w/-])scenes/(?!chapter-\d+-scene-\d+\.md)([^/\r\n]+?)\.md(?![\w.-])|${CHAPTER_OR_SCENE_ID.source}`, "gu");

// A nonstandard scene filename can have the same stem as a chapter.
export const scenePath = (id) => `scenes/${id}.md`;

// Text from the old version with the ids its chapters and scenes have now.
export function withCurrentIds(text, moved) {
  // Match a repaired scene filename as a whole, before mapping numbered
  // ids. Its destination may itself be the source of another move.
  return text.replace(CURRENT_ID, (id, filename, chapter, scene = "") => {
    if (filename !== undefined) {
      const destination = moved.get(id);
      return destination && /^chapter-\d+-scene-\d+$/.test(destination)
        ? `scenes/${destination}.md` : id;
    }
    if (scene !== "" && moved.has(scenePath(id))) {
      return moved.get(scenePath(id));
    }
    const now = moved.get(chapter);
    return `${now === undefined ? chapter : now ?? `(gone) ${chapter}`}${scene}`;
  });
}

// Counts that change as the book grows, by the codes whose messages hold
// them. Any other number may be what the finding is about, such as a
// footnote label or a file name.
const chapterOf = (number) => `chapter-${number.padStart(2, "0")}`;
const NAMED_CHAPTERS = [/\bChapter (\d+)(?= (?:allows|date|has) )/g, (match, number) => chapterOf(number)];
const CHAPTER_COUNTS = {
  "clock-backward": NAMED_CHAPTERS,
  "malformed-date": NAMED_CHAPTERS,
  "malformed-time": NAMED_CHAPTERS,
  "travel-too-fast": NAMED_CHAPTERS,
  "chapter-numbering-gap": [/from (\d+) to (\d+)$/, (match, from, to) => `from ${chapterOf(from)} to ${chapterOf(to)}`],
  "current-chapter-ahead": [/current-chapter \d+ is ahead of the latest chapter \d+/, "current-chapter is ahead"],
  "current-chapter-behind": [/current-chapter \d+ is behind the latest chapter \d+/, "current-chapter is behind"]
};

export function withChapterNumbers(code, text) {
  const rule = CHAPTER_COUNTS[code];
  return rule ? text.replace(...rule) : text;
}

// Pairs findings with those of the old version, trying each
// message variant in order. A repeated finding consumes one earlier copy.
export function unmatched(current, earlier, moved, onMatch) {
  let left = current;
  let pool = earlier;
  // A split can leave died-in on the first half even when the prose
  // pairs with the second. Examples and links to other books can also
  // keep an id. Try those only after all fully mapped matches, and never
  // relax the finding's own file.
  const variants = current[0]?.texts.length ?? 0;
  for (let pass = 0; pass < variants * (moved.size ? 2 : 1); pass += 1) {
    if (!left.length || !pool.length) {
      break;
    }
    const index = pass % variants;
    const flexible = pass >= variants;
    const keyOf = ({ code, file, texts }, ids) => {
      const text = flexible ? texts[index].replace(CHAPTER_OR_SCENE_ID, "#") : withCurrentIds(texts[index], ids);
      // Other entities can have the same id without moving with the chapter.
      const movedFile = /^(?:chapters\/chapter-\d+|scenes\/[^/\r\n]+)\.md$/.test(file)
        ? withCurrentIds(file, ids) : file;
      return [code, movedFile, text].join("\n");
    };
    const waiting = new Map();
    for (const entry of pool) {
      const key = keyOf(entry, moved);
      if (waiting.has(key)) {
        waiting.get(key).push(entry);
      } else {
        waiting.set(key, [entry]);
      }
    }
    const matched = new Set();
    left = left.filter((entry) => {
      const candidates = waiting.get(keyOf(entry, NOT_MOVED)) ?? [];
      // When two chapters merge, prefer the finding already in the kept file.
      const matches = (old) => old.tally >= entry.tally &&
        (!flexible || (!old.requireMappedReferences && sameReferences(old.texts[index], entry.texts[index], moved)));
      const kept = candidates.length > 1 ? candidates.findLastIndex((old) => old.file === entry.file && matches(old)) : -1;
      const at = kept === -1 ? candidates.findLastIndex(matches) : kept;
      if (at === -1) {
        return true;
      }
      const [old] = candidates.splice(at, 1);
      matched.add(old);
      onMatch?.(old, entry);
      return false;
    });
    pool = pool.filter((entry) => !matched.has(entry));
  }
  return { current: left, earlier: pool };
}

// Compare ids in order without enumerating combinations of old and new ids.
function sameReferences(old, current, moved) {
  const ids = current.match(CHAPTER_OR_SCENE_ID) ?? [];
  let index = 0;
  const mapped = old.replace(CHAPTER_OR_SCENE_ID, (id) => ids[index++] === id ? id : withCurrentIds(id, moved));
  return mapped === current;
}

const NOT_MOVED = new Map();
