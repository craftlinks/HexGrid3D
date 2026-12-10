import { existsSync } from "node:fs";
import { join } from "node:path";

// Build once before serving
const build = Bun.spawnSync(["bun", "run", "scripts/build.ts"], {
  stdout: "inherit",
  stderr: "inherit",
});
if (build.exitCode !== 0) {
  process.exit(build.exitCode);
}

const port = Number(process.env.PORT ?? 4173);
const outDir = join(import.meta.dir, "out");

const server = Bun.serve({
  port,
  fetch(req) {
    const url = new URL(req.url);
    const relPath = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const filePath = join(outDir, relPath);
    if (!existsSync(filePath)) {
      return new Response("Not Found", { status: 404 });
    }
    return new Response(Bun.file(filePath));
  },
});

console.log(`HexGrid3D serving at http://localhost:${server.port}`);
