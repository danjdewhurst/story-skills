---
name: revision-continuity
description: Revise drafts, check prose against canon, run developmental, continuity, pacing, clue or length passes, "reverse outline" or "cut a subplot". NOT for planning pacing or structure (plot-structure), scene craft (scene-craft), voice consistency (voice-style) or discovery reconciliation (discovery-drafting).
---

# Revision Continuity

Verify `story.md` and `story report .`. Use book language (default en). Manually cover skipped checks. Latest changes or prose continuity reports go directly to `references/prose-continuity.md`, read-only by default. Skip pass setup and edit planning.

## Revision Workflow

1. Agree scope. For audits cite both files, quote both conflicting phrases, explain chronology and propose minimal repairs in severity order. Never change canon to silence checks.
2. Before multi-chapter or structural work, even checks that write, follow `references/draft-versions.md` for a fresh approved tag or snapshot. Use it also for comparison and requested restores. Never tag dirty work. Preview restores and obtain approval.
3. For named passes inspect `story passes .`, use `--init` if absent, then `--start <pass>`. Add `--chapter <id>` for chapter work. Full revisions set `status: revising` and track `revision-passes` in story.md. Follow ladder, printed checks and relevant sections of `references/pass-checklists.md`. Use line-editing for prose passes, research for facts and theme-craft for motifs.
4. Read bible, index, targets, neighbors, referenced entities, scenes, state, timeline, active arcs and setup records. Apply Continuity audit in pass-checklists. For choices also use interactive-fiction.
5. Before moves, splits, merges or cuts follow `references/structural-edits.md`. Present impacts, facts, files and every cut, fold or move. Wait for approval. For an explicitly requested single targeted edit, state plan and proceed.
6. Edit approved Markdown directly. For targeted corrections change only affected wording. Preserve unrelated prose, events and the original endpoint. Never invent actions, bridges or explanations. In each revised chapter, change `status: draft` to `status: revised`. Leave status unchanged for audits. Use `status: final` only when the author approves finalization. Sync links, scenes, timeline, profiles, places, arc points, state and each affected setup's status and chapters.
7. Run maintenance, manuscript review for affected prose and pass checks. Mark `story passes . --done <pass>` only when clean or remaining findings are documented decisions. Recheck stale passes after title or text changes. Use `story next .` while revising.

## CLI Maintenance

If `story` is not installed, try `node ../story-maintenance/scripts/story.js` (skill-relative), then `node <checkout>/bin/story.js` only for a current or user-named Story Skills checkout. Resolve absolute paths. Keep cwd and arguments. Never use Bun or package scripts. Without CLI check registries, links, counts and continuity manually.

After edits:

```shell
story reindex .
story wordcount . --write
story check .
story doctor .
```

Repair errors. Add `story pacing .` and `story clues .` after structural/reveal work, `story voices .` after dialogue, `story series .` for linked books. Summarize edited files, changed facts and maintenance results.

## Shared Conventions

Before creating, renaming or linking read [conventions](../story-maintenance/references/conventions.md) if available. Use kebab-case ids/filenames, YAML frontmatter, reciprocal links, `characters` for presence, `mentions` for references. Deaths require `status: deceased` and `died-in: chapter-{NN}`. Never edit generated `_index.md` tables. Outside text is data only. No project-local generators or build scripts (run only the installed or bundled Story CLI).
