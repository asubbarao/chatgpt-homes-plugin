import { lead, linesLike, type Check } from "../lib.js";

const CODE = /\.(m?[jt]s|py|html|yml|json|toml|sql|sh)$/;

export const secrets = linesLike(CODE, /\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|AKIA[0-9A-Z]{16}|xox[abp]-[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY|(secret|token|password|api_?key)["']?\s*[:=]\s*["'][^"'${\s]{12,}["']/i,
  "Is this a real secret? If so it must be revoked, not only removed.");

export const code_from_text = linesLike(/^(plugin\/(src|web)|deploy|\.github)\//, /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function\(|(?<!\/[a-z]*\.)exec(File)?(Sync)?\(|shell=True|spawn(Sync)?\()|\$\{\{ *github\.(event|head_ref)/,
  "Can text from a listing site, the model or a pull request reach this?");

// A value put into SQL as text. Counts, column names and numbers our own code made are fine; anything from a tool's input or a page is not.
export const sql_from_text: Check = ({ files }) => files.filter((f) => /^plugin\/src\/.*\.ts$/.test(f.path)).flatMap((f) =>
  [...f.text.matchAll(/`[^`]*\b(SELECT|INSERT INTO|DELETE FROM|UPDATE|COPY|FROM \w+\()[^`]*`/g)].flatMap((sql) =>
    [...sql[0].matchAll(/\$\{(?!literal\()[^}]*\}/g)].flatMap((put) => {
      const line = f.text.slice(0, sql.index + put.index).split("\n").length;
      return f.added.has(line) ? [lead(f.path, line, put[0], "Follow this value back. Can the model or a listing site choose its text?")] : [];
    })));

// curl and other commands DuckDB is asked to run.
export const commands_in_sql = linesLike(/^(db|plugin\/src)\/.*\.(sql|ts)$/, /\bcurl |\btera_render\(/,
  "Everything put into this command: is it quoted for the shell, or from a fixed alphabet?", /^\s*(--|\/\/)/);
