/**
 * Guards the promise that every email address has its own isolated memory.
 *
 * Run with `npm run check:isolation`. No network, no emulator, no Firebase
 * project — it reads App.tsx and firestore.rules and checks them against each
 * other, so it works in CI and on a plane.
 *
 * It exists because the failures it catches are all *silent*. Nothing throws
 * when a security rule denies a delete, when a subcollection has no rule at
 * all, or when the local file list holds a document id that was never real.
 * The app keeps rendering, the button keeps animating, and the data stays
 * exactly where the user thinks they deleted it from. Each check below is a
 * mistake that was actually made in this file at some point.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
const rules = fs.readFileSync(path.join(root, "firestore.rules"), "utf8");

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${ok ? "" : `\n         ${detail}`}`);
}

// ── Which collections does the app actually touch? ─────────────────────────
// accountPath() is the single chokepoint for every per-user path, so the union
// type in its signature is the authoritative list. If someone adds a fourth
// collection there, this script starts demanding a rule for it.
const signature = app.match(/accountPath\s*=\s*\(sub:\s*([^)]+)\)/);
check("accountPath declares its collections as a union type", !!signature,
  "the check below can't know what to verify without it");

const used = [...(signature?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
console.log(`\n  app stores per-account data in: ${used.join(", ") || "(none found)"}\n`);

// ── Rules coverage, per collection ─────────────────────────────────────────
for (const name of used) {
  const block = rules.match(
    new RegExp(`match /${name}/\\{[^}]+\\}\\s*\\{([\\s\\S]*?)\\n      \\}`),
  );

  // Firestore rules do NOT cascade into subcollections. A missing block does
  // not inherit the parent's permission — it denies everything.
  check(`/${name} has its own match block`, !!block,
    "rules do not cascade; without its own block this collection is fully denied");
  if (!block) continue;

  const body = block[1];
  const granted = [...body.matchAll(/allow ([a-z, ]+):\s*if([^;]*);/g)].map(([, verbs, cond]) => ({
    verbs: verbs.split(",").map((v) => v.trim()),
    cond,
  }));

  check(`/${name} grants read to the owner`, /allow read:\s*if isOwner\(userId\)/.test(body));

  // The delete trap. `allow write` covers create, update AND delete, but on a
  // delete there is no incoming document, so `request.resource` is null.
  // Dereferencing it raises an evaluation error, which Firestore treats as a
  // denial. Written as a single `write` rule with a payload check, every delete
  // is refused — and the in-app "delete my memories" button reports success
  // while the data stays put.
  const deletes = granted.filter((r) => r.verbs.includes("delete") || r.verbs.includes("write"));
  check(`/${name} grants delete`, deletes.length > 0);
  for (const rule of deletes) {
    check(
      `/${name} delete rule never dereferences request.resource`,
      !/request\.resource/.test(rule.cond),
      `"allow ${rule.verbs.join(", ")}" reads request.resource, which is null on a delete, ` +
        `so every delete is denied. Split it: "allow create, update: <payload check>" ` +
        `plus "allow delete: if isOwner(userId)".`,
    );
    check(`/${name} delete still requires ownership`, /isOwner\(userId\)/.test(rule.cond));
  }

  // Conversely, creates must keep validating the payload, or one account could
  // write a document stamped with another account's userId.
  const creates = granted.filter((r) => r.verbs.includes("create") || r.verbs.includes("write"));
  check(
    `/${name} validates the payload on create`,
    creates.length > 0 && creates.every((r) => /request\.resource|isValid/.test(r.cond)),
    "without this, a document can be written claiming to belong to another account",
  );
}

// ── Global rule shape ──────────────────────────────────────────────────────
check("no recursive {document=**} wildcard", !/\{document=\*\*\}/.test(rules),
  "a recursive wildcard would grant access below the per-account scope");

// ── Every path in the app is account-scoped ────────────────────────────────
const paths = [...app.matchAll(/(?:collection|doc)\(db,\s*([^)]+)\)/g)].map((m) => m[1].trim());
const unscoped = paths.filter(
  (p) => !/\bpath\b|\bdir\b|historyPath|memoriesPath|filesPath|"users",\s*(currentUser|user)\.uid/.test(p),
);
check(`all ${paths.length} Firestore paths are account-scoped`, unscoped.length === 0,
  `un-scoped: ${unscoped.join(" | ")}`);

// ── Optimistic UI must carry real document ids ─────────────────────────────
// Pushing a synthesised id into local state makes the delete button resolve to
// a document that does not exist, so the real one quietly survives.
check("no synthesised Date.now() document ids", !/id:\s*Date\.now\(\)\.toString\(\)/.test(app),
  "use the id returned by addDoc, or later deletes will miss");

// ── Sign-out must tear the session down, not just clear state ──────────────
// This branch runs for sign-outs the logout button isn't involved in: another
// tab, an expired token, a disabled account. If it leaves the Live API socket
// open, the next person to sign in talks into the previous account's session.
const signedOutBranch = app.match(/if \(!currentUser\) \{([\s\S]*?)\n      \}/);
check("the sign-out branch exists", !!signedOutBranch);
if (signedOutBranch) {
  const body = signedOutBranch[1];
  for (const [what, pattern] of [
    ["disconnects the live session", /liveSessionRef\.current\?\.disconnect\(\)/],
    ["stops the microphone", /stopCapturing\(\)/],
    ["drops the server-side key", /clearSession\(\)/],
    ["clears the transcript", /setTranscript\(null\)/],
    ["clears the history panel", /setHistory\(\[\]\)/],
    ["clears the file panel", /setFiles\(\[\]\)/],
    ["clears the error banner", /setError\(null\)/],
  ]) {
    check(`sign-out ${what}`, pattern.test(body),
      "otherwise the previous account's data outlives their session");
  }
}

console.log(
  failures
    ? `\n${failures} problem(s) found — per-account isolation is not intact.\n`
    : "\nAll isolation checks passed.\n",
);
process.exit(failures ? 1 : 0);
