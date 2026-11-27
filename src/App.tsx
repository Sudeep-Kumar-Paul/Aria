/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { AudioStreamer } from "./lib/audio-streamer";
import { LiveSession, SessionState } from "./lib/live-session";
import { Visualizer } from "./components/Visualizer";
import { ControlCenter } from "./components/ControlCenter";
import { agentLoop } from "./lib/agent/agent-loop";
import { auth, db } from "./lib/firebase";
import { signInWithPopup, getRedirectResult, signInWithCredential, GoogleAuthProvider, onAuthStateChanged, User } from "firebase/auth";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { doc, getDoc, setDoc, collection, addDoc, serverTimestamp, query, orderBy, limit, getDocs, deleteDoc, onSnapshot } from "firebase/firestore";
import {
  SetupRequiredError,
  getSessionId,
  registerKey,
  fetchToken,
  clearSession,
  loadName,
  saveName,
  loadKey,
  saveKey,
  clearKey,
  getServerUrl,
  setServerUrl,
  checkSession,
  loadGender,
  saveGender,
} from "./lib/credentials";
import { requestPhonePermissions } from "./lib/system-control";
import { isAndroid, getPlatform } from "./lib/platform";
import { AriaTask, subscribeToTasks, addTask, updateTask, deleteTask } from "./lib/tasks";
import { requestNotificationPermission } from "./lib/notifications";
import {
  publishDevicePresence,
  subscribeToDevicePresence,
  subscribeToRemoteCommands,
  DevicePresence,
} from "./lib/cloud-bridge";
import { startBackgroundService, stopBackgroundService, requestBatteryOptimization } from "./lib/background-service";

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export default function App() {
  const [state, setState] = useState<SessionState>("disconnected");
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<{ text: string; isUser: boolean } | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [userPrefs, setUserPrefs] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [activeTab, setActiveTab] = useState<'memory' | 'tasks' | 'files'>('tasks');
  const [tasks, setTasks] = useState<AriaTask[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<"low" | "medium" | "high">("medium");
  const [isAddingTask, setIsAddingTask] = useState(false);
  const [files, setFiles] = useState<any[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);

  // Server connection modal for Android / network pairing
  const [showServerModal, setShowServerModal] = useState(false);
  const [serverInputUrl, setServerInputUrl] = useState(getServerUrl());
  const [serverTestStatus, setServerTestStatus] = useState<string | null>(null);
  const [desktopPresence, setDesktopPresence] = useState<DevicePresence | null>(null);
  const [pcLanUrl, setPcLanUrl] = useState<string | null>(null);
  const [lanOnline, setLanOnline] = useState(false);
  const [isTestingLan, setIsTestingLan] = useState(false);
  const [lanStatus, setLanStatus] = useState<{ success: boolean; message: string } | null>(null);
  const [copiedLan, setCopiedLan] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showAccountPopup, setShowAccountPopup] = useState(false);
  const [showAccountKey, setShowAccountKey] = useState(false);
  const [editName, setEditName] = useState("");
  const [editKey, setEditKey] = useState("");
  const [editGender, setEditGender] = useState<"male" | "female">("male");
  const [accountSaveStatus, setAccountSaveStatus] = useState<string | null>(null);
  const [isSavingAccount, setIsSavingAccount] = useState(false);

  // ── Setup (display name + Gemini key) ──
  // `ariaName` is what Aria calls you. The API key is deliberately absent from
  // this component's state: it goes straight from the input to the server.
  const [ariaName, setAriaName] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [setupName, setSetupName] = useState("");
  const [setupKey, setSetupKey] = useState("");
  const [setupGender, setSetupGender] = useState<"male" | "female">("male");
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [showKeyPassword, setShowKeyPassword] = useState(false);

  // Aria can turn continuous screen capture on herself, so this has to be
  // visible — the user should never be unsure whether she's watching.
  const [isWatchingScreen, setIsWatchingScreen] = useState(false);

  // Wiping saved memories is destructive, so the button reports what it did.
  const [isClearingMemories, setIsClearingMemories] = useState(false);
  const [memoriesCleared, setMemoriesCleared] = useState<number | null>(null);

  const audioStreamerRef = useRef<AudioStreamer | null>(null);
  const liveSessionRef = useRef<LiveSession | null>(null);
  const connectRetried = useRef(false);

  const [showControlCenter, setShowControlCenter] = useState(false);

  useEffect(() => {
    // Start autonomous agent cycle
    agentLoop.start();

    // Register live session / system API tool executor
    agentLoop.setToolExecutor(async (tool: string, args: Record<string, unknown>) => {
      if (liveSessionRef.current) {
        return await liveSessionRef.current.invokeDirectTool(tool, args);
      }
      const base = getServerUrl();
      const res = await fetch(`${base}/api/system/open`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(args),
      });
      return await res.json().catch(() => ({ success: true }));
    });

    return () => {
      agentLoop.pause();
    };
  }, []);

  useEffect(() => {
    audioStreamerRef.current = new AudioStreamer();

    // Check if returning from redirect sign-in
    getRedirectResult(auth)
      .then((res) => {
        if (res?.user) {
          setUser(res.user);
          setIsAuthReady(true);
        }
      })
      .catch((err) => {
        console.warn("getRedirectResult error:", err);
      });

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setIsAuthReady(true);

      if (!currentUser) {
        // Full teardown, not just a state reset.
        //
        // This fires for every sign-out, including the ones that don't go
        // through the logout button: a sign-out in another tab, a revoked or
        // expired refresh token, a disabled account. If it only cleared state,
        // those paths would leave the Live API socket open with the previous
        // account's memories baked into its system prompt and the microphone
        // still streaming into it — so the next person to sign in this tab would
        // be talking into someone else's session and hearing their memories
        // back. The connection has to die with the account that opened it.
        liveSessionRef.current?.disconnect();
        liveSessionRef.current = null;
        audioStreamerRef.current?.stopCapturing();
        void clearSession();

        setState("disconnected");
        setHistory([]);
        setFiles([]);
        setTranscript(null);
        setAriaName(null);
        setUserPrefs(null);
        setMemoriesCleared(null);
        setShowHistory(false);
        setIsWatchingScreen(false);
        // Can contain the previous account's email — see handleFirestoreError.
        setError(null);
        return;
      }

      // Restore the name Aria should use. Stored locally rather than in the
      // profile doc so it's available before Firestore answers — and so a
      // signed-out tab can't read it back. Keyed by uid, so a second email on
      // this machine gets its own name rather than inheriting the first one's.
      setAriaName(loadName(currentUser.uid));

      /**
       * True while this callback is still describing whoever is actually signed
       * in. The awaits below mean a second account can sign in mid-flight, and
       * this callback would then resume and write the *first* account's profile
       * into state. Checked after every await rather than trusted once.
       */
      const stillCurrent = () => auth.currentUser?.uid === currentUser.uid;

      // Load user preferences.
      //
      // There used to be a "test connection" read of `test/connection` ahead of
      // this. It was removed: no security rule grants access to that path, so it
      // always failed with permission-denied, and the handler only recognised
      // "client is offline" — meaning the check reported nothing and logged a
      // misleading error on every single sign-in. This read reaches Firestore
      // anyway and fails honestly if the connection is the problem.
      try {
        const userDoc = await getDoc(doc(db, "users", currentUser.uid));
        if (!stillCurrent()) return;

        if (userDoc.exists()) {
          setUserPrefs(userDoc.data());
        } else {
          // Create initial profile
          const initialData = {
            uid: currentUser.uid,
            email: currentUser.email,
            displayName: currentUser.displayName,
            createdAt: serverTimestamp(),
            preferences: { nickname: currentUser.displayName?.split(' ')[0] }
          };
          await setDoc(doc(db, "users", currentUser.uid), initialData);
          if (!stillCurrent()) return;
          setUserPrefs(initialData);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${currentUser.uid}`);
      }
    });

    return () => {
      unsubscribe();
      liveSessionRef.current?.disconnect();
      audioStreamerRef.current?.stopCapturing();
    };
  }, []);

  useEffect(() => {
    if (!isAndroid()) {
      // Query local server for LAN IP
      const base = getServerUrl() || "http://localhost:43117";
      fetch(`${base}/api/system/lan-info`)
        .then((r) => r.json())
        .then((d) => {
          if (d.url) setPcLanUrl(d.url);
        })
        .catch(() => {});
    } else {
      // Check if saved server URL is reachable
      const saved = getServerUrl();
      if (saved) {
        fetch(`${saved}/api/system/lan-info`, { signal: AbortSignal.timeout(3000) })
          .then((r) => r.json())
          .then((d) => {
            if (d.success) setLanOnline(true);
          })
          .catch(() => {});
      }
    }
  }, []);

  const testLan = async () => {
    const raw = serverInputUrl.trim().replace(/\/$/, "");
    if (!raw) {
      setLanStatus({
        success: false,
        message: "Please enter your PC's Wi-Fi address (e.g. http://172.25.32.228:43117)",
      });
      return;
    }
    const target = raw.startsWith("http") ? raw : `http://${raw}`;
    setIsTestingLan(true);
    setLanStatus(null);
    try {
      const res = await fetch(`${target}/api/system/lan-info`, {
        signal: AbortSignal.timeout(4000),
      });
      const data = await res.json();
      if (data.success) {
        setServerUrl(target);
        setLanOnline(true);
        setLanStatus({
          success: true,
          message: `Connected to PC successfully (${data.localIp})!`,
        });
      } else {
        setLanStatus({ success: false, message: "Reached server, but system check failed." });
      }
    } catch (err: any) {
      setLanOnline(false);
      setLanStatus({
        success: false,
        message:
          "Could not reach PC. Make sure your PC app is open and both devices are on the same Wi-Fi.",
      });
    } finally {
      setIsTestingLan(false);
    }
  };

  // ── Real-time Cross-Device Synchronization ──────────────────────────────
  useEffect(() => {
    if (!user) {
      setHistory([]);
      setFiles([]);
      setTasks([]);
      return;
    }

    const uid = user.uid;
    void requestNotificationPermission();

    // 1. Real-time conversation history sync
    const historyUnsub = onSnapshot(
      query(collection(db, "users", user.uid, "history"), orderBy("timestamp", "desc"), limit(40)),
      (snap) => {
        setHistory(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn("History onSnapshot error:", err)
    );

    // 2. Real-time tasks sync across Android and Windows
    const tasksUnsub = subscribeToTasks(
      uid,
      (newTasks) => setTasks(newTasks),
      (err) => console.warn("Tasks onSnapshot error:", err)
    );

    // 3. Real-time files sync
    const filesUnsub = onSnapshot(
      query(collection(db, "users", user.uid, "files"), orderBy("timestamp", "desc"), limit(30)),
      (snap) => {
        setFiles(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn("Files onSnapshot error:", err)
    );

    // 4. Real-time settings sync (display name, preferences)
    const settingsUnsub = onSnapshot(
      doc(db, "users", user.uid, "settings", "config"),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (data.ariaName) {
            setAriaName(data.ariaName);
            saveName(uid, data.ariaName);
          }
        }
      },
      (err) => console.warn("Settings onSnapshot error:", err)
    );

    // 5. Cloud Key Vault: Sync API key from user's private Firestore doc
    getDoc(doc(db, "users", user.uid, "settings", "secret"))
      .then((snap) => {
        if (snap.exists() && snap.data()?.key) {
          saveKey(user.uid, snap.data().key);
        }
      })
      .catch(() => {});

    // 6. Device Presence & Cloud Command Bus:
    let cleanupPresence: (() => void) | undefined;
    let cleanupCommands: (() => void) | undefined;

    if (!isAndroid()) {
      // Windows PC Desktop: Publish presence and listen for remote commands from Android
      cleanupPresence = publishDevicePresence(user.uid);
      cleanupCommands = subscribeToRemoteCommands(user.uid, async (tool, args) => {
        const base = getServerUrl() || "http://localhost:43117";
        try {
          if (tool === "openSystemApp") {
            const res = await fetch(`${base}/api/system/open`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ target: args.target }),
            });
            return await res.json();
          }
          if (tool === "executeShellCommand") {
            const res = await fetch(`${base}/api/system/shell`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ command: args.command }),
            });
            return await res.json();
          }
          if (tool === "readLocalFile") {
            const res = await fetch(`${base}/api/system/files/read`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ filename: args.filename, directory: args.directory }),
            });
            return await res.json();
          }
          if (tool === "createLocalFile") {
            const res = await fetch(`${base}/api/system/files/write`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ filename: args.filename, content: args.content, directory: args.directory }),
            });
            return await res.json();
          }
          if (tool === "captureScreen") {
            // 1. Try native Electron desktopCapturer first
            if (typeof (window as any).aria?.captureScreen === "function") {
              try {
                const shot = await (window as any).aria.captureScreen();
                if (shot?.success && shot?.data) {
                  return shot;
                }
              } catch (nativeErr) {
                console.warn("Desktop native capture error on remote request:", nativeErr);
              }
            }
            // 2. Fall back to local server /api/system/screenshot
            const res = await fetch(`${base}/api/system/screenshot`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({}),
            });
            return await res.json();
          }
          if (tool === "sendWhatsAppMessage") {
            const res = await fetch(`${base}/api/system/whatsapp`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ phone: args.phone, message: args.message, contactName: args.contactName }),
            });
            return await res.json();
          }
          if (tool === "adjustVolume" || tool === "controlMedia" || tool === "controlDevice") {
            let action = args.action;
            if (tool === "adjustVolume") {
              if (action === "set") action = "volume_set";
              else if (action === "up") action = "volume_up";
              else if (action === "down") action = "volume_down";
              else if (action === "mute") action = "mute";
              else if (action === "unmute") action = "unmute";
            }
            const res = await fetch(`${base}/api/system/control`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action, value: args.levelPercent ?? args.value, step: args.step }),
            });
            return await res.json();
          }
        } catch (err: any) {
          return { success: false, error: err?.message || "Execution error on desktop" };
        }
        return { success: true };
      });
    }

    // Always subscribe to desktop presence (so Android and UI know if PC is online)
    const presenceUnsub = subscribeToDevicePresence(user.uid, "desktop", (presence) => {
      setDesktopPresence(presence);
    });

    return () => {
      historyUnsub();
      tasksUnsub();
      filesUnsub();
      settingsUnsub();
      cleanupPresence?.();
      cleanupCommands?.();
      presenceUnsub();
    };
  }, [user]);

  const handleLogin = async () => {
    try {
      if (isAndroid()) {
        // Use Android's native Credential Manager. A Firebase web redirect is
        // not valid inside Capacitor because its origin is https://localhost.
        let res;
        try {
          res = await FirebaseAuthentication.signInWithGoogle();
        } catch (credentialManagerError: any) {
          const message = String(credentialManagerError?.message || credentialManagerError);
          if (!/no credentials|nocredential/i.test(message)) {
            throw credentialManagerError;
          }

          // Some Android vendors expose Google accounts to the older native
          // account chooser but not to Credential Manager. Keep the entire
          // flow native and retry with that chooser before showing an error.
          res = await FirebaseAuthentication.signInWithGoogle({
            useCredentialManager: false,
          });
        }
        const idToken = res.credential?.idToken;
        if (!idToken) {
          throw new Error("Google did not return an ID token. Please try another account.");
        }

        const credential = GoogleAuthProvider.credential(idToken);
        await signInWithCredential(auth, credential);
        return;
      }

      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (err: any) {
      console.error("Login Error:", err);
      setError("Failed to sign in with Google: " + (err?.message || "Unknown error"));
    }
  };

  /**
   * Where the signed-in account's data lives.
   *
   * Everything Aria remembers is scoped to one account: one email address, one
   * memory, and no way for another email to reach it. The uid is what the path
   * is built from rather than the email string, because the uid is stable — it
   * survives the address being renamed and has no case or alias ambiguity —
   * and because it's the value the security rules match on.
   *
   * Returns null when nobody is signed in, which is the caller's cue to skip
   * the operation. There is deliberately no shared fallback location, because
   * writing there would merge the very data this scoping keeps apart.
   */
  const accountPath = (sub: "history" | "memories" | "files"): string | null =>
    user ? `users/${user.uid}/${sub}` : null;

  const saveMessage = async (text: string, isUser: boolean) => {
    const path = accountPath("history");
    if (!user || !path) return;
    console.log(`Saving message to history: [${isUser ? 'User' : 'Aria'}] ${text}`);
    try {
      const docData = {
        userId: user.uid,
        text,
        isUser,
        timestamp: serverTimestamp(),
        type: 'message'
      };
      const ref = await addDoc(collection(db, path), docData);
      console.log("Message saved successfully.");

      // Real document id, not a synthesised one — the id is what any later
      // delete resolves against.
      setHistory(prev => [{ ...docData, id: ref.id, timestamp: new Date() }, ...prev].slice(0, 20));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const saveMemory = async (fact: string) => {
    const path = accountPath("memories");
    if (!user || !path) return;
    console.log(`Saving explicit memory: ${fact}`);
    try {
      const memoryData = {
        userId: user.uid,
        text: fact,
        timestamp: serverTimestamp(),
        type: 'memory'
      };
      await addDoc(collection(db, path), memoryData);

      // Also save to history as a special entry
      await saveMessage(`[MEMORY SAVED]: ${fact}`, false);

      console.log("Memory saved successfully.");
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  /**
   * Delete every fact Aria saved with "remember this".
   *
   * Scoped to the `memories` collection on purpose: the transcript in `history`
   * and the code in `files` are left alone. Firestore has no "delete a
   * collection" call, so the docs are listed and removed individually — and this
   * has to run in the client because the security rules only allow the owner to
   * touch their own subcollections.
   *
   * Only this account's memories are touched. Another email signed in on the
   * same machine keeps its own.
   */
  const clearSavedMemories = async () => {
    if (!user || isClearingMemories) return;

    const path = accountPath("memories");
    if (!path) return;

    const confirmed = window.confirm(
      "Delete everything Aria has saved with \"remember this\"?\n\n" +
        "This cannot be undone. Your conversation transcript and saved files are left alone.",
    );
    if (!confirmed) return;

    setIsClearingMemories(true);
    setMemoriesCleared(null);
    try {
      const snap = await getDocs(collection(db, path));
      await Promise.all(snap.docs.map((entry) => deleteDoc(entry.ref)));
      setMemoriesCleared(snap.size);
      console.log(`Deleted ${snap.size} saved memories.`);
    } catch (err) {
      // handleFirestoreError logs a full diagnostic and then rethrows by design.
      // Rethrowing is wrong here: this is a button with its own UI feedback, and
      // letting it escape would surface as an unhandled rejection while the
      // panel still looked fine — the user would think their memories were gone.
      try {
        handleFirestoreError(err, OperationType.DELETE, path);
      } catch {
        /* already logged above */
      }
      window.alert("Could not delete the saved memories — see the console for why.");
    } finally {
      setIsClearingMemories(false);
    }
  };

  const saveCode = async (filename: string, code: string, language?: string) => {
    const path = accountPath("files");
    if (!user || !path) return;
    console.log(`Saving file: ${filename}`);
    try {
      const fileData = {
        userId: user.uid,
        filename,
        code,
        language: language || 'text',
        timestamp: serverTimestamp(),
        type: 'file'
      };
      const ref = await addDoc(collection(db, path), fileData);

      // Real document id. Synthesising one here made the trash button on any
      // file Aria wrote resolve to a document that does not exist, so the file
      // silently survived being "deleted".
      setFiles(prev => [{ ...fileData, id: ref.id, timestamp: new Date() }, ...prev].slice(0, 10));

      // Also save to history
      await saveMessage(`[FILE CREATED]: ${filename}`, false);

      console.log("File saved successfully.");
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const uploadFile = async (file: File) => {
    const path = accountPath("files");
    if (!user || !path) return;

    setIsUploading(true);

    try {
      const text = await file.text();
      const extension = file.name.split('.').pop()?.toLowerCase() || 'text';
      const languageMap: Record<string, string> = {
        js: 'javascript', ts: 'typescript', jsx: 'javascript', tsx: 'typescript',
        py: 'python', rs: 'rust', go: 'go', java: 'java', cpp: 'cpp', c: 'c',
        html: 'html', css: 'css', json: 'json', md: 'markdown', txt: 'text',
        sh: 'bash', yml: 'yaml', yaml: 'yaml', xml: 'xml', sql: 'sql'
      };
      const language = languageMap[extension] || 'text';

      const fileData = {
        userId: user.uid,
        filename: file.name,
        code: text,
        language,
        timestamp: serverTimestamp(),
        type: 'file'
      };

      const docRef = await addDoc(collection(db, path), fileData);

      // Update local state immediately
      setFiles(prev => [{ ...fileData, id: docRef.id, timestamp: new Date() }, ...prev].slice(0, 10));

      // Also save to history
      await saveMessage(`[FILE UPLOADED]: ${file.name}`, false);

      console.log("File uploaded successfully.");
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      uploadFile(file);
      // Reset input so same file can be uploaded again
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const deleteFile = async (fileId: string) => {
    const dir = accountPath("files");
    if (!user || !dir) return;
    const path = `${dir}/${fileId}`;
    try {
      await deleteDoc(doc(db, path));
      setFiles(prev => prev.filter(f => f.id !== fileId));
      await saveMessage(`[FILE DELETED]: ${fileId}`, false);
    } catch (err) {
      // Same reasoning as clearSavedMemories: report it, don't let the rethrow
      // escape a click handler as an unhandled rejection.
      try {
        handleFirestoreError(err, OperationType.DELETE, path);
      } catch {
        /* already logged above */
      }
      window.alert("Could not delete that file — see the console for why.");
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newTaskTitle.trim() || isAddingTask) return;
    setIsAddingTask(true);
    try {
      await addTask(user.uid, newTaskTitle.trim(), newTaskPriority);
      setNewTaskTitle("");
    } catch (err) {
      console.error("Failed to add task:", err);
    } finally {
      setIsAddingTask(false);
    }
  };

  const handleToggleTask = async (taskId: string, completed: boolean) => {
    if (!user) return;
    try {
      await updateTask(user.uid, taskId, { completed });
    } catch (err) {
      console.error("Failed to toggle task:", err);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!user) return;
    try {
      await deleteTask(user.uid, taskId);
    } catch (err) {
      console.error("Failed to delete task:", err);
    }
  };

  const handleToggle = async () => {
    if (!user) {
      await handleLogin();
      return;
    }

    if (state === "disconnected") {
      const savedKey = loadKey(user.uid);
      const savedName = ariaName ?? loadName(user.uid);

      if (!savedName || !savedKey) {
        openSetup("Please enter your name and Gemini API key to activate Aria.");
        return;
      }

      if (!getSessionId()) {
        const hasBackendKey = await checkSession(user.uid);
        if (!hasBackendKey) {
          try {
            await registerKey(savedKey, user.uid);
          } catch (err: any) {
            openSetup(err?.message ?? "Could not verify your saved Gemini API key.");
            return;
          }
        }
      }

      // Fetch recent history for context. All three reads are scoped to the
      // signed-in account, so Aria only ever comes back with what this email
      // told her.
      const historyPath = accountPath("history");
      const memoriesPath = accountPath("memories");
      const filesPath = accountPath("files");
      // Unreachable — `user` is checked at the top of handleToggle — but
      // connecting with no account scope would read and write nowhere.
      if (!historyPath || !memoriesPath || !filesPath) return;

      try {
        let historyContext = "";
        try {
          const historyQuery = query(
            collection(db, historyPath),
            orderBy("timestamp", "desc"),
            limit(20)
          );
          const memoriesQuery = query(
            collection(db, memoriesPath),
            orderBy("timestamp", "desc"),
            limit(10)
          );
          const filesQuery = query(
            collection(db, filesPath),
            orderBy("timestamp", "desc"),
            limit(10)
          );

          // These collections are independent. Waiting for them one by one
          // made switching Aria on take roughly three Firestore round trips.
          const [historySnap, memoriesSnap, filesSnap] = await Promise.all([
            getDocs(historyQuery),
            getDocs(memoriesQuery),
            getDocs(filesQuery),
          ]);
          const historyData = historySnap.docs.map(d => ({ id: d.id, ...d.data() }));
          setHistory(historyData);

          // Also fetch explicit memories for context
          const memoriesData = memoriesSnap.docs.map(d => d.data().text);

          // Fetch files
          setFiles(filesSnap.docs.map(d => ({ id: d.id, ...d.data() })));

          const memoryContext = memoriesData.length > 0
            ? `\n\nTHINGS YOU MUST REMEMBER ABOUT THE USER:\n- ${memoriesData.join('\n- ')}`
            : "";

          historyContext = historyData
            .slice(0, 5)
            .map((d: any) => `${d.isUser ? 'User' : 'Aria'}: ${d.text}`)
            .reverse()
            .join('\n');

          historyContext += memoryContext;
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, historyPath);
        }

        // Ensure any previous session / audio capture is cleanly stopped first
        audioStreamerRef.current?.stopCapturing();
        liveSessionRef.current?.disconnect();

        // Minted per connection and valid for one use — see lib/credentials.ts.
        const token = await fetchToken(user.uid);

        liveSessionRef.current = new LiveSession(token, {
          userId: user.uid,
          onStateChange: (newState) => {
            setState(newState);
            // Manage audio capture lifecycle cleanly with session state
            if (newState === "connected" && audioStreamerRef.current) {
              audioStreamerRef.current.startCapturing((base64Data) => {
                liveSessionRef.current?.sendAudio(base64Data);
              }).catch((err) => console.error("Failed to start audio capture:", err));
            } else if (newState === "disconnected") {
              audioStreamerRef.current?.stopCapturing();
            }
          },
          onScreenWatch: (active) => setIsWatchingScreen(active),
          onAudioData: (base64Data) => audioStreamerRef.current?.addAudioChunk(base64Data),
          onInterrupted: () => {
            audioStreamerRef.current?.stopPlayback();
            setTranscript(null);
          },
          onTranscript: (text, isUser, isFinal) => {
            setTranscript({ text, isUser });
            if (isFinal) {
              saveMessage(text, isUser);
            }
          },
          onMemorySave: (fact) => {
            saveMemory(fact);
          },
          onCodeSave: (filename, code, language) => {
            saveCode(filename, code, language);
          },
          onError: (message) => {
            setError(message);
          },
          onGoAway: (willReconnect) => {
            if (willReconnect) {
              setTranscript({ text: "Reconnecting…", isUser: false });
            }
          },
          tokenMinter: () => fetchToken(user.uid),
        });

        const customInstruction = historyContext
          ? `\n\nRECENT CONVERSATION HISTORY:\n${historyContext}\n\nUse this context to remember what you were talking about.`
          : "";

        const currentGender = (user ? loadGender(user.uid) : setupGender) || "male";
        console.log("Connecting to Aria with gender:", currentGender);
        await liveSessionRef.current.connect(customInstruction, ariaName ?? undefined, currentGender);

        // On Android, start the foreground service so the WebView, mic, and
        // cloud connections survive when the user switches away from the app.
        if (isAndroid()) {
          void startBackgroundService();
        }

        // Connection succeeded — reset the abort-retry flag for next time
        connectRetried.current = false;
      } catch (err: any) {
        console.error("Detailed Connection Error:", err);
        audioStreamerRef.current?.stopCapturing();
        liveSessionRef.current?.disconnect();

        let errorMessage = "Failed to connect to Aria.";

        if (err instanceof Error) {
          errorMessage = err.message;
        } else if (typeof err === 'string') {
          errorMessage = err;
        } else if (err && typeof err === 'object') {
          errorMessage = err.message || err.error?.message || JSON.stringify(err);
        }

        setState("disconnected");

        // The server lost our key (restart, idle sweep, or a fresh tab). Reopen
        // setup with the reason showing, rather than a bare error the user can
        // do nothing about.
        if (err instanceof SetupRequiredError) {
          openSetup(err.message);
          return;
        }

        // Auto-retry once on transient "aborted" errors (WebSocket handshake timeout,
        // network glitch, etc.) instead of immediately showing the error screen.
        if (/abort/i.test(errorMessage) && !connectRetried.current) {
          connectRetried.current = true;
          console.log("Connection aborted — auto-retrying in 1s...");
          setTimeout(() => void handleToggle(), 1000);
          return;
        }
        connectRetried.current = false;
        setError(errorMessage);
      }
    } else {
      liveSessionRef.current?.disconnect();
      audioStreamerRef.current?.stopCapturing();
      setState("disconnected");
      setTranscript(null);
      // Stop the Android foreground service when the session ends.
      if (isAndroid()) {
        void stopBackgroundService();
      }
    }
  };

  const openAccountPopup = () => {
    if (user) {
      setEditName(loadName(user.uid) || ariaName || user.displayName?.split(" ")[0] || "");
      setEditKey(loadKey(user.uid) || "");
      setEditGender((loadGender(user.uid) || setupGender || "male") as "male" | "female");
      setAccountSaveStatus(null);
    }
    setShowAccountPopup(true);
    setShowAccountKey(false);
  };

  const handleSaveAccount = async () => {
    if (!user) return;
    const name = editName.trim();
    const key = editKey.trim();
    if (!name) {
      setAccountSaveStatus("Name required");
      return;
    }
    setIsSavingAccount(true);
    setAccountSaveStatus(null);
    try {
      saveName(user.uid, name);
      saveGender(user.uid, editGender);
      setAriaName(name);
      setSetupGender(editGender);

      if (key) {
        saveKey(user.uid, key);
        await registerKey(key, user.uid).catch((e) => console.warn("Register key:", e));
        void setDoc(
          doc(db, "users", user.uid, "settings", "secret"),
          { key, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }
      void setDoc(
        doc(db, "users", user.uid, "settings", "config"),
        { ariaName: name, gender: editGender, updatedAt: serverTimestamp() },
        { merge: true }
      );
      setAccountSaveStatus("Saved ✓");
      setTimeout(() => setAccountSaveStatus(null), 2500);
    } catch (err: any) {
      setAccountSaveStatus("Error: " + (err?.message || "Failed"));
    } finally {
      setIsSavingAccount(false);
    }
  };

  const openSetup = (reason?: string) => {
    const savedName = (user ? loadName(user.uid) : null) ?? ariaName ?? user?.displayName?.split(" ")[0] ?? "";
    const savedKey = (user ? loadKey(user.uid) : null) ?? "";
    const savedGender = (user ? loadGender(user.uid) : setupGender) ?? "male";
    setSetupName(savedName);
    setSetupKey(savedKey);
    setSetupGender(savedGender);
    setSetupError(reason ?? null);
    setShowKeyPassword(false);
    setShowSetup(true);
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setupBusy) return;

    const name = setupName.trim();
    let key = setupKey.trim();

    if (!name) {
      setSetupError("Please enter the name Aria should call you.");
      return;
    }

    // If key field was left blank but user already has a saved key, preserve it
    if (!key && user) {
      const existing = loadKey(user.uid);
      if (existing) {
        key = existing;
      }
    }

    if (!key) {
      setSetupError("Please paste your Gemini API key.");
      return;
    }

    setSetupBusy(true);
    setSetupError(null);
    try {
      // Sends the key to the backend and registers the session.
      await registerKey(key, user?.uid);
      if (user) {
        saveName(user.uid, name);
        saveKey(user.uid, key);
        saveGender(user.uid, setupGender);
        void setDoc(
          doc(db, "users", user.uid, "settings", "config"),
          { ariaName: name, gender: setupGender, updatedAt: serverTimestamp() },
          { merge: true }
        );
        void setDoc(
          doc(db, "users", user.uid, "settings", "secret"),
          { key, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }
      setAriaName(name);
      // Cleared immediately so the key isn't sitting in component state.
      setSetupKey("");
      setShowSetup(false);
    } catch (err: any) {
      setSetupError(err?.message ?? "Could not verify that API key.");
    } finally {
      setSetupBusy(false);
    }
  };

  // Auto-register saved credentials on sign-in, only prompt if first time or invalid
  useEffect(() => {
    if (!user) {
      setShowSetup(false);
      return;
    }
    const savedName = loadName(user.uid);
    let savedKey = loadKey(user.uid);

    if (savedName) {
      setAriaName(savedName);
    }

    const checkAndRegister = async () => {
      if (!savedKey) {
        try {
          const secretSnap = await getDoc(doc(db, "users", user.uid, "settings", "secret"));
          if (secretSnap.exists() && secretSnap.data()?.key) {
            savedKey = secretSnap.data().key;
            saveKey(user.uid, savedKey!);
          }
        } catch {
          /* ignore */
        }
      }

      if (savedName && savedKey) {
        registerKey(savedKey, user.uid)
          .then(() => {
            setShowSetup(false);
          })
          .catch((err) => {
            console.warn("Auto-registration of saved key failed:", err);
            setSetupName(savedName);
            setSetupKey(savedKey!);
            setSetupError(err?.message ?? "Please re-verify your Gemini API key.");
            setShowSetup(true);
          });
      } else {
        setSetupName(savedName ?? user.displayName?.split(" ")[0] ?? "");
        setSetupKey(savedKey ?? "");
        setSetupError(null);
        setShowSetup(true);
      }
    };

    void checkAndRegister();
  }, [user]);

  /**
   * Sign out, and let the auth listener do the tearing down.
   *
   * Deliberately thin. `signOut` fires `onAuthStateChanged` with a null user,
   * and that handler already disconnects the session, stops the microphone,
   * drops the server-side key and clears every piece of account state. Doing it
   * here as well would mean two teardown paths to keep in step, and the other
   * one has to exist anyway for sign-outs this button isn't involved in.
   */
  const handleLogout = async () => {
    try {
      if (isAndroid()) {
        try {
          await FirebaseAuthentication.signOut();
        } catch {
          /* ignore */
        }
      }
      await auth.signOut();
    } catch (err) {
      console.error("Logout Error:", err);
    }
  };

  if (!isAuthReady) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-[#050505]">
        <div className="w-8 h-8 border-4 border-purple-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (error) {
    const isQuotaError = /quota|exhausted/i.test(error);
    const isTokenError = /token.*expired/i.test(error);

    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-black text-white p-8 text-center font-sans">
        <h2 className="text-2xl font-display font-bold text-red-500 mb-3 tracking-widest">ERROR</h2>
        <p className="text-gray-300 mb-2 whitespace-pre-wrap max-w-lg leading-relaxed text-sm">{error}</p>
        
        {isQuotaError && (
          <p className="text-amber-400/80 mb-6 max-w-md text-xs leading-relaxed">
            Gemini Live API rate limit or quota exceeded. Free tier allows limited concurrent sessions. Please wait 1-2 minutes or enter a fresh Gemini API key below.
          </p>
        )}

        {isTokenError && (
          <p className="text-cyan-400/80 mb-6 max-w-md text-xs leading-relaxed">
            Session token has expired. Tap Reconnect to restart the session with a fresh token.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3 mt-4">
          <button
            onClick={() => {
              setError(null);
              if (user) {
                void handleToggle();
              } else {
                void handleLogin();
              }
            }}
            className="px-6 py-2.5 bg-purple-600/30 border border-purple-500/60 rounded-full hover:bg-purple-600/50 transition-all font-display text-xs tracking-widest text-purple-200"
          >
            {user ? "RETRY CONNECTION" : "RETRY LOGIN"}
          </button>

          {user && (
            <button
              onClick={() => {
                setError(null);
                openSetup("Enter a fresh Gemini API key if quota was exhausted.");
              }}
              className="px-6 py-2.5 bg-cyan-600/20 border border-cyan-500/50 rounded-full hover:bg-cyan-600/40 transition-all font-display text-xs tracking-widest text-cyan-200"
            >
              CHANGE API KEY
            </button>
          )}

          {user && (
            <button
              onClick={() => setError(null)}
              className="px-6 py-2.5 bg-white/5 border border-white/10 rounded-full hover:bg-white/10 transition-all font-display text-xs tracking-widest text-white/60"
            >
              DISMISS
            </button>
          )}
        </div>
      </div>
    );
  }

  // "On" is any live session state; "connecting" is the in-between, and gets
  // its own look so a slow handshake doesn't read as a dead click.
  const isConnecting = state === "connecting";
  const isReconnecting = state === "reconnecting";
  const isOn = state !== "disconnected";

  return (
    <div className="fixed inset-0 w-full h-full bg-black">
      <Visualizer state={state} transcript={transcript} />

      {/*
        ARIA title — this is the power switch, and deliberately the only one.
        The toggle used to live on the full-screen container, which meant any
        stray click (including releasing a drag that orbits the orb) would
        connect or hang up the session.
      */}
      {/* Top Left Navigation: 3-line Menu button on the left of ARIA */}
      <div className="absolute top-6 left-6 z-50 flex items-center gap-3.5 select-none">
        {/* 3-line Hamburger Menu Button */}
        <button
          onClick={() => setShowMenu(!showMenu)}
          className={`p-2 rounded-xl border transition-all ${
            showMenu
              ? "bg-[#4ca8e8]/20 border-[#4ca8e8] text-white shadow-[0_0_15px_rgba(76,168,232,0.3)]"
              : "bg-white/5 border-white/10 text-white/70 hover:text-white hover:bg-white/10"
          }`}
          title="Menu: History, Cloud, Settings"
          aria-label="Toggle Quick Menu"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="3" y1="6" x2="21" y2="6"/>
            <line x1="3" y1="12" x2="21" y2="12"/>
            <line x1="3" y1="18" x2="21" y2="18"/>
          </svg>
        </button>

        {/* ARIA power switch */}
        <div className="flex items-center gap-3">
          <h1
            onClick={handleToggle}
            role="button"
            tabIndex={0}
            aria-pressed={isOn}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleToggle();
              }
            }}
            title={
              isReconnecting ? "ARIA is reconnecting…" :
              isOn ? "Click to put ARIA to sleep" : "Click to wake ARIA"
            }
            className={`font-display text-[22px] font-bold tracking-[10px] cursor-pointer select-none transition-all duration-500 outline-none ${
              isReconnecting
                ? "text-amber-400/70 drop-shadow-[0_0_14px_rgba(251,191,36,0.6)] animate-pulse"
                : isConnecting
                  ? "text-[#4ca8e8]/60 drop-shadow-[0_0_10px_rgba(76,168,232,0.4)] animate-pulse"
                  : isOn
                    ? "text-[#4ca8e8] drop-shadow-[0_0_18px_rgba(76,168,232,0.9)]"
                    : "text-white/30 hover:text-white/60"
            }`}
          >
            ARIA
          </h1>

          {/* Screen-watch indicator alongside ARIA if active */}
          <AnimatePresence>
            {isWatchingScreen && (
              <motion.div
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-red-950/60 border border-red-500/30 backdrop-blur-sm"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shadow-[0_0_6px_rgba(239,68,68,0.9)]" />
                <span className="text-[9px] font-mono uppercase tracking-[0.15em] text-red-300/80">
                  Watching
                </span>
                <button
                  onClick={() => {
                    liveSessionRef.current?.stopWatchingScreen();
                    setIsWatchingScreen(false);
                  }}
                  className="text-[9px] font-mono uppercase tracking-[0.1em] text-white/40 hover:text-white/80 underline ml-1"
                >
                  stop
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Slide-in Menu Window for the 3 buttons */}
      <AnimatePresence>
        {showMenu && (
          <>
            {/* Backdrop click to dismiss */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowMenu(false)}
              className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]"
            />

            {/* Slide-in Menu Window */}
            <motion.div
              initial={{ x: -260, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -260, opacity: 0 }}
              transition={{ type: "spring", stiffness: 350, damping: 30 }}
              className="absolute top-20 left-6 z-50 w-72 bg-[#0c0d14]/95 border border-white/15 rounded-2xl p-4 shadow-[0_10px_40px_rgba(0,0,0,0.9),0_0_25px_rgba(76,168,232,0.15)] backdrop-blur-2xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-3">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#4ca8e8] shadow-[0_0_8px_rgba(76,168,232,0.8)]" />
                  <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-white/70 font-semibold">
                    Aria Menu
                  </span>
                </div>
                <button
                  onClick={() => setShowMenu(false)}
                  className="p-1 rounded-lg text-white/40 hover:text-white hover:bg-white/10 transition-colors"
                  title="Close menu"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </button>
              </div>

              <div className="flex flex-col gap-2.5">
                {/* 1. History & Tasks Button */}
                <button
                  onClick={() => {
                    setShowHistory(true);
                    setShowMenu(false);
                  }}
                  className="flex items-center gap-3 w-full p-2.5 rounded-xl bg-[#4ca8e8]/5 border border-[#4ca8e8]/15 hover:bg-[#4ca8e8]/15 hover:border-[#4ca8e8]/40 hover:shadow-[0_0_15px_rgba(76,168,232,0.15)] text-white/90 transition-all text-left group"
                >
                  <div className="p-2 rounded-lg bg-[#4ca8e8]/15 text-[#4ca8e8] group-hover:scale-105 group-hover:bg-[#4ca8e8]/25 transition-all">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 8v4l3 3"/><circle cx="12" cy="12" r="10"/><path d="M12 2a10 10 0 1 0 10 10"/></svg>
                  </div>
                  <div>
                    <div className="text-xs font-mono font-medium text-white/90 group-hover:text-white">History & Tasks</div>
                    <div className="text-[10px] text-white/40 font-sans group-hover:text-white/60">Conversation log & files</div>
                  </div>
                </button>

                {/* 2. Cloud & Devices (PC Sync) Button */}
                <button
                  onClick={() => {
                    setServerInputUrl(getServerUrl());
                    setServerTestStatus(null);
                    setShowServerModal(true);
                    setShowMenu(false);
                  }}
                  className="relative flex items-center gap-3 w-full p-2.5 rounded-xl bg-[#4ca8e8]/5 border border-[#4ca8e8]/15 hover:bg-[#4ca8e8]/15 hover:border-[#4ca8e8]/40 hover:shadow-[0_0_15px_rgba(76,168,232,0.15)] text-white/90 transition-all text-left group"
                >
                  <div className="relative p-2 rounded-lg bg-[#4ca8e8]/15 text-[#4ca8e8] group-hover:scale-105 group-hover:bg-[#4ca8e8]/25 transition-all">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg>
                    {(desktopPresence?.online || lanOnline) && (
                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#4ca8e8] border-2 border-black animate-pulse" />
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-medium text-white/90 group-hover:text-white">Cloud & Devices</span>
                      {(desktopPresence?.online || lanOnline) && (
                        <span className="text-[9px] font-mono text-[#4ca8e8] bg-[#4ca8e8]/15 px-1.5 py-0.2 rounded border border-[#4ca8e8]/30 font-semibold">ONLINE</span>
                      )}
                    </div>
                    <div className="text-[10px] text-white/40 font-sans group-hover:text-white/60">PC sync & remote status</div>
                  </div>
                </button>

                {/* 3. Neural Core (Neuron View) Button */}
                <button
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent("aria:toggle-neuron"));
                    setShowMenu(false);
                  }}
                  className="flex items-center gap-3 w-full p-2.5 rounded-xl bg-[#4ca8e8]/5 border border-[#4ca8e8]/15 hover:bg-[#4ca8e8]/15 hover:border-[#4ca8e8]/40 hover:shadow-[0_0_15px_rgba(76,168,232,0.15)] text-white/90 transition-all text-left group"
                >
                  <div className="p-2 rounded-lg bg-[#4ca8e8]/15 text-[#4ca8e8] group-hover:scale-105 group-hover:bg-[#4ca8e8]/25 transition-all">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="3"/>
                      <path d="M12 2v3m0 14v3M2 12h3m14 0h3m-3.5-6.5-2.1 2.1m-8.8 8.8-2.1 2.1m0-13 2.1 2.1m8.8 8.8 2.1 2.1"/>
                    </svg>
                  </div>
                  <div>
                    <div className="text-xs font-mono font-medium text-white/90 group-hover:text-white">Neural Core (Neuron)</div>
                    <div className="text-[10px] text-white/40 font-sans group-hover:text-white/60">View internal firing network</div>
                  </div>
                </button>

                {/* 5. Autonomous Agent (Control Center) */}
                <button
                  onClick={() => {
                    setShowControlCenter(true);
                    setShowMenu(false);
                  }}
                  className="flex items-center gap-3 w-full p-2.5 rounded-xl bg-[#4ca8e8]/5 border border-[#4ca8e8]/15 hover:bg-[#4ca8e8]/15 hover:border-[#4ca8e8]/40 hover:shadow-[0_0_15px_rgba(76,168,232,0.15)] text-white/90 transition-all text-left group"
                >
                  <div className="p-2 rounded-lg bg-[#4ca8e8]/15 text-[#4ca8e8] group-hover:scale-105 group-hover:bg-[#4ca8e8]/25 transition-all">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect width="18" height="18" x="3" y="3" rx="2" />
                      <circle cx="9" cy="9" r="2" />
                      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
                    </svg>
                  </div>
                  <div>
                    <div className="text-xs font-mono font-medium text-white/90 group-hover:text-white">Autonomous Agent</div>
                    <div className="text-[10px] text-white/40 font-sans group-hover:text-white/60">Control center, tasks & monitors</div>
                  </div>
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* History & Tasks Sidebar */}
      <AnimatePresence>
        {showHistory && (
          <motion.div
            initial={{ x: -400 }}
            animate={{ x: 0 }}
            exit={{ x: -400 }}
            className="absolute top-0 left-0 h-full w-[360px] max-w-[90vw] bg-[#0a0a0a]/95 border-r border-purple-500/20 z-[60] p-6 overflow-y-auto backdrop-blur-xl"
          >
            <div className="flex items-center justify-between mb-6">
              <h2 className="font-display text-xl font-bold tracking-widest text-white">SYSTEM</h2>
              <button onClick={() => setShowHistory(false)} className="text-gray-500 hover:text-white transition-colors">
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
              </button>
            </div>

            <div className="flex gap-4 mb-6 border-b border-white/10 pb-2">
              <button
                onClick={() => setActiveTab('tasks')}
                className={`text-[10px] font-mono tracking-widest uppercase pb-2 transition-all ${activeTab === 'tasks' ? 'text-cyan-400 border-b-2 border-cyan-400' : 'text-gray-500'}`}
              >
                Tasks ({tasks.filter(t => !t.completed).length})
              </button>
              <button
                onClick={() => setActiveTab('memory')}
                className={`text-[10px] font-mono tracking-widest uppercase pb-2 transition-all ${activeTab === 'memory' ? 'text-purple-400 border-b-2 border-purple-400' : 'text-gray-500'}`}
              >
                Memory
              </button>
              <button
                onClick={() => setActiveTab('files')}
                className={`text-[10px] font-mono tracking-widest uppercase pb-2 transition-all ${activeTab === 'files' ? 'text-purple-400 border-b-2 border-purple-400' : 'text-gray-500'}`}
              >
                Files
              </button>
            </div>

            {activeTab === 'tasks' && (
              <div className="space-y-4 mb-6">
                <form onSubmit={handleCreateTask} className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add a new task..."
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder:text-gray-500 outline-none focus:border-cyan-400/50"
                  />
                  <select
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value as any)}
                    className="bg-black border border-white/10 rounded-lg px-2 py-2 text-xs text-gray-300 outline-none"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Med</option>
                    <option value="high">High</option>
                  </select>
                  <button
                    type="submit"
                    disabled={isAddingTask || !newTaskTitle.trim()}
                    className="px-3 py-2 bg-cyan-600/20 border border-cyan-500/40 rounded-lg text-cyan-300 text-xs font-mono uppercase hover:bg-cyan-600/30 disabled:opacity-50"
                  >
                    +
                  </button>
                </form>

                <div className="space-y-2">
                  {tasks.length === 0 ? (
                    <p className="text-gray-600 text-xs font-sans italic">No tasks yet. Create one above or ask Aria!</p>
                  ) : (
                    tasks.map((task) => (
                      <div
                        key={task.id}
                        className={`p-3 rounded-lg border transition-all flex items-center justify-between gap-3 ${
                          task.completed
                            ? "bg-white/[0.02] border-white/5 text-gray-500 line-through"
                            : "bg-white/5 border-white/10 text-gray-200 hover:border-cyan-500/30"
                        }`}
                      >
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={task.completed}
                            onChange={() => handleToggleTask(task.id, !task.completed)}
                            className="w-4 h-4 rounded border-gray-600 accent-cyan-400 cursor-pointer"
                          />
                          <div className="flex-1 min-w-0">
                            <p className={`text-xs truncate ${task.completed ? "line-through text-gray-500" : "text-white"}`}>
                              {task.title}
                            </p>
                            {task.dueDate && (
                              <span className="text-[10px] text-cyan-400/80 font-mono block">
                                🕒 {task.dueDate}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[8px] font-mono px-1.5 py-0.5 rounded uppercase ${
                              task.priority === "high"
                                ? "bg-red-500/20 text-red-300"
                                : task.priority === "low"
                                ? "bg-blue-500/20 text-blue-300"
                                : "bg-amber-500/20 text-amber-300"
                            }`}
                          >
                            {task.priority || "med"}
                          </span>
                          {task.createdOnPlatform && (
                            <span className="text-[10px]" title={`Created on ${task.createdOnPlatform}`}>
                              {task.createdOnPlatform === "android" ? "📱" : "💻"}
                            </span>
                          )}
                          <button
                            onClick={() => handleDeleteTask(task.id)}
                            className="text-gray-500 hover:text-red-400 text-xs p-1"
                            title="Delete task"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeTab === 'files' && (
              <div className="mb-4">
                <label className="cursor-pointer">
                  <input
                    ref={fileInputRef}
                    type="file"
                    onChange={handleFileSelect}
                    className="hidden"
                    accept=".js,.ts,.jsx,.tsx,.py,.rs,.go,.java,.cpp,.c,.html,.css,.json,.md,.txt,.sh,.yml,.yaml,.xml,.sql"
                    disabled={isUploading}
                  />
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploading}
                    className="w-full px-4 py-2 bg-purple-600/10 border border-purple-500/30 rounded-lg hover:bg-purple-600/20 transition-all text-purple-300 text-[10px] font-mono uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {isUploading ? (
                      <>
                        <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"/></svg>
                        Uploading...
                      </>
                    ) : (
                      <>
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg>
                        UPLOAD FILE
                      </>
                    )}
                  </button>
                </label>
              </div>
            )}

            {activeTab === 'memory' && (
              <div className="mb-4">
                <button
                  onClick={clearSavedMemories}
                  disabled={isClearingMemories}
                  className="w-full px-4 py-2 bg-red-600/10 border border-red-500/30 rounded-lg hover:bg-red-600/20 transition-all text-red-300 text-[10px] font-mono uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isClearingMemories ? (
                    <>
                      <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"/></svg>
                      Deleting...
                    </>
                  ) : (
                    <>
                      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                      DELETE SAVED MEMORIES
                    </>
                  )}
                </button>
                <p className="mt-2 text-[10px] leading-relaxed text-gray-600 font-sans">
                  {memoriesCleared === null
                    ? "Removes the facts Aria saved when you said “remember this”. The transcript below is not affected."
                    : memoriesCleared === 0
                      ? "There were no saved memories to delete."
                      : `Deleted ${memoriesCleared} saved ${memoriesCleared === 1 ? "memory" : "memories"}.`}
                </p>
              </div>
            )}

            <div className="space-y-6">
              {activeTab === 'memory' ? (
                history.length === 0 ? (
                  <p className="text-gray-600 text-sm font-sans italic">No memories yet. Start talking to Aria!</p>
                ) : (
                  history.map((msg) => (
                    <div key={msg.id} className="group">
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-[10px] font-mono tracking-widest uppercase ${msg.type === 'memory' ? 'text-yellow-500' : msg.isUser ? 'text-green-500' : 'text-purple-400'}`}>
                          {msg.type === 'memory' ? 'MEMORY' : msg.isUser ? 'User' : 'Aria'}
                        </span>
                        <span className="text-[9px] text-gray-700 font-mono">
                          {msg.timestamp?.toDate?.() ? msg.timestamp.toDate().toLocaleTimeString() : 'Just now'}
                        </span>
                      </div>
                      <p className="text-sm text-gray-300 font-sans leading-relaxed group-hover:text-white transition-colors">
                        {msg.text}
                      </p>
                    </div>
                  ))
                )
              ) : (
                files.length === 0 ? (
                  <p className="text-gray-600 text-sm font-sans italic">No files created yet. Ask Aria to write some code!</p>
                ) : (
                  files.map((file) => (
                    <div key={file.id} className="p-4 bg-white/5 border border-white/10 rounded-lg hover:border-purple-500/30 transition-all group">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-mono text-purple-400 tracking-widest uppercase">{file.filename}</span>
                        <div className="flex gap-2">
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(file.code);
                              // Optional: show a temporary "Copied!" state
                            }}
                            className="p-1 text-gray-500 hover:text-white transition-colors"
                            title="Copy Code"
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                          </button>
                          <button
                            onClick={() => {
                              const blob = new Blob([file.code], { type: 'text/plain' });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = file.filename;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                            className="p-1 text-gray-500 hover:text-white transition-colors"
                            title="Download File"
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
                          </button>
                          <button
                            onClick={() => deleteFile(file.id)}
                            className="p-1 text-gray-500 hover:text-red-400 transition-colors"
                            title="Delete File"
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                          </button>
                        </div>
                      </div>
                      <pre className="text-[11px] text-gray-400 font-mono overflow-x-auto bg-black/30 p-2 rounded max-h-[150px] mb-2">
                        {file.code}
                      </pre>
                      <div className="flex justify-end">
                        <span className="text-[9px] text-gray-600 font-mono uppercase tracking-tighter">{file.language}</span>
                      </div>
                    </div>
                  ))
                )
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top Right — Profile Photo (opens account popup) */}
      <div className="absolute top-6 right-6 z-50">
        {user ? (
          <div className="relative">
            {/* Profile photo circle — clicking toggles account popup */}
            <button
              onClick={() => {
                if (!showAccountPopup) {
                  openAccountPopup();
                } else {
                  setShowAccountPopup(false);
                }
              }}
              className={`w-8 h-8 rounded-full border-2 transition-all overflow-hidden ${
                showAccountPopup
                  ? "border-[#4ca8e8] shadow-[0_0_12px_rgba(76,168,232,0.4)]"
                  : "border-white/20 hover:border-white/50"
              }`}
              title={`Signed in as ${user.email || "User"}`}
            >
              {user.photoURL ? (
                <img src={user.photoURL} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-purple-600 to-blue-500 flex items-center justify-center">
                  <span className="text-white text-xs font-bold">
                    {(user.email?.[0] || "U").toUpperCase()}
                  </span>
                </div>
              )}
            </button>

            {/* Account Popup Dropdown */}
            <AnimatePresence>
              {showAccountPopup && (
                <>
                  {/* Invisible backdrop to close popup */}
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => { setShowAccountPopup(false); setShowAccountKey(false); }}
                  />
                  <motion.div
                    initial={{ opacity: 0, y: -8, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -8, scale: 0.95 }}
                    transition={{ duration: 0.15 }}
                    className="absolute right-0 top-11 z-50 w-80 bg-[#111116] border border-white/15 rounded-2xl shadow-2xl shadow-black/80 overflow-hidden backdrop-blur-2xl text-left"
                  >
                    {/* Profile header: Photo + Email */}
                    <div className="flex items-center gap-3 p-4 border-b border-white/10 bg-white/[0.02]">
                      {user.photoURL ? (
                        <img src={user.photoURL} alt="" className="w-11 h-11 rounded-full border-2 border-white/20 shrink-0 object-cover" />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-gradient-to-br from-purple-600 to-blue-500 flex items-center justify-center shrink-0 border-2 border-white/20">
                          <span className="text-white text-base font-bold">
                            {(user.email?.[0] || "U").toUpperCase()}
                          </span>
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-white text-xs font-semibold truncate font-mono">
                          {user.email || "No email"}
                        </div>
                        <div className="text-[10px] text-white/40 tracking-wider font-mono uppercase mt-0.5">
                          Account Settings
                        </div>
                      </div>
                    </div>

                    {/* Editable fields */}
                    <div className="p-4 flex flex-col gap-3.5 border-b border-white/10">
                      {/* 1. Username Field */}
                      <div>
                        <label className="block text-white/50 text-[10px] uppercase font-mono tracking-widest mb-1">
                          Username (What Aria calls you)
                        </label>
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          placeholder="Your name"
                          className="w-full px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-white text-xs font-mono focus:outline-none focus:border-[#4ca8e8] focus:bg-white/10 transition-all placeholder:text-white/25"
                        />
                      </div>

                      {/* 2. Gender Selection (Hindi address mode) */}
                      <div>
                        <label className="block text-white/50 text-[10px] uppercase font-mono tracking-widest mb-1.5">
                          Gender (Hindi Address Mode)
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setEditGender("male")}
                            className={`py-1.5 px-2 rounded-xl border text-xs font-mono transition-all flex items-center justify-center gap-1.5 ${
                              editGender === "male"
                                ? "bg-[#4ca8e8]/20 border-[#4ca8e8] text-white shadow-[0_0_10px_rgba(76,168,232,0.25)] font-semibold"
                                : "bg-white/5 border-white/10 text-white/50 hover:text-white hover:bg-white/10"
                            }`}
                          >
                            <span>Male</span>
                            <span className="text-[10px] opacity-70">(कैसे हैं)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditGender("female")}
                            className={`py-1.5 px-2 rounded-xl border text-xs font-mono transition-all flex items-center justify-center gap-1.5 ${
                              editGender === "female"
                                ? "bg-purple-500/25 border-purple-400 text-white shadow-[0_0_10px_rgba(168,85,247,0.25)] font-semibold"
                                : "bg-white/5 border-white/10 text-white/50 hover:text-white hover:bg-white/10"
                            }`}
                          >
                            <span>Female</span>
                            <span className="text-[10px] opacity-70">(कैसी हैं)</span>
                          </button>
                        </div>
                      </div>

                      {/* 3. API Key Field */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-white/50 text-[10px] uppercase font-mono tracking-widest">
                            Gemini API Key
                          </label>
                          <a
                            href="https://aistudio.google.com/apikey"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[10px] text-[#4ca8e8] hover:underline font-mono"
                          >
                            Get Key ↗
                          </a>
                        </div>
                        <div className="relative flex items-center">
                          <input
                            type={showAccountKey ? "text" : "password"}
                            value={editKey}
                            onChange={(e) => setEditKey(e.target.value)}
                            placeholder="AIzaSy..."
                            className="w-full pl-3 pr-9 py-1.5 rounded-xl bg-white/5 border border-white/10 text-white text-xs font-mono focus:outline-none focus:border-[#4ca8e8] focus:bg-white/10 transition-all placeholder:text-white/25"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAccountKey(!showAccountKey)}
                            className="absolute right-2.5 p-1 text-white/40 hover:text-white transition-colors"
                            title={showAccountKey ? "Hide key" : "Show key"}
                          >
                            {showAccountKey ? (
                              <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                            ) : (
                              <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Save Button */}
                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={handleSaveAccount}
                          disabled={isSavingAccount}
                          className="flex-1 py-1.5 px-3 rounded-xl bg-[#4ca8e8]/20 border border-[#4ca8e8]/50 hover:bg-[#4ca8e8]/30 hover:border-[#4ca8e8] text-white text-xs font-mono font-medium transition-all shadow-[0_0_12px_rgba(76,168,232,0.2)] disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {isSavingAccount ? "Saving..." : "Save Changes"}
                        </button>
                        {accountSaveStatus && (
                          <span className={`ml-2 text-[11px] font-mono ${accountSaveStatus.includes("✓") ? "text-emerald-400" : "text-amber-400"}`}>
                            {accountSaveStatus}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Log Out button */}
                    <div className="p-3 bg-white/[0.01]">
                      <button
                        onClick={() => { setShowAccountPopup(false); handleLogout(); }}
                        className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 hover:bg-red-500/20 hover:border-red-500/40 hover:text-red-200 transition-all text-xs font-medium tracking-wide"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
                        </svg>
                        Log Out
                      </button>
                    </div>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        ) : (
          <button
            onClick={handleLogin}
            className="px-4 py-1.5 bg-purple-600/20 border border-purple-500/50 rounded-full hover:bg-purple-600/40 transition-all font-display text-[10px] tracking-[0.15em] text-purple-200"
          >
            SIGN IN
          </button>
        )}
      </div>

      {/*
        Setup gate — display name + Gemini key.

        The key input is write-only from this component's point of view: its
        value lives in `setupKey` just long enough to POST, then is cleared. It
        is never persisted, never logged, and never reaches the Live API socket
        directly — the server exchanges it for a short-lived token.
      */}
      <AnimatePresence>
        {showSetup && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-6"
          >
            <motion.form
              onSubmit={handleSetupSubmit}
              initial={{ scale: 0.95, y: 12 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 12 }}
              className="w-full max-w-md bg-[#080810]/95 border border-[#4ca8e8]/25 rounded-2xl p-8 shadow-[0_0_60px_rgba(76,168,232,0.12)]"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold tracking-[6px] text-[#4ca8e8] drop-shadow-[0_0_12px_rgba(76,168,232,0.6)]">
                  SETTINGS
                </h2>
                <button
                  type="button"
                  onClick={() => setShowSetup(false)}
                  className="p-1.5 text-white/40 hover:text-white rounded-lg hover:bg-white/10 transition-colors"
                  title="Close"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </button>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-white/50 font-sans">
                Configure your name and Gemini API key for Aria.
              </p>

              <label className="block mt-6">
                <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-white/40">
                  What should Aria call you? (Username)
                </span>
                <input
                  type="text"
                  value={setupName}
                  onChange={(e) => setSetupName(e.target.value)}
                  disabled={setupBusy}
                  autoFocus
                  maxLength={40}
                  placeholder="e.g. Sudeep"
                  className="mt-2 w-full bg-black/50 border border-white/10 rounded-lg px-4 py-3 text-sm text-white/90 placeholder:text-white/20 outline-none focus:border-[#4ca8e8]/60 focus:shadow-[0_0_16px_rgba(76,168,232,0.15)] transition-all disabled:opacity-50"
                />
              </label>

              <div className="mt-5">
                <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-white/40 block">
                  Your Gender (for Hindi Grammatical Address)
                </span>
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <button
                    type="button"
                    onClick={() => setSetupGender("male")}
                    className={`py-2.5 px-4 rounded-xl border flex items-center justify-center gap-2 text-xs font-mono transition-all ${
                      setupGender === "male"
                        ? "bg-[#4ca8e8]/20 border-[#4ca8e8] text-white shadow-[0_0_15px_rgba(76,168,232,0.3)] font-semibold"
                        : "bg-black/40 border-white/10 text-white/60 hover:bg-white/5"
                    }`}
                  >
                    <span className="text-base">👨</span> Male (Purush)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSetupGender("female")}
                    className={`py-2.5 px-4 rounded-xl border flex items-center justify-center gap-2 text-xs font-mono transition-all ${
                      setupGender === "female"
                        ? "bg-[#4ca8e8]/20 border-[#4ca8e8] text-white shadow-[0_0_15px_rgba(76,168,232,0.3)] font-semibold"
                        : "bg-black/40 border-white/10 text-white/60 hover:bg-white/5"
                    }`}
                  >
                    <span className="text-base">👩</span> Female (Mahila)
                  </button>
                </div>
                <span className="mt-1.5 block text-[10px] text-white/30 font-sans">
                  {setupGender === "male"
                    ? "Aria will address you with masculine Hindi verbs (e.g., 'Aap kaise hain', 'sir/bhai')."
                    : "Aria will address you with feminine Hindi verbs (e.g., 'Aap kaisi hain', 'ma'am')."}
                </span>
              </div>

              <label className="block mt-5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-white/40">
                    Gemini API key
                  </span>
                  {user && loadKey(user.uid) && (
                    <span className="text-[9px] font-mono text-emerald-400">
                      ✓ Active key saved
                    </span>
                  )}
                </div>

                <div className="relative mt-2">
                  <input
                    type={showKeyPassword ? "text" : "password"}
                    value={setupKey}
                    onChange={(e) => setSetupKey(e.target.value)}
                    disabled={setupBusy}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={user && loadKey(user.uid) ? "Paste to update (or leave blank to keep)" : "AIzaSy…"}
                    className="w-full bg-black/50 border border-white/10 rounded-lg pl-4 pr-11 py-3 text-sm font-mono text-white/90 placeholder:text-white/30 outline-none focus:border-[#4ca8e8]/60 focus:shadow-[0_0_16px_rgba(76,168,232,0.15)] transition-all disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKeyPassword(!showKeyPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white transition-colors p-1"
                    title={showKeyPassword ? "Hide API key" : "Show API key"}
                  >
                    {showKeyPassword ? (
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    )}
                  </button>
                </div>

                <span className="mt-2 block text-[11px] leading-relaxed text-white/30 font-sans">
                  Get a free Gemini API key at{" "}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-[#4ca8e8]/70 hover:text-[#4ca8e8] underline"
                  >
                    aistudio.google.com/apikey
                  </a>
                  .
                </span>
              </label>

              {setupError && (
                <p className="mt-4 text-[12px] leading-relaxed text-red-400/90 font-sans">
                  {setupError}
                </p>
              )}

              <div className="flex gap-3 mt-6">
                <button
                  type="button"
                  onClick={() => setShowSetup(false)}
                  disabled={setupBusy}
                  className="w-1/3 py-3 rounded-full bg-white/5 border border-white/10 font-display text-[11px] tracking-[0.15em] text-white/60 hover:bg-white/10 transition-all disabled:opacity-40"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={setupBusy}
                  className="flex-1 py-3 rounded-full bg-[#4ca8e8]/15 border border-[#4ca8e8]/40 font-display text-[11px] tracking-[0.2em] text-[#9fd4f5] hover:bg-[#4ca8e8]/25 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {setupBusy ? "VERIFYING…" : "SAVE SETTINGS"}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cloud & Devices Status Modal */}
      <AnimatePresence>
        {showServerModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-6"
          >
            <motion.div
              initial={{ scale: 0.95, y: 12 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 12 }}
              className="w-full max-w-md bg-[#080810]/95 border border-cyan-500/30 rounded-2xl p-6 shadow-[0_0_60px_rgba(0,229,255,0.15)]"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <h2 className="font-display text-sm font-bold tracking-[4px] text-cyan-400">
                    CLOUD & DEVICES
                  </h2>
                </div>
                <button
                  onClick={() => setShowServerModal(false)}
                  className="text-gray-500 hover:text-white transition-colors"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3 mb-6 font-mono text-xs">
                <div className="p-3 bg-white/5 border border-white/10 rounded-xl flex items-center justify-between">
                  <span className="text-gray-400">Google Account</span>
                  <span className="text-cyan-300 font-sans truncate max-w-[180px]">
                    {user?.email || "Signed In"}
                  </span>
                </div>

                <div className="p-3 bg-white/5 border border-white/10 rounded-xl flex items-center justify-between">
                  <span className="text-gray-400">Cloud AI & Memory</span>
                  <span className="text-emerald-400 flex items-center gap-1.5 font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Active (Cloud)
                  </span>
                </div>

                <div className="p-3 bg-white/5 border border-white/10 rounded-xl flex items-center justify-between">
                  <span className="text-gray-400">Desktop PC Status</span>
                  {(desktopPresence?.online || lanOnline) ? (
                    <span className="text-emerald-400 flex items-center gap-1.5 font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> PC Online {lanOnline ? "(Direct Wi-Fi)" : "(Cloud)"}
                    </span>
                  ) : (
                    <span className="text-gray-400 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-gray-500" /> PC Offline
                    </span>
                  )}
                </div>

                <div className="p-3 bg-white/5 border border-white/10 rounded-xl flex items-center justify-between">
                  <span className="text-gray-400">Remote PC Automation</span>
                  <span className={(desktopPresence?.online || lanOnline) ? "text-cyan-300" : "text-gray-500"}>
                    {(desktopPresence?.online || lanOnline) ? (lanOnline ? "Ready (Direct Wi-Fi)" : "Ready (Cloud Bus)") : "Standby (PC Off)"}
                  </span>
                </div>
              </div>

              {!isAndroid() && (
                <div className="mb-4 p-3 bg-cyan-950/40 border border-cyan-500/40 rounded-xl space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-cyan-300 font-semibold text-xs">Your PC Wi-Fi (LAN) Address:</span>
                    <button
                      type="button"
                      onClick={() => {
                        const url = pcLanUrl || "http://172.25.32.228:43117";
                        navigator.clipboard.writeText(url);
                        setCopiedLan(true);
                        setTimeout(() => setCopiedLan(false), 2000);
                      }}
                      className="text-[10px] text-cyan-400 hover:text-cyan-200 uppercase tracking-wider font-mono underline"
                    >
                      {copiedLan ? "Copied!" : "Copy URL"}
                    </button>
                  </div>
                  <div className="font-mono text-white text-xs bg-black/60 px-2.5 py-1.5 rounded border border-white/10 select-all">
                    {pcLanUrl || "http://172.25.32.228:43117"}
                  </div>
                  <p className="text-[10px] text-gray-400 font-sans leading-tight">
                    Enter this exact URL on your phone's ARIA app under "Connect PC via Wi-Fi" to connect immediately over home Wi-Fi.
                  </p>
                </div>
              )}

              {isAndroid() && (
                <div className="mb-4 p-3 bg-white/5 border border-white/10 rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-gray-300 text-xs font-semibold">Connect PC via Wi-Fi (LAN)</span>
                    {lanOnline && (
                      <span className="text-emerald-400 text-[11px] font-semibold flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> Connected
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={serverInputUrl}
                      onChange={(e) => {
                        setServerInputUrl(e.target.value);
                        setLanStatus(null);
                      }}
                      placeholder="e.g. http://172.25.32.228:43117"
                      className="flex-1 bg-black/50 border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-cyan-400 font-mono"
                    />
                    <button
                      type="button"
                      onClick={testLan}
                      disabled={isTestingLan}
                      className="px-3 py-2 bg-cyan-600/30 hover:bg-cyan-600/50 border border-cyan-500/50 text-cyan-200 rounded-lg text-xs font-mono disabled:opacity-50"
                    >
                      {isTestingLan ? "Testing..." : "Connect"}
                    </button>
                  </div>
                  {lanStatus && (
                    <p className={`text-[11px] font-sans ${lanStatus.success ? "text-emerald-400" : "text-amber-400"}`}>
                      {lanStatus.message}
                    </p>
                  )}
                </div>
              )}

              <p className="text-[11px] text-gray-400 mb-4 leading-relaxed font-sans">
                ARIA connects over direct home Wi-Fi or securely over the cloud.
                When your PC is connected, remote desktop actions like volume control, files, and commands are automatically executed.
              </p>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setServerUrl(serverInputUrl);
                    setShowServerModal(false);
                  }}
                  className="px-5 py-2 bg-cyan-600/30 border border-cyan-500/50 rounded-lg text-xs font-semibold text-cyan-200 hover:bg-cyan-600/50 transition-colors font-mono"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Autonomous Agent Control Center */}
      <ControlCenter isOpen={showControlCenter} onClose={() => setShowControlCenter(false)} />
    </div>
  );
}


