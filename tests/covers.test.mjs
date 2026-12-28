import test from "node:test";
import assert from "node:assert/strict";
import { attachCover } from "../src/covers.js";

class ImageFixture extends EventTarget {
  style = {};
  src = "";
  naturalWidth = 200;
  naturalHeight = 300;
  removed = false;
  remove() { this.removed = true; }
}

test("known catalogue covers stay hidden until a real image loads", () => {
  const image = new ImageFixture();
  assert.equal(attachCover(image, { coverId: 123 }, { size: "L" }), true);
  assert.equal(image.src, "https://covers.openlibrary.org/b/id/123-L.jpg?default=false");
  assert.equal(image.style.opacity, "0");
  image.dispatchEvent(new Event("load"));
  assert.equal(image.style.opacity, "");
  assert.equal(image.removed, false);
});

test("missing cover IDs never try ISBNs or work metadata", () => {
  for (const coverId of [undefined, null, 0, -1, "123", Number.MAX_SAFE_INTEGER + 1]) {
    const image = new ImageFixture();
    assert.equal(attachCover(image, { coverId, isbn: "9780735211292", sourceKey: "/works/OL1W" }), false);
    assert.equal(image.src, "");
  }
});

test("failed and blank covers disappear without retries or broken icons", () => {
  const failed = new ImageFixture();
  attachCover(failed, { coverId: 123, isbn: "9780735211292" });
  const original = failed.src;
  failed.dispatchEvent(new Event("error"));
  assert.equal(failed.removed, true);
  assert.equal(failed.style.opacity, "0");
  assert.equal(failed.src, original);
  const blank = new ImageFixture();
  attachCover(blank, { coverId: 124 });
  blank.naturalWidth = blank.naturalHeight = 1;
  blank.dispatchEvent(new Event("load"));
  assert.equal(blank.removed, true);
  assert.equal(blank.style.opacity, "0");
});
