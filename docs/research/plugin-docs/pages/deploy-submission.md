# Upload and submit your plugin

- URL: https://developers.openai.com/plugins/deploy/submission
- Fetched: 2026-12-21 via WebFetch (page ~111k chars; read in two passes, offset 0 and 100000). WebFetch returns a model-made extraction, not raw text.

## Intro
- Plugins can include MCP connections, skills, or both. Submit a built plugin as a ZIP, resolve automated findings, submit for review; after approval the publisher chooses when to publish.
- After initial publication, MCP server changes are picked up automatically; metadata or skill changes need a new ZIP.
- Remote MCP servers need a stable, public HTTPS URL and auth settings in the ZIP. Local MCP → desktop-only guide.

## 1. Upload your plugin ZIP
- Access: organization owners can submit; other members need the **Apps Management Write** role.
- Identity: complete individual or business verification to publish under a name.
- Include the MCP server in the initial ZIP — adding an MCP server to an existing skills-only plugin is not supported.
- Steps: Plugins → "Upload new or existing plugin" → choose Developer identity → Upload plugin. On failure fix and re-upload; for `mcp_auth_incomplete` check auth settings.
- Keep credentials and secrets out of the ZIP.

## 2. Review checks and resolve issues
- Metadata & Skills tab: wait for checks, fix fields, "Upload plugin to fix issues." Required skill scans must succeed before submission.
- MCP connection: **only one MCP server per plugin**. MCPs → Connect → verify MCP Server URL and Authentication → domain verification → connect & authenticate → review tool scan. Fix, then Reconnect / Rescan. "Complete MCP setup" findings and connection failures must be resolved before submission.

### Configure authentication for submission
- File: `mcp.json` (Agent Plugins) or `.mcp.json` (Codex); path `extensions["com.openai"].auth.type`.
- `type`: `none` | `oauth` | `mixed`.
- `oauth`/`mixed` require `authorizationUrl`, `tokenUrl`, `client.mode`; all OAuth endpoints HTTPS.
- `client.mode`: `provided` (`client.clientId`, optional `client.tokenEndpointAuthMethod`); `dcr` (`registrationUrl` + auth/token URLs); `cimd` (only `mode` in `client`).
- Client secrets / private keys (`private_key_jwt`) are entered in the dashboard, never in the ZIP.
- Public remote MCP submissions do NOT support API keys, fixed bearer tokens, or non-empty `headers`.
- Do not set `auth.type` to `"none"` for a protected server.

### Domain verification
- Host the exact challenge token as plain text at `/.well-known/openai-apps-challenge` on an HTTPS origin; only the token, not JSON; paths ignored.
- Don't overwrite another plugin's token at the same URL; use a parent origin or distinct hostname.

## 3. Submit for review (Complete review information)
- Reviewer credentials if sign-in needed; account must work without MFA or email/SMS codes. Enter under Review information → Review details → Save details.
- **Five positive and three negative test cases**; a video walkthrough URL; release notes. Test cases can be imported from `plugin.json`.
- Iframes: explain each embedded page's purpose, necessity and domain owner.
- Submit for review → policy attestations. "Only one review can be active per plugin." Rejection: fix, submit corrected ZIP; appeal by replying to the rejection email.

## 4. Publish
- After approval: open the package version → "Publish plugin." Publishing an update replaces the previous version. Analytics available afterwards.

## Update your published plugin
- New ZIP with updated version number; each upload = new package version with its own review. Same plugin for adding/removing skills. Changing an existing MCP server URL requires contacting support.

## Update to your MCP server
- OpenAI scans hosted MCP servers **daily**; you can trigger Rescan. Eligible updates go live after checks pass (no new ZIP/publish).
- Tool issues: Issues → Held update vs Live definition → fix → Rescan. New tools unavailable until approved; existing tools keep approved metadata while an update is held.
- Keep server compatible with currently approved schemas until updates are live.
- Appeal pauses automatic updates; covers held tool changes only (not package, auth, or shared server instructions).

## Automatically provide submission and review information (manifests)
- ZIPs with app references (`apps` / `.app.json`) or lifecycle hooks cannot be submitted.
- Agent Plugins: `plugin.json` at root with OpenAI settings under `extensions.com.openai`. Codex: `.codex-plugin/plugin.json` with `interface` at root. If `extensions.com.openai` exists in `plugin.json`, the Codex file is ignored (not merged).
- Example required files: `skills/get-started/SKILL.md`, four icons under `assets/`, exactly one remote MCP server.

### Package identity fields
| field | rule |
|---|---|
| `$schema` | required for Agent Plugins; omit for Codex |
| `name` | required, ≤64, lowercase letters/numbers/single hyphens |
| `version` | required (Codex); explicit semver for submission |
| `description` | required (Codex), ≤4000 |
| `author` | `name` ≤120, `email` ≤320, HTTPS `url` ≤2048 |
| `homepage` | optional HTTPS ≤2048 |
| `repository`, `license` | optional |
| `keywords` | ≤25 for public distribution |
| `skills`, `mcpServers` (`./.mcp.json`) | Codex only |
| `interface` | required for Codex |
| `id` | optional; ZIP uploads use dashboard identity |

### Listing metadata (`interface`)
| field | rule |
|---|---|
| `displayName` | required, ≤30 |
| `shortDescription` | required, ≤30 |
| `longDescription` | required, ≤4000 |
| `developerName` | required, ≤80 (directory name comes from verified identity) |
| `category` | required, a dashboard category title |
| `capabilities` | required (Codex), ≤20 items × ≤120 chars; `[]` if none |
| `websiteURL`, `supportURL`, `privacyPolicyURL`, `termsOfServiceURL` | required for MCP review, HTTPS, ≤1024, no embedded credentials; `homepage`/`author.url` don't fill them |
| `defaultPrompt` | optional, ≤3 prompts × ≤128 chars, no app @mentions |
| `brandColor` | `#RRGGBB`, ≥2:1 contrast vs white |
| `brandColorDark` | `#RRGGBB`, ≥2:1 contrast vs `#212121` |
| `composerIcon` / `composerIconDark` | required (Codex) / optional; relative path |
| `logo` / `logoDark` | `logo` required for Codex; primary icon required for submission / optional |
- Asset paths `./`-prefixed relative to plugin root; include every referenced file.
- Images: PNG, JPEG, WebP or SVG; ≤5 MiB; square; ≥48×48; raster ≤4096 px per side; SVG needs square numeric dims or square `viewBox` ≥48×48.

### `extensions.com.openai` configuration (siblings of interface)
- `onboardingSkill`: optional, e.g. `./skills/get-started/SKILL.md`; must refer to an included skill.
- `review.test_cases.positive` (5 required for initial MCP review), `review.test_cases.negative` (3 required).
- `review.demo_recording_url`: required for MCP review.
- `review.commerce` (bool), `review.commerce_description` (string) — in `review`, not `publication`.
- `publication.countries`: uppercase codes (e.g. `US`); omit to preserve; `[]` removes restrictions.
- `publication.release_notes`; `publication.translations.<locale>.subtitle` (≤30) / `.description` (≤4000).
- Test case object: `description` (req; ≤4000 positive), `prompt` (req), `tools_triggered` (req for positive), `expected_behavior` (req for positive), `file_attachment_urls` (opt), `expected_output_url` (opt).
- Plugin-level `review.test_cases` cannot be combined with per-server declarations. Skills-only plugins need no MCP review cases or demo.
- `test_cases` omitted/null preserves; `{}` clears. Imported cases read-only in dashboard.
- ZIP metadata rejects `test_credentials` and `reviewer_instructions` — use the secure dashboard form.
- Translations: non-empty locale keys (`fr-FR`), English stays in base fields; validated but "don't yet change directory or listing API text."

## Rules
- MUST include remote MCP URL + auth settings in the ZIP; MUST use stable public HTTPS.
- MUST NOT put credentials/secrets in the ZIP ("Keep credentials and secrets out of the ZIP").
- MUST NOT use API keys, fixed bearer tokens or non-empty `headers` for public remote MCP.
- MUST NOT set `auth.type` `"none"` on a protected server.
- MUST serve domain-verification token as plain text at `/.well-known/openai-apps-challenge`.
- MUST provide 5 positive + 3 negative test cases, demo video URL, release notes, reviewer credentials without MFA.
- MUST explain every iframe domain.
- MUST respect field limits (displayName/shortDescription ≤30, etc.) and four HTTPS listing URLs for MCP review.
- MUST NOT include lifecycle hooks or `apps`/`.app.json` references.
- Only one MCP server per plugin; only one active review per plugin.
- SHOULD keep the server compatible with approved schemas while updates are held.
- Changing the MCP server URL requires contacting support.
