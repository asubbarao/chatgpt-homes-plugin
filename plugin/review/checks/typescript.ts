import { lead, linesLike, type Check } from "../lib.js";

const CODE = /^plugin\/(src|web)\/.*\.ts$/;

// A cast tells the compiler something it could not check. The ones that matter are on text from outside.
export const casts = linesLike(CODE, /\bas (?!const\b)[A-Z{([]|\bas (any|unknown|string|number|never)\b|<any>|: any\b/,
  "Can the value really be something else here? Name one, and what then happens.", /^\s*(\/\/|import\b|\*)|"[^"]*\bas [^"]*"/);

const LONG = 1000;
export const long_files: Check = ({ files }) => files.filter((f) => CODE.test(f.path) && f.added.size > 0 && f.text.split("\n").length > LONG)
  .map((f) => lead(f.path, 1, `${f.text.split("\n").length} lines`, `Over ${LONG} lines. What in it could stand alone?`));
