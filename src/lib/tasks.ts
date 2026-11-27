/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  db,
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  query,
  orderBy,
  onSnapshot,
} from "./firebase";
import { getPlatform } from "./platform";

export interface AriaTask {
  id: string;
  userId: string;
  title: string;
  completed: boolean;
  priority?: "low" | "medium" | "high";
  dueDate?: string;
  createdOnPlatform?: string;
  createdAt?: any;
}

/**
 * Subscribe to real-time updates of the user's tasks.
 */
export function subscribeToTasks(
  userId: string,
  onTasksChanged: (tasks: AriaTask[]) => void,
  onError?: (error: Error) => void
): () => void {
  const tasksRef = collection(db, `users/${userId}/tasks`);
  const q = query(tasksRef, orderBy("createdAt", "desc"));

  return onSnapshot(
    q,
    (snapshot) => {
      const tasks: AriaTask[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          userId: data.userId || userId,
          title: data.title || "",
          completed: Boolean(data.completed),
          priority: data.priority || "medium",
          dueDate: data.dueDate,
          createdOnPlatform: data.createdOnPlatform,
          createdAt: data.createdAt,
        };
      });
      onTasksChanged(tasks);
    },
    (err) => {
      console.error("Error subscribing to tasks:", err);
      onError?.(err);
    }
  );
}

/**
 * Add a new task in real-time cloud storage.
 */
export async function addTask(
  userId: string,
  title: string,
  priority: "low" | "medium" | "high" = "medium",
  dueDate?: string
): Promise<string> {
  const tasksRef = collection(db, `users/${userId}/tasks`);
  const docRef = await addDoc(tasksRef, {
    userId,
    title,
    completed: false,
    priority,
    dueDate: dueDate || null,
    createdOnPlatform: getPlatform(),
    createdAt: serverTimestamp(),
  });
  return docRef.id;
}

/**
 * Toggle task completion or update properties.
 */
export async function updateTask(
  userId: string,
  taskId: string,
  updates: Partial<Omit<AriaTask, "id" | "userId">>
): Promise<void> {
  const taskRef = doc(db, `users/${userId}/tasks/${taskId}`);
  await updateDoc(taskRef, updates as any);
}

/**
 * Delete a task.
 */
export async function deleteTask(userId: string, taskId: string): Promise<void> {
  const taskRef = doc(db, `users/${userId}/tasks/${taskId}`);
  await deleteDoc(taskRef);
}
