import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { fileURLToPath } from "node:url";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppServer } from "../scripts/serve.mjs";

const config = {
  supabaseUrl: "https://example.supabase.co",
  supabasePublishableKey: "sb_publishable_test",
  supabaseSecretKey: "server-only-test-value",
};
const book = { id: "10000000-0000-4000-8000-000000000001", title: "A book", author: "An author", genre: "Fiction" };
async function fixture(t, options = {}) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const server = createAppServer({ root, config, fetcher: async () => new Response("[]", {
    headers: { "content-range": "*/0" },
  }), ...options });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return { base };
}

test("loads database records through the API and reports missing configuration", async t => {
  const { base } = await fixture(t);
  const response = await fetch(base + "/api/library");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    read: [], recommended: [], editable: false,
    counts: { read: 0, recommended: 0 }, cursors: { read: null, recommended: null },
    approximate: { read: false, recommended: false },
  });
  const unsupported = await fetch(base + "/api/library", { method: "PATCH" });
  assert.equal(unsupported.status, 405);
  const missing = await fixture(t, { config: {} });
  assert.equal((await fetch(missing.base + "/api/library")).status, 503);
});

test("local owner writes use the server key without exposing it to the browser", async t => {
  let writes = 0;
  const { base } = await fixture(t, { editable: true, fetcher: async (url, options) => {
    assert.equal(url.pathname, "/rest/v1/rpc/manage_library");
    assert.equal(options.headers.apikey, config.supabaseSecretKey);
    assert.equal(JSON.parse(options.body).p_shelf, "read");
    writes++;
    return new Response(JSON.stringify({ id: book.id }));
  } });
  const response = await fetch(base + "/api/library", {
    method: "POST", headers: { Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ operation: "upsert", shelf: "read", book }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: book.id });
  assert.equal(writes, 1);
  const publicModule = await fetch(base + "/src/config.js").then(r => r.text());
  assert.match(publicModule, /"localEditor":true/);
  assert.equal(publicModule.includes(config.supabaseSecretKey), false);
});

test("write protection checks origin, content type, preview mode and body size", async t => {
  const { base } = await fixture(t, { editable: true });
  for (const [origin, contentType] of [["https://malicious.example", "application/json"], [base, "text/plain"]]) {
    const r = await fetch(base + "/api/library", { method: "POST", headers: { Origin: origin, "Content-Type": contentType }, body: "{}" });
    assert.equal(r.status, 403);
  }
  const headers = { Origin: base, "Content-Type": "application/json" };
  assert.equal((await fetch(base + "/api/library", { method: "POST", headers, body: "invalid" })).status, 400);
  assert.equal((await fetch(base + "/api/library", { method: "POST", headers, body: "x".repeat(32769) })).status, 413);
  const preview = await fixture(t);
  assert.equal((await fetch(preview.base + "/api/library", {
    method: "POST", headers: { Origin: preview.base, "Content-Type": "application/json" }, body: "{}",
  })).status, 503);
  const publicModule = await fetch(preview.base + "/src/config.js").then(r => r.text());
  assert.match(publicModule, /"localEditor":false/);
});

test("rejects unexpected hosts and private server, environment and migration paths", async t => {
  const { base } = await fixture(t);
  const status = await new Promise((resolve, reject) => {
    const req = request(base + "/api/library", { headers: { Host: "attacker.example" } }, res => {
      res.resume(); resolve(res.statusCode);
    });
    req.on("error", reject); req.end();
  });
  assert.equal(status, 403);
  for (const path of ["/.git/config", "/package.json", "/.env", "/server/config.mjs", "/supabase/config.toml", "/src/private.js"])
    assert.equal((await fetch(base + path)).status, 404);
  for (const path of ["/", "/src/app.js", "/src/library.js", "/src/database.js", "/src/styles.css", "/src/favicon.svg"])
    assert.equal((await fetch(base + path)).status, 200);
  const head = await fetch(base + "/", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.match(head.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  assert.equal(head.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(await head.text(), "");
  const html = await fetch(base + "/").then(response => response.text());
  assert.match(html, /connect-src 'self' https:\/\/openlibrary\.org https:\/\/example\.supabase\.co;/);
  assert.match(html, /src="\.\/src\/bootstrap.js"/);
});

test("refuses to serve credential contents or symlinks through approved asset paths", async t => {
  const root = await mkdtemp(join(tmpdir(), "bookshelf-server-security-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "src"));
  await writeFile(join(root, ".env"), config.supabaseSecretKey);
  await symlink(join(root, ".env"), join(root, "src/books.js"));
  await writeFile(join(root, "src/app.js"), config.supabaseSecretKey);
  await writeFile(join(root, "src/private.js"), "private content");
  const { base } = await fixture(t, { root });
  assert.equal((await fetch(base + "/src/books.js")).status, 404);
  assert.equal((await fetch(base + "/src/private.js")).status, 404);
  const leaked = await fetch(base + "/src/app.js");
  assert.equal(leaked.status, 500);
  assert.equal((await leaked.text()).includes(config.supabaseSecretKey), false);
});
