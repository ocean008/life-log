import { testRatings } from './ratings.mjs';
// Run after npm run build: node tests/acceptance.mjs [chromium|webkit]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright-core';
import sharp from 'sharp';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const host = '127.0.0.1';
const port = 3329;
const upstream = `http://${host}:${port}`;
const engines = { chromium, webkit };
const selected = process.argv.slice(2);
const past = '2025-01-13';
const recap = 'Fictional lantern walk. ' + 'We stopped to watch the water under the bridge. '.repeat(9);
const newRecap = '  Fictional offline orchard\nA ripe plum fell beside the gate.  ';

async function json(path, init) {
  const response = await fetch(upstream + path, { ...init, signal: AbortSignal.timeout(3_000) });
  assert.equal(response.status, 200, `${path}: HTTP ${response.status}`);
  return response.json();
}

async function seed(draft) {
  return (await json('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: past, id: randomUUID(), ...draft }),
  })).entry;
}

async function startNext(home) {
  const child = spawn(process.execPath, [
    'node_modules/next/dist/bin/next', 'start', '--hostname', host, '--port', String(port),
  ], {
    cwd: workspace,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      LIFELOG_HOME: home,
      LIFELOG_HOST: '',
      LIFELOG_LOGIN: '',
      HEVY_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  const stop = async () => {
    child.kill('SIGTERM');
    await closed;
  };
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      assert.equal(child.exitCode, null, log);
      if (log.includes('Ready')) {
        assert.deepEqual((await json('/api/entries')).entries, [], 'isolated server must start empty');
        return stop;
      }
      await delay(100);
    }
    throw new Error(`Next.js did not start within 10 seconds.\n${log}`);
  } catch (error) {
    await stop();
    throw error;
  }
}

async function networkGate() {
  let offline = false;
  let loseAcknowledgment = false;
  const attempts = [];

  // Keep real Next responses and persistence on port 3329. The browser's
  // loopback front door can cut all traffic, including worker-originated fetch.
  const proxy = createServer((incoming, outgoing) => {
    if (offline) {
      incoming.socket.destroy();
      return;
    }

    const upload = incoming.method === 'POST' && incoming.url === '/api/entries';
    const chunks = [];
    if (upload) incoming.on('data', (chunk) => chunks.push(chunk));
    const forwarded = request({
      host, port,
      path: incoming.url,
      method: incoming.method,
      headers: incoming.headers,
    }, (answer) => {
      if (upload) {
        attempts.push({ body: JSON.parse(Buffer.concat(chunks).toString()), status: answer.statusCode });
        if (loseAcknowledgment && answer.statusCode === 200) {
          loseAcknowledgment = false;
          answer.resume();
          outgoing.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          outgoing.end(JSON.stringify({ error: 'Synthetic lost acknowledgment.' }));
          return;
        }
      }
      outgoing.writeHead(answer.statusCode, answer.headers);
      answer.pipe(outgoing);
    });
    forwarded.on('error', () => outgoing.destroy());
    incoming.pipe(forwarded);
  });
  proxy.listen(0, host);
  await once(proxy, 'listening');
  return {
    url: `http://${host}:${proxy.address().port}/`,
    attempts,
    setOffline(value) { offline = value; },
    loseNextAcknowledgment() { loseAcknowledgment = true; },
    async close() {
      proxy.closeAllConnections();
      await new Promise((resolve, reject) => proxy.close((error) => error ? reject(error) : resolve()));
    },
  };
}

async function verifySettings(page, seeded) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByText('Key required', { exact: true }).waitFor();
  await settings.getByText('Last confirmed copy', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'Dark', exact: true }).click();
  assert.equal(await page.locator('html').getAttribute('data-mode'), 'dark');
  await settings.getByRole('button', { name: 'Light', exact: true }).click();
  assert.equal(await page.locator('html').getAttribute('data-mode'), 'light');
  await settings.getByLabel('From', { exact: true }).fill(past);
  await settings.getByLabel('To', { exact: true }).fill(past);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    settings.getByRole('button', { name: 'Download JSON' }).click(),
  ]);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(exported.scope, 'journal');
  const { revision, ...journal } = seeded;
  assert.deepEqual(exported.entries, [journal], 'export must exclude money, meals, and dates outside the filter');
  await settings.getByRole('button', { name: 'Done' }).click();
  await settings.waitFor({ state: 'hidden' });
}

async function verifyCalendar(page, mobile) {
  const navigation = page.getByRole('navigation', { name: 'Life Log' });
  await navigation.getByRole('button', { name: 'Calendar', exact: true }).click();
  await page.getByRole('heading', { name: 'Calendar', exact: true }).waitFor();
  await page.locator('button[aria-controls="calendar-picker"]').click();
  const picker = page.getByRole('dialog', { name: 'Jump to month and year' });
  await picker.getByLabel('Year', { exact: true }).selectOption('2025');
  await picker.getByRole('button', { name: 'Jan', exact: true }).click();

  const grid = page.getByRole('grid', { name: 'January 2025' });
  const day = grid.getByRole('button', { name: /Monday,? 13 January 2025, recorded/ });
  await day.click();
  const details = page.locator('.day-detail');
  await details.getByText(recap, { exact: true }).waitFor();
  assert.equal(await day.locator('.lc-dot').count(), 1, 'one dot on a date with multiple entries');
  assert.equal(await details.getByRole('button', { name: 'Open daily photo' }).count(), 0);
  if (mobile) {
    const expand = details.getByRole('button', { name: 'Read more' });
    await expand.click();
    assert.equal(await details.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded'), 'true');
  }

  // Keyboard navigation uses the grid's roving focus and preserves selection
  // until the newly focused date is activated.
  await day.press('ArrowRight');
  const near = grid.getByRole('button', { name: /Tuesday,? 14 January 2025, recorded/ });
  await near.filter({ visible: true }).and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  await details.getByText('Fictional birds outside the export range.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Search records', exact: true }).click();
  const search = page.getByRole('dialog', { name: 'Search calendar' });
  await search.getByRole('searchbox', { name: 'Search records' }).fill('lantern WALK');
  await search.getByRole('button', { name: /Monday,? 13 January 2025/ }).click();
  await details.getByText(recap, { exact: true }).waitFor();
  await navigation.getByRole('button', { name: 'Today', exact: true }).click();
}

async function verifyPhotoButtons(sheet, mobile) {
  const take = sheet.getByRole('button', { name: 'Take photo', exact: true });
  const choose = sheet.getByRole('button', { name: 'Choose photo', exact: true });
  await choose.waitFor({ state: 'visible' });
  if (mobile) {
    await take.waitFor({ state: 'visible' });
  } else {
    await take.waitFor({ state: 'hidden' });
  }
  const cameraInput = sheet.locator('input[type="file"][capture="environment"]');
  const libraryInput = sheet.locator('input[type="file"]:not([capture])');
  assert.equal(await cameraInput.count(), 1, 'camera input must exist once');
  assert.equal(await libraryInput.count(), 1, 'library input must exist once');
  assert.equal(await cameraInput.getAttribute('accept'), 'image/*');
  assert.equal(await cameraInput.getAttribute('capture'), 'environment');
  assert.equal(await libraryInput.getAttribute('accept'), 'image/*');
  assert.equal(await libraryInput.getAttribute('capture'), null);
}

async function assertButtonTriggersInput(sheet, buttonName, inputSelector) {
  const input = sheet.locator(inputSelector);
  await input.evaluate((element) => {
    element.dataset.testClickCount = '0';
    element.addEventListener('click', (event) => {
      event.preventDefault();
      element.dataset.testClickCount = String(Number(element.dataset.testClickCount || '0') + 1);
    }, { once: true });
  });
  await sheet.getByRole('button', { name: buttonName, exact: true }).click();
  assert.equal(await input.getAttribute('data-test-click-count'), '1', `${buttonName} must trigger ${inputSelector}`);
}

async function pickPhoto(sheet, image, mobile, source = 'library') {
  const selector = source === 'camera'
    ? 'input[type="file"][capture="environment"]'
    : 'input[type="file"]:not([capture])';
  const input = sheet.locator(selector);
  if (source === 'library' || mobile) {
    await assertButtonTriggersInput(sheet, source === 'camera' ? 'Take photo' : 'Choose photo', selector);
  }
  if (!mobile) {
    await input.setInputFiles({ name: `fictional-${source}.png`, mimeType: 'image/png', buffer: image });
    return;
  }
  // WebKit's automation upload path can require network access in offline
  // mode. Dispatch the same change with a native File backed by memory.
  await input.evaluate((element, { base64, filename }) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const selected = new DataTransfer();
    selected.items.add(new File([bytes], filename, { type: 'image/png' }));
    element.files = selected.files;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, { base64: image.toString('base64'), filename: `fictional-${source}.png` });
}

async function readDisplayedPhotoBytes(sheet) {
  const label = sheet.locator('.photo-size');
  await label.waitFor({ state: 'visible' });
  const text = (await label.textContent()) ?? '';
  const match = text.match(/Prepared JPEG · (?:[\d.]+ KB \()?([\d,]+) bytes?\)?/);
  assert.ok(match, `unexpected prepared photo size text: ${text}`);
  const bytes = Number(match[1].replaceAll(',', ''));
  assert.ok(Number.isInteger(bytes) && bytes > 0 && bytes <= 50_000, `displayed size out of range: ${text}`);
  return bytes;
}

async function verifyValidJpeg(bytes, expectedBytes) {
  assert.equal(bytes.length, expectedBytes, 'stored JPEG byte size must match displayed prepared size');
  assert.ok(bytes.length > 0 && bytes.length <= 50_000);
  assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8', 'JPEG must start with SOI');
  assert.equal(bytes.subarray(-2).toString('hex'), 'ffd9', 'JPEG must end with EOI without trailing padding');
  const metadata = await sharp(bytes, { failOn: 'error' }).metadata();
  assert.equal(metadata.format, 'jpeg');
  assert.ok((metadata.width ?? 0) > 0 && (metadata.height ?? 0) > 0);
}

function pendingEntries(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('life-log');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction('pending', 'readonly');
      const pending = transaction.objectStore('pending').getAll();
      transaction.oncomplete = () => {
        database.close();
        resolve(pending.result);
      };
      transaction.onerror = () => {
        database.close();
        reject(transaction.error);
      };
    };
  }));
}

async function exerciseQuickLog(page, image, cameraImage, mobile) {
  const button = (where,name) => where.getByRole('button',{name,exact:true});
  const main=page.getByRole('main');
  const sheet=page.getByRole('dialog');
  const submit=async()=>{
    await button(sheet,'Save').click();
    await sheet.waitFor({state:'hidden'});
    // Calendar on narrow screens hides the status after a successful upload.
    if(mobile && await page.locator('.cal-page').count()) {
      for(let i=0;i<100 && (await pendingEntries(page)).length;i++) await delay(50);
      assert.equal((await pendingEntries(page)).length,0);
    } else await button(page,'Sync status: Synced').waitFor();
  };
  for(const [label,kcal] of [['Porridge',315],['Soup',290],['Apple',null]]){
    await button(main,'Meal').click();
    await sheet.getByLabel('Meal description').fill(label);
    if(kcal!==null) await sheet.getByLabel('Calories').fill(String(kcal));
    await submit();
  }
  await main.getByText('605 kcal logged',{exact:true}).waitFor();
  const porridge = main.locator('.logline').filter({hasText:'Porridge'});
  await porridge.getByRole('button').click();
  await sheet.getByLabel('Meal description').fill('Oats');
  await sheet.getByLabel('Calories').fill('310');
  await submit();
  await main.getByText('600 kcal logged',{exact:true}).waitFor();
  await main.locator('.logline').filter({hasText:'Oats'}).getByRole('button').click();
  await button(sheet,'Delete entry').click();
  await button(sheet,'Move to Trash').click();
  await main.getByText('290 kcal logged',{exact:true}).waitFor();
  await button(page,'Settings').click();
  await button(sheet,'Trash').click();
  await button(sheet,'Restore').click();
  await sheet.getByText('Trash is empty.').waitFor();
  await button(sheet,'Done').click();
  await main.getByText('600 kcal logged',{exact:true}).waitFor();
  await button(main,'Open daily photo').click();
  const first = await sheet.locator('.full-photo').getAttribute('src');
  await sheet.locator('input[capture]').setInputFiles({name:'new.jpg',mimeType:'image/jpeg',buffer:cameraImage});
  await button(sheet,'Save photo').click();
  await sheet.getByText('1 of 2').waitFor();
  await button(sheet,'Next photo').click();
  assert.equal(await sheet.locator('.full-photo').getAttribute('src'),first);
  await button(sheet,'Set as cover').click();
  await sheet.getByText('1 of 2').waitFor();
  await button(sheet,'All photos').click();
  assert.equal(await sheet.locator('.photo-grid button').count(),2);
  await button(sheet,'Done').click();
  await button(page,'Sync status: Synced').waitFor();
  assert.equal(await main.locator('.day-cover img').getAttribute('src'),first);
  await button(main,'Weight').click();
  await sheet.getByLabel('Weight in kilograms').fill('75.2');
  await submit();
  await main.getByText('75.2 kg',{exact:true}).waitFor();
  for (const [code,dir,amount] of [['AUD','Income','15.50'],['USD','Expense','2.25'],['LAK','Income','20000'],['THB','Expense','32']]){
    await button(main,'Money').click();
    await button(sheet,dir).click();
    await sheet.locator('[name=amount]').fill(amount);
    await sheet.locator('[name=currency]').selectOption(code);
    await sheet.locator('[name=category]').fill('Sample');
    await submit();
  }
  const nav=page.getByRole('navigation');
  await button(nav,'Money').click();
  // The seed includes a separate AUD 5 expense.
  for(const [code,total] of Object.entries({AUD:'10.50',USD:'-2.25',LAK:'20,000.00',THB:'-32.00'})){
    const card=page.locator('.balance-card').filter({has:page.getByRole('heading',{name:code})});
    assert.equal(await card.locator('.balance-value').textContent(),total);
  }
  let leapPhotoDisplayedBytes = 0;
  for(const photoOnly of [true,false]) {
    await button(nav,'Today').click();
    await button(main,'Recap').click();
    await sheet.locator('[name=day]').fill('2024-02-29');
    if(photoOnly) {
      await verifyPhotoButtons(sheet, mobile);
      if (!mobile) {
        // Also exercise the rear-camera native file input path on Chromium before
        // saving via the desktop library input path.
        await pickPhoto(sheet, cameraImage, mobile, 'camera');
        await button(sheet, 'Remove photo').waitFor();
        await readDisplayedPhotoBytes(sheet);
        await button(sheet, 'Remove photo').click();
        await verifyPhotoButtons(sheet, mobile);
      }
      await pickPhoto(sheet, image, mobile, 'library');
      await button(sheet,'Remove photo').waitFor();
      leapPhotoDisplayedBytes = await readDisplayedPhotoBytes(sheet);
    } else {
      await verifyPhotoButtons(sheet, mobile);
      await sheet.getByLabel('Recap text').fill('Fictional leap day');
    }
    await submit();
    await button(main,'Open daily photo').waitFor();
  }
  const day=(await json('/api/entries?from=2024-02-29&to=2024-02-29')).entries;
  assert.equal(day.length,2);
  const photoOnlyEntry = day.find(e=>e.photo&&!e.text);
  assert.ok(photoOnlyEntry && day.some(e=>!e.photo&&e.text==='Fictional leap day'));
  const storedLeapPhoto = await fetch(upstream + '/api/photos/' + photoOnlyEntry.photo);
  assert.equal(storedLeapPhoto.status, 200);
  assert.equal(storedLeapPhoto.headers.get('content-type'), 'image/jpeg');
  await verifyValidJpeg(Buffer.from(await storedLeapPhoto.arrayBuffer()), leapPhotoDisplayedBytes);
}

async function acceptance(engine, image, cameraImage) {
  const home = await mkdtemp(join(tmpdir(), 'life-log-acceptance-'));
  let stopNext;
  let gate;
  let browser;
  try {
    stopNext = await startNext(home);
    const seeded = await seed({ kind: 'recap', text: recap });
    await seed({ kind: 'meal', meal: 'Lunch', text: 'Fictional noodle soup', kcal: 450 });
    await seed({ kind: 'money', text: 'Fictional tram ticket', currency: 'AUD', direction: 'expense', amount: 5, category: 'Transport' });
    await seed({ date: '2025-01-14', kind: 'recap', text: 'Fictional birds outside the export range.' });

    gate = await networkGate();
    browser = await engines[engine].launch();
    const mobile = engine === 'webkit';
    const { defaultBrowserType: _defaultBrowserType, ...phone } = devices['iPhone 13'];
    const context = await browser.newContext({
      ...(mobile ? phone : { viewport: { width: 1360, height: 920 } }),
      acceptDownloads: true,
      reducedMotion: 'reduce',
      timezoneId: 'Australia/Sydney',
    });
    context.setDefaultTimeout(10_000);
    if (mobile) {
      // Playwright's global WebKit offline toggle also blocks local Blob reads.
      // The proxy supplies the real network failure and this mirrors its signal
      // to the document, including the new document opened while disconnected.
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'onLine', {
          configurable: true,
          get: () => localStorage.getItem('life-log-acceptance-offline') !== 'true',
        });
      });
    }

    const pageErrors = [];
    const openPage = async () => {
      const page = await context.newPage();
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(gate.url);
      return page;
    };
    let page = await openPage();
    const sync = (name) => page.getByRole('button', { name: `Sync status: ${name}`, exact: true });
    async function setOffline(value) {
      gate.setOffline(value);
      if (mobile) {
        await page.evaluate((offline) => {
          localStorage.setItem('life-log-acceptance-offline', String(offline));
          window.dispatchEvent(new Event(offline ? 'offline' : 'online'));
        }, value);
      } else {
        await context.setOffline(value);
      }
    }

    await sync('Synced').waitFor();
    await page.getByRole('heading', { name: 'Nothing logged yet' }).waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js'));
    await verifySettings(page, seeded);
    await verifyCalendar(page, mobile);

    await setOffline(true);
    await sync('Offline').waitFor();
    await page.getByRole('button', { name: 'Recap', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Recap', exact: true });
    await verifyPhotoButtons(sheet, mobile);
    await sheet.getByRole('textbox', { name: 'Recap text' }).fill(newRecap);
    const offlineSource = mobile ? 'camera' : 'library';
    await pickPhoto(sheet, mobile ? cameraImage : image, mobile, offlineSource);
    await sheet.getByRole('button', { name: 'Remove photo' }).waitFor();
    const displayedBytes = await readDisplayedPhotoBytes(sheet);
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    await sync('Offline · 1 pending').waitFor();
    const [queued] = await pendingEntries(page);
    assert.ok(queued.id && queued.createdAt);
    assert.equal(queued.text, newRecap);
    assert.equal(queued.date, new Intl.DateTimeFormat('sv-SE', { timeZone: 'Australia/Sydney' }).format(new Date()));
    assert.match(queued.photoData, /^data:image\/jpeg;base64,/);
    const jpeg = Buffer.from(queued.photoData.split(',')[1], 'base64');
    await verifyValidJpeg(jpeg, displayedBytes);
    assert.equal(gate.attempts.length, 0);
    assert.equal((await json('/api/entries')).entries.length, 4);

    await page.close();
    page = await openPage();
    await sync('Offline · 1 pending').waitFor();
    await page.getByText('Fictional offline orchard', { exact: false }).waitFor();
    await page.waitForFunction(() => document.querySelector('img[alt="Daily photo"]')?.naturalWidth > 0);
    assert.deepEqual(await pendingEntries(page), [queued], 'offline reopening must preserve the original payload');

    gate.loseNextAcknowledgment();
    await setOffline(false);
    await sync('Sync issue').waitFor();
    await sync('Sync issue').click();
    const status = page.getByRole('dialog', { name: 'Sync status' });
    await status.getByText(/Synthetic lost acknowledgment/).waitFor();
    const afterFirst = (await json('/api/entries')).entries.filter((entry) => entry.text === newRecap);
    assert.equal(afterFirst.length, 1, 'first upload must commit before losing its acknowledgment');
    await status.getByRole('button', { name: 'Retry sync', exact: true }).click();
    await status.getByText('All entries synced.').waitFor();
    await status.getByRole('button', { name: 'Done', exact: true }).click();
    await sync('Synced').waitFor();

    const records = (await json('/api/entries')).entries;
    const matched = records.filter((entry) => entry.text === newRecap);
    assert.equal(records.length, 5);
    assert.deepEqual(matched, afterFirst);
    assert.equal(matched[0].id, queued.id);
    assert.equal(matched[0].createdAt, queued.createdAt, 'sync must preserve the offline capture timestamp');
    assert.equal(matched[0].date, queued.date);
    assert.deepEqual(gate.attempts.map(({ body, status }) => [body.id, body.createdAt, status]), [
      [queued.id, queued.createdAt, 200],
      [queued.id, queued.createdAt, 200],
    ]);
    assert.deepEqual(await pendingEntries(page), []);

    const photo = await fetch(upstream + '/api/photos/' + matched[0].photo);
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get('content-type'), 'image/jpeg');
    const storedPhoto = Buffer.from(await photo.arrayBuffer());
    assert.deepEqual(storedPhoto, jpeg);
    await verifyValidJpeg(storedPhoto, displayedBytes);
    assert.equal(await page.evaluate(async () => {
      for (const name of await caches.keys()) {
        if ((await (await caches.open(name)).keys()).some((key) => new URL(key.url).pathname.startsWith('/api/'))) return true;
      }
      return false;
    }), false, 'service-worker Cache Storage must exclude private API responses');
    await exerciseQuickLog(page, image, cameraImage, mobile);
    await testRatings(browser, upstream, engine, past);
    assert.deepEqual(pageErrors, []);
    console.log(`${engine}: all four quick logs, balances, daily kcal, backdating, separate recap/photo, both photo inputs, displayed/stored JPEG size (${jpeg.length} bytes), settings, filtered journal download, Calendar, offline reopen, preserved capture time, and one saved entry after retry.`);
  } finally {
    try {
      await browser?.close();
      await gate?.close();
    } finally {
      await stopNext?.();
      await rm(home, { recursive: true, force: true });
    }
  }
}

function syntheticFixture(width, height, seedValue) {
  const pixels = Buffer.alloc(width * height * 3);
  let noise = seedValue;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      noise ^= noise << 13;
      noise ^= noise >>> 17;
      noise ^= noise << 5;
      const index = (y * width + x) * 3;
      // Blend smooth gradients with fine synthetic texture to emulate an
      // oversized multi-megapixel photograph requiring resize and quality tuning.
      pixels[index] = ((x * 255) / width + (noise & 63)) & 255;
      pixels[index + 1] = ((y * 255) / height + ((noise >>> 6) & 63)) & 255;
      pixels[index + 2] = ((((x + y) * 128) / (width + height)) + ((noise >>> 12) & 63)) & 255;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

for (const engine of selected) assert.ok(Object.hasOwn(engines, engine), `Unsupported browser: ${engine}`);
await access(join(workspace, '.next', 'BUILD_ID'));
const [image, cameraImage] = await Promise.all([
  syntheticFixture(1600, 1200, 13),
  syntheticFixture(1200, 1600, 29),
]);
assert.ok(image.length > 500_000, 'landscape fixture must be oversized and require compression');
assert.ok(cameraImage.length > 500_000, 'portrait camera fixture must be oversized and require compression');
for (const engine of selected.length ? selected : Object.keys(engines)) {
  await acceptance(engine, image, cameraImage);
}
