/**
 * The two decisions in the Electron shell that are easy to get subtly wrong,
 * pulled out of main.cjs so they can be tested without launching Electron.
 *
 * Both are security-relevant. `isAuthPopup` decides which pages are allowed to
 * open a window with the app's own session; too narrow and Google sign-in stops
 * working, too broad and any page Aria links to can open one. `browserLikeUserAgent`
 * decides whether Google will talk to us at all.
 */

/**
 * Hosts permitted to open their own window.
 *
 * `signInWithPopup` genuinely needs a popup: it hands the OAuth flow to Google
 * and waits for a postMessage back through `window.opener`. Denying it breaks
 * sign-in outright, and diverting it to the system browser breaks it in a
 * subtler way, because the opener relationship is lost and the reply has
 * nowhere to land.
 */
const AUTH_HOSTS = new Set([
  "accounts.google.com",
  "apis.google.com",
  "accounts.youtube.com",
]);

/** Firebase serves its OAuth handler from the project's own auth domain. */
const AUTH_HOST_SUFFIXES = [".firebaseapp.com", ".web.app"];

/**
 * True only for a real Google/Firebase sign-in URL.
 *
 * Note the https check and the use of `hostname` rather than a substring match.
 * A test like `url.includes("accounts.google.com")` would happily accept
 * `https://accounts.google.com.evil.tld/` and `http://` downgrades — which is
 * exactly the kind of thing that turns an allowlist into a formality.
 */
function isAuthPopup(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  if (AUTH_HOSTS.has(u.hostname)) return true;
  return AUTH_HOST_SUFFIXES.some((s) => u.hostname.endsWith(s));
}

/** True for a URL belonging to the locally served app. */
function isAppUrl(rawUrl, host) {
  try {
    return new URL(rawUrl).hostname === host;
  } catch {
    return false;
  }
}

/**
 * Strip the tokens that mark this as an embedded browser.
 *
 * Google refuses OAuth in anything it identifies as an embedded user agent, and
 * Electron's default string ends in `Aria/1.0.0 Chrome/… Electron/33.…`. The
 * `Electron/` and app-name tokens are the giveaway; removing both leaves an
 * ordinary Chrome UA. Without this, sign-in fails with `disallowed_useragent`.
 */
function browserLikeUserAgent(ua, appName) {
  const escaped = String(appName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(ua)
    .replace(/\sElectron\/[\d.]+/g, "")
    .replace(new RegExp(`\\s${escaped}\\/[\\d.]+`, "g"), "");
}

module.exports = { AUTH_HOSTS, isAuthPopup, isAppUrl, browserLikeUserAgent };
