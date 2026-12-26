# Ashar’s Bookshelf

[Visit the website](https://asharkhxn.github.io/bookshelf/)

Use Node.js 20 or later. The project has no npm dependencies.

```sh
npm run dev      # Start the local site
npm run check    # Check JavaScript syntax
npm test         # Run tests
npm run build    # Build the static site in dist/
npm run preview  # Preview the built site
```

The shelves start empty. No database or local collection files are required.
Connect future book storage through `loadLibrary` and `saveBook` in
`src/library.js`. Existing browsing and recommendation UI is retained; local
editing stays disabled until storage is configured.
