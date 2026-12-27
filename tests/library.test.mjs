import test from "node:test";
import assert from "node:assert/strict";
import { loadLibrary, loadPage, saveBook } from "../src/library.js";
import { requestDatabase } from "../src/database.js";

const config = {
  supabaseUrl: "https://example.supabase.co",
  supabasePublishableKey: "sb_publishable_test",
  localEditor: false,
};
const book = {
  id: "10000000-0000-4000-8000-000000000001",
  title: "A book", author: "An author", genre: "Fiction", isbn: "",
  reading_status: "reading", rating: 4, review: "My thoughts",
  created_at: "2026-12-27T10:00:00.123456+00:00",
};
const recommendation = {
  id: "20000000-0000-4000-8000-000000000001",
  recommender_name: "Alex", message: "Worth reading", book,
  created_at: book.created_at,
};
function response(rows, total = Array.isArray(rows) ? rows.length : 1) {
  return new Response(JSON.stringify(rows), {
    headers: { "content-range": `0-${Math.max(0, (Array.isArray(rows) ? rows.length : 1) - 1)}/${total}` },
  });
}

test("loads stored library books and multiple recommendations with distinct identities", async () => {
  const requests = [];
  const result = await loadLibrary({ config, fetcher: async (url, options) => {
    requests.push(url);
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.equal(options.headers.apikey, config.supabasePublishableKey);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(url.searchParams.get("limit"), "24");
    if (url.pathname.endsWith("/books")) {
      assert.equal(url.searchParams.get("reading_status"), "not.is.null");
      return response([book]);
    }
    assert.match(url.searchParams.get("select"), /book:books!inner/);
    return response([recommendation, { ...recommendation, id: "20000000-0000-4000-8000-000000000002" }]);
  } });
  assert.equal(requests.length, 2);
  assert.equal(result.read[0].readingStatus, "reading");
  assert.equal(result.read[0].notes, "My thoughts");
  assert.equal(result.recommended[0].id, recommendation.id);
  assert.equal(result.recommended[0].recommendedBy, "Alex");
  assert.equal(result.recommended.length, 2);
  assert.equal(result.editable, false);
  assert.deepEqual(result.counts, { read: 1, recommended: 2 });
});

test("uses bounded cursor pages and preserves sub-millisecond timestamps", async () => {
  const rows = Array.from({ length: 24 }, (_, index) => ({
    ...book, id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  }));
  const first = await loadPage("read", { config, fetcher: async () => response(rows, 100) });
  assert.equal(first.cursor.createdAt, book.created_at);
  assert.equal(first.count, 100);
  await loadPage("read", { config, cursor: first.cursor, fetcher: async url => {
    assert.match(url.searchParams.get("or"), /123456\+00:00/);
    assert.match(url.searchParams.get("or"), /id\.lt\./);
    return response([], 0);
  } });
  await assert.rejects(loadPage("read", { config, cursor: { id: "invalid", createdAt: "invalid" } }), /cursor/);
});

test("filters and searches all stored records in the database", async () => {
  await loadPage("recommended", { config, query: "title & author", genre: "Fiction", fetcher: async url => {
    assert.equal(url.searchParams.get("book.genre"), "eq.Fiction");
    assert.equal(url.searchParams.get("book.search_document"), "fts(simple).title:* & author:*");
    return response([recommendation]);
  } });
  let requested = false;
  const empty = await loadPage("read", { config, query: "!!!", fetcher: async () => { requested = true; } });
  assert.equal(requested, false);
  assert.deepEqual(empty.books, []);
});

test("visitor submission calls the atomic RPC without personal-library fields", async () => {
  const value = { ...book, id: recommendation.id, recommendedBy: "Alex", note: "Worth reading", rating: 5, notes: "Private input" };
  const saved = await saveBook("upsert", "recommended", value, { config, fetcher: async (url, options) => {
    assert.equal(url.pathname, "/rest/v1/rpc/submit_recommendation");
    const body = JSON.parse(options.body);
    assert.equal(body.p_submission_id, recommendation.id);
    assert.equal(body.p_recommender_name, "Alex");
    assert.equal(body.p_message, "Worth reading");
    assert.equal(Object.hasOwn(body.p_book, "rating"), false);
    assert.equal(Object.hasOwn(body.p_book, "review"), false);
    assert.equal(Object.hasOwn(body.p_book, "reading_status"), false);
    return response({ id: recommendation.id, book_id: book.id });
  } });
  assert.equal(saved.id, recommendation.id);
});

test("owner changes use the local endpoint while public owner writes are rejected", async () => {
  await saveBook("upsert", "read", book, { config: { ...config, localEditor: true }, fetcher: async (url, options) => {
    assert.ok(url.pathname.endsWith("/api/library"));
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.deepEqual(Object.keys(options.headers), ["Content-Type"]);
    assert.equal(JSON.parse(options.body).shelf, "read");
    return response({ id: book.id });
  } });
  const fetcher = async () => { throw Error("Unexpected request"); };
  await assert.rejects(saveBook("upsert", "read", book, { config, fetcher }), /local development server/);
  await assert.rejects(saveBook("delete", "recommended", { ...book, recommendedBy: "Alex" }, { config, fetcher }), /local development server/);
});

test("missing configuration and database errors are clear without exposing internals", async () => {
  await assert.rejects(loadLibrary({ config: {} }), /Supabase is not configured/);
  await assert.rejects(requestDatabase("books", { config, fetcher: async () =>
    new Response(JSON.stringify({ code: "XX000", message: "internal database details", details: "sensitive record" }), { status: 500 }),
  }), error => !error.message.includes("internal") && !error.message.includes("sensitive"));
  await assert.rejects(requestDatabase("books", { config, fetcher: async () =>
    new Response(JSON.stringify({ code: "PT429" }), { status: 429 }),
  }), error => error.status === 429);
  await assert.rejects(loadPage("read", { config, fetcher: async () => response({ bad: "shape" }) }), /invalid book list/);
});

test("fuzzy results keep recommendation identities, genre filters and cursor pagination", async () => {
  const calls = [];
  const rows = Array.from({ length: 24 }, (_, index) => ({
    ...recommendation, id: `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  }));
  const options = { config, query: "aothor", genre: "Fiction", fetcher: async url => {
    calls.push(url);
    if (!url.pathname.includes("rpc/")) return response([]);
    assert.equal(url.pathname, "/rest/v1/rpc/search_book_recommendations");
    assert.equal(url.searchParams.get("p_query"), "aothor");
    assert.equal(url.searchParams.get("book.genre"), "eq.Fiction");
    assert.equal(url.searchParams.has("book.search_document"), false);
    return response(rows, 30);
  } };
  const first = await loadPage("recommended", options);
  assert.equal(first.approximate, true);
  assert.equal(first.books[0].id, rows[0].id);
  assert.equal(first.cursor.searchMode, "fuzzy");
  assert.equal(calls.length, 2);
  await loadPage("recommended", { ...options, cursor: first.cursor });
  assert.equal(calls.length, 3);
  assert.ok(calls[2].searchParams.has("or"));
});

test("ISBN lookups never replace digits with fuzzy matches", async () => {
  let calls = 0;
  const result = await loadPage("read", { config, query: "9780735211292", fetcher: async url => {
    calls++;
    assert.equal(url.pathname, "/rest/v1/books");
    return response([]);
  } });
  assert.equal(calls, 1);
  assert.equal(result.approximate, false);
});
