// Passes a visitor's file from one tool to the next inside their own browser
// (P26 — nothing re-uploads): the eraser's exported clean copy rides
// IndexedDB to /remove-metadata-from-photo/, which takes it on mount and
// runs the report at once. Best effort: where IndexedDB is unavailable or
// fails, every call resolves cleanly and the plain link still works — the
// visitor just picks the file again on the page.

const DB_NAME = "shipsite-handoff";
const STORE = "files";
// The key names the payload (a clean copy), never the destination tool: this
// string rides inside the page's JavaScript, and one matching a capability id
// made the eraser page itself resolve as the metadata tool's page.
const KEY = "clean-copy-check";
// A hand-off older than ten minutes is stale: never surprise a visitor who
// opens the page directly with a report on a long-gone file.
const MAX_AGE_MS = 10 * 60 * 1000;

type HandoffRecord = { file: File; at: number };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
  });
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("indexedDB transaction aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("indexedDB transaction failed"));
  });
}

export async function stashMetadataHandoff(file: File): Promise<void> {
  if (typeof indexedDB === "undefined") throw new Error("indexedDB unavailable");
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ file, at: Date.now() } satisfies HandoffRecord, KEY);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function takeMetadataHandoff(): Promise<File | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openDb();
    let record: HandoffRecord | undefined;
    try {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const getReq = store.get(KEY);
      store.delete(KEY);
      record = (await requestToPromise(getReq)) as HandoffRecord | undefined;
      await txDone(tx);
    } finally {
      db.close();
    }
    if (!record || !(record.file instanceof File)) return null;
    const age = Date.now() - record.at;
    if (age < 0 || age > MAX_AGE_MS) return null;
    return record.file;
  } catch {
    return null;
  }
}
