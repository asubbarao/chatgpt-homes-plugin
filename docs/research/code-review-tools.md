# Code review tools: what they are and what we took

Checked 2026-12-22 at each project's own repository. Star counts are left out: they say nothing about finding bugs. Nothing here is installed. The ideas are rewritten for this repo in `.claude/skills/review-*` and `plugin/review/`.

| Tool | What it is | What we took | Why not installed |
|---|---|---|---|
| [gstack](https://github.com/garrytan/gstack) (Garry Tan, MIT) | A set of slash commands. `/review` reviews a diff in two passes from a checklist | Follow each value through every consumer; look at weakened tests first; one cause is one finding | Its review starts scripts of its own from the home folder, with telemetry and update steps |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) (Lauren Tan, MIT) | Skills made for Cursor, also for Claude Code. `/interrogate` has several models try to break a change | A finding counts only when a run proves it | Built around several paid models |
| [tstack](https://github.com/t3dotgg/tstack) (Theo Browne, MIT) | Ten skills, mostly about pull requests. `council` asks three models from different makers | Check each reviewer's finding against the code before acting | Needs accounts with other model makers; `full-send` merges by itself |
| [Thermos](https://github.com/cursor/plugins/tree/main/thermos) (Cursor, MIT) | The "thermo-nuclear" tools: `thermo-nuclear-review` for bugs and security, `thermo-nuclear-code-quality-review` for structure, `thermos` for both at once | Trace to the end before reporting; look for the shape in which code disappears; the 1,000-line question | Long prompts, general to any repo |
| [Ponytail](https://github.com/DietrichGebert/ponytail) (Dietrich Gebert, MIT) | A skill against over-building, with `ponytail-review` | The report: where, problem, fix, verdict; values just below and above every limit; no case, no finding | One prompt; the useful part fits in our own |
| [pr-review-toolkit and code-review](https://github.com/anthropics/claude-plugins-official/tree/main/plugins) (Anthropic, Apache 2.0) | Review agents by subject, one of which hunts hidden errors | The hidden-error check | Works on pull requests, general |
| [claude-code-security-review](https://github.com/anthropics/claude-code-security-review) (Anthropic) | A security review prompt and GitHub Action | Report a hole only with a real path to it | The Action needs an API key in the repo |
| [Trail of Bits skills](https://github.com/trailofbits/skills) (CC BY-SA 4.0) | `differential-review`, `fp-check` and more, from a security firm | Weigh by risk, not size; try to disprove a finding. Ideas only, no text, because of the licence | Large, aimed at audits |

## Has anyone validated them?

Barely, and not for review.

- [RELAI](https://relai.ai/blog/1-2m-github-stars-6-skills-most-made-claude-code-codex-and-antigravity-worse) ran 1,260 bug-fix runs with six skill sets. On Claude Code with Opus 5.5, no skills gave 20 mergeable fixes of 45; pstack and Ponytail gave 17 each. Across all agents 18 of 24 combinations were below no skill. It tested fixing, not reviewing, the sample is small, and RELAI sells evaluation.
- gstack [reports](https://github.com/garrytan/gstack) that the review panel in its `/gstack-ship` caught 71 of 90 planted bugs against 38 of 90 for one plain prompt, at 2.4 times the cost. It is their own test, on their own code, and the panel was not shown to beat two plain reads plus a second model.
- Ponytail's first numbers were [corrected after criticism](https://infoq.com/news/2026/08/ponytail-agent-skill-benchmark): a seven-word prompt had beaten it.
- [dbggr](https://dbggr.dev/articles/agent-skill-libraries-compared/) read gstack, pstack and Superpowers and found no controlled study of any of them.

So we kept ours short and tested it here.

## Our own test

One run each, same model, on this branch at `d9fc2f6`: the `code-reviewer` agent with our skills, and the same request with none.

| | With our skills | Without |
|---|---|---|
| Findings | 16 | 15 |
| Shown, at least in part, by running something | 15 | 10 |
| Found only by this one | 9 | 8 |

Seven were found by both. One run each cannot show that the skills find more. The clear difference is in proof, and in the plugin's rules: only the run with skills saw that `show_homes` declares a wrong hint. Each missed real faults the other found, so for an important review run both. Some lines of the skills were written after the author had read this branch, which favours them a little.
