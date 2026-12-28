// Only display a cover already identified by the catalogue or saved book.
// Missing or failed covers never trigger ISBN guesses or metadata lookups.
export function attachCover(image, book, { size = "M" } = {}) {
  if (!Number.isSafeInteger(book.coverId) || book.coverId < 1) return false;
  const safeSize = ["S", "M", "L"].includes(size) ? size : "M";
  image.style.opacity = "0";
  image.referrerPolicy = "no-referrer";
  image.decoding = "async";
  const cleanup = () => {
    image.removeEventListener("load", loaded);
    image.removeEventListener("error", failed);
  };
  function failed() { cleanup(); image.remove(); }
  function loaded() {
    cleanup();
    if (image.naturalWidth <= 1 || image.naturalHeight <= 1) image.remove();
    else image.style.opacity = "";
  }
  image.addEventListener("load", loaded);
  image.addEventListener("error", failed);
  image.src = `https://covers.openlibrary.org/b/id/${book.coverId}-${safeSize}.jpg?default=false`;
  return true;
}
