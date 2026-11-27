/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * ARIA Cloud Bridge & Command Bus
 *
 * Connects Android, Web, and Windows PC through Cloud Firestore.
 * - Manages real-time device presence and heartbeats
 * - Enables remote PC automation from Android over cellular/any Wi-Fi
 * - Dispatches desktop commands only when the PC is verified online
 */

import {
  db,
  doc,
  getDoc,
  setDoc,
  collection,
  addDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
} from "./firebase";
import { isAndroid } from "./platform";

export interface DevicePresence {
  id: string;
  online: boolean;
  platform: string;
  hostname?: string;
  lastHeartbeat?: any;
  capabilities: string[];
}

export interface RemoteCommand {
  id?: string;
  userId: string;
  targetDevice: string;
  sourceDevice: string;
  tool: string;
  args: Record<string, any>;
  status: "pending" | "in_progress" | "completed" | "failed";
  result?: any;
  error?: string;
  createdAt?: any;
  completedAt?: any;
}

// ─────────────────────────────────────────────────────────────────────────────
// PC Presence & Heartbeat
// ─────────────────────────────────────────────────────────────────────────────

let presenceInterval: any = null;

/**
 * Publishes this PC device as active in Cloud Firestore.
 * Updates a heartbeat every 20 seconds.
 */
export function publishDevicePresence(userId: string): () => void {
  if (!userId) return () => {};

  const deviceRef = doc(db, "users", userId, "devices", "desktop");

  const writePresence = (online: boolean) => {
    return setDoc(
      deviceRef,
      {
        online,
        platform: "win32",
        lastHeartbeat: serverTimestamp(),
        capabilities: ["files", "apps", "shell", "screen"],
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch((err) => console.warn("Could not update device presence:", err));
  };

  // Mark online immediately
  void writePresence(true);

  // Heartbeat every 20s
  if (presenceInterval) clearInterval(presenceInterval);
  presenceInterval = setInterval(() => {
    void writePresence(true);
  }, 20000);

  const cleanup = () => {
    if (presenceInterval) {
      clearInterval(presenceInterval);
      presenceInterval = null;
    }
    // Note: Do not writePresence(false) on normal React effect cleanup to avoid race conditions on re-renders
  };

  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", () => {
      void writePresence(false);
    });
  }

  return cleanup;
}

/**
 * Checks if the user's desktop PC is currently online.
 * Considers a PC offline if online is false or heartbeat is older than 5 minutes.
 */
export async function isDesktopOnline(userId: string): Promise<boolean> {
  if (!userId) return false;
  try {
    const deviceRef = doc(db, "users", userId, "devices", "desktop");
    const snap = await getDoc(deviceRef);
    if (!snap.exists()) return false;

    const data = snap.data();
    if (!data.online) return false;

    // Check heartbeat freshness (allow up to 5 min to tolerate mobile/desktop clock skew)
    if (data.lastHeartbeat?.toDate) {
      const ageMs = Math.abs(Date.now() - data.lastHeartbeat.toDate().getTime());
      if (ageMs > 300000) {
        return false;
      }
    }

    return true;
  } catch (err) {
    console.warn("Failed to check desktop presence:", err);
    return false;
  }
}

/**
 * Subscribes to real-time status of the desktop PC (e.g. for Android UI indicator).
 */
export function subscribeToDevicePresence(
  userId: string,
  deviceId = "desktop",
  callback: (presence: DevicePresence | null) => void
): () => void {
  if (!userId) {
    callback(null);
    return () => {};
  }

  const deviceRef = doc(db, "users", userId, "devices", deviceId);
  return onSnapshot(
    deviceRef,
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      const data = snap.data();
      let isLive = Boolean(data.online);

      // Verify heartbeat freshness (allow up to 5 min for mobile clock skew)
      if (data.lastHeartbeat?.toDate) {
        const ageMs = Math.abs(Date.now() - data.lastHeartbeat.toDate().getTime());
        if (ageMs > 300000) {
          isLive = false;
        }
      }

      callback({
        id: snap.id,
        online: isLive,
        platform: data.platform || "win32",
        hostname: data.hostname,
        lastHeartbeat: data.lastHeartbeat,
        capabilities: data.capabilities || [],
      });
    },
    (err) => {
      console.warn("Device presence subscription error:", err);
      callback(null);
    }
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Cloud Command Bus: Remote Execution Dispatcher (Android / Web -> PC)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dispatches a PC-specific automation command through the Cloud Command Bus.
 * Checks presence first; if PC is offline, immediately returns a clear error.
 * If online, queues the command in Firestore and awaits the PC agent's response.
 */
export async function dispatchRemoteCommand(
  userId: string,
  tool: string,
  args: Record<string, any> = {},
  timeoutMs = 10000
): Promise<any> {
  if (!userId) {
    return {
      success: false,
      error: "User not authenticated. Please sign in with Google.",
    };
  }

  const online = await isDesktopOnline(userId);
  if (!online) {
    return {
      success: false,
      error: "Your PC is currently offline. Please ensure your desktop is powered on and ARIA is running to execute desktop actions.",
    };
  }

  const commandPayload: Omit<RemoteCommand, "id"> = {
    userId,
    targetDevice: "desktop",
    sourceDevice: isAndroid() ? "android" : "web",
    tool,
    args: args || {},
    status: "pending",
    createdAt: serverTimestamp(),
  };

  const commandRef = await addDoc(
    collection(db, "users", userId, "commands"),
    commandPayload
  );

  // Await the PC agent writing the completed status
  return new Promise((resolve, reject) => {
    let timer: any = null;

    const unsubscribe = onSnapshot(
      commandRef,
      (docSnap) => {
        if (!docSnap.exists()) return;
        const data = docSnap.data();

        if (data.status === "completed") {
          clearTimeout(timer);
          unsubscribe();
          resolve(data.result ?? { success: true });
        } else if (data.status === "failed") {
          clearTimeout(timer);
          unsubscribe();
          resolve({
            success: false,
            error: data.error || "Desktop command failed.",
          });
        }
      },
      (err) => {
        clearTimeout(timer);
        unsubscribe();
        reject(err);
      }
    );

    timer = setTimeout(() => {
      unsubscribe();
      resolve({
        success: false,
        error: "PC did not respond within timeout (it may have gone to sleep).",
      });
    }, timeoutMs);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Cloud Command Bus: Desktop Agent Listener (PC Side)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Subscribes to incoming remote commands from Android / Cloud and executes them locally on the PC.
 */
export function subscribeToRemoteCommands(
  userId: string,
  executor: (tool: string, args: any) => Promise<any>
): () => void {
  if (!userId) return () => {};

  // A single-field query avoids a manually-created composite index.
  // The target is checked below before execution.
  const commandsQuery = query(
    collection(db, "users", userId, "commands"),
    where("status", "==", "pending")
  );

  return onSnapshot(
    commandsQuery,
    (snap) => {
      for (const change of snap.docChanges()) {
        if (change.type === "added") {
          const cmdDoc = change.doc;
          const cmdData = cmdDoc.data();

          if (cmdData.targetDevice !== "desktop") continue;
          // Begin the local action immediately while Firestore records the
          // claim. Previously execution waited for that network write, adding
          // a full cloud round trip to every phone command.
          const execution = executor(cmdData.tool, cmdData.args);
          void updateDoc(cmdDoc.ref, {
            status: "in_progress",
            startedAt: serverTimestamp(),
          })
            .then(async () => {
              try {
                const result = await execution;
                await updateDoc(cmdDoc.ref, {
                  status: "completed",
                  result: result ?? { success: true },
                  completedAt: serverTimestamp(),
                });
              } catch (execErr: any) {
                await updateDoc(cmdDoc.ref, {
                  status: "failed",
                  error: execErr?.message || "Execution failed",
                  completedAt: serverTimestamp(),
                });
              }
            })
            .catch((err) =>
              console.warn("Could not process remote command:", err)
            );
        }
      }
    },
    (err) => {
      console.warn("Error in remote commands listener:", err);
    }
  );
}
