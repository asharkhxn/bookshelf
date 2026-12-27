import test from "node:test";
import assert from "node:assert/strict";
import { editDistance, matchScore, spellingQuery, searchWords } from "../src/search.js";

test("spelling correction handles transposed, doubled and missing letters", () => {
  assert.equal(editDistance("atmoic", "atomic"), 1);
  assert.equal(editDistance("habbits", "habits"), 1);
  assert.equal(editDistance("pottr", "potter"), 1);
  const query = spellingQuery("atmoic habbits");
  assert.match(query, /\batomic\b/);
  assert.match(query, /\bhabits\b/);
  assert.match(spellingQuery("pottr"), /\bpotter\b/);
  assert.ok(spellingQuery("abcdefghijklmnop abcdefghijklmnop abcdefghijklmnop").length < 3600);
});

test("ranking recognizes close spellings, accents and partial words without accepting unrelated titles", () => {
  const book = { title: "Atomic Habits", author: "James Clear" };
  assert.equal(matchScore(book, "atomic habits"), 1);
  assert.ok(matchScore(book, "atmoic habbits") > 0.7);
  assert.equal(matchScore(book, "completely different"), 0);
  assert.equal(matchScore({ title: "The Alchemist", author: "Paulo Coelho" }, "alchem"), 1);
  assert.deepEqual(searchWords("Jalāl — MUḤAMMAD"), ["jalal", "muhammad"]);
});
