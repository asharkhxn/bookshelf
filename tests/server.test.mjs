import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { fileURLToPath } from "node:url";
import { createAppServer } from "../scripts/serve.mjs";

async function fixture(t) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const server = createAppServer({ root });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return { base };
}

test("serves an empty read-only library without local collection files", async (t) => {
  const { base } = await fixture(t);
  const response = await fetch(base + "/api/library");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    read: [],
    recommended: [],
    editable: false,
  });
  const unsupported = await fetch(base + "/api/library", { method: "PATCH" });
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get("allow"), "GET, POST");
});

test("rejects writes clearly when storage is not configured and preserves origin checks", async (t) => {
  const { base } = await fixture(t);
  for (const [origin, contentType, status] of [
    [base, "application/json", 503],
    ["https://malicious.example", "application/json", 403],
    [base, "text/plain", 403],
  ]) {
    const response = await fetch(base + "/api/library", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": contentType },
      body: "{}",
    });
    assert.equal(response.status, status);
    if (status === 503)
      assert.deepEqual(await response.json(), {
        error: "Book storage is not configured yet.",
      });
  }
});

test("rejects unexpected hosts and private file paths", async (t) => {
  const { base } = await fixture(t);
  const hostStatus = await new Promise((resolve, reject) => {
    const requestWithHost = request(
      base + "/api/library",
      { headers: { Host: "attacker.example" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    requestWithHost.on("error", reject);
    requestWithHost.end();
  });
  assert.equal(hostStatus, 403);
  for (const path of [
    "/.git/config",
    "/package.json",
    "/src/../../package.json",
    "/.env",
  ])
    assert.equal((await fetch(base + path)).status, 404);
});

test("serves the page and browser assets without storage and handles missing assets", async (t) => {
  const { base } = await fixture(t);
  for (const path of [
    "/",
    "/src/app.js",
    "/src/library.js",
    "/src/styles.css",
    "/src/favicon.svg",
  ]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
  }
  const head = await fetch(base + "/", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal((await fetch(base + "/src/missing.js")).status, 404);
});
