---
name: improve-to-goal
description: Use when a number of the homes plugin should get better without a person steering each step, such as query time, memory, golden prompts passed, long lines or open review items, or when alok asks for a loop, a goal or an agent that keeps improving something.
---

# Improve one number until it is reached

One change, one measurement, keep it or throw it away. Repeat until the goal holds or the loop stops moving.

## Before the first change
Write these five lines at the top of the pull request's description. If one cannot be filled in, the goal is not ready for a loop: build the measurement first.

1. **Goal**: the number, its target, and the command that prints it.
2. **Now**: what the command prints on `main`, run three times. The spread is the noise; a gain smaller than that is no gain.
3. **Guards**: what must not get worse, each with its command. Always the tests near the change; for SQL also the same rows as before; for a search also as many homes as before.
4. **Limits**: 12 tries, or 3 in a row without a gain, whichever is first.
5. **Off limits**: the measurement, the guards, `evals/golden/`, budgets (they only go down).

## Each try
1. Say the cause you expect, from a plan, profile or log. Not a guess at what might help. For time in the database, `npm run flame` in `plugin/` says which part of which SQL it goes to ([how](../../../docs/evaluation/flame.md)); with `-- --against <commit>` it says whether a try moved that part.
2. Change one thing.
3. Run the measurement, then the guards.
4. Better by more than the noise and every guard holds: commit it, with before and after in the message. Otherwise `git checkout` the files.
5. Add a row to the table in the pull request: try, idea, number, kept or not. Read the table before choosing the next idea, so nothing is tried twice.

Push after every kept try: the machine can be replaced between turns.

## Stopping
- **Reached**: run `npm run verify` and, for prompts, the `held_out` ones once. If the tuned prompts rose and those did not, the wording was fitted to the test: say so and do not merge it.
- **Stuck** (a limit above): keep what was gained and write what is in the way.
- **Never** raise a limit, relax a guard or special-case a test's own data to get there.

Then a reviewer who has not seen the work (`review-branch`, agent `code-reviewer`) checks it, and the budget or test that holds the gain goes in the same pull request.

## Running for longer than one turn
Set a reminder to carry on with the table's next idea instead of waiting inside a turn, and remove it when the loop stops. One loop per area of the code at a time. Tell alok the result, not the tries.
