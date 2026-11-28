/* Tiny static dev server for the built panel. No dependencies.
 * Serves dist/ (run `npm run build` first). Usage: npm run dev
 */
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const port = Number(process.env.PORT || 8080);
const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml"
};

createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  const file = join(root, url === "/" ? "index.html" : url);
  if (!file.startsWith(root) || !existsSync(file) || file.endsWith("/")) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(port, () => console.log(`Maximus Panel at http://localhost:${port}/ (serving dist/)`));
