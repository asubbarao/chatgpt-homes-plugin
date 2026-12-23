---
name: review-correctness
description: Use when reviewing homes plugin code for wrong results, crashes, broken callers, hidden errors, races between fetches, or tests that no longer catch anything.
---

# Review: is it right?

Run `cd plugin && npm run review -- correctness`, then read for these. Report as in `review-branch`.

- **Edges.** At every limit and match try the value just below, just above, empty, and one value inside another. A loose match that marks a requirement `met` is a wrong answer, worse than `not_known`.
- **Same input, every door.** When one tool checks its input in the handler (a city, or a ZIP code), do the others that take the same fields check it too? The view calls tools as well.
- **Values travel.** A value read from a site goes into the database, out to the view, and back in as a tool's input. Does every step accept every value the step before can give?
- **Callers.** For each changed function, return shape, macro or enum: open every place that uses it.
- **Never answered.** Every path of a fetch task must end it, or searches that wait on it hang. Follow the error paths of `runner.ts`.
- **State that outlives.** What happens after a restart with the database kept, and when two lists in the view share one store and one of them changes it?
- **Honest answers.** `met`, `missed`, `not_known`, `partial` and the counts are promises to the person. Look for input that makes one untrue.
- **Tests.** For risky new logic, name the test that fails when it breaks. For a changed test, ask whether it still can fail.
