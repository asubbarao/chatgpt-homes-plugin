---
name: review-security
description: Use when reviewing homes plugin code that takes tool input, reads listing pages, builds SQL, URLs or shell commands, draws text in the view, handles secrets, or changes CI, deploy or the public server.
---

# Review: is it safe?

Run `cd plugin && npm run review -- security`, then read for these. Report as in `review-branch`.

Three sources are not trusted: tool input (the model, and anyone who finds the public address), pages from listing sites, and pull requests from outside. Follow each to where it lands.

- **SQL.** Values are bound with `?`. Text put into a statement is a number our schema checked, a name from our own list, or passed through `literal()`.
- **Shell.** DuckDB runs `curl` through shellfs. Anything in that line is quoted or from a fixed alphabet.
- **Addresses.** Tool input may choose a path at a known site, never the host.
- **The view.** Site text goes in as text nodes. Links are `https://` and leave through `openLink`.
- **What gets out.** Contacts never land (`without_contacts`). Errors shown to ChatGPT carry no SQL, file path or stack. Logs carry no personal data.
- **CI and deploy.** Which events can reach a secret? Does a workflow put pull request text into a command?

Report a hole only with the path an attacker takes, end to end. Leave out missing hardening with no such path.
