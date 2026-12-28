// Address bar rules: what counts as a URL, how searches are built, how addresses are displayed.

export const ENGINES = [
  { name: "Startpage", search: "https://www.startpage.com/sp/search?query=", logo: "startpage.png" },
  { name: "DuckDuckGo", search: "https://duckduckgo.com/?q=", logo: "duckduckgo.png" },
  { name: "Google", search: "https://www.google.com/search?q=", logo: "google.png" },
  { name: "Yahoo", search: "https://search.yahoo.com/search?p=", logo: "yahoo.png" },
  { name: "Qwant", search: "https://www.qwant.com/?q=", logo: "qwant.png" },
];

function looksLikeUrl(q) {
  if (q.includes(" ") && !q.includes("://")) {
    return false;
  }
  return /^https?:\/\//i.test(q) || /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(q);
}

/** Text typed in the address bar -> address to open. */
export function resolveInput(q, engine) {
  if (/^(about|moz-extension|view-source):\S+$/i.test(q)) {
    return q;
  }
  if (!looksLikeUrl(q)) {
    const escaped = encodeURIComponent(q.toWellFormed()).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
    return ENGINES[engine].search + escaped;
  }
  return q.includes("://") ? q : `https://${q}`;
}

/** Short form shown when the address bar is not focused: host without "www.", then the path. */
export function displayUrl(url) {
  const parts = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)(.*)$/is.exec(url);
  if (!parts) {
    return url;
  }
  const authority = parts[1].split("@").pop();
  const host = (/^\[.*\]/.exec(authority) || [authority.split(":")[0]])[0].replace(/^www\./i, "");
  return parts[2] === "/" ? host : host + parts[2];
}
