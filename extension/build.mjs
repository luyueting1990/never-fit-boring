// Builds the loadable Chrome extension into extension/build/
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
const here = new URL(".", import.meta.url).pathname;
const out = here + "build/";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: { sidepanel: here + "src/sidepanel.ts", background: here + "src/background.ts" },
  bundle: true, format: "iife", target: "chrome116", outdir: out, minify: false,
});
for (const f of ["manifest.json", "sidepanel.html", "icons"]) cpSync(here + f, out + f, { recursive: true });
console.log("Built extension →", out);
