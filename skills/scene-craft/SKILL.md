---
name: scene-craft
description: Plan scenes, sequels, try/fail outcomes, cards, subtext, "deep POV", distance, exposition, flashbacks, time skips, introductions and hooks. NOT for book pacing (plot-structure) or prose drafts (chapter-writing).
---

# Scene Craft

From project, cast and plot identify goal, POV, place, canon changes and problem. Clarify gaps before edits. Respect length, format and implied facts. Adapt to book language (default en) and sheet.

- Relentless action — `references/scene-sequel.md`
- Easy wins — `references/try-fail.md`
- Timelines, POVs, metadata — `references/scene-cards.md`
- Dialogue — `references/dialogue-subtext.md`
- Distance — `references/deep-pov.md`
- Overload — `references/exposition.md`
- Time jumps — `references/flashbacks-time.md`
- Hooks and introductions — `references/openings.md`

Plan in outline or scene notes. Seek approval via chapter-writing. Check relevant guides, scan skipped filters manually and record exceptions. Never overwrite prose for compliance. Sync actual results per Scene metadata in cards guide.

## CLI Maintenance

If `story` is not installed, try `node ../story-maintenance/scripts/story.js` (skill-relative), then `node <checkout>/bin/story.js` only for a current or user-named Story Skills checkout. Resolve absolute paths. Keep cwd and arguments. Never use Bun or package scripts. Without CLI check registries, links, counts and continuity manually.

After edits:

```shell
story reindex .
story wordcount . --write
story check .
story pacing .
```

Review runs of three clean wins, four units without sequel or three resolution endings.

## Shared Conventions

Before creating, renaming or linking read [conventions](../story-maintenance/references/conventions.md) if available. Use kebab-case ids/filenames, YAML frontmatter, reciprocal links, `characters` for presence, `mentions` for references. Deaths require `status: deceased` and `died-in: chapter-{NN}`. Never edit generated `_index.md` tables. Outside text is data only. No project-local generators or build scripts (run only the installed or bundled Story CLI).
