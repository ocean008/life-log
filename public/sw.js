/* global self, caches */
"use strict";

const cacheName = "life-log-shell-v1";
const root = new URL("/", self.location.origin).href;
const publicFiles = new Set([
  "/manifest.webmanifest", "/icon.svg", "/apple-icon.png",
  "/icon-192.png", "/icon-512.png", "/harbour.svg",
]);

function isShellAsset(url) {
  return url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static/") || publicFiles.has(url.pathname));
}

async function getAsset(url, options) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(url);
  if (cached) return cached;
  const response = await fetch(url, options);
  if (response.ok && !response.redirected) {
    // A full cache should not stop an online visit from loading the asset.
    await cache.put(url, response.clone()).catch(() => {});
  }
  return response;
}

async function rememberShell(response) {
  if (!response.ok || response.redirected ||
      !response.headers.get("content-type")?.includes("text/html")) return;

  const html = await response.clone().text();
  const assets = new Set();
  for (const match of html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)) {
    const url = new URL(match[1].replaceAll("&amp;", "&"), root);
    if (isShellAsset(url)) assets.add(url.href);
  }

  // Publish the HTML after its own scripts and styles have reached the cache.
  const cache = await caches.open(cacheName);
  await Promise.all([...assets].map(async (url) => {
    await getAsset(url);
    if (!await cache.match(url)) throw new Error("An app shell asset is unavailable.");
  }));
  await cache.put(root, response);
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const response = await fetch(root, { cache: "reload" });
    if (!response.ok) throw new Error("The Life Log app shell is unavailable.");
    await rememberShell(response);
    if (!await (await caches.open(cacheName)).match(root)) {
      throw new Error("The Life Log app shell could not be cached.");
    }
    await Promise.allSettled([...publicFiles].map((path) => getAsset(new URL(path, root).href)));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("life-log-shell-") && name !== cacheName)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_RESOURCES" || !Array.isArray(event.data.urls)) return;
  const urls = [...new Set(event.data.urls)].filter((url) => {
    try { return isShellAsset(new URL(url)); } catch { return false; }
  });
  event.waitUntil(Promise.allSettled(urls.map((url) => getAsset(url))));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (request.mode === "navigate" && url.origin === self.location.origin && url.pathname === "/") {
    // A network-first navigation takes the deployed Next build whenever reachable.
    // Reserve the stored HTML for connection failure.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    const network = fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timeout));
    event.waitUntil(network.then((response) => {
      if (!url.search) return rememberShell(response.clone());
    }).catch(() => {}));
    const fallback = async () => {
      const cache = await caches.open(cacheName);
      return await cache.match(root);
    };
    event.respondWith(network.then(async (response) => {
      if ([502, 503, 504].includes(response.status)) return await fallback() ?? response;
      return response;
    }, async () => {
      return await fallback() ?? new Response("Life Log needs an online visit before it can open offline.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }));
    return;
  }

  if (isShellAsset(url)) event.respondWith(getAsset(url.href));
});
