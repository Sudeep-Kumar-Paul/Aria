import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.aria.assistant",
  appName: "Aria",
  webDir: "dist",
  server: {
    androidScheme: "https",
    cleartext: true,
  },
  plugins: {
    FirebaseAuthentication: {
      // Android must use the native Google account chooser. WebView redirects
      // originate from https://localhost and are rejected by Firebase Auth.
      skipNativeAuth: true,
      providers: ["google.com"],
    },
    LocalNotifications: {
      smallIcon: "ic_stat_name",
      iconColor: "#00e5ff",
    },
  },
  // Override user agent so Google OAuth popup/redirect does not get blocked by disallowed_useragent
  overrideUserAgent:
    "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36",
};

export default config;
