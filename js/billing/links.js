/*
 * Customer quote links. The token is 32 random bytes from crypto.getRandomValues
 * (256 bits), written as hex. The public page may read one link by token and
 * may only accept or decline it. It never writes quotes or invoices.
 */
(function (root) {
  function newToken() {
    const bytes = new Uint8Array(32);
    const cryptoObj = (typeof crypto !== "undefined" && crypto.getRandomValues)
      ? crypto
      : null;
    if (!cryptoObj) throw new Error("Secure random numbers are not available");
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  }

  function quoteUrl(token, loc) {
    const here = loc || (typeof location !== "undefined" ? location : { href: "https://example.com/admin.html", search: "" });
    const url = new URL("quote.html", here.href);
    url.searchParams.set("t", token);
    if (/[?&]emulator\b/.test(here.search || "")) url.searchParams.set("emulator", "1");
    return url.toString();
  }

  const api = { newToken, quoteUrl };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingLinks = api;
})(this);
