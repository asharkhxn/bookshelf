import test from "node:test";
import assert from "node:assert/strict";
import { coverCandidates, isbnEditions, recoverCoverSources, attachCover } from "../src/covers.js";

test("cover fallbacks use the explicit cover ID and equivalent ISBNs", () => {
  assert.deepEqual(isbnEditions("0-241-25208-3"), ["0241252083", "9780241252086"]);
  assert.deepEqual(isbnEditions("9780241252086"), ["9780241252086", "0241252083"]);
  assert.deepEqual(isbnEditions("invalid"), []);
  const urls = coverCandidates({ coverId: 123, isbn: "0241252083" }, "M");
  assert.equal(urls.length, 3);
  assert.match(urls[0], /\/id\/123-M\.jpg\?default=false$/);
  assert.match(urls[1], /\/isbn\/0241252083-M\.jpg/);
  assert.match(urls[2], /\/isbn\/9780241252086-M\.jpg/);
});

test("cover metadata is limited to verified identifiers, rejects foreign image hosts and is cached", async () => {
  let requests = 0;
  const book = { isbn: "080442957X", sourceKey: "/works/OL900001W" };
  const options = { requestIntervalMs: 0, fetcher: async url => {
    requests++;
    assert.equal(url.origin, "https://openlibrary.org");
    return new Response(JSON.stringify(url.pathname === "/api/books" ? {
      "ISBN:080442957X": { cover: { small: "https://untrusted.invalid/b/id/99-S.jpg" }, identifiers: { openlibrary: ["OL900001M"] } },
    } : { covers: [-1, 456, 456, "bad"] }));
  } };
  const sources = await recoverCoverSources(book, options);
  assert.deepEqual(sources, [{ type: "olid", value: "OL900001M" }, { type: "id", value: 456 }]);
  assert.deepEqual(await recoverCoverSources(book, options), sources);
  assert.equal(requests, 2);
  assert.deepEqual(await recoverCoverSources({ title: "A title", sourceKey: "https://untrusted.invalid" }, options), []);
  assert.equal(requests, 2);
});

class ImageFixture extends EventTarget {
  isConnected = true;
  naturalWidth = 100;
  naturalHeight = 150;
  src = "";
  removed = false;
  remove() { this.removed = true; }
}

test("failed cover images advance to ISBN fallbacks and accept the first real image", () => {
  const image = new ImageFixture();
  let resolved = false;
  attachCover(image, { coverId: 900002, isbn: "9780241252086" }, { onResolved: () => { resolved = true; } });
  assert.match(image.src, /\/id\/900002-M/);
  image.dispatchEvent(new Event("error"));
  assert.match(image.src, /\/isbn\/9780241252086-M/);
  image.dispatchEvent(new Event("load"));
  assert.equal(resolved, true);
  assert.equal(image.removed, false);
});

test("unavailable images and blank pixels leave the designed cover without broken images", async () => {
  const image = new ImageFixture();
  let missing = false;
  attachCover(image, { coverId: 900003 }, { onUnavailable: () => { missing = true; } });
  image.naturalWidth = image.naturalHeight = 1;
  image.dispatchEvent(new Event("load"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(missing, true);
  assert.equal(image.removed, true);
});

test("books without cover identifiers immediately use their designed cover", async () => {
  const image = new ImageFixture();
  image.loading = "lazy";
  let missing = false;
  attachCover(image, {}, { onUnavailable: () => { missing = true; } });
  await new Promise(resolve => queueMicrotask(resolve));
  assert.equal(image.src, "");
  assert.equal(image.removed, true);
  assert.equal(missing, true);
});

test("lazy work-cover recovery observes the visible slot rather than a rotated image", async t => {
  const previous = globalThis.IntersectionObserver;
  const slot = {};
  globalThis.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(target) {
      assert.equal(target, slot);
      queueMicrotask(() => this.callback([{ isIntersecting: true }]));
    }
    disconnect() {}
  };
  t.after(() => { globalThis.IntersectionObserver = previous; });
  const image = new ImageFixture(); image.loading = "lazy";
  attachCover(image, { sourceKey: "/works/OL900050W" }, {
    visibilityTarget: slot, requestIntervalMs: 0,
    fetcher: async () => new Response(JSON.stringify({ covers: [900051] })),
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(image.src, /\/id\/900051-M/);
  assert.equal(image.loading, "eager");
});
