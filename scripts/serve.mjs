import { createServer } from "node:http";
import { readFile, realpath } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { loadLibrary, storageNotConfigured } from "../src/library.js";
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};
export function createAppServer({ root = resolve(".") } = {}) {
  root = resolve(root);
  const sendJSON = (res, status, data) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(data));
  };
  return createServer(async (req, res) => {
    try {
      const host = req.headers.host || "";
      if (!/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(host)) {
        sendJSON(res, 403, { error: "Local connections only." });
        return;
      }
      const url = new URL(req.url, `http://${host}`);
      if (url.pathname === "/api/library") {
        if (req.method === "GET") {
          sendJSON(res, 200, await loadLibrary());
          return;
        }
        if (req.method !== "POST") {
          res.setHeader("Allow", "GET, POST");
          sendJSON(res, 405, { error: "Method not allowed." });
          return;
        }
        if (
          req.headers.origin !== `http://${host}` ||
          req.headers["content-type"]?.split(";")[0] !== "application/json"
        ) {
          sendJSON(res, 403, {
            error: "Save requests must come from this local editor.",
          });
          return;
        }
        sendJSON(res, 503, { error: storageNotConfigured });
        return;
      }
      if (!["GET", "HEAD"].includes(req.method)) {
        res.writeHead(405, { Allow: "GET, HEAD" });
        res.end("Method not allowed");
        return;
      }
      const pathname = decodeURIComponent(url.pathname);
      const allowed =
        pathname === "/" ||
        pathname === "/index.html" ||
        /^\/src\/[\w-]+\.(js|css|svg)$/.test(pathname);
      if (!allowed) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const file = await realpath(
        resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`),
      );
      if (!file.startsWith((await realpath(root)) + sep)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const body = await readFile(file);
      res.writeHead(200, {
        "Content-Type": mime[extname(file)] || "application/octet-stream",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (error) {
      const status = ["ENOENT", "ENOTDIR"].includes(error.code) ? 404 : 500;
      sendJSON(res, status, {
        error:
          status === 404 ? "Not found." : "The request could not be completed.",
      });
    }
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const root = resolve(
    process.argv[2] && !process.argv[2].startsWith("--")
      ? process.argv[2]
      : ".",
  );
  const server = createAppServer({ root });
  const port = Number(process.env.PORT || 5173);
  server.on("error", (error) => {
    console.error(
      error.code === "EADDRINUSE"
        ? `Port ${port} is already in use. Set PORT to use another port.`
        : error.message,
    );
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () =>
    console.log(`Local: http://127.0.0.1:${server.address().port}`),
  );
}
