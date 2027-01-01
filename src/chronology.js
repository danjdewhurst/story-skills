import { parseStoryDate } from "./story-dates.js";
import { branchGraph } from "./scan.js";

// Story-time order of chapters, shared by the death, knowledge, and state
// checks. A chapter's date is its own `date`, else the earliest dated scene
// in it that is not a flashback (one with `flashback-to`). Two chapters that
// are both dated compare by date, so a 2034 prologue read first comes after
// a 2024 chapter 3, and a dual-timeline book
// compares its 1990 and 2020 strands correctly. An undated chapter happens
// after every chapter read before it, and on the same day chapters compare
// by chapter number (reading order); see storyOrder.
export function linearChapterChronology(project) {
  const numbers = new Map(project.chapters.map((chapter) => [chapter.id, chapter.number]));
  const days = new Map();
  for (const chapter of project.chapters) {
    const parsed = parseStoryDate(String(chapter.date ?? ""), project.calendar);
    if (parsed) {
      days.set(chapter.id, parsed.days);
    }
  }
  const sceneDays = new Map();
  for (const scene of project.scenes) {
    // A flashback scene is told out of story order, so its date does not
    // date the chapter it sits in.
    const parsed = parseStoryDate(String(scene.date ?? ""), project.calendar);
    if (parsed && !scene.flashbackTo && numbers.has(scene.chapter) && !days.has(scene.chapter)) {
      sceneDays.set(scene.chapter, Math.min(sceneDays.get(scene.chapter) ?? Infinity, parsed.days));
    }
  }
  for (const [id, value] of sceneDays) {
    days.set(id, value);
  }
  const outline = new Set(project.chapters.filter((chapter) => chapter.status === "outline").map((chapter) => chapter.id));
  return { ...chronologyFrom(numbers, days), outline };
}

export function chapterChronology(project) {
  const linear = linearChapterChronology(project);
  const graph = project.chapters.length > 0 ? branchGraph(project) : null;
  if (!graph || !graph.branching) {
    return linear;
  }
  return { ...pathChronology(linear, graph.passages), outline: linear.outline, linear };
}

// A branching book's chronology: chapters compare only along a path of
// choices, so a death, fact, or change on one branch does not reach its
// sibling branches. `after(later, earlier)` is true when `later` follows
// `earlier` on some path from the first chapter: by story date, including
// inherited dates, then by the choices. Two chapters in the same loop
// compare as a linear book does, by date then number. A chapter no path
// reaches compares with everything by date then number, as before the
// choices were written. `compare` is the total order for sorting, by story
// date and then the reading rank below, and `linear` keeps the number-order
// chronology for checking and rewriting progressions lists.
function pathChronology(linear, passages) {
  const { numbers, days } = linear;
  const links = new Map(passages.map((passage) => [passage.chapter.id, passage.links.map((link) => link.to)]));
  const downstream = new Map();
  // The chapters reachable from `from` by one or more choices, skipping the
  // chapters in `avoid` (an id or a set of ids) when given.
  const reach = (from, avoid = "") => {
    const blocked = avoid instanceof Set ? avoid : new Set([avoid]);
    const seen = new Set();
    const queue = [...(links.get(from) ?? [])];
    while (queue.length > 0) {
      const id = queue.shift();
      if (seen.has(id) || blocked.has(id)) {
        continue;
      }
      seen.add(id);
      queue.push(...(links.get(id) ?? []));
    }
    return seen;
  };
  const reaches = (from, to) => {
    if (!downstream.has(from)) {
      downstream.set(from, reach(from));
    }
    return downstream.get(from).has(to);
  };
  const start = passages[0].chapter.id;
  const onPath = new Set([start, ...reach(start)]);
  const placed = (id) => onPath.has(id);
  // The order two chapters on paths are read in: 1 when `later` comes after
  // `earlier`, 0 when neither path leads from one to the other, and null
  // when each leads to the other (a loop).
  const pathOrder = (later, earlier) => {
    const forward = reaches(earlier, later);
    const back = reaches(later, earlier);
    if (forward && back) {
      return null;
    }
    return forward ? 1 : back ? -1 : 0;
  };
  const after = (later, earlier) => {
    if (later === earlier) {
      return false;
    }
    if (!placed(later) || !placed(earlier)) {
      return linear.after(later, earlier);
    }
    const order = pathOrder(later, earlier);
    if (order === 0) {
      return false;
    }
    const readLater = order === null ? numbers.get(later) > numbers.get(earlier) : order === 1;
    // An undated chapter follows everything already read. When the
    // second chapter is dated, either order can hold on different paths.
    if (readLater) {
      return !days.has(later) || days.get(later) >= earliest.get(earlier);
    }
    return days.has(earlier) && storyDays.get(later) > days.get(earlier);
  };
  // Reading order: `later` is read after `earlier` on some path.
  const readAfter = (later, earlier) => {
    if (!placed(later) || !placed(earlier)) {
      return numbers.get(later) > numbers.get(earlier);
    }
    const order = pathOrder(later, earlier);
    return order === null ? numbers.get(later) > numbers.get(earlier) : order === 1;
  };
  // Rank whole loops before their exits. Among ready groups, preserve
  // the lowest-numbered-first rule for independent branches.
  const { storyDays, earliest, changeDays, groups, parents } = pathDates(start, links, numbers, days);
  const rank = new Map();
  const ids = [...numbers.keys()].sort((left, right) => numbers.get(left) - numbers.get(right) || (left < right ? -1 : left > right ? 1 : 0));
  const groupOf = (id) => groups.get(id)?.[0] ?? id;
  const roots = ids.filter((id) => groupOf(id) === id);
  const incoming = new Map(roots.map((id) => [id, 0]));
  const outgoing = new Map(roots.map((id) => [id, new Set()]));
  for (const id of ids) {
    const from = groupOf(id);
    for (const target of links.get(id)) {
      // An unreachable loop must not delay a reachable group and
      // force its exits ahead of it in the reading rank.
      if (!placed(id) && placed(target)) {
        continue;
      }
      const to = groupOf(target);
      if (to !== from && !outgoing.get(from).has(to)) {
        outgoing.get(from).add(to);
        incoming.set(to, incoming.get(to) + 1);
      }
    }
  }
  while (rank.size < ids.length) {
    const next = rank.size === 0 ? groupOf(start) : roots.find((id) => !rank.has(id) && incoming.get(id) === 0) ?? roots.find((id) => !rank.has(id));
    for (const id of groups.get(next) ?? [next]) {
      rank.set(id, rank.size);
    }
    for (const to of outgoing.get(next)) {
      incoming.set(to, incoming.get(to) - 1);
    }
  }
  const { compare, order } = storyOrder([...rank.keys()], numbers, storyDays);
  // Use the same inherited dates for the history and the scene changes.
  // Preserve path order for ties and keep sibling branches incomparable.
  const objectEntryAfter = (left, right) => {
    if (!placed(left) || !placed(right) || left === right || pathOrder(left, right) === 0) {
      return after(left, right);
    }
    const leftDay = changeDays.get(left);
    const rightDay = changeDays.get(right);
    return leftDay === rightDay ? after(left, right) : leftDay > rightDay;
  };

  // A later-read recovery must cover every ending after the reference
  // and loss. A closed loop counts as one ending. For a loop with exits,
  // follow the exits rather than treating another lap as an ending.
  // Work backwards once for consecutive appearances with the same
  // recoveries. Keep only the most recent set of routes.
  let previousBlocked;
  let viable;
  const canFinishWithout = (last, blocked) => {
    if (previousBlocked?.size === blocked.size && [...blocked].every((id) => previousBlocked.has(id))) {
      return viable.has(last);
    }
    previousBlocked = new Set(blocked);
    const blockedGroups = new Set([...blocked].map(groupOf));
    viable = new Set(roots.filter((id) => placed(id) && !outgoing.get(id).size && !blockedGroups.has(id)));
    for (const id of viable) {
      for (const parent of parents.get(id) ?? []) {
        if (!blocked.has(parent)) {
          viable.add(parent);
        }
      }
    }
    return viable.has(last);
  };

  // Death (or loss) and the absence of a timely recovery must hold on
  // the same route. An empty start means dead or lost before the story.
  const deadOnPath = (chapter, died, recoveries) => {
    const deathFirst = died !== "" && readAfter(chapter, died);
    const first = deathFirst ? died : chapter;
    const last = deathFirst ? chapter : died || chapter;
    const future = new Set([...recoveries].filter((id) => readAfter(id, last)));
    const unavoidable = future.size > 0 && !canFinishWithout(last, future);
    // With fixed comparisons, look for a route avoiding all recoveries,
    // including those told before the loss or after the reference.
    if ((!died || !after(died, chapter)) && ![...recoveries].some((id) => after(id, chapter))) {
      if (future.size === recoveries.size) {
        return !unavoidable;
      }
      return !unavoidable && !recoveries.has(start) && (first === start || reach(start, recoveries).has(first))
        && (first === last || reach(first, recoveries).has(last));
    }
    const date = days.get(chapter);
    // For an undated appearance only the earliest unavoidable later-read
    // recovery matters. A dated appearance has a fixed cutoff instead.
    if (unavoidable && date !== undefined) {
      return false;
    }
    let cutoff = Infinity;
    if (date === undefined) {
      if (unavoidable) {
        // Different endings may recover on different days. Stop at
        // the first day by which every continuation has recovered.
        // Blocking more recoveries cannot open a route. Binary search
        // the prefixes instead of traversing the graph for every ending.
        const sorted = [...future].sort((a, b) => days.get(a) - days.get(b));
        let low = 0;
        let high = sorted.length - 1;
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          if (canFinishWithout(last, new Set(sorted.slice(0, mid + 1)))) {
            low = mid + 1;
          } else {
            high = mid;
          }
        }
        cutoff = days.get(sorted[low]);
      }
      for (const id of recoveries) {
        if (!future.has(id) && readAfter(id, chapter) && !reach(chapter, id).has(died)) {
          cutoff = Math.min(cutoff, days.get(id) ?? Infinity);
        }
      }
    }
    const seen = Array.from({ length: 8 }, () => new Set());
    const pending = [[start, false, false, false]];
    while (pending.length) {
      const [id, visited, pastDeath, pastRevival] = pending.pop();
      // Once a path has gone past the required chapter's loop it
      // cannot return to it. Do not search the rest of that branch.
      const required = visited ? last : first;
      if (rank.get(id) > rank.get(required) && groups.get(id) !== groups.get(required)) {
        continue;
      }
      const day = days.get(id);
      const beyondDeath = pastDeath || day > (date ?? days.get(died));
      const beyondRevival = pastRevival || day > (date ?? cutoff);
      const passed = visited || id === first;
      const key = Number(passed) + 2 * Number(beyondDeath) + 4 * Number(beyondRevival);
      if (seen[key].has(id)) {
        continue;
      }
      seen[key].add(id);
      if (date !== undefined) {
        // Explicit dates override the inherited day. On a tie, the
        // earlier read event comes first.
        const before = (readFirst, beyond) => day === undefined ? readFirst && !beyond : day < date || (day === date && readFirst);
        if ((id === died && !before(deathFirst, beyondDeath)) || (recoveries.has(id) && before(readAfter(chapter, id), beyondRevival))) {
          continue;
        }
      } else {
        if (recoveries.has(id) && readAfter(chapter, id)) {
          continue;
        }
        if (id === chapter) {
          if (died && !deathFirst && !beyondDeath) {
            continue;
          }
          if (beyondRevival) {
            continue;
          }
        }
      }
      if (id === last && passed) {
        return true;
      }
      for (const to of links.get(id)) {
        pending.push([to, passed, beyondDeath, beyondRevival]);
      }
    }
    return false;
  };

  // Can this change be the latest in story time on a path to the snapshot?
  const latestOnPath = (chapter, to, others) => {
    if (!placed(chapter) || !placed(to)) {
      return !others.some((id) => linear.after(id, chapter));
    }
    const day = changeDays.get(chapter);
    // After this change, a tie or an undated change also supersedes it.
    const blocked = new Set(others.filter((id) => !days.has(id) || days.get(id) >= day));
    if (chapter !== to && blocked.size && !reach(chapter, blocked).has(to)) {
      return false;
    }
    if (!days.has(chapter) || !blocked.size) {
      return true;
    }
    // Before this change, only a strictly later day supersedes it. Visit
    // each chapter at most twice, keeping paths that have already seen a
    // later day separate because undated changes inherit it.
    const seen = new Set();
    const seenLater = new Set();
    const pending = [[start, false]];
    while (pending.length) {
      const [id, later] = pending.pop();
      if (id === chapter) {
        return true;
      }
      const visited = later ? seenLater : seen;
      if (visited.has(id)) {
        continue;
      }
      visited.add(id);
      const laterDay = days.get(id) > day;
      if (blocked.has(id) && (laterDay || (!days.has(id) && later))) {
        continue;
      }
      for (const next of links.get(id) ?? []) {
        pending.push([next, later || laterDay]);
      }
    }
    return false;
  };
  return {
    numbers,
    days,
    branching: true,
    readingRank: rank,
    after,
    compare,
    order,
    atOrBefore: (earlier, later) => earlier === later || after(later, earlier),
    readBy: (earlier, later) => numbers.has(earlier) && numbers.has(later) && (earlier === later || readAfter(later, earlier)),
    // `later` is read strictly after `earlier` on some path.
    readAfter: (later, earlier) => numbers.has(later) && numbers.has(earlier) && readAfter(later, earlier),
    placed,
    deadOnPath,
    latestOnPath,
    objectEntryAfter
  };
}

// Carry the minimum and maximum of the dates inherited on incoming
// paths. Either extreme can witness a comparison with a dated chapter.
// The maximum also gives whole-book sorts a deterministic date.
// Process each loop as a unit before its exits. Kosaraju's two walks find these strongly connected
// components without caching every chapter's reachable set. Use explicit
// stacks so long paths do not depend on the call stack limit.
function pathDates(start, links, numbers, days) {
  const parents = new Map();
  const finished = [];
  const pending = [{ id: start }];
  const seen = new Set();
  while (pending.length) {
    const { id, done } = pending.pop();
    if (done) {
      finished.push(id);
    } else if (!seen.has(id)) {
      seen.add(id);
      pending.push({ id, done: true });
      for (const to of links.get(id)) {
        if (!parents.has(to)) {
          parents.set(to, []);
        }
        parents.get(to).push(id);
        pending.push({ id: to });
      }
    }
  }

  const storyDays = new Map(days);
  const changeDays = new Map(days);
  const latest = new Map();
  const earliest = new Map();
  const groups = new Map();
  for (const root of finished.reverse()) {
    if (!seen.has(root)) {
      continue;
    }
    const group = [];
    let day = -Infinity;
    let first = Infinity;
    const stack = [root];
    while (stack.length) {
      const id = stack.pop();
      if (seen.delete(id)) {
        group.push(id);
        groups.set(id, group);
        first = Math.min(first, earliest.get(id) ?? Infinity);
        day = Math.max(day, latest.get(id) ?? -Infinity);
        for (const parent of parents.get(id) ?? []) {
          stack.push(parent);
        }
      }
    }
    // A path can leave a loop without visiting every dated chapter.
    // Visit entrances in increasing date order, deferring a step to a
    // later date until that date's turn. The first visit to each exit
    // gives the smallest possible maximum date on a path to it.
    let exitDays;
    if (group.length > 1) {
      exitDays = new Map();
      const byDay = new Map();
      for (const id of group) {
        const date = days.get(id) ?? -Infinity;
        if (!byDay.has(date)) {
          byDay.set(date, []);
        }
        if (id === start || earliest.has(id)) {
          const arrival = Math.max(date, earliest.get(id) ?? -Infinity);
          if (!byDay.has(arrival)) {
            byDay.set(arrival, []);
          }
          byDay.get(arrival).push(id);
        }
      }
      for (const date of [...byDay.keys()].sort((a, b) => a - b)) {
        for (const id of byDay.get(date)) {
          if (exitDays.has(id)) {
            continue;
          }
          exitDays.set(id, date);
          for (const to of links.get(id)) {
            if (groups.get(to) === group) {
              byDay.get(Math.max(date, days.get(to) ?? -Infinity)).push(to);
            }
          }
        }
      }
    }
    // Chapters in a loop compare by number. Carry the latest date
    // through flashbacks, but keep each dated chapter's own day.
    group.sort((a, b) => numbers.get(a) - numbers.get(b));
    if (first === Infinity) {
      first = -Infinity;
    }
    for (const id of group) {
      earliest.set(id, days.get(id) ?? first);
      first = Math.max(first, earliest.get(id));
      storyDays.set(id, days.get(id) ?? day);
      day = Math.max(day, storyDays.get(id));
    }
    // Scene changes can be revisited after any chapter in the loop.
    // Every exit also inherits the latest day of the whole loop.
    for (const id of group) {
      changeDays.set(id, days.get(id) ?? day);
      for (const to of links.get(id)) {
        if (groups.get(to) === group) {
          continue;
        }
        earliest.set(to, Math.min(earliest.get(to) ?? Infinity, exitDays?.get(id) ?? first));
        latest.set(to, Math.max(latest.get(to) ?? -Infinity, day));
      }
    }
  }
  return { storyDays, earliest, changeDays, groups, parents };
}

// The story-time order over chapter numbers and days, as { numbers, days,
// after, compare, order }. `compare` is the total order storyOrder builds,
// `after(later, earlier)` is true when chapter `later` comes strictly after
// chapter `earlier` in it, and `order` lists the chapters in it.
export function chronologyFrom(numbers, days) {
  const reading = [...numbers.keys()].sort((left, right) => numbers.get(left) - numbers.get(right) || (left < right ? -1 : left > right ? 1 : 0));
  const { compare, order } = storyOrder(reading, numbers, days);
  const after = (later, earlier) => compare(later, earlier) > 0;
  return {
    numbers,
    days,
    branching: false,
    after,
    compare,
    order,
    // `earlier` happens at or before `later` in story time.
    atOrBefore: (earlier, later) => !after(earlier, later),
    // `earlier` is read at or before `later`: by chapter number.
    readBy: (earlier, later) => numbers.has(earlier) && numbers.has(later) && numbers.get(earlier) <= numbers.get(later)
  };
}

// The number in a planned chapter id (`chapter-NN`, for a chapter not
// written yet), or NaN for any other id, or one too long to be a number.
export function plannedChapterNumber(id) {
  const match = /^chapter-(\d+)$/.exec(id);
  const number = match ? Number(match[1]) : Number.NaN;
  return Number.isFinite(number) && number > 0 ? number : Number.NaN;
}

// A chapter's place in the story: a written chapter's number, or for a
// chapter not written yet, the number in its planned `chapter-NN` id. NaN
// for anything else.
export function chapterPosition(chronology, id) {
  return chronology.numbers.has(id) ? chronology.numbers.get(id) : plannedChapterNumber(id);
}

// True when chapter `later` comes strictly after `earlier` in story time.
// Two written chapters use the chronology. A planned chapter takes the place
// an undated chapter with its number would have (see storyOrder), so a
// change planned for chapter 20 stays out of chapter 5 before chapter 20
// exists; in a branching book, where no choice reaches it yet, it compares
// by number. An id that is neither comes after nothing.
export function happensAfter(chronology, later, earlier) {
  if (chronology.numbers.has(later) && chronology.numbers.has(earlier)) {
    return chronology.after(later, earlier);
  }
  const laterPosition = chapterPosition(chronology, later);
  const earlierPosition = chapterPosition(chronology, earlier);
  if (chronology.branching || Number.isNaN(laterPosition) || Number.isNaN(earlierPosition)) {
    return laterPosition > earlierPosition;
  }
  return chronology.compare(later, earlier) > 0;
}

// The total story order over the written chapters in `reading`, listed in
// reading order, and planned `chapter-NN` ids, as `compare` (-1, 0, or 1)
// and `order`, the written chapters in it. Each chapter's story date is its
// own date, else the latest date among the chapters read before it (before
// every date when there is none), and chapters compare by story date, then
// by their place in `reading`. So an undated chapter happens after every
// chapter read before it, and a flashback dated before an earlier chapter
// comes before the undated chapters read since then too. Two chapters
// compare as the plain rule says (by date when both are dated, else by
// number), except where that rule goes in a circle: with chapter 2 dated a
// day after chapter 5 and chapters 3 and 4 undated, 3 comes after 2 and 5
// after 4 by number, but 2 after 5 by date. Array.prototype.sort orders such
// a circle differently in Bun and Node; here 5 comes before 2, 3, and 4.
// A planned chapter is placed as an undated one read just after the
// last-read written chapter numbered below it; planned chapters sharing a
// place go by number. Callers leave out ids that are neither.
function storyOrder(reading, numbers, days) {
  const keys = new Map();
  // latest[i]: the latest date among the first i + 1 chapters read.
  const latest = [];
  let reached = -Infinity;
  reading.forEach((id, index) => {
    const day = days.get(id) ?? reached;
    keys.set(id, [day, index, 0, id]);
    reached = Math.max(reached, day);
    latest.push(reached);
  });
  // The written chapters by number, each with the last place in `reading`
  // among them and those numbered below, for placing planned chapters.
  const byNumber = [...reading].sort((left, right) => numbers.get(left) - numbers.get(right));
  const lastRead = [];
  for (const id of byNumber) {
    lastRead.push(Math.max(lastRead.at(-1) ?? -1, keys.get(id)[1]));
  }
  const plannedKey = (id) => {
    const number = plannedChapterNumber(id);
    let below = 0;
    let above = byNumber.length;
    while (below < above) {
      const middle = (below + above) >> 1;
      if (numbers.get(byNumber[middle]) < number) {
        below = middle + 1;
      } else {
        above = middle;
      }
    }
    const place = below === 0 ? -1 : lastRead[below - 1];
    return [place === -1 ? -Infinity : latest[place], place + 0.5, number, id];
  };
  const key = (id) => {
    if (!keys.has(id)) {
      keys.set(id, plannedKey(id));
    }
    return keys.get(id);
  };
  const compare = (left, right) => {
    const leftKey = key(left);
    const rightKey = key(right);
    const at = leftKey.findIndex((value, index) => value !== rightKey[index]);
    return at === -1 ? 0 : leftKey[at] < rightKey[at] ? -1 : 1;
  };
  return { compare, order: [...reading].sort(compare) };
}

// The chronology a whole-book read walks (the series and diagram
// lifelines, and the second-death checks that read them): every chapter in
// one order, `order`, with `after` comparing places in it. A linear book's
// chronology already is one. A branching book is read in its `compare`
// order, by story date and then reading rank, rather than path by path.
const ORDERED = new WeakMap();

export function orderedChronology(chronology) {
  if (!chronology.branching) {
    return chronology;
  }
  if (!ORDERED.has(chronology)) {
    const { numbers, days, outline, compare, order } = chronology;
    const after = (later, earlier) => compare(later, earlier) > 0;
    ORDERED.set(chronology, { numbers, days, outline, branching: false, compare, order, after, atOrBefore: (earlier, later) => !after(earlier, later) });
  }
  return ORDERED.get(chronology);
}

// How a knowledge-state fact stands at `atChapterId`.
//
// Story time decides whether the character knows it, the same clock as
// deaths. Reading order decides whether the reader has been shown it.
// Returns "reader" when the reader has reached the learning chapter (or
// the fact is pre-existing), "character" when only the character knows it
// (learned in a flashback the reader has not reached), and null when the
// character does not know it yet or `learnedIn` names no chapter.
export function knowledgeAudience(chronology, learnedIn, atChapterId) {
  if (learnedIn === "") {
    return "reader";
  }
  if (!chronology.numbers.has(learnedIn) || !chronology.atOrBefore(learnedIn, atChapterId)) {
    return null;
  }
  return chronology.readBy(learnedIn, atChapterId) ? "reader" : "character";
}

// The parenthetical `story knowledge` and `story context` both print.
// Pass `atChapterId` when the line is for the chapter being drafted, so a
// fact learned there says "this chapter", and `scene` (the number of the
// earlier scene whose state-changes record it) for a scene target.
export function formatKnowledgeMark(learnedIn, audience, { atChapterId = "", scene = "" } = {}) {
  if (audience === "character") {
    return `character-knowledge, learned in ${learnedIn}; not yet shown to the reader, do not reveal`;
  }
  if (learnedIn === "") {
    return "reader-knowledge, pre-existing";
  }
  if (atChapterId !== "" && learnedIn === atChapterId) {
    return scene === "" ? "reader-knowledge, learned in this chapter" : `reader-knowledge, learned in this chapter, scene ${scene}`;
  }
  return `reader-knowledge, learned in ${learnedIn}`;
}

// The chronology after chapter `oldId` is renumbered to `newId`: the chapter
// keeps its date and takes the new number.
export function renumberedChronology(chronology, oldId, newId, number) {
  const numbers = new Map(chronology.numbers);
  const days = new Map(chronology.days);
  numbers.delete(oldId);
  numbers.set(newId, number);
  if (days.has(oldId)) {
    days.set(newId, days.get(oldId));
    days.delete(oldId);
  }
  return chronologyFrom(numbers, days);
}

// A character's dead window: after `died-in` and, with `revived-in`, before
// the revival chapter. Returns null for a character with no usable death.
// A death whose chapter is still `outline` is planned, not in force, so the
// window stays closed until that chapter is drafted. Pass `{ planned: true }`
// to count that scheduled death anyway (the end-of-book lifeline series and
// diagram read).
export function deathWindow(character, chronology, options = {}) {
  const died = character.diedIn;
  if (!died || !chronology.numbers.has(died)) {
    return null;
  }
  if (options.planned !== true && chronology.outline.has(died)) {
    return null;
  }
  const revived = character.revivedIn && chronology.numbers.has(character.revivedIn) ? character.revivedIn : "";
  return {
    died,
    revived,
    // Whether the character is dead during chapter `chapterId`.
    deadIn(chapterId) {
      if (!chronology.numbers.has(chapterId) || !chronology.after(chapterId, died)) {
        return false;
      }
      if (!chronology.branching || revived === "" || ![chapterId, died, revived].every(chronology.placed)) {
        return revived === "" || chronology.after(revived, chapterId);
      }
      return chapterId !== revived && (!chronology.after(chapterId, revived) || chronology.deadOnPath(chapterId, died, new Set([revived])));
    }
  };
}
