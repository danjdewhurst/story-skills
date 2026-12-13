# Repair and restructure branches

Reconnect unreachable chapters with an approved incoming choice or follow this approved removal process:

1. Take a snapshot (see `../../revision-continuity/references/draft-versions.md`).
2. `remove chapter` refuses while scene files point at the chapter, so
   dry-run each of its scenes: `story remove scene <scene-id> --path .
   --dry-run`.
3. Dry-run the chapter: `story remove chapter <id> --path . --dry-run`.
   While the chapter still has scenes, this prints only that refusal.
   It also refuses while a `died-in`, `since`, or `learned-in` field,
   or a progression's `from`, names the chapter, so search the project
   for the chapter id and list those references too: each needs another
   chapter before the removal can run.
4. Show the user every file the dry runs would update and delete, and
   every reference that blocks the removal. Only with their explicit
   approval, repoint the blocking references, remove the scenes, then
   remove the chapter. It drops the choices that led to the chapter and
   warns which chapters became endings.
5. If the chapter removal is still refused after the scenes are gone,
   stop and ask the user: go on with the next fix, or restore the
   snapshot (`story snapshot --restore <name> --path . --dry-run`
   first, as the `revision-continuity` skill describes).

Move, split and merge rewrite choice targets. Split/merge require choice-free chapters and no incoming choice to a merge's second chapter. Otherwise restructure by hand. Check split's Continue wording and prose chapter numbers manually.

After project edits run `story reindex .`, `story wordcount . --write` and `story check .`.
