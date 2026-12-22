// Bundle the widget into one self-contained HTML file, which is how ChatGPT loads it.
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const { outputFiles } = await build({
  entryPoints: ["web/widget.ts"], bundle: true, minify: true, format: "esm", target: "es2022", write: false,
  // zod tries eval once as it loads, which the page's security policy reports as a violation. This tells it not to.
  banner: { js: "globalThis.__zod_globalConfig = { jitless: true };" },
});
const script = outputFiles[0].text.replaceAll("</script", "<\\/script");
const html = readFileSync("web/widget.html", "utf8")
  .replace("/*MAP_STYLE*/", () => readFileSync("node_modules/maplibre-gl/dist/maplibre-gl.css", "utf8"))
  .replace("/*SCRIPT*/", () => script);
mkdirSync("dist", { recursive: true });
writeFileSync("dist/widget.html", html);
