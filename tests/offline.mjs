// Run with node tests/offline.mjs. esbuild, react, react-dom, and playwright-core
// can be loaded from another node_modules via OFFLINE_TEST_NODE_MODULES.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const workspace = fileURLToPath(new URL("..", import.meta.url));
const modules = process.env.OFFLINE_TEST_NODE_MODULES ??
  resolve(workspace, "node_modules");
const require = createRequire(resolve(modules, "../package.json"));
const { build } = require("esbuild");
const playwright = require("playwright-core");
const engine = process.env.OFFLINE_TEST_BROWSER ?? "chromium";
const worker = await readFile(new URL("../public/sw.js", import.meta.url));
const app = await build({
  absWorkingDir: workspace,
  bundle: true,
  define: { "process.env.NODE_ENV": '"production"' },
  nodePaths: [modules],
  write: false,
  stdin: {
    resolveDir: workspace,
    loader: "jsx",
    contents: `
      import React, { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { compressPhoto, preparePhoto, useLog } from "./lib/client.ts";
      function App() {
        const { entries, ready, online, pending, save, error, conflicts, change, trash, resolveConflict } = useLog();
        const [preparedBytes, setPreparedBytes] = useState(0);
        return <main>
          <div id="status">{[ready, online, pending, error].join("|")}</div>
          <div id="prepared-bytes">{preparedBytes}</div>
          <input type="file" accept="image/*" id="photo" />
          <input type="date" id="date" defaultValue="2026-01-08" />
          <button onClick={async () => {
            const file = document.querySelector("#photo").files[0];
            const prepared = await preparePhoto(file);
            const compressed = await compressPhoto(file);
            if (prepared.dataUrl !== compressed) throw new Error("compressPhoto and preparePhoto diverged");
            setPreparedBytes(prepared.bytes);
            const date = document.querySelector("#date").value;
            const text = "Fictional January recap";
            await save({ date, kind: "recap", text, photoData: prepared.dataUrl });
          }}>Save recap</button>
          <button onClick={() => save({ date: "2026-01-09", kind: "note", text: "A separate entry" })}>Save note</button>
          <button onClick={async () => {
            const { dataUrl } = await preparePhoto(document.querySelector("#photo").files[0]);
            await save({ date: "2026-01-08", kind: "recap", text: "Retaken cover", photoData: dataUrl, makeCover: true });
          }}>Retake cover</button>
          {conflicts.map(({ opId, local, current }) => <section key={opId}>
            <p>Local: {local.text}</p><p>Server: {current.text}</p>
            <button onClick={() => resolveConflict(opId, "local")}>Keep mine</button>
            <button onClick={() => resolveConflict(opId, "server")}>Use server</button>
          </section>)}
          {entries.map(entry => <article key={entry.id} data-entry-id={entry.id} data-cover={entry.coverAt}>
            <span>{entry.text}</span>{entry.photoData && <img src={entry.photoData} />}
            <button onClick={() => change(entry, "edit", {
              kind: entry.kind, date: entry.date, text: entry.text + " edited"
            })}>Edit</button>
            <button onClick={() => change(entry, "delete")}>Delete</button>
            <button onClick={() => change(entry, "removePhoto")}>Remove photo</button>
            <button onClick={() => change(entry, "cover")}>Cover</button>
          </article>)}
          {trash.map(entry => <article key={entry.id} data-trash-id={entry.id}>
            <span>{entry.text || "Trashed photo"}</span>
            <button onClick={() => change(entry, "restore")}>Restore</button>
          </article>)}
        </main>;
      }
      createRoot(document.querySelector("#app")).render(<App />);
    `,
  },
});

const seed = { id: "fictional-seed", date: "2026-01-07", kind: "recap", text: "Previously synced recap" };
const records = new Map([[seed.id, seed]]);
let loseAcknowledgment = false;
let networkAvailable = true;
let serviceUnavailable = false;
const attempts = [];
const changeAttempts = [];
const requestOrder = [];
const acceptedChanges = new Map();
let loseChangeAcknowledgment = false;
const uploadedPhotoSizes = new Map();
const pages = [];
const server = createServer(async (req, res) => {
  // Playwright's offline setting doesn't cover service-worker-originated requests
  // in every engine. Close the network at the test server as well.
  if (!networkAvailable) {
    req.socket.destroy();
    return;
  }
  const path = req.url?.split("?")[0];
  if (path === "/api/entries" && req.method === "POST") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString());
    attempts.push(data.id);
    requestOrder.push({ id: data.id, action: "create" });
    if (data.photoData) {
      const photoBytes = Buffer.from(data.photoData.split(",")[1], "base64");
      assert.ok(data.photoData.startsWith("data:image/jpeg;base64,"));
      assert.ok(photoBytes.length <= 50_000 && photoBytes.length > 0);
      assert.equal(photoBytes.subarray(0, 2).toString("hex"), "ffd8");
      assert.equal(photoBytes.subarray(-2).toString("hex"), "ffd9");
      uploadedPhotoSizes.set(data.id, photoBytes.length);
    }
    if (!records.has(data.id)) {
      const { photoData: _data, ...rest } = data;
      records.set(data.id, data.photoData ? { ...rest, photo: "fictional.jpg" } : rest);
    }
    if (loseAcknowledgment) {
      loseAcknowledgment = false;
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Sync paused." }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ entry: records.get(data.id) }));
  } else if (path === "/api/changes" && req.method === "POST") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const change = JSON.parse(Buffer.concat(chunks).toString());
    changeAttempts.push(change);
    requestOrder.push(change);
    const current = records.get(change.id);
    const reply = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
    };
    if (acceptedChanges.has(change.opId)) {
      reply(200, { entry: current, related: records.get(change.opId) });
      return;
    }
    if (change.baseRevision !== (current.revision ?? 0) ||
        (current.deletedAt && change.action !== "restore")) {
      reply(409, { error: "The entry has changed.", current });
      return;
    }
    const entry = { ...current, revision: (current.revision ?? 0) + 1 };
    const timestamp = new Date().toISOString();
    let related;
    switch (change.action) {
      case "edit":
        entry.text = change.draft.text;
        break;
      case "delete":
        entry.deletedAt = timestamp;
        break;
      case "restore":
        delete entry.deletedAt;
        break;
      case "cover":
        entry.coverAt = timestamp;
        break;
      case "removePhoto":
        related = { id: change.opId, date: entry.date, revision: 0, kind: "recap",
          createdAt: entry.createdAt, deletedAt: timestamp, photo: entry.photo };
        records.set(related.id, related);
        delete entry.photo;
        delete entry.coverAt;
        break;
    }
    records.set(entry.id, entry);
    acceptedChanges.set(change.opId, true);
    if (loseChangeAcknowledgment) {
      loseChangeAcknowledgment = false;
      reply(503, { error: "Sync paused." });
      return;
    }
    reply(200, { entry, related });
  } else if (path === "/legacy") {
    res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
  } else if (path === "/api/entries") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    const includeTrash = req.url.includes("includeTrash=1");
    res.end(JSON.stringify({ entries: [...records.values()].filter((entry) => includeTrash || !entry.deletedAt) }));
  } else if (path === "/") {
    pages.push(req.url);
    if (serviceUnavailable) {
      res.writeHead(503).end("Unavailable");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end('<!doctype html><html><head><link rel="stylesheet" href="/_next/static/test.css"></head><body><div id="app"></div><script src="/_next/static/test.js"></script></body></html>');
  } else if (path === "/_next/static/test.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" }).end(app.outputFiles[0].contents);
  } else if (path === "/_next/static/test.css") {
    res.writeHead(200, { "Content-Type": "text/css" }).end("body { background: rgb(12, 34, 56) }");
  } else if (path === "/sw.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" }).end(worker);
  } else {
    res.writeHead(404).end();
  }
});

await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const url = `http://127.0.0.1:${server.address().port}`;
async function pickFixture(page, data) {
  // Create a native browser File without relying on the automation driver's
  // temporary upload path when that engine is network-isolated.
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const selected = new DataTransfer();
    selected.items.add(new File([bytes], "fictional.png", { type: "image/png" }));
    document.querySelector("#photo").files = selected.files;
  }, data);
}
let browser;
try {
  browser = await playwright[engine].launch();
  const context = await browser.newContext();
  if (engine === "webkit") {
    // Playwright's WebKit offline switch also disables reads of in-memory Blob
    // objects. Test the network cut at the server and supply the browser event.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => localStorage.getItem("fictional-offline-test") !== "true",
      });
    });
  }
  let page = await context.newPage();
  const setOffline = async (offline) => {
    networkAvailable = !offline;
    if (engine === "webkit") {
      await page.evaluate((disabled) => {
        localStorage.setItem("fictional-offline-test", String(disabled));
        window.dispatchEvent(new Event(disabled ? "offline" : "online"));
      }, offline);
    } else {
      await context.setOffline(offline);
    }
  };
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(url);
  await page.getByText("Previously synced recap").waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await setOffline(true);
  await page.waitForFunction(() => document.querySelector("#status").textContent.startsWith("true|false|0"));
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1700;
    canvas.height = 1100;
    const context = canvas.getContext("2d");
    const pixels = context.createImageData(canvas.width, canvas.height);
    crypto.getRandomValues(new Uint8Array(pixels.data.buffer, 0, 64 * 1024));
    for (let i = 0; i < pixels.data.length; i++) {
      if (i % 4 === 3) pixels.data[i] = 255;
      else pixels.data[i] = (pixels.data[i % (64 * 1024)] * i) % 256;
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await pickFixture(page, image);
  await page.getByRole("button", { name: "Save recap" }).click();
  await page.getByText("Fictional January recap").waitFor();
  const preparedBytes = Number(await page.locator("#prepared-bytes").textContent());
  assert.ok(preparedBytes > 0 && preparedBytes <= 50_000);
  const entryId = await page.getByText("Fictional January recap").locator("..").getAttribute("data-entry-id");
  assert.ok(entryId);
  assert.equal(attempts.length, 0);

  const original = () => page.locator(`[data-entry-id="${entryId}"]`);
  await original().getByRole("button", { name: "Edit" }).click();
  await page.getByText("Fictional January recap edited", { exact: true }).waitFor();
  await original().getByRole("button", { name: "Edit" }).click();
  await page.getByText("Fictional January recap edited edited", { exact: true }).waitFor();

  const visitedPages = pages.length;
  await page.close();
  page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(url);
  await page.getByText("Previously synced recap").waitFor();
  await page.getByText("Fictional January recap edited edited", { exact: true }).waitFor();
  assert.equal(pages.length, visitedPages);
  assert.equal(await page.getByText("Fictional January recap edited edited", { exact: true }).locator("..").getAttribute("data-entry-id"), entryId);
  assert.equal(await page.locator("#status").textContent(), "true|false|3|");
  assert.equal(await page.locator("img").evaluate((element) => element.naturalWidth > 0), true);
  assert.equal(await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor), "rgb(12, 34, 56)");

  loseAcknowledgment = true;
  await setOffline(false);
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("Sync paused"));
  assert.equal(attempts.length, 1);
  assert.equal(records.size, 2);
  await setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await setOffline(false);
  await page.waitForFunction(() => document.querySelector("#status").textContent === "true|true|0|");
  assert.deepEqual(attempts, [entryId, entryId]);
  assert.equal(uploadedPhotoSizes.get(entryId), preparedBytes);
  assert.equal(records.size, 2);
  assert.equal(records.get(entryId).text, "Fictional January recap edited edited");
  assert.deepEqual(changeAttempts.map(({ baseRevision }) => baseRevision), [0, 1]);
  assert.equal(records.get(entryId).revision, 2);

  // A delete acknowledgment may be lost. The dependent restore must wait and
  // retry the same delete ID once without applying the delete twice.
  await setOffline(true);
  await original().getByRole("button", { name: "Delete" }).click();
  const trashed = page.locator(`[data-trash-id="${entryId}"]`);
  await trashed.getByRole("button", { name: "Restore" }).click();
  await original().waitFor();
  loseChangeAcknowledgment = true;
  await setOffline(false);
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("Sync paused"));
  assert.equal(records.get(entryId).revision, 3);
  const lostId = changeAttempts.at(-1).opId;
  await setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await setOffline(false);
  await page.waitForFunction(() => document.querySelector("#status").textContent === "true|true|0|");
  assert.deepEqual(changeAttempts.slice(-2).map(({ action }) => action), ["delete", "restore"]);
  assert.equal(changeAttempts.at(-2).opId, lostId);
  assert.equal(records.get(entryId).revision, 4);
  assert.equal(records.get(entryId).deletedAt, undefined);

  // An offline edit conflicts with another device. An unrelated capture still
  // syncs. The choice survives reopening and can move the full local edit chain.
  await setOffline(true);
  await original().getByRole("button", { name: "Edit" }).click();
  await page.getByText("Fictional January recap edited edited edited", { exact: true }).waitFor();
  await original().getByRole("button", { name: "Edit" }).click();
  await page.getByText("Fictional January recap edited edited edited edited", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Save note" }).click();
  await page.getByText("A separate entry", { exact: true }).waitFor();
  records.set(entryId, { ...records.get(entryId), text: "Another device", revision: 5 });
  await setOffline(false);
  await page.getByText("Server: Another device").waitFor();
  await page.getByText("Local: Fictional January recap edited edited edited edited").waitFor();
  assert.ok([...records.values()].some(({ text }) => text === "A separate entry"));
  serviceUnavailable = true;
  await page.reload();
  await page.getByRole("button", { name: "Keep mine" }).waitFor();
  serviceUnavailable = false;
  await page.getByRole("button", { name: "Keep mine" }).click();
  await page.waitForFunction(() => document.querySelector("#status").textContent === "true|true|0|");
  assert.equal(records.get(entryId).text, "Fictional January recap edited edited edited edited");
  assert.deepEqual(changeAttempts.slice(-2).map(({ baseRevision }) => baseRevision), [5, 6]);

  // Queue the second edit before the next server snapshot can reveal the change.
  await setOffline(true);
  await original().getByRole("button", { name: "Edit" }).click();
  await page.getByText("Fictional January recap edited edited edited edited edited", { exact: true }).waitFor();
  records.set(entryId, { ...records.get(entryId), text: "Prefer the server", revision: 8 });
  await setOffline(false);
  await page.getByText("Server: Prefer the server").waitFor();
  await page.getByRole("button", { name: "Use server" }).click();
  await page.getByText("Prefer the server", { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector("#status").textContent === "true|true|0|");
  assert.equal(records.get(entryId).revision, 8);

  await setOffline(true);
  await original().getByRole("button", { name: "Cover" }).click();
  await page.waitForFunction((id) => document.querySelector(`[data-entry-id="${id}"]`).dataset.cover, entryId);
  await original().getByRole("button", { name: "Remove photo" }).click();
  const detached = page.getByText("Trashed photo", { exact: true }).locator("..");
  const detachedId = await detached.getAttribute("data-trash-id");
  await detached.getByRole("button", { name: "Restore" }).click();
  await setOffline(false);
  await page.waitForFunction(() => document.querySelector("#status").textContent === "true|true|0|");
  assert.equal(records.get(entryId).text, "Prefer the server");
  assert.equal(records.get(entryId).photo, undefined);
  assert.equal(records.get(entryId).coverAt, undefined);
  assert.equal(records.get(detachedId).photo, "fictional.jpg");
  assert.equal(records.get(detachedId).deletedAt, undefined);

  await setOffline(true);
  await original().getByRole("button", { name: "Edit" }).click();
  await page.getByText("Prefer the server edited", { exact: true }).waitFor();
  records.set(entryId, { ...records.get(entryId), revision: records.get(entryId).revision + 1,
    deletedAt: new Date().toISOString() });
  await setOffline(false);
  await page.getByRole("button", { name: "Keep mine" }).click();
  await page.waitForFunction(() => document.querySelector("#status").textContent === "true|true|0|");
  assert.deepEqual(changeAttempts.slice(-2).map(({ action }) => action), ["restore", "edit"]);
  assert.equal(records.get(entryId).deletedAt, undefined);
  assert.equal(records.get(entryId).text, "Prefer the server edited");

  await setOffline(true);
  await page.locator(`[data-entry-id="${detachedId}"]`).getByRole("button", { name: "Cover" }).click();
  await page.waitForFunction((id) => document.querySelector(`[data-entry-id="${id}"]`).dataset.cover, detachedId);
  await pickFixture(page, image);
  await page.getByRole("button", { name: "Retake cover" }).click();
  const retake = page.getByText("Retaken cover", { exact: true }).locator("..");
  const retakeId = await retake.getAttribute("data-entry-id");
  assert.ok(await retake.getAttribute("data-cover"));
  await setOffline(false);
  await page.waitForFunction(() => document.querySelector("#status").textContent === "true|true|0|");
  assert.deepEqual(requestOrder.slice(-2).map(({ id, action }) => [id, action]),
    [[detachedId, "cover"], [retakeId, "create"]]);
  assert.equal(records.get(retakeId).makeCover, true);

  // Open an existing version-one database with an old photo-date rejection.
  const legacyContext = await browser.newContext();
  const legacyPage = await legacyContext.newPage();
  await legacyPage.goto(`${url}/legacy`);
  const legacyId = await legacyPage.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("life-log", 1);
    const id = crypto.randomUUID();
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("entries", { keyPath: "id" });
      request.result.createObjectStore("pending", { keyPath: "id" }).add({
        id, kind: "recap", date: "2026-01-08", text: "Legacy pending photo",
        createdAt: "2026-01-08T12:00:00.000Z", photoData: "data:image/jpeg;base64,/9j/2Q==",
        rejection: { status: 409, message: "A photo is already saved for this day" },
      });
    };
    request.onsuccess = () => { request.result.close(); resolve(id); };
  }));
  await legacyPage.goto(url);
  await legacyPage.getByText("Legacy pending photo", { exact: true }).waitFor();
  await legacyPage.waitForFunction(() => document.querySelector("#status").textContent === "true|true|0|");
  assert.equal(records.get(legacyId).date, records.get(detachedId).date);
  assert.equal(records.get(legacyId).createdAt, "2026-01-08T12:00:00.000Z");
  await legacyContext.close();

  assert.equal(await page.evaluate(async () => {
    const cache = await caches.open("life-log-shell-v1");
    return (await cache.keys()).some((request) => new URL(request.url).pathname.startsWith("/api/"));
  }), false);
  assert.deepEqual(pageErrors, []);
  console.log(`${engine}: verified queued edits and photo actions, lost acknowledgments, both conflict choices, legacy photo migration, and offline shell reload.`);
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
