import { validateBook } from "../src/books.js";
import { bookPayload } from "../src/library.js";
import { DatabaseError, requestDatabase } from "../src/database.js";

export async function manageLibrary(payload, { config, fetcher = fetch }) {
  if (!config.supabaseSecretKey)
    throw new DatabaseError("Local library editing is not configured.");
  if (
    !payload || !["upsert", "delete"].includes(payload.operation) ||
    !["read", "recommended"].includes(payload.shelf)
  ) throw new DatabaseError("Invalid save request.", 400);
  let book;
  try { book = validateBook(payload.book, payload.shelf); }
  catch { throw new DatabaseError("Check the book details and try again.", 400); }
  const { data } = await requestDatabase("rpc/manage_library", {
    config,
    key: config.supabaseSecretKey,
    fetcher,
    method: "POST",
    body: {
      p_operation: payload.operation,
      p_shelf: payload.shelf,
      p_book: {
        ...bookPayload(book),
        id: book.id,
        reading_status: book.readingStatus,
        rating: book.rating || null,
        review: book.notes || null,
        recommender_name: book.recommendedBy,
        message: book.note || null,
      },
    },
  });
  return data;
}
