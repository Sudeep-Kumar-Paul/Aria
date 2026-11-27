/**
 * Tests for the window/permission policy the Electron shell enforces.
 *
 * Run with `npm run test:desktop`. Deliberately requires no Electron: the
 * decisions being checked are pure functions precisely so they can be verified
 * without a display, a GPU or a 100 MB download.
 *
 * The cases below are the ones that matter. If the auth allowlist is too narrow,
 * Google sign-in silently stops working; if it's too broad, any page Aria links
 * to can open a window inside the app's own session. If the user-agent rewrite
 * misses, Google rejects the sign-in with `disallowed_useragent` and the error
 * gives no hint as to why.
 */

const assert = require("assert");
const { isAuthPopup, isAppUrl, browserLikeUserAgent } = require("../electron/window-policy.cjs");

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}\n         ${err.message}`);
  }
}

console.log("\nsign-in popups that must be allowed");
for (const url of [
  "https://accounts.google.com/o/oauth2/auth?client_id=x",
  "https://apis.google.com/js/api.js",
  "https://aria-ff68c.firebaseapp.com/__/auth/handler?providerId=google.com",
  "https://aria-ff68c.web.app/__/auth/handler",
]) {
  check(url.slice(0, 62), () => assert.strictEqual(isAuthPopup(url), true));
}

console.log("\nwindows that must NOT get the app's session");
for (const url of [
  // Lookalike host — the reason this matches on hostname, not substring.
  "https://accounts.google.com.evil.tld/o/oauth2/auth",
  "https://evil.tld/?next=https://accounts.google.com",
  "https://notfirebaseapp.com/__/auth/handler",
  // Protocol downgrade of an otherwise-valid host.
  "http://accounts.google.com/o/oauth2/auth",
  // Ordinary links Aria might surface: these belong in the real browser.
  "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "https://github.com/",
  "file:///C:/Windows/System32/cmd.exe",
  "javascript:alert(1)",
  "not a url at all",
  "",
]) {
  check(`rejects ${JSON.stringify(url).slice(0, 54)}`, () =>
    assert.strictEqual(isAuthPopup(url), false),
  );
}

console.log("\napp-origin recognition (gates mic and camera)");
check("accepts the locally served app", () =>
  assert.strictEqual(isAppUrl("http://localhost:41207/", "localhost"), true),
);
check("accepts it on any port", () =>
  assert.strictEqual(isAppUrl("http://localhost:3000/index.html", "localhost"), true),
);
check("rejects a remote origin asking for the microphone", () =>
  assert.strictEqual(isAppUrl("https://evil.tld/", "localhost"), false),
);
check("rejects a hostname that merely ends in localhost", () =>
  assert.strictEqual(isAppUrl("http://notlocalhost/", "localhost"), false),
);
check("rejects malformed input", () =>
  assert.strictEqual(isAppUrl("¬¬¬", "localhost"), false),
);

console.log("\nuser agent must not look embedded");
const REAL_ELECTRON_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Aria/1.0.0 Chrome/130.0.6723.59 Electron/33.2.0 Safari/537.36";
const cleaned = browserLikeUserAgent(REAL_ELECTRON_UA, "Aria");

check("no Electron/ token survives", () => assert.ok(!/Electron\//.test(cleaned)));
check("no app-name token survives", () => assert.ok(!/Aria\//.test(cleaned)));
check("still identifies as Chrome", () => assert.ok(/Chrome\/130\.0\.6723\.59/.test(cleaned)));
check("still identifies as Windows", () => assert.ok(/Windows NT 10\.0; Win64; x64/.test(cleaned)));
check("no double spaces left behind", () => assert.ok(!/ {2}/.test(cleaned)));
check("an app name with regex characters is escaped, not interpreted", () => {
  const ua = browserLikeUserAgent("Mozilla/5.0 A.B/1.0 Chrome/130", "A.B");
  assert.ok(!/A\.B\//.test(ua), "should strip the literal name");
  assert.ok(/Chrome\/130/.test(ua));
  // A regex-injecting name must not eat an unrelated token.
  const ua2 = browserLikeUserAgent("Mozilla/5.0 AxB/1.0 Chrome/130", "A.B");
  assert.ok(/AxB\/1\.0/.test(ua2), "'.' must not match 'x'");
});

console.log(
  failed
    ? `\n${failed} failed, ${passed} passed\n`
    : `\nAll ${passed} desktop policy checks passed.\n`,
);
process.exit(failed ? 1 : 0);
