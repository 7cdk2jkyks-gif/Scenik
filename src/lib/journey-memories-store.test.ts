import { test, expect, mock } from "bun:test";
let account = "00000000-0000-4000-8000-000000000002";
let beforeUser: () => Promise<void> = async () => {};
mock.module("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: async () => {
        await beforeUser();
        return { data: { user: { id: account, is_anonymous: false } }, error: null };
      },
    },
  },
}));
const { listMemories, saveMemory, reencodePhoto, deleteMemories } =
  await import("./journey-memories-store");
const owner = "00000000-0000-4000-8000-000000000001";
test("foreign account reads and writes reject before opening photo storage", async () => {
  let opened = 0;
  Object.assign(globalThis, {
    indexedDB: {
      open() {
        opened++;
        throw Error();
      },
    },
  });
  await expect(listMemories(owner)).rejects.toThrow("MEMORIES_OWNER_CHANGED");
  await expect(
    saveMemory(owner, new Blob(), new Blob(), { source: "saved", score: null }),
  ).rejects.toThrow("MEMORIES_OWNER_CHANGED");
  expect(opened).toBe(0);
});
test("photo processing rejects non-images and excessive inputs before decoding", async () => {
  await expect(
    reencodePhoto(new File(["private"], "photo.svg", { type: "image/svg+xml" })),
  ).rejects.toThrow();
  await expect(reencodePhoto(new File([], "empty.jpg", { type: "image/jpeg" }))).rejects.toThrow();
});
test("photo processing saves only fresh canvas encoding and always releases the source URL", async () => {
  const urls: string[] = [];
  let revoked = false;
  let drawn = false;
  const originalCreate = URL.createObjectURL,
    originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    urls.push("local");
    return "blob:local";
  };
  URL.revokeObjectURL = () => {
    revoked = true;
  };
  Object.assign(globalThis, {
    Image: class {
      naturalWidth = 4000;
      naturalHeight = 3000;
      src = "";
      async decode() {}
    },
    document: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage() {
            drawn = true;
          },
        }),
        toBlob(cb: (blob: Blob) => void, type: string) {
          cb(new Blob(["pixels only"], { type }));
        },
      }),
    },
  });
  try {
    const result = await reencodePhoto(
      new File(["EXIF GPS PRIVATE"], "original.jpg", { type: "image/jpeg" }),
    );
    expect(await result.text()).toBe("pixels only");
    expect(result.type).toBe("image/jpeg");
    expect(drawn).toBe(true);
    expect(revoked).toBe(true);
    expect(urls).toHaveLength(1);
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

test("delete-all invalidates an in-flight save before it can recreate local data", async () => {
  account = owner;
  let userCalls = 0,
    writes = 0;
  let reached!: () => void, release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  beforeUser = async () => {
    if (++userCalls === 4) {
      reached();
      await resume;
    }
  };
  function request<T>(result: T, after?: () => void) {
    const q = { result, onsuccess: () => {} };
    queueMicrotask(() => {
      q.onsuccess();
      after?.();
    });
    return q;
  }
  const db = {
    close() {},
    transaction() {
      const tx = {
        oncomplete: () => {},
        objectStore: () => ({
          add() {
            writes++;
          },
          index: (name: string) => {
            expect(name).toBe("owner");
            return {
              getAll: (id: string) => {
                expect(id).toBe(owner);
                return request([]);
              },
              openCursor: () => request(null, () => tx.oncomplete()),
            };
          },
        }),
      };
      return tx;
    },
  };
  Object.assign(globalThis, {
    indexedDB: { open: () => request(db) },
    IDBKeyRange: { only: (id: string) => id },
  });
  const saving = saveMemory(owner, new Blob(), new Blob(), { source: "saved", score: null });
  await waiting;
  await deleteMemories(owner);
  release();
  await expect(saving).rejects.toThrow("MEMORIES_STORAGE_CHANGED");
  expect(writes).toBe(0);
});
