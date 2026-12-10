import { cpSync, mkdirSync } from "node:fs";

mkdirSync("out/shaders", { recursive: true });

const result = await Bun.build({
  entrypoints: ["src/main.ts"],
  outdir: "out",
  naming: "index.js",
  target: "browser",
  minify: true,
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}

cpSync("public/index.html", "out/index.html");
cpSync("public/styles.css", "out/styles.css");
cpSync("src/shaders", "out/shaders", { recursive: true });

console.log(`Built HexGrid3D -> out/ (${result.outputs.length} bundle + assets)`);
