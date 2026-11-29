export type ImprovisationBackingRole = "drums" | "bass" | "harmony" | "other";
export type ImprovisationBackingStemFile = {
  id: string;
  name: string;
  role: ImprovisationBackingRole;
  mimeType: string;
  blob: Blob;
  volume: number;
  muted: boolean;
};
export type ImprovisationBackingProject = {
  id: string;
  profileId: string;
  name: string;
  savedAt: string;
  trackBpm: number;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  offsetSeconds: number;
  anchorOneSeconds: number;
  anchorTwoSeconds: number;
  barsBetweenAnchors: number;
  stems: ImprovisationBackingStemFile[];
};

const DATABASE = "drum-hero-improvisation-backing-v1";
const STORE = "projects";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Local backing projects are unavailable in this browser."));
      return;
    }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local backing storage."));
  });
}

export async function readImprovisationBackingProjects(profileId: string): Promise<ImprovisationBackingProject[]> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE, "readonly").objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result as ImprovisationBackingProject[])
        .filter(project => project?.profileId === profileId && Array.isArray(project.stems))
        .sort((a, b) => b.savedAt.localeCompare(a.savedAt)));
      request.onerror = () => reject(request.error ?? new Error("Could not read local backing projects."));
    });
  } finally {
    database.close();
  }
}

export async function saveImprovisationBackingProject(project: ImprovisationBackingProject): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).put(project);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the backing project."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Backing project save was cancelled."));
    });
  } finally {
    database.close();
  }
}

export async function deleteImprovisationBackingProject(id: string): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).delete(id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not delete the backing project."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Backing project deletion was cancelled."));
    });
  } finally {
    database.close();
  }
}
