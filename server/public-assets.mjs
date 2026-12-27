// Only these files may be served or published. Keep server code outside this list.
export const publicAssets = Object.freeze([
  "index.html",
  "src/app.js",
  "src/bootstrap.js",
  "src/books.js",
  "src/catalogue.js",
  "src/covers.js",
  "src/open-library.js",
  "src/search.js",
  "src/config.js",
  "src/database.js",
  "src/library.js",
  "src/styles.css",
  "src/favicon.svg",
]);

export function versionedAsset(path, version) {
  return path.replace(/\.(js|css|svg)$/, `.${version}.$1`);
}

export function originalAsset(path) {
  return path.replace(/\.[a-f0-9]{12}(?=\.(?:js|css|svg)$)/, "");
}
