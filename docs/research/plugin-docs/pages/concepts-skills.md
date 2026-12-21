# Skills (concept)

- URL: https://developers.openai.com/plugins/concepts/skills
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-11 08:46 UTC; two passes)
- Note: summarized by the fetch tool, not verbatim.

## Intro
Skills = folders of instructions and resources that teach ChatGPT and Codex repeatable workflows; in MCP-backed plugins they show the model how to combine tools. Each skill has `SKILL.md` with: a **name**; a **description** (when the model should consider the skill); **instructions**; optional references, scripts, templates, assets.

## How skills complement an MCP server
- MCP server: live info + controlled actions (data, authentication, authorization, actions). Skill: the workflow around the tools (reusable instructions, examples, templates, resources).
- A skill can define: when to call tools and in what order; how to handle incomplete results; what the final output should contain.
- Examples: account activity → customer briefing; project data → risks → status update; search + fetch → sourced research; applying org writing standards to MCP results.
- A skill can work without an MCP server.

## How skills activate (progressive disclosure)
1. Model sees only metadata (name, description).
2. Full instructions load when the request matches or the user invokes the skill directly.
- Write descriptions around the user goal and trigger conditions; put detailed steps and output requirements in the body.

## Skills in a plugin
- Workflow layer: guide model through the plugin's MCP tools; package org procedures; operate alone when no live data needed.
- Skills and MCP tools should have "clear, complementary roles."

## Rules
- SHOULD: descriptions "focus on the user goal and trigger conditions"; detailed steps in body.
- SHOULD: skills and tools have clear, complementary roles (server enforces controlled actions; skill explains workflow).
