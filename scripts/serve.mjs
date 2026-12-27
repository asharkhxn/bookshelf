import { createServer } from "node:http";
import { lstat, readFile, realpath } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { loadLibrary } from "../src/library.js";
import { DatabaseError } from "../src/database.js";
import { loadProjectEnvironment, readConfiguration, publicConfiguration, configurationModule } from "../server/config.mjs";
import { manageLibrary } from "../server/library.mjs";
import { publicAssets, originalAsset } from "../server/public-assets.mjs";
import { assertNoCredentials } from "../server/secrets.mjs";
import { contentSecurityPolicy, renderPage } from "../server/policy.mjs";
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};
export function createAppServer({
  root = resolve("."), config = readConfiguration(), editable = false, fetcher = fetch,
} = {}) {
  root = resolve(root);
  const sendJSON = (res, status, data) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(data));
  };
  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host || "";
      if (!/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(host)) {
        sendJSON(res, 403, { error: "Local connections only." });
        return;
      }
      const url = new URL(req.url, `http://${host}`);
      if (url.pathname === "/api/library") {
        if (req.method === "GET") {
          sendJSON(res, 200, await loadLibrary({
            config: publicConfiguration(config, editable), fetcher,
          }));
          return;
        }
        if (req.method !== "POST") {
          res.setHeader("Allow", "GET, POST");
          sendJSON(res, 405, { error: "Method not allowed." });
          return;
        }
        if (
          !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) ||
          req.headers.origin !== `http://${host}` ||
          req.headers["content-type"]?.split(";")[0] !== "application/json"
        ) {
          sendJSON(res, 403, {
            error: "Save requests must come from this local editor.",
          });
          return;
        }
        if (!editable || !config.supabaseSecretKey) {
          sendJSON(res, 503, { error: "Local library editing is not configured." });
          return;
        }
        const chunks = [];
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 32768) {
            sendJSON(res, 413, { error: "Book data is too large." });
            return;
          }
          chunks.push(chunk);
        }
        let payload;
        try { payload = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch { sendJSON(res, 400, { error: "Invalid JSON." }); return; }
        sendJSON(res, 200, await manageLibrary(payload, { config, fetcher }));
        return;
      }
      if (!["GET", "HEAD"].includes(req.method)) {
        res.writeHead(405, { Allow: "GET, HEAD" });
        res.end("Method not allowed");
        return;
      }
      const pathname = decodeURIComponent(url.pathname);
      const publicPath = originalAsset(pathname);
      if (publicPath === "/src/config.js") {
        const body = configurationModule(config, editable);
        assertNoCredentials(body, "src/config.js", [config.supabaseSecretKey]);
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(req.method === "HEAD" ? undefined : body);
        return;
      }
      const allowed = pathname === "/" || publicAssets.includes(publicPath.slice(1));
      if (!allowed) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const target = resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
      const file = await realpath(target);
      if (!(await lstat(target)).isFile() || !file.startsWith((await realpath(root)) + sep)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      let body = await readFile(file);
      if (extname(file) === ".html") body = renderPage(body, config);
      assertNoCredentials(body, pathname, [config.supabaseSecretKey]);
      res.writeHead(200, {
        "Content-Type": mime[extname(file)] || "application/octet-stream",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        ...(extname(file) === ".html" ? {
          "Content-Security-Policy": `${contentSecurityPolicy(config)}; frame-ancestors 'none'`,
          "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
        } : {}),
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (error) {
      if (error instanceof DatabaseError) {
        sendJSON(res, error.status, { error: error.message });
        return;
      }
      const status = ["ENOENT", "ENOTDIR"].includes(error.code) ? 404 : 500;
      sendJSON(res, status, {
        error:
          status === 404 ? "Not found." : "The request could not be completed.",
      });
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 15000;
  return server;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  loadProjectEnvironment();
  const root = resolve(
    process.argv[2] && !process.argv[2].startsWith("--")
      ? process.argv[2]
      : ".",
  );
  const config = readConfiguration();
  const server = createAppServer({ root, config, editable: !process.argv[2] });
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
