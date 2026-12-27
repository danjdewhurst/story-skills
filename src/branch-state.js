import { happensAfter } from "./progressions.js";

// The caller has checked that the loss or death applies by this chapter.
// Block all recoveries together: different branches can each have their
// own recovery. An empty start means the state predates the first choice.
export function stillOnPath(chronology, since, chapter, recoveries) {
  const blocked = new Set();
  for (const id of recoveries) {
    if (since && !happensAfter(chronology, id, since)) continue;
    if (id === chapter) return false;
    if (!happensAfter(chronology, chapter, id)) continue;
    // Planned and unreachable chapters have only a story-time position.
    if (!chronology.placed(id)) return false;
    blocked.add(id);
  }
  if (!blocked.size) return true;
  if ((since && !chronology.placed(since)) || !chronology.placed(chapter)) return false;
  return chronology.deadOnPath(chapter, since, blocked);
}
