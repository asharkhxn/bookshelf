// Pages cannot set frame-ancestors headers. Keep interactive features out of frames.
// This is a fallback, not a replacement for browser-enforced anti-framing headers.
if (window.self === window.top) {
  await import("./app.js");
} else {
  const message = document.createElement("p");
  message.className = "noscript-message";
  const link = document.createElement("a");
  link.textContent = "Open the bookshelf in its own tab";
  link.href = window.location.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  message.append("For your security, this bookshelf cannot be used inside another page. ", link, ".");
  document.body.replaceChildren(message);
}
