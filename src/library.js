import { validateBook } from "./books.js";
import { repository } from "./config.js";
export const storageNotConfigured = "Book storage is not configured yet.";

// Replace this loader when the database is connected.
export async function loadLibrary() {
  return {
    read: [],
    recommended: [],
    editable: false,
  };
}
export async function saveBook() {
  throw Error(storageNotConfigured);
}
export function recommendationURL(value) {
  const book = validateBook(value, "recommended");
  const url = new URL(`https://github.com/${repository}/issues/new`);
  url.searchParams.set("title", `Book recommendation: ${book.title}`);
  const body = [
    `## Book recommendation`,
    `**Title:** ${book.title}`,
    `**Author:** ${book.author}`,
    `**ISBN:** ${book.isbn || "Not provided"}`,
    `**Genre:** ${book.genre}`,
    `**Recommended by:** ${book.recommendedBy}`,
    ``,
    `### Why I recommend it`,
    book.note || "No note provided.",
    ``,
    `---`,
    `Submitted from Ashar’s Bookshelf. Please review before adding to the recommendation shelf.`,
  ].join("\n");
  url.searchParams.set("body", body);
  return url.href;
}
