/**
 * Build script for ARIA Android APK
 */

import { spawn } from "child_process";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const androidDir = path.join(rootDir, "android");

// Detect Android Studio JBR and Android SDK
const candidateJavaHomes = [
  process.env.JAVA_HOME,
  "C:\\Program Files\\Android\\Android Studio\\jbr",
  "C:\\Program Files\\Eclipse Adoptium\\jdk-21",
];
const javaHome = candidateJavaHomes.find((p) => p && fs.existsSync(p));

const candidateAndroidHomes = [
  process.env.ANDROID_HOME,
  process.env.ANDROID_SDK_ROOT,
  path.join(process.env.LOCALAPPDATA || "", "Android", "Sdk"),
];
const androidHome = candidateAndroidHomes.find((p) => p && fs.existsSync(p));

console.log("=== ARIA Android APK Builder ===");
console.log(`JAVA_HOME: ${javaHome || "system default"}`);
console.log(`ANDROID_HOME: ${androidHome || "system default"}`);

const env = {
  ...process.env,
  ...(javaHome ? { JAVA_HOME: javaHome, PATH: `${path.join(javaHome, "bin")};${process.env.PATH}` } : {}),
  ...(androidHome ? { ANDROID_HOME: androidHome, ANDROID_SDK_ROOT: androidHome } : {}),
};

function runCommand(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const formattedCmd = cmd.includes(" ") ? `"${cmd}"` : cmd;
    const fullLine = [formattedCmd, ...args].join(" ");
    console.log(`> Running: ${fullLine} in ${cwd}...`);
    const proc = spawn(fullLine, {
      cwd,
      env,
      stdio: "inherit",
      shell: true,
    });
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Command failed with exit code ${code}`));
    });
    proc.on("error", reject);
  });
}

async function main() {
  try {
    // 1. Build frontend
    console.log("\n[1/3] Building frontend assets...");
    await runCommand("npm", ["run", "build"], rootDir);

    // 2. Sync Capacitor
    console.log("\n[2/3] Syncing Capacitor Android assets...");
    await runCommand("npx", ["cap", "sync", "android"], rootDir);

    // 3. Assemble APK via Gradle
    console.log("\n[3/3] Compiling Android APK with Gradle...");
    const cachedGradle = path.join(
      process.env.USERPROFILE || "",
      ".gradle",
      "wrapper",
      "dists",
      "gradle-8.13-bin",
      "5xuhj0ry160q40clulazy9h7d",
      "gradle-8.13",
      "bin",
      "gradle.bat"
    );
    const gradlew = fs.existsSync(cachedGradle)
      ? cachedGradle
      : (process.platform === "win32" ? "gradlew.bat" : "./gradlew");
    console.log(`Using Gradle binary: ${gradlew}`);
    await runCommand(gradlew, ["assembleDebug"], androidDir);

    // 4. Verify & Copy APK to release/
    const generatedApk = path.join(
      androidDir,
      "app",
      "build",
      "outputs",
      "apk",
      "debug",
      "app-debug.apk"
    );

    if (!fs.existsSync(generatedApk)) {
      throw new Error(`APK not found at ${generatedApk}`);
    }

    const releaseDir = path.join(rootDir, "release");
    if (!fs.existsSync(releaseDir)) {
      fs.mkdirSync(releaseDir, { recursive: true });
    }

    const targetApk = path.join(releaseDir, "Aria.apk");
    fs.copyFileSync(generatedApk, targetApk);

    const stats = fs.statSync(targetApk);
    const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);

    console.log("\n==========================================");
    console.log("  SUCCESS: ARIA Android APK generated!");
    console.log(`  File: ${targetApk}`);
    console.log(`  Size: ${sizeMb} MB`);
    console.log("==========================================\n");
  } catch (err) {
    console.error("\n❌ Build failed:", err.message);
    process.exit(1);
  }
}

main();
