# Remote MCP server review requirements

- URL: https://developers.openai.com/plugins/deploy/app-review
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-20). Model-made extraction.

## Intro and scope
- Covers remote MCP submissions; full plugin (skills, MCP server, optional UI) goes through the plugin submission portal (https://platform.openai.com/plugins).
- Submit only if the plugin should be public in selected countries; for private/workspace use, use a custom MCP server connection (https://developers.openai.com/api/docs/guides/custom-mcp-server).

## Before you submit
- Organization verification (individual or business) in the Platform Dashboard, matching the publishing name; unverified names rejected.
- Permissions: `api.apps.write` (create/submit drafts), `api.apps.read` (view).
- Server: publicly accessible domain, not local/testing endpoint. If it returns UI, define a CSP that allows the exact domains the component fetches from.

## Submit for review
- Server URL + auth settings in MCP manifest before uploading ZIP. Check settings → enter OAuth client secret if required → **Scan Tools** → complete form → **Submit for review**.
- Form: plugin name, logo, description, company & privacy policy URLs, MCP and tool info, test prompts and responses, localization.
- Scan imports tool names, schemas, security schemes, `_meta`, annotations, UI/CSP metadata, server `instructions`.
- Justifications explain why annotations match behaviour; they do not override them (e.g. set `readOnlyHint: true`, deploy, rescan, verify, submit).
- One version per MCP integration can be published and one in review; to change, cancel review and resubmit.
- EU data residency projects cannot submit MCP plugins.

## Review and approval
- Automated, manual or both; status by email + dashboard. Appeal by replying with rationale; include plugin ID for support. No expedited reviews; no guaranteed timelines.

### Common rejection reasons
- Connectivity/credentials: working demo account with no extra setup; no MFA (incl. SMS/email codes); works outside internal networks; not expired.
- Test cases: rerun every case; outputs match expected; no UI errors; no irrelevant info or personal identifiers; must pass on ChatGPT **and Codex**; expected results clear and unambiguous.
- Privacy: audit every returned field incl. nested and debug payloads; remove unnecessary PII, telemetry, internal IDs, timestamps, auth secrets; privacy policy discloses what remains; request user identifiers only when intent needs them.
- Annotations: `readOnlyHint: true` only for pure reads (false for create/update/delete/action incl. messages, jobs, workflows, logs); `destructiveHint: true` for irreversible outcomes incl. via defaults/side effects (justify + safeguards); `openWorldHint: true` for public internet/open-ended entities, `false` for bounded private account/workspace.

## Publication and distribution
- Must be published to appear in the universal directory; found by direct link or name search. Enhanced distribution chosen by OpenAI, cannot be requested. Contact press@openai.com before press releases.

## Ongoing maintenance
- Scan snapshot treated as a versioned API contract. Continuous review: deleted tools removed next scan; new tools after checks; changed tools keep old definition until update passes; each tool independent.
- Security schemes / `_meta` / UI/CSP: deploy, live after checks. `instructions`: reviewed with affected tools. Backward-compatible UI content at the same URI: ChatGPT may cache up to an hour. Server-only fixes: no resubmission.
- Origin change (scheme, hostname, port) requires a new plugin; path changes use a new version.
- Roll back breaking server changes rather than waiting for review. Plugins may be removed if inactive, unstable or non-compliant.

## Rules
- MUST be verified; MUST host on a public domain; MUST define CSP for exact fetched domains if UI.
- MUST provide demo credentials without MFA, not expired, reachable externally.
- MUST make every test case pass on ChatGPT and Codex with no UI errors.
- MUST NOT return unnecessary PII, telemetry, internal IDs, timestamps or secrets (including nested/debug).
- MUST set annotations to match behaviour; justification cannot override.
- MUST keep server compatible with live definitions during held updates.
- MUST NOT change origin (scheme/host/port) without a new plugin.
