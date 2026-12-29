// Run with node tests/offline-day.mjs. esbuild, react, react-dom, and playwright-core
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
      import { compressPhoto, photoByteLength, useLog } from "./lib/client.ts";
      function App() {
        const { entries, ready, online, pending, save, error } = useLog();
        const [prepared, setPrepared] = useState("");
        const [localError, setLocalError] = useState("");
        const prepare = async (event) => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          if (!file) return;
          setLocalError("");
          const data = await compressPhoto(file);
          setPrepared(data);
          input.value = "";
        };
        const preparedBytes = prepared ? photoByteLength(prepared) : null;
        return <main>
          <div id="status">{[ready, online, pending, error].join("|")}</div>
          {localError && <div id="local-error">{localError}</div>}
          <input type="file" accept="image/*" capture="environment" id="camera-photo" onChange={prepare} />
          <input type="file" accept="image/*" id="library-photo" onChange={prepare} />
          {preparedBytes !== null && <div id="prepared-size">JPEG · {preparedBytes.toLocaleString("en-AU")} bytes</div>}
          <input type="date" id="date" defaultValue="2026-01-08" />
          <button onClick={async () => {
            setLocalError("");
            const date = document.querySelector("#date").value;
            const text = date === "2026-01-08" ? "Fictional January recap" : "Conflicting January recap";
            try {
              await save({ date, kind: "recap", text, photoData: prepared || undefined });
              setPrepared("");
            } catch (issue) {
              setLocalError(issue instanceof Error ? issue.message : String(issue));
            }
          }}>Save recap</button>
          <button onClick={() => save({ date: "2026-01-09", kind: "note", text: "A separate entry" })}>Save note</button>
          {entries.map(entry => <article key={entry.id} data-entry-id={entry.id}>
            {entry.text}{entry.photoData && <img src={entry.photoData} />}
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
const uploadedSizes = new Map();
const pages = [];
const attempts = [];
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
    if (data.photoData) {
      const photoBytes = Buffer.from(data.photoData.split(",")[1], "base64");
      assert.ok(data.photoData.startsWith("data:image/jpeg;base64,"));
      assert.ok(photoBytes.length <= 50_000 && photoBytes.length > 0);
      assert.equal(photoBytes.subarray(0, 2).toString("hex"), "ffd8");
      assert.equal(photoBytes.subarray(-2).toString("hex"), "ffd9");
      uploadedSizes.set(data.id, photoBytes.length);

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
  } else if (path === "/api/entries") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ entries: [...records.values()] }));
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
async function pickFixture(page, selector, data, name = "fictional.png", type = "image/png") {
  // Create a native browser File without relying on the automation driver's
  // temporary upload path when that engine is network-isolated.
  await page.evaluate(({ target, base64, fileName, mimeType }) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const selected = new DataTransfer();
    selected.items.add(new File([bytes], fileName, { type: mimeType }));
    const input = document.querySelector(target);
    input.files = selected.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, { target: selector, base64: data, fileName: name, mimeType: type });
  const text = await page.locator("#prepared-size").textContent();
  assert.match(text, /^JPEG · [\d,]+ bytes$/);
  const bytes = Number(text.replace(/^JPEG · | bytes$/g, "").replaceAll(",", ""));
  assert.ok(bytes > 0 && bytes <= 50_000);
  return bytes;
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
  page.on("pageerror", (err) => pageErrors.push(err.message));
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
  assert.equal(await page.locator("#camera-photo").getAttribute("capture"), "environment");
  assert.equal(await page.locator("#library-photo").getAttribute("capture"), null);
  const cameraBytes = await pickFixture(page, "#camera-photo", image, "rear-camera.png", "image/png");
  await page.getByRole("button", { name: "Save recap" }).click();
  await page.getByText("Fictional January recap").waitFor();
  const entryId = await page.getByText("Fictional January recap").getAttribute("data-entry-id");
  assert.ok(entryId);
  assert.equal(attempts.length, 0);

  const libraryBytes = await pickFixture(page, "#library-photo", image, "same-day.png", "image/png");
  await page.getByRole("button", { name: "Save recap" }).click();
  await page.waitForFunction(() => document.querySelectorAll("article img").length === 2);
  const secondId = await page.getByText("Fictional January recap").first().getAttribute("data-entry-id");
  assert.notEqual(secondId, entryId);

  const visitedPages = pages.length;
  await page.close();
  page = await context.newPage();
  page.on("pageerror", (err) => pageErrors.push(err.message));
  await page.goto(url);
  await page.getByText("Previously synced recap").waitFor();
  await page.getByText("Fictional January recap").first().waitFor();
  assert.equal(pages.length, visitedPages);
  assert.equal(await page.getByText("Fictional January recap").last().getAttribute("data-entry-id"), entryId);
  assert.equal(await page.locator("#status").textContent(), "true|false|2|");
  assert.equal(await page.locator("img").first().evaluate((element) => element.naturalWidth > 0), true);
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
  assert.deepEqual(attempts, [entryId, entryId, secondId]);
  assert.equal(uploadedSizes.get(entryId), cameraBytes);
  assert.equal(uploadedSizes.get(secondId), libraryBytes);
  assert.equal(records.size, 3);
  assert.equal(records.get(entryId).date, records.get(secondId).date);
  assert.equal(await page.getByText("Fictional January recap").count(), 2);

  serviceUnavailable = true;
  await page.reload();
  await page.getByText("Fictional January recap").first().waitFor();
  assert.equal(await page.getByText("Fictional January recap").count(), 2);
  serviceUnavailable = false;
  assert.equal(await page.evaluate(async () => {
    const cache = await caches.open("life-log-shell-v1");
    return (await cache.keys()).some((request) => new URL(request.url).pathname.startsWith("/api/"));
  }), false);
  assert.deepEqual(pageErrors, []);
  console.log(`${engine}: verified camera and library JPEGs on the same day, offline reopen, idempotent create retry, and HTTP 503 shell fallback.`);
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
