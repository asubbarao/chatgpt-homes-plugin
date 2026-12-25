// npm run rules: writes the skill an agent reads before writing SQL from the rules file. A test keeps the two the same.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { skill } from "./checks/sql_rules.js";

export const SKILL = fileURLToPath(new URL("../../.claude/skills/write-sql/SKILL.md", import.meta.url));
if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(SKILL, skill());
