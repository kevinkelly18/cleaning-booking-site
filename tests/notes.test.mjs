// Client-side notes check: warn when notes look like they contain an access code.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const N = createRequire(import.meta.url)("../js/billing/notes.js");

test("plain notes do not look like a code", () => {
  assert.equal(N.notesLookLikeAccessSecret(""), false);
  assert.equal(N.notesLookLikeAccessSecret("Prefers morning visits. Dog is friendly."), false);
  assert.equal(N.notesLookLikeAccessSecret("Please use the side gate."), false);
});

test("warns when notes mention a code word followed by digits", () => {
  assert.equal(N.notesLookLikeAccessSecret("Door code 4521"), true);
  assert.equal(N.notesLookLikeAccessSecret("alarm 9988 after 6"), true);
  assert.equal(N.notesLookLikeAccessSecret("lockbox 12"), true);
  assert.equal(N.notesLookLikeAccessSecret("key under mat 4411"), true);
  assert.equal(N.notesLookLikeAccessSecret("garage code 7788"), true);
});

test("a code word without digits does not trigger the warning", () => {
  assert.equal(N.notesLookLikeAccessSecret("Ask about the alarm when you arrive."), false);
});
