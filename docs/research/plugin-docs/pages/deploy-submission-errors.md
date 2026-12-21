# Submission error reference

- URL: https://developers.openai.com/plugins/deploy/submission-errors
- Fetched: 2026-12-21 via WebFetch (page ~120k chars; read at offset 0 and 100000; stored copy 2026-12-18). Model-made extraction. The tail (Image errors section) was only partly visible.

## 1. Final directory submission (stricter than upload validation)
- `name` ≤64, starts with ASCII letter/digit; `version` semver ≤64.
- Display name & short description ≤30, single line; long description ≤4000; developer name ≤80.
- Capabilities ≤20 × ≤120; starter prompts ≤3 × ≤128, unique, no MCP `@mention`.
- Brand colours six-digit hex; light ≥2:1 vs white, dark ≥2:1 vs `#212121`.
- Every bundled skill passes safety/security scans (up to 2 hours); verified identity; policy attestations.
- Remote MCP also needs: four listing URLs, demo-recording URL, 5 positive + 3 negative test cases, release notes, production HTTPS MCP URL, domain verification, current tool scan, tool annotations.
- Codes: `submission_display_name_required|_too_long|_character_unsupported`, `submission_subtitle_*`, `submission_description_*`, `submission_developer_name_*`, `plugin_capability_invalid`, `plugin_default_prompt_mention`, `plugin_default_prompt_duplicate`, `plugin_default_prompt_character_unsupported`.

## 2. MCP and review errors (remote MCP)
- `annotations_required`: every tool sets `readOnlyHint`, `openWorldHint`, `destructiveHint` accurately.
- `justification_required`: each annotation needs a justification.
- `scan_required`: successful current scan of production server.
- `domain_verification_required`: token at `/.well-known/openai-apps-challenge` on MCP host or allowed parent host.
- `frame_domain_explanation_required`: each external frame domain from scan needs an explanation.

## 3. Archive errors
- Upload warnings/errors: `plugin_name_mismatch`, `plugin_version_unchanged` (warning), `mcp_configuration_excluded`, `app_configuration_excluded` (remove `apps`/`.app.json`), `claude_format_normalized`, `manifest_normalized`, `developer_name_defaulted`.
- Structure/limits: `archive_empty`; `archive_too_large` (ZIP ≤100 MB); `archive_format_not_zip`; path errors (`archive_member_path_empty|_has_outer_whitespace|_has_backslash|_absolute|_has_empty_segment|_has_parent_segment`); `archive_member_path_too_deep` (≤20 segments); `_too_long`; `_normalization_collision`; `archive_member_type_unsupported`; `archive_member_too_large` (≤100 MiB); `_path_duplicate`; `_path_type_conflict`; `archive_too_many_entries` (≤5000); `archive_uncompressed_too_large` (≤512 MiB); `archive_member_unreadable`.

## 4. Plugin root errors
- `plugin_root_missing`, `archive_plugin_files_missing`, `plugin_root_ambiguous` (exactly one root, at archive root or one top-level dir), `plugin_root_has_siblings`.

## 5. Plugin manifest errors
- `plugin_manifest_missing` (Agent Plugins: `plugin.json` at ZIP root; Codex/Claude: `.codex-plugin/`, `.claude-plugin/`), `_not_file`, `_unreadable` (UTF-8), `_json_malformed`, `_root_not_object`, `codex_manifest_parent_not_directory`, `codex_manifest_path_not_file`.
- `name` (`plugin_name_missing|_wrong_type|_empty|_too_long|_format`), `version` (`plugin_version_*`, semver ≤64), `description` (≤1024 at package validation — note: submission page says ≤4000 for Codex `description`; see contradictions), `author.name` ≤120 required, `author.email` ≤320, `author.url` HTTPS ≤2048 no credentials.

## 6. Listing and interface errors
- `interface` object (`plugin_interface_wrong_type`).
- Package-validation vs final-submission limits: `displayName` 80 vs 30; `shortDescription` 240 vs 30; `developerName` 120 vs 80; `longDescription` 4000; listing URLs 2048 vs 1024.
- `category` optional at package validation, one of: Productivity, Creativity, Developer Tools, Business & Operations, Data & Analytics, Communication, Education & Research, Security, Finance, Healthcare, Travel, Entertainment, Other (default `Other`).
- `capabilities` ≤20 × ≤120; URLs HTTPS; `homepage` HTTPS ≤2048; brand colours `#1ABCFE` format; `defaultPrompt` string or list ≤3.

## 7. Plugin content errors
- `skills` → root `skills/` (`plugin_skills_path_*`, `plugin_skills_directory_missing`).
- `apps` → `.app.json` (`plugin_apps_*`).
- `mcpServers` → `./.mcp.json` (`plugin_mcp_path_*`, `plugin_mcp_file_missing`).
- `plugin_runtime_surface_missing`: public ZIPs need ≥1 valid skill or approved local MCP server.

## 8. MCP manifest errors
- Portable packages derive `.mcp.json` and `.codex-plugin/plugin.json` from root `plugin.json` + `mcp.json` — fix source files; don't rename `mcp.json` to `.mcp.json`.
- `mcp_manifest_unreadable|_json_malformed|_wrong_type`, `mcp_servers_missing` (top-level `mcpServers` required), `mcp_servers_wrong_type`, `mcp_server_name_empty`, `mcp_server_wrong_type`.
- `mcp_auth_incomplete`: edit `extensions["com.openai"].auth`; `type` `"none"`, or `"oauth"`/`"mixed"` with HTTPS `authorizationUrl`, `tokenUrl`, `client.mode` (`dcr` + `registrationUrl`; `provided` + `client.clientId`; `cimd` only `mode`). Secrets in dashboard only.

## 9. Skill errors (`skills/<name>/SKILL.md`)
- `skill_manifest_missing`, `skill_bundle_too_large`, `skill_directory_hidden`, `skill_manifest_nested`, file/UTF-8 errors, YAML front matter errors (`skill_frontmatter_*`).
- `name` (`skill_name_*`), `description` ≤1024 (`skill_description_*`), `skill_body_empty`, `skill_identity_too_long` (`plugin-name:skill-name` ≤64), `skill_identity_duplicate`.

## 10. Skill agent metadata (`agents/openai.yaml`, snake_case)
- `interface.display_name`, `short_description`, `icon_small`, `icon_large`, `brand_color`, `default_prompt`; `policy` (`products`: `CHAT`/`CODEX`; `allow_implicit_invocation` bool); `dependencies` (only `dependencies.tools`).

## 11. Asset path errors
- `declared_asset_path_wrong_type|_empty|_has_outer_whitespace|_has_control_character|_unsafe|_outside_package`, `branding_asset_path_missing_root_prefix` (must start `./`), `declared_asset_file_missing`, `declared_asset_not_regular_file`.

## 12. Image errors (partly visible)
- Supported type, size, dimension limits; `plugin_logo_path_missing`: `interface.logo` required.

## Rules
- MUST set all three annotations accurately on every tool + justification for each.
- MUST pass a current tool scan of the production server and domain verification.
- MUST explain every external frame domain.
- MUST keep starter prompts unique, ≤128, no `@mention`; ≤3.
- MUST keep ZIP ≤100 MB, ≤5000 entries, ≤512 MiB uncompressed, ≤20 path segments.
- MUST NOT ship `apps`/`.app.json`; MUST keep `mcpServers` in a top-level object.
- MUST include `interface.logo`.
