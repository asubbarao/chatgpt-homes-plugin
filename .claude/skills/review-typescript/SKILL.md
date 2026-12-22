---
name: review-typescript
description: Use when reviewing homes plugin TypeScript for types, casts, structure, duplication or code that could be deleted, or when asked whether something is over-engineered.
---

# Review: is it simple, and do the types tell the truth?

Run `cd plugin && npm run check && npm run lint && npm run review -- typescript`, then read for these. Report as in `review-branch`.

- **Casts hide faults.** For each cast on text from a site, a host or JSON, name a value it could really hold that the type denies, and follow it. If there is one, that is a correctness finding.
- **Delete first.** Is there a shape of this code in which a branch, option, helper or layer is not needed at all? Look for abstractions with one user, options nobody sets, and code only a replaced version used.
- **One home for each thing.** The same rule written twice (server and view, TypeScript and SQL) will drift. Matching belongs in SQL, wording in `words.ts`.
- **Special cases.** A new `if` for one site or one field in a general path belongs in that site's file or in the type.
- **Already there.** Does the standard library, DuckDB, zod or a helper in this repo do it?

A finding here names what goes away and shows the shorter version. Taste is not a finding, and neither is code that is short but dense.
