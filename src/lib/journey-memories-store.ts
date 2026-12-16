import { supabase } from "@/integrations/supabase/client";
import { memoriesOwnerMatches } from "./journey-memories";
import type { JourneyImageData } from "./journey-memory-image";
export type LocalMemory = {
  id: string;
  owner: string;
  photo: Blob;
  postcard: Blob;
  details: JourneyImageData;
  createdAt: string;
};
const DATABASE = "scenik-journey-memories-v1";
const revisions = new Map<string, number>();
async function verified(owner: string) {
  const { data, error } = await supabase.auth.getUser();
  if (error || data.user?.is_anonymous || !memoriesOwnerMatches(owner, data.user?.id))
    throw Error("MEMORIES_OWNER_CHANGED");
}
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("memories", { keyPath: "id" }).createIndex("owner", "owner");
    request.onerror = () => reject(Error("LOCAL_STORAGE_UNAVAILABLE"));
    request.onsuccess = () => resolve(request.result);
  });
}
export async function listMemories(owner: string): Promise<LocalMemory[]> {
  await verified(owner);
  const db = await database();
  try {
    const rows = await new Promise<LocalMemory[]>((resolve, reject) => {
      const q = db.transaction("memories").objectStore("memories").index("owner").getAll(owner);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(Error("LOCAL_STORAGE_UNAVAILABLE"));
    });
    await verified(owner);
    return rows;
  } finally {
    db.close();
  }
}
export async function saveMemory(
  owner: string,
  photo: Blob,
  postcard: Blob,
  details: JourneyImageData,
) {
  const revision = revisions.get(owner) ?? 0;
  await verified(owner);
  const rows = await listMemories(owner);
  if (rows.length >= 30) throw Error("MEMORIES_FULL_DELETE_A_COPY");
  const db = await database();
  try {
    await verified(owner);
    if ((revisions.get(owner) ?? 0) !== revision) throw Error("MEMORIES_STORAGE_CHANGED");
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("memories", "readwrite");
      tx.objectStore("memories").add({
        id: crypto.randomUUID(),
        owner,
        photo,
        postcard,
        details,
        createdAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(Error("MEMORIES_SAVE_FAILED"));
    });
  } finally {
    db.close();
  }
}
// Delete is intentionally independent of a live session: account deletion invalidates it.
// This capability only removes this owner's local copies; it cannot read or grant access.
export async function deleteMemories(owner: string, id?: string) {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw Error("INVALID_OWNER");
  revisions.set(owner, (revisions.get(owner) ?? 0) + 1);
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("memories", "readwrite");
      const q = tx.objectStore("memories").index("owner").openCursor(IDBKeyRange.only(owner));
      q.onsuccess = () => {
        const c = q.result;
        if (c) {
          if (!id || c.value.id === id) c.delete();
          c.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(Error("MEMORIES_DELETE_FAILED"));
    });
  } finally {
    db.close();
  }
}
export async function reencodePhoto(file: File): Promise<Blob> {
  if (
    !/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) ||
    file.size > 15_000_000 ||
    file.size === 0
  )
    throw Error("Choose an image up to 15 MB.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || image.naturalWidth * image.naturalHeight > 60_000_000)
      throw Error("Photo is too large.");
    const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Photo editing unavailable.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(Error("Photo encoding failed."))),
        "image/jpeg",
        0.9,
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
