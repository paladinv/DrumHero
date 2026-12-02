import type { EarSourceAudioRef } from "@/lib/ear-training";

const DATABASE_NAME = "drum-hero-ear-source-audio-v1";
const STORE_NAME = "clips";

type StoredClip = EarSourceAudioRef & { blob: Blob; savedAt: string };

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Local audio storage is unavailable in this browser."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("The source clip could not be opened."));
    request.onblocked = () => reject(new Error("Local audio storage is busy in another tab."));
  });
}

export async function storeEarSourceAudio(file: File, metadata: { credit?: string; rights?: string; rightsUrl?: string } = {}): Promise<EarSourceAudioRef> {
  const ref: EarSourceAudioRef = {
    id: `ear-audio-${crypto.randomUUID()}`, name: file.name.slice(0, 120) || "Source audio",
    ...(metadata.credit?.trim() ? { credit: metadata.credit.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120) } : {}),
    ...(metadata.rights?.trim() ? { rights: metadata.rights.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 240) } : {}),
    ...(metadata.rightsUrl && /^https?:\/\//i.test(metadata.rightsUrl) ? { rightsUrl: metadata.rightsUrl.slice(0, 320) } : {}),
  };
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put({ ...ref, blob: file, savedAt: new Date().toISOString() } satisfies StoredClip);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("The source clip could not be saved."));
      transaction.onabort = () => reject(transaction.error ?? new Error("The source clip could not be saved."));
    });
    return ref;
  } finally {
    database.close();
  }
}

export async function loadEarSourceAudio(id: string): Promise<Blob | null> {
  if (!/^ear-audio-[0-9a-f-]{36}$/i.test(id)) return null;
  const database = await openDatabase();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(id);
      request.onsuccess = () => {
        const value = request.result as StoredClip | undefined;
        resolve(value && value.id === id && value.blob instanceof Blob ? value.blob : null);
      };
      request.onerror = () => reject(request.error ?? new Error("The source clip could not be loaded."));
    });
  } finally {
    database.close();
  }
}

export async function deleteEarSourceAudio(id: string): Promise<void> {
  if (!/^ear-audio-[0-9a-f-]{36}$/i.test(id)) return;
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("The source clip could not be removed."));
      transaction.onabort = () => reject(transaction.error ?? new Error("The source clip could not be removed."));
    });
  } finally {
    database.close();
  }
}
