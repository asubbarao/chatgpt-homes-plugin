# Package your plugin

- URL: https://developers.openai.com/plugins/build/plugins
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-20 11:27 UTC); complete
- Note: summarized by the fetch tool, not verbatim.

## Intro
Required: root `plugin.json` (portable package). Optional: `skills/`, `mcp.json`, assets, hooks (manually installed Codex desktop plugins only).

## Package with @plugin-creator
Scaffolds the `.codex-plugin/plugin.json` compatibility layout (not portable). Optional: `.mcp.json` (empty `mcpServers`), `.app.json` (empty `apps`), `skills/`, `hooks/`, `scripts/`, `assets/`. Manifest `skills: "./skills/"`. Don't just rename `.mcp.json` — portable MCP needs a transport `type`. Testing MCP plugin: register server in ChatGPT, use an ID starting `plugin_asdk_app`; `apps` → `./.app.json`.

## Curated list / marketplace (Codex)
`$REPO_ROOT/.agents/plugins/marketplace.json` or `~/.agents/plugins/marketplace.json`; entries need `source.path` (`./…`) and `interface.displayName`. CLI: `codex plugin marketplace add owner/repo [--ref main]`, `--sparse .agents/plugins` (Git only), `list`, `upgrade [name]`, `remove <name>`. Entry: `name`, `source {source:"local", path}`, `policy {installation: AVAILABLE|INSTALLED_BY_DEFAULT|NOT_AVAILABLE, authentication: ON_INSTALL|…}`, `category`. `.codex/config.toml` `[plugins."my-plugin@local-repo"] enabled = true`. Workspace publish needs admin; `features.plugin_sharing = false` disables. Git sources `url`/`git-subdir`; npm sources `package`,`version`,`registry`. Install cache `~/.codex/plugins/cache/$MARKETPLACE_NAME/$PLUGIN_NAME/$VERSION/`.

## Create a plugin manually
`my-first-plugin/plugin.json`: `$schema`, `name` (kebab-case), `version` ("1.0.0"), `description`; `skills/hello/SKILL.md`. Portable packages auto-discover root `skills/`.

## Plugin structure
`plugin.json` (required), `skills/<name>/SKILL.md`, `mcp.json`, `.codex-plugin/plugin.json` (optional fallback), `hooks/`, `assets/` — keep at root. Manifest fields: `$schema`, `name`, `version`, `description`, `author {name,email,url}`, `homepage`, `repository`, `license`, `keywords`.

## OpenAI-specific metadata — `extensions.com.openai`
`apps` (`./.app.json`), `hooks` (`./hooks/hooks.json`), `onboardingSkill` (`./skills/setup/SKILL.md`), `interface`: `displayName`, `shortDescription`, `longDescription`, `developerName`, `category`, `capabilities` (["Read","Write"]), `websiteURL`, `privacyPolicyURL`, `termsOfServiceURL`, `defaultPrompt` (string array), `brandColor` ("#10A37F"), `composerIcon`, `logo` (`./assets/…`). Inline object replaces (not merges with) the `.codex-plugin/plugin.json` overlay. Full field reference → submission page manifest reference (part B).

## Onboarding skill
Optional; runs after install in a new conversation (or current one).

## Path rules
Relative to plugin root, start with `./`. Only `.app.json` maps registered MCP servers via `apps`.

## Bundled MCP servers and hooks
`mcp.json`: `$schema` (`mcp.schema.json`), `mcpServers.docs { type: "streamable-http", url, extensions.com.openai.auth.type: "none" }`. Hooks: Codex desktop manual installs only; **plugins with hooks aren't eligible for the public directory**. Env `PLUGIN_ROOT`, `PLUGIN_DATA`, `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA`. Server policy `[plugins."my-plugin".mcp_servers.docs]` (`enabled`, `default_tools_approval_mode`, `enabled_tools`, `approval_mode`).

## MCP auth config
`auth.type`: `"none"`, `"oauth"`, `"mixed"`. OAuth: `authorizationUrl`, `tokenUrl`, `client.mode` (`provided` + `clientId` + `tokenEndpointAuthMethod`; `dcr` + `registrationUrl`; `cimd`). "Never include a client secret in the ZIP." Other fields: `authorizationServerBase`, `resource`, `baseScopes`, `defaultScopes`, `oidcEnabled`, `oidcConfigurationUrl`, `oidcUserinfoEndpoint`, `oidcScopesSupported`. Case-sensitive; absolute HTTPS, no credentials/fragments. Fixed bearer/API keys not supported for public remote submissions (`api_key` with `headerScheme` `bearer|basic|custom_header`; `headerName` for custom; no `Host`).

## Plugin templates
Trusted developers; one remote MCP server; `extensions.com.openai.urlTemplates` with `{name}` placeholders; `templateHelpUrls` (`serverUrlGuide`, `oauthSetupGuide`).

## Publish official public plugins
Submission portal; public plugins in universal directory shared by ChatGPT and Codex.

## Rules
- MUST: root `plugin.json` (`name` kebab-case, `version`, `description`).
- MUST: paths relative, `./`-prefixed, inside root.
- MUST: portable `mcp.json` server entries declare transport `type` (`streamable-http`).
- MUST NOT: client secret in ZIP; fixed API keys for public submissions; hooks if targeting public directory.
- SHOULD: fill `extensions.com.openai.interface` (displayName, descriptions, defaultPrompt, privacy/ToS URLs, logo).
