---
name: review-architecture
description: Use when reviewing how the homes plugin is put together: which process does what, which libraries and DuckDB extensions it is built on, a design document, or any change that adds, moves or drops one of them.
---

# Review: is it built the way it was decided?

Run `cd plugin && npm run review -- architecture`, then read `docs/internal/stack.md`, `docs/internal/requirements.md` and the project's instructions. Report as in `review-branch`.

- **The chosen stack.** alok decides what this is built with. For each piece in `docs/internal/stack.md`, name the place where the running product uses it, for the job it was chosen for. Loaded but never called, or used only by a script beside the product, is not used. Do this on every architecture review, whatever the diff touches.
- **Dropped or worked around.** A chosen piece that is missing, replaced by something homemade or left out of a design document is **Must fix**, unless a message from alok says otherwise. Quote that message. "It only adds a hop", "nothing calls it" and "one download less" are a session's reasons, not alok's.
- **No direct DuckDB call.** Application code never opens a DuckDB database, imports a DuckDB library or builds SQL to run: it calls a route of Quack API (`docs/architecture-quack.md`). A new question to the data is a `CREATE ROUTE` with typed inputs in `db/routes`. Any direct call outside the Quack API processes is **Must fix**; `direct_duckdb` lists them. Also flag what a direct call brings with it: a lock, a queue of promises, a child process or a thread-pool setting that guards the database from Node.
- **Before a leftover is deleted.** A finding such as "the server loads this and calls nothing in it" has two answers: take it out, or put it to its job. For a chosen piece it is the second.
- **Claims about a piece.** What a document says a library cannot do, or costs, is checked against that library's README or by running it.
- **The picture is true.** The processes, calls and stores in `docs/design.md` are those in the code.
- **New pieces.** A library, service or process that alok did not choose is named in the report, with what it replaces.

When alok decides something new about the stack, change `docs/internal/stack.md` and `STACK` in `plugin/review/checks/architecture.ts` in the same commit.
