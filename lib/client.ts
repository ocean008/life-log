"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Change, Draft, Entry } from "./types";

const databaseName = "life-log";
const stores = { saved: "entries", pending: "pending", changes: "changes" } as const;
const trashLifetime = 30 * 24 * 60 * 60 * 1000;

type Rejection = { status: number; message: string };
type QueuedEntry = Draft & { id: string; createdAt: string; order?: number; rejection?: Rejection };
type QueuedChange = {
  id: string;
  change: Change;
  base: Entry;
  createdAt: string;
  order: number;
  dependsOn?: string;
  rejection?: Rejection;
  current?: Entry;
};
type LocalLog = { saved: Entry[]; pending: QueuedEntry[]; changes: QueuedChange[] };
type Conflict = { opId: string; local: Entry; current: Entry };

function isObsoletePhotoRejection(entry: QueuedEntry) {
  return entry.rejection?.status === 409 && entry.kind === "recap" && Boolean(entry.photoData)
    && entry.rejection.message === "A photo is already saved for this day";
}

function projectChange(base: Entry, queued: QueuedChange): { entry: Entry; related?: Entry } {
  const { action, draft, opId } = queued.change;
  const entry = { ...base, revision: (base.revision ?? 0) + 1 };
  switch (action) {
    case "edit":
      if (draft) {
        const { date, text, amount, direction, currency, category, kg, kcal, meal } = draft;
        Object.assign(entry, { date, text, amount, direction, currency, category, kg, kcal, meal });
      }
      break;
    case "delete":
      entry.deletedAt = queued.createdAt;
      break;
    case "restore":
      delete entry.deletedAt;
      break;
    case "removePhoto":
      if ((entry.photo || entry.photoData) && entry.text?.trim()) {
        const related: Entry = {
          id: opId, kind: "recap", date: entry.date, createdAt: entry.createdAt, source: entry.source,
          deletedAt: queued.createdAt, photo: entry.photo, photoData: entry.photoData,
          revision: 0,
        };
        delete entry.photo;
        delete entry.photoData;
        delete entry.coverAt;
        return { entry, related };
      }
      entry.deletedAt = queued.createdAt;
      break;
    case "cover":
      entry.coverAt = queued.createdAt;
      break;
  }
  return { entry };
}

function projectOperations(changes: QueuedChange[]) {
  const projected = new Map<string, { entry: Entry; related?: Entry }>();
  for (const operation of changes) {
    const previous = operation.dependsOn ? projected.get(operation.dependsOn) : undefined;
    const base = previous?.entry.id === operation.change.id ? previous.entry : previous?.related;
    projected.set(operation.id, projectChange(base ?? operation.base, operation));
  }
  return projected;
}

function orderedChanges(changes: QueuedChange[]) {
  return changes.sort((a, b) => a.order - b.order);
}

class ClientValidationError extends Error {}

export const photoLimit = 50_000;
const jpegPrefix = "data:image/jpeg;base64,";
const canonicalBase64 = /^(?:(?:[A-Za-z0-9+/]{4})+|(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=))$/;

export function photoByteLength(photoData: string): number {
  if (typeof photoData !== "string" || !photoData.startsWith(jpegPrefix)) {
    throw new ClientValidationError("Use a JPEG photo.");
  }
  const base64 = photoData.slice(jpegPrefix.length);
  if (!canonicalBase64.test(base64)) {
    throw new ClientValidationError("Use a JPEG photo.");
  }
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const size = (base64.length * 3) / 4 - padding;
  if (size <= 0 || size > photoLimit) {
    throw new ClientValidationError("Photo must be at most 50,000 bytes.");
  }
  const header = atob(base64.slice(0, 4));
  if (header.length < 2 || header.charCodeAt(0) !== 0xff || header.charCodeAt(1) !== 0xd8) {
    throw new ClientValidationError("Use a JPEG photo.");
  }
  return size;
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 2);
    request.onupgradeneeded = () => {
      for (const name of Object.values(stores)) {
        if (!request.result.objectStoreNames.contains(name)) {
          request.result.createObjectStore(name, { keyPath: "id" });
        }
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      db.onclose = () => {
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function withDatabase<T>(work: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openDatabase();
  try {
    return await work(db);
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidStateError") {
      database = undefined;
      return await work(await openDatabase());
    }
    throw error;
  }
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("Local storage transaction was interrupted."));
  });
}

async function readLocal(): Promise<LocalLog> {
  return withDatabase(async (db) => {
    const transaction = db.transaction(Object.values(stores), "readonly");
    const done = completed(transaction);
    const saved = transaction.objectStore(stores.saved).getAll();
    const pending = transaction.objectStore(stores.pending).getAll();
    const changes = transaction.objectStore(stores.changes).getAll();
    await done;
    return { saved: saved.result, pending: pending.result, changes: orderedChanges(changes.result) };
  });
}

function nextOrder(pending: QueuedEntry[], changes: QueuedChange[]) {
  return [...pending, ...changes].reduce((next, operation) =>
    Math.max(next, (operation.order ?? Date.parse(operation.createdAt)) + 1), Date.now());
}

async function storePending(entry: QueuedEntry) {
  if (entry.photoData !== undefined) photoByteLength(entry.photoData);
  await withDatabase(async (db) => {
    const transaction = db.transaction([stores.pending, stores.changes], "readwrite", { durability: "strict" });
    const done = completed(transaction);
    const pending = transaction.objectStore(stores.pending);
    const previous = pending.getAll();
    const changes = transaction.objectStore(stores.changes).getAll();
    changes.onsuccess = () => {
      pending.add({ ...entry, order: nextOrder(previous.result, changes.result) });
    };
    await done;
  });
}

async function storeChange(entry: Entry, action: Change["action"], draft?: Draft) {
  await withDatabase(async (db) => {
    const transaction = db.transaction([stores.pending, stores.changes], "readwrite", { durability: "strict" });
    const done = completed(transaction);
    const changes = transaction.objectStore(stores.changes);
    const pendingRequest = transaction.objectStore(stores.pending).getAll();
    const changesRequest = changes.getAll();
    changesRequest.onsuccess = () => {
      const queued = orderedChanges(changesRequest.result);
      const revision = entry.revision ?? 0;
      const projected = projectOperations(queued);
      const predecessor = queued.findLast(({ id }) => {
        const result = projected.get(id);
        const candidate = result?.entry.id === entry.id ? result.entry : result?.related;
        return candidate?.id === entry.id;
      });
      const latest = predecessor ? projected.get(predecessor.id) : undefined;
      const visible = latest?.entry.id === entry.id ? latest.entry : latest?.related;
      const dependsOn = predecessor && (visible?.revision ?? 0) === revision ? predecessor.id
        : pendingRequest.result.some((pending) => pending.id === entry.id) ? entry.id : undefined;
      const opId = crypto.randomUUID();
      changes.add({
        id: opId, change: { opId, id: entry.id, baseRevision: revision, action, draft },
        base: entry, order: nextOrder(pendingRequest.result, queued), createdAt: new Date().toISOString(),
        dependsOn,
      } satisfies QueuedChange);
    };
    await done;
  });
}

async function confirmPending(operationId: string, store: typeof stores.pending | typeof stores.changes,
  entry: Entry, related?: Entry, operation?: QueuedChange) {
  await withDatabase(async (db) => {
    const transaction = db.transaction(Object.values(stores), "readwrite", { durability: "strict" });
    const done = completed(transaction);
    const saved = transaction.objectStore(stores.saved);
    saved.put(entry);
    if (related) saved.put(related);
    transaction.objectStore(store).delete(operationId);
    const changes = transaction.objectStore(stores.changes);
    const request = changes.getAll();
    request.onsuccess = () => {
      for (const queued of request.result as QueuedChange[]) {
        if (queued.dependsOn !== operationId) continue;
        const isPrimary = queued.change.id === entry.id;
        const serverBase = isPrimary ? entry : related;
        const expectedRevision = isPrimary && operation ? operation.change.baseRevision + 1 : 0;
        const base = serverBase && (serverBase.revision ?? 0) === expectedRevision ? serverBase : queued.base;
        changes.put({ ...queued, base, dependsOn: undefined,
          change: { ...queued.change, baseRevision: expectedRevision } });
      }
    };
    await done;
  });
}

async function markRejected(id: string, store: typeof stores.pending | typeof stores.changes,
  rejection: Rejection, current?: Entry) {
  await withDatabase(async (db) => {
    const transaction = db.transaction(Object.values(stores), "readwrite", { durability: "strict" });
    const done = completed(transaction);
    const queue = transaction.objectStore(store);
    const request = queue.get(id);
    request.onsuccess = () => {
      if (!request.result) return;
      queue.put({ ...request.result, rejection, current });
      if (current) transaction.objectStore(stores.saved).put(current);
    };
    await done;
  });
}

async function settleConflict(opId: string, choice: "local" | "server") {
  await withDatabase(async (db) => {
    const transaction = db.transaction(Object.values(stores), "readwrite", { durability: "strict" });
    const done = completed(transaction);
    const changes = transaction.objectStore(stores.changes);
    const request = changes.getAll();
    request.onsuccess = () => {
      const queued = orderedChanges(request.result);
      const operation = queued.find(({ id }) => id === opId);
      if (!operation?.current) return;
      if (choice === "local") {
        const current = operation.current;
        const revision = current.revision ?? 0;
        const { action } = operation.change;
        if ((action === "restore" && !current.deletedAt) || (action === "delete" && current.deletedAt) ||
            (action === "removePhoto" && !current.photo && !current.photoData)) {
          changes.delete(opId);
          for (const pending of queued) {
            if (pending.dependsOn === opId && pending.change.id === current.id) {
              changes.put({ ...pending, base: current, dependsOn: undefined,
                change: { ...pending.change, baseRevision: revision } });
            }
          }
          return;
        }
        const keep = { ...operation, base: current, rejection: undefined, current: undefined,
          change: { ...operation.change, baseRevision: revision } };
        if (current.deletedAt && action !== "restore") {
          const restoreId = crypto.randomUUID();
          changes.add({
            id: restoreId,
            change: { opId: restoreId, id: current.id, action: "restore", baseRevision: revision },
            base: current, createdAt: new Date().toISOString(), order: operation.order - 0.5,
          } satisfies QueuedChange);
          keep.dependsOn = restoreId;
          keep.change.baseRevision = revision + 1;
        }
        changes.put(keep);
        return;
      }
      const discarded = new Set([opId]);
      for (const pending of queued) {
        if (pending.dependsOn && discarded.has(pending.dependsOn)) discarded.add(pending.id);
      }
      discarded.forEach((id) => changes.delete(id));
    };
    await done;
  });
}

function projectLocal(data: LocalLog) {
  const byId = new Map(data.saved.map((entry) => [entry.id, entry]));
  const projected = projectOperations(data.changes);
  let rejectedMessage: string | null = null;

  for (const queued of data.pending) {
    const { rejection, makeCover, order: _order, ...draft } = queued;
    const entry = { ...draft, coverAt: makeCover ? draft.createdAt : undefined };
    byId.set(entry.id, entry);
    if (rejection && !isObsoletePhotoRejection(queued)) rejectedMessage ??= rejection.message;
  }
  for (const operation of data.changes) {
    const result = projected.get(operation.id);
    if (!result) continue;
    byId.set(result.entry.id, result.entry);
    if (result.related) byId.set(result.related.id, result.related);
    if (operation.rejection) rejectedMessage ??= operation.rejection.message;
  }
  const conflicts: Conflict[] = [];
  for (const operation of data.changes) {
    if (!operation.current) continue;
    const local = byId.get(operation.change.id);
    if (local) conflicts.push({ opId: operation.id, local, current: operation.current });
  }

  const entries = [...byId.values()].sort((a, b) =>
    b.date.localeCompare(a.date) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return {
    entries: entries.filter(({ deletedAt }) => !deletedAt),
    trash: entries.filter(({ deletedAt }) => deletedAt && Date.parse(deletedAt) > Date.now() - trashLifetime)
      .sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!)),
    rejectedMessage, conflicts,
  };
}

async function replaceSnapshot(entries: Entry[]) {
  await withDatabase(async (db) => {
    const transaction = db.transaction(stores.saved, "readwrite");
    const done = completed(transaction);
    const saved = transaction.objectStore(stores.saved);
    saved.clear();
    entries.forEach((entry) => saved.put(entry));
    await done;
  });
}

class EntryRequestError extends Error {
  constructor(readonly status: number, message: string, readonly definite = false, readonly current?: Entry) {
    super(message);
  }
}

async function requestLog<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(path, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      const isJson = response.headers.get("content-type")?.toLowerCase().includes("application/json") ?? false;
      const result = isJson ? await response.json().catch(() => null) : null;
      const definite = typeof result?.error === "string";
      const message = definite ? result.error : `Life Log returned HTTP ${response.status}.`;
      throw new EntryRequestError(response.status, message, definite, result?.current);
    }
    return await response.json() as T;
  } finally {
    window.clearTimeout(timeout);
  }
}

let workerRegistration: Promise<ServiceWorkerRegistration> | undefined;

async function registerOfflineShell() {
  workerRegistration ??= (async () => {
    const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
    const installing = registration.installing ?? registration.waiting;
    if (installing && !registration.active) {
      await new Promise<void>((resolve, reject) => {
        const stateChanged = () => {
          if (installing.state === "redundant") {
            installing.removeEventListener("statechange", stateChanged);
            reject(new Error("The offline app shell did not install."));
          } else if (installing.state === "activated") {
            installing.removeEventListener("statechange", stateChanged);
            resolve();
          }
        };
        installing.addEventListener("statechange", stateChanged);
        stateChanged();
      });
    }
    return navigator.serviceWorker.ready;
  })()
    .catch((error) => {
      workerRegistration = undefined;
      throw error;
    });
  const registration = await workerRegistration;
  const warm = () => {
    const urls = performance.getEntriesByType("resource").map(({ name }) => name);
    registration.active?.postMessage({ type: "CACHE_RESOURCES", urls });
  };
  warm();
  if (document.readyState !== "complete") window.addEventListener("load", warm, { once: true });
}

export function useLog() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [trash, setTrash] = useState<Entry[]>([]);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [rejectedError, setRejectedError] = useState<string | null>(null);
  const [shellError, setShellError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const channel = useRef<BroadcastChannel | null>(null);
  const syncTail = useRef(Promise.resolve());
  const active = useRef(false);
  const localRead = useRef(0);
  const needsRefresh = useRef(true);

  const showLocal = useCallback(async () => {
    const sequence = ++localRead.current;
    const data = await readLocal();
    if (active.current && sequence === localRead.current) {
      const projected = projectLocal(data);
      setEntries(projected.entries);
      setTrash(projected.trash);
      setPending(data.pending.length + data.changes.length);
      setConflicts(projected.conflicts);
      setRejectedError(projected.rejectedMessage);
      setReady(true);
    }
    return data;
  }, []);

  const sync = useCallback((force = false) => {
    if (force) needsRefresh.current = true;
    const run = async () => {
      if (!active.current) return;
      try {
        const syncWithServer = async () => {
          if (!active.current) return;
          let local = await showLocal();
          if (!navigator.onLine) return;

          let uploadError: string | null = null;
          let changed = false;
          const attempted = new Set<string>();
          while (!uploadError && active.current && navigator.onLine) {
            const blocked = new Set([...local.pending, ...local.changes].map(({ id }) => id));
            const operations = [
              ...local.pending
                .filter((pending) => !pending.rejection || isObsoletePhotoRejection(pending))
                .map((pending) => ({ store: stores.pending, pending,
                  order: pending.order ?? Date.parse(pending.createdAt), id: pending.id })),
              ...local.changes
                .filter(({ rejection, dependsOn }) => !rejection && (!dependsOn || !blocked.has(dependsOn)))
                .map((queued) => ({ store: stores.changes, queued, order: queued.order, id: queued.id })),
            ];
            const next = operations.sort((a, b) => a.order - b.order).find(({ id }) => !attempted.has(id));
            if (!next) break;
            attempted.add(next.id);

            let body: Draft & { id: string; createdAt: string } | Change;
            if ("pending" in next) {
              const { rejection: _rejection, order: _order, ...entry } = next.pending;
              body = entry;
            } else {
              body = next.queued.change;
            }
            try {
              const { entry: saved, related } = await requestLog<{ entry: Entry; related?: Entry }>(`/api/${next.store === stores.pending ? "entries" : "changes"}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              });
              if (saved?.id !== body.id) throw new Error("The server did not confirm this change.");
              await confirmPending(next.id, next.store, saved, related, "queued" in next ? next.queued : undefined);
              changed = true;
            } catch (error) {
              if (error instanceof EntryRequestError && error.definite && [400, 404, 409, 410, 413, 415, 422].includes(error.status)) {
                const current = error.status === 409 && error.current?.id === body.id ? error.current : undefined;
                await markRejected(next.id, next.store, { status: error.status, message: error.message }, current);
                needsRefresh.current = true;
                channel.current?.postMessage("changed");
              } else {
                uploadError = error instanceof EntryRequestError ? error.message : "Sync paused.";
              }
            }
            local = await showLocal();
          }

          if (changed) {
            needsRefresh.current = true;
            channel.current?.postMessage("changed");
          }
          if (uploadError) {
            if (active.current) setSyncError(`${uploadError} Pending entries are saved on this device.`);
            return;
          }

          if (active.current && needsRefresh.current && navigator.onLine) {
            needsRefresh.current = false;
            try {
              const snapshot = await requestLog<{ entries: Entry[] }>("/api/entries?includeTrash=1");
              if (!Array.isArray(snapshot.entries)) throw new Error("Invalid entry list.");
              await replaceSnapshot(snapshot.entries);
              channel.current?.postMessage("changed");
              await showLocal();
            } catch {
              needsRefresh.current = true;
              if (active.current) setSyncError("Life Log is unavailable. Showing entries saved on this device.");
              return;
            }
          }
          if (active.current) setSyncError(null);
        };

        if (navigator.locks) await navigator.locks.request("life-log-sync", syncWithServer);
        else await syncWithServer();
      } catch {
        if (active.current) {
          setSyncError("Life Log could not read local storage.");
          setReady(true);
        }
      }
    };
    syncTail.current = syncTail.current.then(run);
    return syncTail.current;
  }, [showLocal]);

  useEffect(() => {
    active.current = true;
    const loadLocal = () => {
      void showLocal().catch(() => {
        if (active.current) {
          setSyncError("Life Log could not read local storage.");
          setReady(true);
        }
      });
    };
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("life-log");
      channel.current.onmessage = loadLocal;
    }
    const updateConnection = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) {
        void sync(true);
        prepareOfflineShell();
      }
    };
    const prepareOfflineShell = () => {
      if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
      void registerOfflineShell().then(() => {
        if (active.current) setShellError(null);
      }).catch(() => {
        if (active.current) setShellError("Life Log could not set up offline reopening on this device.");
      });
    };
    const resume = () => {
      if (document.visibilityState !== "hidden") updateConnection();
    };
    setOnline(navigator.onLine);
    loadLocal();
    void sync(true);
    if (navigator.onLine) prepareOfflineShell();

    const retry = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState !== "hidden") void sync();
    }, 15_000);
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    window.addEventListener("pageshow", updateConnection);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active.current = false;
      channel.current?.close();
      channel.current = null;
      window.clearInterval(retry);
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
      window.removeEventListener("pageshow", updateConnection);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [showLocal, sync]);

  const save = useCallback(async (draft: Draft) => {
    const id = crypto.randomUUID();
    try {
      await storePending({ ...draft, id, createdAt: new Date().toISOString() });
    } catch (error) {
      if (error instanceof ClientValidationError) throw error;
      throw new Error("This device could not save the entry. Your draft is still open.");
    }
    channel.current?.postMessage("changed");
    try {
      await showLocal();
    } catch {
      setSyncError("The entry was saved on this device. Life Log could not reload the list.");
    }
    void sync();
    return id;
  }, [showLocal, sync]);

  const refresh = useCallback(() => sync(true), [sync]);
  const change = useCallback(async (entry: Entry, action: Change["action"], draft?: Draft) => {
    await storeChange(entry, action, draft);
    channel.current?.postMessage("changed");
    await showLocal().catch(() => {
      setSyncError("The change was saved on this device. Life Log could not reload the list.");
    });
    void sync();
  }, [showLocal, sync]);

  const resolveConflict = useCallback(async (opId: string, choice: "local" | "server") => {
    await settleConflict(opId, choice);
    channel.current?.postMessage("changed");
    await showLocal().catch(() => {
      setSyncError("Your choice was saved on this device. Life Log could not reload the list.");
    });
    void sync(true);
  }, [showLocal, sync]);

  const error = syncError ?? rejectedError ?? shellError;
  return { entries, trash, ready, pending, online, error, save, refresh, change, conflicts, resolveConflict };
}

export type PreparedPhoto = { dataUrl: string; bytes: number };

const jpegDataUrlPattern = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

function decodedJpegBytes(dataUrl: string): number | null {
  const match = jpegDataUrlPattern.exec(dataUrl);
  if (!match) return null;
  const base64 = match[1];
  if (base64.length < 8 || base64.length % 4 !== 0) return null;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = (base64.length / 4) * 3 - padding;
  if (bytes <= 0 || bytes > photoLimit) return null;
  const head = atob(base64.slice(0, 4));
  const tail = atob(base64.slice(-8));
  if (head.charCodeAt(0) !== 0xff || head.charCodeAt(1) !== 0xd8) return null;
  if (tail.charCodeAt(tail.length - 2) !== 0xff || tail.charCodeAt(tail.length - 1) !== 0xd9) return null;
  return bytes;
}

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("Life Log could not read the photo."));
    reader.readAsDataURL(blob);
  });
}

function openImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const source = new Image();
    source.onload = () => resolve(source);
    source.onerror = () => reject(new Error("This browser could not open the photo. Try a JPEG, PNG or WebP."));
    source.src = url;
  });
}

export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  if (!file || file.size === 0) {
    throw new Error("This browser could not open the photo. Try a JPEG, PNG or WebP.");
  }
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const image = await openImage(url).catch(async () => openImage(await readDataUrl(file)));
    const sourceWidth = image.naturalWidth;
    const sourceHeight = image.naturalHeight;
    if (!sourceWidth || !sourceHeight) {
      throw new Error("This browser could not open the photo. Try a JPEG, PNG or WebP.");
    }
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("This browser could not prepare the photo.");

    const encode = (quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
        .then((blob) => (blob?.type === "image/jpeg" && blob.size > 0 && blob.size <= photoLimit ? blob : null));

    const longestEdge = Math.max(sourceWidth, sourceHeight);
    for (let edge = Math.min(1280, longestEdge); edge >= 1; edge = Math.floor(edge * 0.8)) {
      const scale = edge / longestEdge;
      canvas.width = Math.max(1, Math.round(sourceWidth * scale));
      canvas.height = Math.max(1, Math.round(sourceHeight * scale));
      context.imageSmoothingEnabled = true;
      if ("imageSmoothingQuality" in context) context.imageSmoothingQuality = "high";
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      const minQuality = edge > 420 ? 0.56 : 0.45;
      const maxQuality = 0.92;
      let best = await encode(minQuality);
      if (!best) continue;

      const top = await encode(maxQuality);
      if (top) {
        best = top;
      } else {
        let low = minQuality;
        let high = maxQuality;
        for (let step = 0; step < 6; step++) {
          const mid = (low + high) / 2;
          const candidate = await encode(mid);
          if (candidate) {
            best = candidate;
            low = mid;
          } else {
            high = mid;
          }
        }
      }

      const dataUrl = await readDataUrl(best);
      const bytes = decodedJpegBytes(dataUrl);
      if (bytes !== null && bytes === best.size) return { dataUrl, bytes };
    }
    throw new Error("Life Log could not prepare a photo of at most 50,000 bytes.");
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

export async function compressPhoto(file: File): Promise<string> {
  return (await preparePhoto(file)).dataUrl;
}
