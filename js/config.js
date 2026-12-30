/*
 * Paste your Firebase web app settings here.
 * Firebase console → Project settings → General → Your apps → Web app → "SDK setup and configuration" → Config.
 * These values are meant to be public; the security rules in firestore.rules protect your data.
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyAcdoCC9sSagYdmJNd9BerTObG50HVXxRU",
  authDomain: "kristally-klean.firebaseapp.com",
  projectId: "kristally-klean",
  storageBucket: "kristally-klean.firebasestorage.app",
  messagingSenderId: "827986917812",
  appId: "1:827986917812:web:c18c7b334d6872d25a5ae1",
};

/*
 * Homepage reviews. Leave this list empty until a real customer review exists.
 * To turn the Reviews section on, add real reviews only, for example:
 *   window.SITE_REVIEWS = [
 *     { name: "First name", text: "What they wrote", area: "Willoughby" }
 *   ];
 * Optional fields: date (as the customer wrote it, or YYYY-MM-DD) and stars
 * (1 to 5, only if that customer actually gave a rating).
 * You can also add, edit, or remove reviews in admin.html. Those save to
 * Firestore at public/settings without changing the other business settings.
 * Do not add sample, placeholder, invented, or made-up star ratings.
 */
window.SITE_REVIEWS = [];

/*
 * Google review URL. The "Leave us a Google review" button shows when this is set.
 * Leave this empty to hide the button.
 */
window.GOOGLE_REVIEW_URL = "https://g.page/r/CbIDSxa7Z3y1EBI/review";

/*
 * Google Analytics 4 measurement ID (looks like "G-XXXXXXXXXX").
 * Leave empty for no tracking at all. See README "Analytics and Search Console".
 */
window.GA_MEASUREMENT_ID = "";

/*
 * Google Search Console verification token (the content value from the
 * HTML-tag verification method). Leave empty to skip. See README.
 */
window.GOOGLE_SITE_VERIFICATION = "";

/* Shared start-up used by both pages. */
window.startFirebase = function () {
  const cfg = window.FIREBASE_CONFIG;
  const emulator = /[?&]emulator\b/.test(location.search);
  if (!emulator && (!cfg || String(cfg.apiKey).startsWith("PASTE"))) return null;
  const app = firebase.initializeApp(emulator ? { apiKey: "demo-key", projectId: "demo-crew", authDomain: "localhost" } : cfg);
  const db = firebase.firestore();
  if (emulator) {
    db.useEmulator("localhost", 8080);
    if (firebase.auth) firebase.auth().useEmulator("http://localhost:9099");
  }
  return { app, db };
};
