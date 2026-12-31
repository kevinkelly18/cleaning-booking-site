/*
 * Warn (do not silently block) when customer notes look like they contain
 * a door code, alarm code, lockbox code, or similar secret.
 * The owner must confirm before the notes are saved.
 */
(function (root) {
  const CODE_THEN_DIGITS = /\b(code|alarm|lockbox|lock box|key under|garage code|door code|gate code)\b[\s\S]{0,24}\d{2,}/i;

  function notesLookLikeAccessSecret(text) {
    const s = String(text || "");
    if (!s.trim()) return false;
    return CODE_THEN_DIGITS.test(s);
  }

  const api = { notesLookLikeAccessSecret };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingNotes = api;
})(this);
