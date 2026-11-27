/** @license SPDX-License-Identifier: Apache-2.0 */

const DB_NAME = 'aria_agent_db';
const DB_VERSION = 1;
const STORES = ['tasks', 'plans', 'monitors', 'schedules', 'memories', 'config'] as const;

export type StoreName = typeof STORES[number];

const inMemoryFallback = new Map<StoreName, Map<string, unknown>>();

function getFallbackStore(store: StoreName): Map<string, unknown> {
  if (!inMemoryFallback.has(store)) {
    inMemoryFallback.set(store, new Map());
  }
  return inMemoryFallback.get(store)!;
}

/**
 * Opens the agent IndexedDB database, creating it if necessary.
 * @returns A promise that resolves with the IDBDatabase.
 */
export function openAgentDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexedDB is not supported in this environment"));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store, { keyPath: 'id' });
        }
      }
    };

    request.onsuccess = (event) => {
      resolve((event.target as IDBOpenDBRequest).result);
    };

    request.onerror = (event) => {
      console.warn('Failed to open agent DB', event);
      reject((event.target as IDBOpenDBRequest).error);
    };
  });
}

/**
 * Saves a record to the specified store.
 * @param store - The store name.
 * @param record - The record to save. Must have an 'id' property.
 */
export async function saveRecord<T extends { id: string }>(store: StoreName, record: T): Promise<void> {
  if (typeof indexedDB === "undefined") {
    getFallbackStore(store).set(record.id, record);
    return;
  }
  const db = await openAgentDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    const objectStore = transaction.objectStore(store);
    const request = objectStore.put(record);

    request.onsuccess = () => resolve();
    request.onerror = (event) => {
      console.warn(`Failed to save record to ${store}`, event);
      reject((event.target as IDBRequest).error);
    };
  });
}

/**
 * Gets a record from the specified store by ID.
 * @param store - The store name.
 * @param id - The ID of the record.
 */
export async function getRecord<T>(store: StoreName, id: string): Promise<T | undefined> {
  if (typeof indexedDB === "undefined") {
    return getFallbackStore(store).get(id) as T | undefined;
  }
  const db = await openAgentDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readonly');
    const objectStore = transaction.objectStore(store);
    const request = objectStore.get(id);

    request.onsuccess = (event) => {
      resolve((event.target as IDBRequest).result as T | undefined);
    };
    request.onerror = (event) => {
      console.warn(`Failed to get record from ${store}`, event);
      reject((event.target as IDBRequest).error);
    };
  });
}

/**
 * Gets all records from the specified store.
 * @param store - The store name.
 */
export async function getAllRecords<T>(store: StoreName): Promise<T[]> {
  if (typeof indexedDB === "undefined") {
    return Array.from(getFallbackStore(store).values()) as T[];
  }
  const db = await openAgentDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readonly');
    const objectStore = transaction.objectStore(store);
    const request = objectStore.getAll();

    request.onsuccess = (event) => {
      resolve((event.target as IDBRequest).result as T[]);
    };
    request.onerror = (event) => {
      console.warn(`Failed to get all records from ${store}`, event);
      reject((event.target as IDBRequest).error);
    };
  });
}

/**
 * Deletes a record from the specified store by ID.
 * @param store - The store name.
 * @param id - The ID of the record.
 */
export async function deleteRecord(store: StoreName, id: string): Promise<void> {
  if (typeof indexedDB === "undefined") {
    getFallbackStore(store).delete(id);
    return;
  }
  const db = await openAgentDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    const objectStore = transaction.objectStore(store);
    const request = objectStore.delete(id);

    request.onsuccess = () => resolve();
    request.onerror = (event) => {
      console.warn(`Failed to delete record from ${store}`, event);
      reject((event.target as IDBRequest).error);
    };
  });
}

/**
 * Clears all records from the specified store.
 * @param store - The store name.
 */
export async function clearStore(store: StoreName): Promise<void> {
  if (typeof indexedDB === "undefined") {
    getFallbackStore(store).clear();
    return;
  }
  const db = await openAgentDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    const objectStore = transaction.objectStore(store);
    const request = objectStore.clear();

    request.onsuccess = () => resolve();
    request.onerror = (event) => {
      console.warn(`Failed to clear store ${store}`, event);
      reject((event.target as IDBRequest).error);
    };
  });
}

/**
 * Counts the number of records in the specified store.
 * @param store - The store name.
 */
export async function countRecords(store: StoreName): Promise<number> {
  if (typeof indexedDB === "undefined") {
    return getFallbackStore(store).size;
  }
  const db = await openAgentDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readonly');
    const objectStore = transaction.objectStore(store);
    const request = objectStore.count();

    request.onsuccess = (event) => {
      resolve((event.target as IDBRequest).result as number);
    };
    request.onerror = (event) => {
      console.warn(`Failed to count records in ${store}`, event);
      reject((event.target as IDBRequest).error);
    };
  });
}
