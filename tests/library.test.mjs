import test from "node:test";
import assert from "node:assert/strict";
import { loadLibrary, saveBook } from "../src/library.js";

test("loads empty shelves without requesting collection files or an API", async (t) => {
  const fetcher = t.mock.method(globalThis, "fetch", () => {
    throw Error("Unexpected network request.");
  });
  assert.deepEqual(await loadLibrary(), {
    read: [],
    recommended: [],
    editable: false,
  });
  assert.equal(fetcher.mock.callCount(), 0);
});

test("saving stays unavailable until book storage is configured", async () => {
  await assert.rejects(saveBook(), /Book storage is not configured yet/);
});
