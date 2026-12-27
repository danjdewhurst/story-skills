import { stillOnPath } from "./branch-state.js";
import { deathWindow, orderedChronology } from "./chronology.js";
import { idText } from "./continuity.js";
import { entityStateAt, happensAfter, progressionEntry } from "./progressions.js";

// When a character is dead or alive, from `died-in`, `revived-in`, `status`,
// and `status` progressions, resolved in story time (see chronology.js).
// `story continuity` reads the per-chapter functions below; `story series`
// and `story diagram` read `characterLifeline`, which is built from them, so
// the three commands agree on every death and revival.

// A character's usable status progressions (see progressions.js), with their
// place in the list. Worked out once per character. Statuses are read as
// text, and one that is not a single value (which validate reports) as "",
// so a malformed file cannot stop the checks.
const STATUS_PROGRESSIONS = new WeakMap();

export function statusProgressions(character) {
  if (!STATUS_PROGRESSIONS.has(character)) {
    const list = Array.isArray(character.frontmatter.progressions) ? character.frontmatter.progressions : [];
    STATUS_PROGRESSIONS.set(character, list
      .map((item, index) => ({ index, entry: progressionEntry(item) }))
      .filter(({ entry }) => entry !== null && entry.field === "status")
      .map(({ index, entry }) => ({ index, from: entry.from, value: idText(entry.value) })));
  }
  return STATUS_PROGRESSIONS.get(character);
}

// A character's status during chapter `chapterId`, with the status
// progressions that take effect by then applied in story order: `status`,
// `from`, the chapter of the last progression that set it ("" while the
// frontmatter status holds), and `deadFrom`, where the current run of
// deceased began ("" when it holds from the frontmatter, so a progression
// that repeats deceased does not move the death). A record in a chapter that
// is not written keeps the frontmatter status, as the died-in window does.
export function progressionStatusAt(character, chapterId, chronology) {
  let status = idText(character.status);
  let from = "";
  let deadFrom = "";
  if (chronology.numbers.has(chapterId) && statusProgressions(character).length > 0) {
    for (const change of entityStateAt(character.frontmatter, chapterId, chronology).changes) {
      if (change.field !== "status") {
        continue;
      }
      const value = idText(change.value);
      if (value === "deceased" && status !== "deceased") {
        deadFrom = change.from;
      }
      status = value;
      from = change.from;
    }
  }
  return { status, from, deadFrom };
}

// Whether the character is dead during chapter `chapterId` by their status
// rather than by died-in: { from: "" } dead since before the story (no
// died-in), { from } dead by a status progression that took effect in an
// earlier chapter, or null. With died-in, only a progression death after
// revived-in counts; the died-in window covers the first.
export function progressionDeathAt(character, chapterId, chronology) {
  const from = progressionDeathFrom(character, chapterId, chronology);
  if (from === null || (from !== "" && !happensAfter(chronology, chapterId, from))) {
    return null;
  }
  return { from };
}

// At a join, one surviving death is enough. Check earlier deaths first
// so repeating deceased does not postpone the start of a death. A later
// non-deceased status only ends it on the paths through that change.
function branchDeathFrom(character, chapterId, chronology) {
  const statuses = new Map();
  for (const { field, from, value } of entityStateAt(character.frontmatter, chapterId, chronology).changes) {
    if (field === "status" && (!character.diedIn || happensAfter(chronology, from, character.revivedIn))) {
      statuses.set(from, idText(value));
    }
  }
  const deaths = !character.diedIn && character.status === "deceased" ? [""] : [];
  const recoveries = [];
  for (const [from, status] of statuses) {
    if (status === "deceased") deaths.push(from);
    else recoveries.push(from);
  }
  return deaths.find((from) => stillOnPath(chronology, from, chapterId, recoveries)) ?? null;
}

// Where the character's current death by status began at chapter
// `chapterId`, including in that chapter itself: "" for dead since before
// the story, a chapter id for a progression death, or null when they are not
// dead by status (see progressionDeathAt). With died-in, the died-in window
// covers the first death, and revived-in ends it with the character alive:
// only the status progressions after revived-in count, read from there, so
// one to deceased is a second death whatever the frontmatter status says. A
// revived-in that does not come after died-in (revival-before-death) ends
// no death, so nothing after it is a second one.
export function progressionDeathFrom(character, chapterId, chronology) {
  const revived = character.revivedIn;
  if (character.diedIn && (revived === "" || !chronology.numbers.has(chapterId) || statusProgressions(character).length === 0 || !happensAfter(chronology, revived, character.diedIn))) {
    return null;
  }
  if (chronology.branching && chronology.placed(chapterId) && statusProgressions(character).length > 0) {
    return branchDeathFrom(character, chapterId, chronology);
  }
  if (!character.diedIn) {
    const { status, deadFrom } = progressionStatusAt(character, chapterId, chronology);
    return status === "deceased" ? deadFrom : null;
  }
  let status = "alive";
  let deadFrom = "";
  for (const change of entityStateAt(character.frontmatter, chapterId, chronology).changes) {
    if (change.field !== "status" || !happensAfter(chronology, change.from, revived)) {
      continue;
    }
    const value = idText(change.value);
    if (value === "deceased" && status !== "deceased") {
      deadFrom = change.from;
    }
    status = value;
  }
  return status === "deceased" ? deadFrom : null;
}

// A character's deaths and revivals across the whole book, as
// { deadAtStart, deadAtEnd, events }. `events` lists each change in story
// order as { type: "death" | "revival", chapter, source }, where `source` is
// "died-in", "revived-in", or "progression". A character is dead by the end
// of a chapter from their died-in chapter until revived-in, and from the
// chapter a status progression makes them deceased until one changes it
// back; `status: deceased` with no died-in is dead before the story, as it
// is with died-in when a status progression brings them back first. After
// revived-in, a status progression to deceased is a second death. A
// branching book is read in its reading order (see orderedChronology). These
// match the cast checks, so the death chapter itself ends dead and the
// revival chapter ends alive, except that planned `outline` chapters count
// here. Series and diagram read the end of the book with that death still
// in the plan. Continuity's cast check does not: an outline `died-in` is
// not in force until that chapter is drafted.
//
// With no chapters, or a died-in the book has no chapter for, there is no
// timeline to place a death on, so the frontmatter status alone decides:
// deceased is dead throughout, with no events.
export function characterLifeline(character, bookChronology) {
  // The lifeline reads the whole book in one order, and compares chapters
  // by their place in it (see orderedChronology).
  const chronology = orderedChronology(bookChronology);
  const status = idText(character.status);
  const chapters = chronology.order;
  if (chapters.length === 0 || (character.diedIn && !chronology.numbers.has(character.diedIn))) {
    const dead = status === "deceased";
    return { deadAtStart: dead, deadAtEnd: dead, events: [] };
  }
  // With died-in, `status: deceased` normally records that written death.
  // A status progression away from deceased before died-in says instead that
  // the character opens the book dead and comes back before dying again, as
  // a sequel records a character killed in an earlier book.
  const leadIn = status === "deceased" && Boolean(character.diedIn)
    && statusProgressions(character).some(({ from, value }) => value !== "deceased" && happensAfter(chronology, character.diedIn, from));
  const deadAtStart = status === "deceased" && (!character.diedIn || leadIn);
  if (!character.diedIn && statusProgressions(character).length === 0) {
    return { deadAtStart, deadAtEnd: deadAtStart, events: [] };
  }
  const window = deathWindow(character, chronology, { planned: true });
  const events = [];
  let dead = deadAtStart;
  for (const chapter of chapters) {
    const byDiedIn = window !== null && (chapter === window.died || window.deadIn(chapter));
    // Before died-in, a lead-in death holds until a status progression
    // changes it.
    const beforeDeath = leadIn && happensAfter(chronology, window.died, chapter) && progressionStatusAt(character, chapter, chronology).status === "deceased";
    const now = byDiedIn || beforeDeath || progressionDeathFrom(character, chapter, chronology) !== null;
    // A revival needs a cause: revived-in, or a status progression that set
    // the status the character now has, other than deceased. A revived-in
    // that does not come after died-in (revival-before-death) ends no death,
    // so neither the frontmatter status nor a progression to deceased after
    // died-in is a return to life.
    if (!now && dead && chapter !== window?.revived) {
      const current = progressionStatusAt(character, chapter, chronology);
      if (current.from === "" || current.status === "deceased") {
        continue;
      }
    }
    if (now !== dead) {
      events.push(now
        ? { type: "death", chapter, source: chapter === window?.died ? "died-in" : "progression" }
        : { type: "revival", chapter, source: chapter === window?.revived ? "revived-in" : "progression" });
      dead = now;
    }
  }
  return { deadAtStart, deadAtEnd: dead, events };
}

// Whether a death from chapter `chapterId` (written, or a planned
// `chapter-NN`) would follow a revival that ended an earlier death in the
// book: a second death, which died-in cannot record, since it holds the
// first.
export function diesAgainIn(lifeline, chapterId, bookChronology) {
  const chronology = orderedChronology(bookChronology);
  const first = lifeline.events.findIndex((event) => event.type === "death");
  return first !== -1 && lifeline.events.some((event, index) => index > first && event.type === "revival" && happensAfter(chronology, chapterId, event.chapter));
}

// Whether a lifeline has the character come back to life in or before
// chapter `chapterId`: a revival event in that chapter or an earlier one. A
// chapter the book does not have gets no revival.
export function revivedBy(lifeline, chapterId, bookChronology) {
  const chronology = orderedChronology(bookChronology);
  return chronology.numbers.has(chapterId) && lifeline.events.some((event) => event.type === "revival" && !happensAfter(chronology, event.chapter, chapterId));
}
