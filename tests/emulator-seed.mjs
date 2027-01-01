// EMULATOR ONLY. Do not run this against a live Firebase project.
// Fake example customers for local screenshots. These are not real people.
// Usage:
//   firebase emulators:exec --only auth,firestore --project demo-crew "node tests/emulator-seed.mjs"
// Or start the emulators, then: node tests/emulator-seed.mjs

const PROJECT = "demo-crew";
const AUTH = "http://127.0.0.1:9099";
const FIRESTORE = "http://127.0.0.1:8080";
const OWNER_EMAIL = "preview.owner@example.com";
const OWNER_PASSWORD = "PreviewOwner12";
const CLEANER_EMAIL = "preview.cleaner@example.com";
const CLEANER_PASSWORD = "PreviewCleaner12";

async function authJson(path, body) {
  const res = await fetch(AUTH + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(data));
  return data;
}

function fsValue(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsValue) } };
  if (typeof v === "object") {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = fsValue(val);
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

async function listDocs(collection) {
  const url = `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${collection}`;
  const res = await fetch(url, { headers: { Authorization: "Bearer owner" } });
  if (!res.ok) throw new Error(await res.text());
  const data = await res.json();
  return (data.documents || []).map(d => d.name.split("/").pop());
}

async function deleteDoc(path) {
  const url = `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`;
  const res = await fetch(url, { method: "DELETE", headers: { Authorization: "Bearer owner" } });
  if (!res.ok && res.status !== 404) throw new Error(await res.text());
}

async function setDoc(path, data) {
  const fields = {};
  for (const [k, v] of Object.entries(data)) fields[k] = fsValue(v);
  const url = `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(await res.text());
}

async function main() {
  if (!AUTH.includes("127.0.0.1") || !FIRESTORE.includes("127.0.0.1")) {
    throw new Error("Refusing to seed: this script is emulator only.");
  }
  let user;
  try {
    user = await authJson("/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key", {
      email: OWNER_EMAIL,
      password: OWNER_PASSWORD,
      returnSecureToken: true,
    });
  } catch (e) {
    user = await authJson("/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", {
      email: OWNER_EMAIL,
      password: OWNER_PASSWORD,
      returnSecureToken: true,
    });
  }
  const uid = user.localId;
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ localId: uid, emailVerified: true }),
  });

  for (const collection of ["clients", "jobs", "clientAccess", "accessGrants", "jobMoney", "jobClocks", "employees", "shifts", "employeePay", "staff", "invoices", "billingCustomers"]) {
    for (const id of await listDocs(collection)) await deleteDoc(collection + "/" + id);
  }

  const now = new Date().toISOString();
  const meta = { createdAt: now, updatedAt: now, createdBy: uid, updatedBy: uid };

  await setDoc("public/settings", { name: "Kristally Klean", phone: "604-928-5845", email: "kristallyklean@gmail.com" });
  await setDoc("staff/" + OWNER_EMAIL, { role: "owner" });
  await setDoc("members/" + uid, { role: "owner", email: OWNER_EMAIL, ...meta });
  await setDoc("billing/settings", {
    businessName: "Kristally Klean",
    phone: "604-928-5845",
    email: "krista0509@hotmail.com",
    locationLine: "Langley, BC",
    logoPath: "favicon.svg",
    brandColors: { accent: "#1d6b45", lemon: "#f3e2a8", bg: "#f4efe6" },
    paymentInstructions: "Please pay by e-transfer to krista0509@hotmail.com, or by cash or cheque.",
    settingsVersion: 1,
    defaultTerms: "Due on receipt",
    quoteExpiryDays: 30,
    taxEnabled: false,
    taxName: "GST",
    taxRateBps: 500,
    ...meta,
  });

  const services = [
    ["regular", "Regular / standard clean", 1],
    ["deep", "Deep clean", 2],
    ["move", "Move-in / move-out clean", 3],
    ["office", "Office / commercial clean", 4],
    ["windows", "Windows", 5],
  ];
  for (const [id, name, sortOrder] of services) {
    await setDoc("billingServices/" + id, { name, unit: "per hour", taxable: false, active: true, sortOrder, ...meta });
  }

  for (const id of await listDocs("billingCustomers")) {
    if (!["fake-pat", "fake-sam", "fake-riley"].includes(id)) await deleteDoc("billingCustomers/" + id);
  }

  await setDoc("billingCustomers/fake-pat", {
    name: "Pat Example",
    phone: "555-0101",
    email: "pat.example@example.com",
    serviceAddresses: [{ label: "Home", line1: "100 Fake Street", line2: "", city: "Langley" }],
    billingAddress: null,
    notes: "Prefers morning visits. Dog is friendly.",
    archived: false,
    ...meta,
  });
  await setDoc("billingCustomers/fake-sam", {
    name: "Sam Sample",
    phone: "555-0102",
    email: "sam.sample@example.com",
    serviceAddresses: [{ label: "Office", line1: "200 Demo Avenue", line2: "Unit 3", city: "Langley" }],
    billingAddress: { label: "Billing", line1: "200 Demo Avenue", line2: "", city: "Langley" },
    notes: "Door code 4521",
    archived: false,
    ...meta,
  });
  await setDoc("billingCustomers/fake-riley", {
    name: "Riley Demo",
    phone: "555-0103",
    email: "riley.demo@example.com",
    serviceAddresses: [
      { label: "Home", line1: "300 Placeholder Road", line2: "", city: "Langley" },
      { label: "Rental", line1: "12 Sample Lane", line2: "", city: "Langley" },
    ],
    billingAddress: null,
    notes: "",
    archived: false,
    ...meta,
  });

  let cleaner;
  try {
    cleaner = await authJson("/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key", {
      email: CLEANER_EMAIL,
      password: CLEANER_PASSWORD,
      returnSecureToken: true,
    });
  } catch (e) {
    cleaner = await authJson("/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", {
      email: CLEANER_EMAIL,
      password: CLEANER_PASSWORD,
      returnSecureToken: true,
    });
  }
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ localId: cleaner.localId, emailVerified: true }),
  });

  const today = pacificToday();
  const upcoming = shiftYmd(today, 2);
  const codes = {
    doorCode: "4521",
    alarmCode: "9988",
    alarmNotes: "Front panel",
    keyLocation: "Side gate",
    lockbox: "Blue box",
    gateCode: "3344",
    otherNotes: "Dog is friendly",
  };

  await setDoc("employees/maria", { name: "Maria Lopez", phone: "555-0140", active: true, days: [1, 2, 3, 4, 5], from: "08:00", to: "17:00", appEmail: CLEANER_EMAIL });
  await setDoc("staff/" + CLEANER_EMAIL, { role: "cleaner", employeeId: "maria", name: "Maria Lopez" });
  await setDoc("publicCleaners/maria", { name: "Maria", days: [1, 2, 3, 4, 5], fromMin: 480, toMin: 1020, active: true });
  await setDoc("clients/pat", {
    name: "Pat Example",
    phone: "555-0101",
    email: "pat.example@example.com",
    address: "100 Fake Street, Langley",
    access: "",
    petsParking: "Dog in the yard. Park on the street.",
    rate: 140,
    frequency: "Every 2 weeks",
    notes: "Please use the side door.",
    createdAt: now,
    updatedAt: now,
  });
  await setDoc("clientAccess/pat", { ...codes, updatedAt: now, updatedBy: OWNER_EMAIL });
  await setDoc("jobs/today-pat", {
    clientId: "pat",
    date: today,
    start: "10:00",
    duration: 2,
    estimatedMinutes: 210,
    service: "Regular clean",
    staff: ["maria"],
    notes: "Please start with the kitchen.",
    checklist: ["Kitchen", "Bathrooms", "Floors"],
    status: "scheduled",
    site: { name: "Pat Example", phone: "555-0101", address: "100 Fake Street, Langley", petsParking: "Dog in the yard. Park on the street." },
    clientEmail: "pat.example@example.com",
    createdAt: now,
    updatedAt: now,
  });
  await setDoc("jobs/soon-pat", {
    clientId: "pat",
    date: upcoming,
    start: "09:00",
    duration: 2,
    estimatedMinutes: 120,
    service: "Regular clean",
    staff: ["maria"],
    notes: "Bring extra cloths.",
    checklist: ["Kitchen", "Bathrooms"],
    status: "scheduled",
    site: { name: "Pat Example", phone: "555-0101", address: "100 Fake Street, Langley", petsParking: "Dog in the yard. Park on the street." },
    clientEmail: "pat.example@example.com",
    createdAt: now,
    updatedAt: now,
  });
  await setDoc("jobs/done-pat", {
    clientId: "pat",
    date: today,
    start: "09:00",
    duration: 2,
    estimatedMinutes: 90,
    service: "Deep clean",
    staff: ["maria"],
    notes: "",
    checklist: ["Kitchen", "Bathrooms", "Floors"],
    status: "done",
    site: { name: "Pat Example", phone: "555-0101", address: "100 Fake Street, Langley", petsParking: "Dog in the yard. Park on the street." },
    clientEmail: "pat.example@example.com",
    timeLog: {
      start: today + "T17:00:00.000Z",
      end: today + "T19:15:00.000Z",
      workedHours: 2.5,
      note: "Finished the oven.",
      edited: true,
      updatedAt: now,
      updatedBy: CLEANER_EMAIL,
    },
    createdAt: now,
    updatedAt: now,
  });
  await setDoc("jobMoney/today-pat", { price: 140, payment: "", paidAt: "", invoiceId: "" });
  await setDoc("jobMoney/soon-pat", { price: 140, payment: "", paidAt: "", invoiceId: "" });
  await setDoc("jobMoney/done-pat", { price: 180, payment: "", paidAt: "", invoiceId: "" });
  await setDoc("accessGrants/today-pat", {
    jobId: "today-pat",
    clientId: "pat",
    employeeIds: ["maria"],
    date: today,
    ...codes,
    updatedAt: now,
  });

  console.log("Emulator seed ready.");
  console.log("Open admin.html?emulator and tap Invoices");
  console.log("Sign in with", OWNER_EMAIL, "/", OWNER_PASSWORD);
  console.log("Cleaner team.html?emulator", CLEANER_EMAIL, "/", CLEANER_PASSWORD);
}

function pacificToday() {
  const now = new Date();
  const year = now.getUTCFullYear();
  const nthSunday = (monthIndex, nth, hourUtc) => {
    const first = new Date(Date.UTC(year, monthIndex, 1));
    const day = 1 + ((7 - first.getUTCDay()) % 7) + (nth - 1) * 7;
    return Date.UTC(year, monthIndex, day, hourUtc, 0, 0);
  };
  const start = nthSunday(2, 2, 10);
  const end = nthSunday(10, 1, 9);
  const offset = now.getTime() >= start && now.getTime() < end ? -7 : -8;
  const shifted = new Date(now.getTime() + offset * 3600000);
  return shifted.toISOString().slice(0, 10);
}

function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
