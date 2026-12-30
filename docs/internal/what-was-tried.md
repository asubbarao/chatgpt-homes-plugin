# What was tried, and what became of it

Written by `sh loop/run.sh close` from [the ledger](../../loop/ledger.jsonl): do not edit it here. [How the loop works](../../loop/README.md).

| Lens | Ideas | Open | Won | Lost |
|---|---|---|---|---|
| before | 7 | 0 | 3 | 4 |

"before" is what was tried before the loop kept count. 0 more ideas fell to a check of their evidence or their number and are only in the ledger.

| Round | State | Idea | What came of it |
|---|---|---|---|
| 2026-12-24 | won | Keep every known fault as a test that fails today, and take the oldest first. | All were mended but two: the sitemap extension, and widget.ts, which is over 1,000 lines. Both need more than a two-hourly run. |
| 2026-12-24 | won | Go through every merge every two hours with fresh eyes. | It runs by itself. But it only looks at what has just changed: from 25 to 30 December it found one fault, and with nothing merged it has nothing to do. |
| 2026-12-22 | lost | Check everything on GitHub at every push. | It used the month's free minutes in two days. No workflow starts at a push now, and a test keeps it so. |
| 2026-12-22 | lost | Let jobs on GitHub look for faults on a schedule and open an issue for each. | Two issues in two days, one of them a false alarm. |
| 2026-12-22 | won | Have the work read by somebody who has not seen it. | More than 50 faults; nothing else found a comparable number. |
| 2026-12-22 | lost | Ask that every pull request is reviewed before it is merged. | Half of all pull requests were merged within four minutes. What only asks somebody to remember is not done. |
| 2026-12-22 | lost | Print the review's leads for whoever runs the command. | Two leads stood on main for a day. Since then 17 rules stop a merge. |
