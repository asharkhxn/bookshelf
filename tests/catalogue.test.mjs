import test from "node:test";
import assert from "node:assert/strict";
import { searchCatalogue as queryCatalogue } from "../src/catalogue.js";
const searchCatalogue = (query, options = {}) =>
  queryCatalogue(query, { requestIntervalMs: 0, ...options });
test("searches real metadata, limits fields, and normalizes results", async () => {
  const books = await searchCatalogue("9780735211292", {
    fetcher: async (url) => {
      assert.equal(url.origin, "https://openlibrary.org");
      assert.equal(url.searchParams.get("q"), "isbn:9780735211292");
      assert.equal(url.searchParams.get("limit"), "8");
      return {
        ok: true,
        json: async () => ({
          docs: [
            {
              title: "Atomic Habits",
              author_name: ["James Clear"],
              cover_i: 123,
              key: "/works/OL1W",
              isbn: ["invalid", "9780735211292"],
              subject: ["Self-help"],
            },
          ],
        }),
      };
    },
  });
  assert.equal(books[0].genre, "Nonfiction");
  assert.equal(books[0].isbn, "9780735211292");
  assert.equal(books[0].sourceKey, "/works/OL1W");
});
test("handles errors and malformed service responses", async () => {
  await assert.rejects(searchCatalogue("x"), /two characters/);
  await assert.rejects(
    searchCatalogue("rate-limit-test", {
      fetcher: async () => ({ ok: false, status: 429 }),
    }),
    /busy/,
  );
  await assert.rejects(
    searchCatalogue("invalid-response-test", {
      fetcher: async () => ({ ok: true, json: async () => ({}) }),
    }),
    /invalid response/,
  );
  await assert.rejects(
    searchCatalogue("offline-test", {
      fetcher: async () => {
        throw Error("Network unavailable");
      },
    }),
    /Network/,
  );
});

test("handles incomplete catalogue metadata without breaking the result list", async () => {
  const books = await searchCatalogue("incomplete-metadata-regression", {
    fetcher: async () => ({
      ok: true,
      json: async () => ({
        docs: [
          null,
          { title: "" },
          {
            title: "A title",
            author_name: "Not an array",
            isbn: "invalid",
            subject: "invalid",
            cover_i: -1,
          },
          {
            title: "Another title",
            author_name: [null, "An author"],
            isbn: [123, "9780735211292"],
            subject: [null, "Fantasy"],
          },
        ],
      }),
    }),
  });
  assert.equal(books.length, 2);
  assert.equal(books[0].author, "Unknown author");
  assert.equal(books[0].isbn, "");
  assert.equal(books[0].coverId, null);
  assert.equal(books[1].author, "An author");
  assert.equal(books[1].isbn, "9780735211292");
  assert.equal(books[1].genre, "Fantasy");
});
test("cancelled searches do not fetch or reuse a cached response", async () => {
  const controller = new AbortController();
  controller.abort();
  let requested = false;
  await assert.rejects(
    searchCatalogue("9780735211292", {
      signal: controller.signal,
      fetcher: async () => {
        requested = true;
      },
    }),
    { name: "AbortError" },
  );
  assert.equal(requested, false);
});

test("shows the English edition title and matching cover instead of the original-language work title", async () => {
  const books = await searchCatalogue("the alchemist paulo coelho", {
    fetcher: async (url) => {
      assert.equal(url.searchParams.get("lang"), "en");
      assert.equal(url.searchParams.get("q"), "the alchemist paulo coelho*");
      return {
        ok: true,
        json: async () => ({
          docs: [
            {
              title: "O Alquimista",
              author_name: ["Paulo Coelho"],
              key: "/works/OL796465W",
              cover_i: 7414780,
              isbn: ["9780061122415"],
              editions: {
                docs: [
                  {
                    title: "The Alchemist",
                    language: ["eng"],
                    cover_i: 15121528,
                    isbn: ["9780061122415"],
                  },
                ],
              },
            },
          ],
        }),
      };
    },
  });
  assert.equal(books[0].title, "The Alchemist");
  assert.equal(books[0].author, "Paulo Coelho");
  assert.equal(books[0].coverId, 15121528);
  assert.equal(books[0].isbn, "9780061122415");
  assert.equal(books[0].relatedMatch, false);
});
test("returns clearly marked related matches when a mistyped final keyword hides the book", async () => {
  const queries = [];
  const books = await searchCatalogue("the alchemist paulo coleha", {
    fetcher: async (url) => {
      queries.push(url.searchParams.get("q"));
      return {
        ok: true,
        json: async () => ({
          docs:
            queries.length === 1
              ? []
              : [{ title: "The Alchemist", author_name: ["Paulo Coelho"] }],
        }),
      };
    },
  });
  assert.deepEqual(queries, [
    "the alchemist paulo coleha*",
    "the alchemist paulo",
  ]);
  assert.equal(books[0].title, "The Alchemist");
  assert.equal(books[0].relatedMatch, true);
});
test("keeps graphic novels distinguishable when their edition has the same title as the original novel", async () => {
  const books = await searchCatalogue("alchemist graphic novel", {
    fetcher: async () => ({
      ok: true,
      json: async () => ({
        docs: [
          {
            title: "The Alchemist Graphic Novel",
            author_name: ["Paulo Coelho"],
            editions: { docs: [{ title: "The Alchemist", language: ["eng"] }] },
          },
        ],
      }),
    }),
  });
  assert.equal(books[0].title, "The Alchemist Graphic Novel");
});
