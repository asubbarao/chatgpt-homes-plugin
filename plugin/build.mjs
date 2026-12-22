// Bundle the widget into one self-contained HTML file, which is how ChatGPT loads it.
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// Two scripts: the view, then the street map library, so that the list is on screen before the library is even read.
const bundled = async (entry) => (await build({
  entryPoints: [entry], bundle: true, minify: true, format: "esm", target: "es2022", write: false,
  // zod tries eval once as it loads, which the page's security policy reports as a violation. This tells it not to.
  banner: { js: "globalThis.__zod_globalConfig = { jitless: true };" },
})).outputFiles[0].text.replaceAll("</script", "<\\/script");
const script = await bundled("web/widget.ts"), streets = await bundled("web/streets.ts");
const html = readFileSync("web/widget.html", "utf8")
  .replace("/*MAP_STYLE*/", () => readFileSync("node_modules/maplibre-gl/dist/maplibre-gl.css", "utf8"))
  .replace("/*SCRIPT*/", () => script).replace("/*STREETS*/", () => streets);
mkdirSync("dist", { recursive: true });
writeFileSync("dist/widget.html", html);
