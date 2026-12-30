import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import sharp from 'sharp';
import type { Entry } from '../lib/types';

const previousHome = process.env.LIFELOG_HOME;
const testHome = mkdtempSync(join(tmpdir(), 'lifelog-server-test-'));
process.env.LIFELOG_HOME = testHome;

let store: typeof import('../lib/store');
let exportApi: typeof import('../lib/export');
let hevy: typeof import('../lib/hevy');
let backups: typeof import('../lib/backups');
let apiRoute: typeof import('../app/api/[...path]/route');
let jpeg: Buffer;

before(async () => {
  [store, exportApi, hevy, backups, apiRoute] = await Promise.all([
    import('../lib/store'),
    import('../lib/export'),
    import('../lib/hevy'),
    import('../lib/backups'),
    import('../app/api/[...path]/route'),
  ]);
  assert.equal(store.home, testHome);
  jpeg = await sharp({ create: { width: 48, height: 48, channels: 3, background: '#5988b5' } })
    .jpeg()
    .toBuffer();
});

after(() => {
  try {
    if (store?.home === testHome) store.db().close();
  } finally {
    rmSync(testHome, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.LIFELOG_HOME;
    else process.env.LIFELOG_HOME = previousHome;
  }
});

function photoData(bytes: Buffer) {
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}

function sizedJpeg(size: number) {
  // Insert a valid JPEG comment marker after the start-of-image marker.
  const comment = Buffer.alloc(size - jpeg.length);
  comment.writeUInt16BE(0xfffe, 0);
  comment.writeUInt16BE(comment.length - 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), comment, jpeg.subarray(2)]);
}

test('repeated capture IDs return the original entry and conflicting content is rejected', async () => {
  const input = {
    id: randomUUID(),
    date: '2024-01-07',
    kind: 'recap',
    text: '  Fictional waterfront walk.\nSecond line.  ',
  };
  const first = await store.capture(input);
  assert.equal(first.text, input.text);
  assert.ok(first.createdAt);
  assert.deepEqual(await store.capture(input), first);
  await assert.rejects(store.capture({ ...input, text: 'Changed caption' }), {
    status: 409,
    message: 'This ID was already saved with other content',
  });
  assert.deepEqual(store.listEntries(input.date, input.date), [first]);
});

test('capture validates calendar dates and rejects future days', async () => {
  const input = { id: randomUUID(), kind: 'weight', kg: 68.5 };
  for (const date of ['2024-2-01', '2025-02-29', '2024-04-31', '2024-13-01', '9999-01-01']) {
    await assert.rejects(store.capture({ ...input, date }), {
      status: 400,
      message: 'Choose today or an earlier date',
    });
  }
  const date = '2024-02-29';
  const saved = await store.capture({ ...input, date });
  assert.equal(saved.date, date);
  assert.equal(saved.kg, 68.5);
  assert.deepEqual(store.listEntries(date, date), [saved]);
});

test('capture retains a valid client timestamp through retry and rejects invalid timestamps', async () => {
  const date = '2024-02-28';
  const input = { id: randomUUID(), date, kind: 'recap', text: 'Recorded while offline' };
  for (const createdAt of ['not a timestamp', '2024-02-28T12:34:56', '2025-02-29T12:00:00Z', 0]) {
    await assert.rejects(store.capture({ ...input, createdAt }), {
      status: 400,
      message: 'Invalid capture time',
    });
  }
  assert.deepEqual(store.listEntries(date, date), []);

  const payload = { ...input, createdAt: '2024-02-28T12:34:56.789Z' };
  const saved = await store.capture(payload);
  assert.equal(saved.createdAt, payload.createdAt);
  assert.deepEqual(await store.capture(payload), saved);
  assert.deepEqual(store.listEntries(date, date), [saved]);
});

test('JPEG capture enforces size and format, deduplicates retries, and allows multiple photos per day', async () => {
  const date = '2024-03-01';
  const input = { id: randomUUID(), date, kind: 'recap' };
  const filesBefore = readdirSync(store.photos);
  const oversized = sizedJpeg(50_001);
  const invalid = Buffer.from('fictional non-image bytes');
  const png = await sharp(jpeg).png().toBuffer();
  await assert.rejects(store.capture({ ...input, photoData: photoData(oversized) }), {
    status: 413,
    message: 'Photo must be at most 50,000 bytes',
  });
  for (const bytes of [invalid, png]) {
    await assert.rejects(store.capture({ ...input, photoData: photoData(bytes) }), {
      status: 400,
      message: 'Photo could not be decoded',
    });
  }
  await assert.rejects(store.capture({
    ...input,
    photoData: `data:image/png;base64,${png.toString('base64')}`,
  }), { status: 400, message: 'Use a JPEG photo' });
  for (const badPhotoData of ['', null, false, 123, 'data:image/jpeg;base64,', 'data:image/jpeg;base64,A==', 'data:image/jpeg;base64,AAAAA']) {
    await assert.rejects(store.capture({
      ...input,
      text: 'Text must not mask invalid photoData',
      photoData: badPhotoData,
    }), { status: 400, message: 'Use a JPEG photo' });
  }
  assert.deepEqual(store.listEntries(date, date), []);
  assert.deepEqual(readdirSync(store.photos), filesBefore);

  const atLimit = sizedJpeg(50_000);
  const payload = { ...input, photoData: photoData(atLimit) };
  const [first, retry] = await Promise.all([store.capture(payload), store.capture(payload)]);
  assert.deepEqual(retry, first);
  assert.equal(first.text, undefined);
  assert.equal(first.photoData, undefined);
  assert.ok(first.photo);
  assert.deepEqual(store.readPhoto(first.photo), atLimit);
  assert.deepEqual(store.listEntries(date, date), [first]);
  const second = await store.capture({ ...payload, id: randomUUID(), makeCover: true });
  assert.equal(second.photo, first.photo);
  assert.equal(first.coverAt, undefined);
  assert.ok(second.coverAt);
  assert.deepEqual(store.listEntries(date, date), [second, first]);
});

test('imported and new photos coexist on the same date and keep their original formats', async () => {
  const date = '2024-03-02';
  const photo = 'synthetic-import-photo.jpg';
  const archived: Entry = {
    id: 'life-test-archived-photo', date, kind: 'recap', photo,
    source: { file: 'Fictional.xlsx', sheet: 'Diary', row: 4, cells: ['H4'] },
  };
  const doc = JSON.stringify(archived);
  store.atomic(join(store.photos, photo), jpeg);
  store.db().prepare('INSERT INTO entries VALUES (?,?,?,?,?,NULL)')
    .run(archived.id, date, archived.kind, doc, store.hash(doc));

  const newPhoto = await store.capture({ id: randomUUID(), date, kind: 'recap', photoData: photoData(jpeg) });
  assert.deepEqual(store.listEntries(date, date), [newPhoto, archived]);
  assert.deepEqual(store.readPhoto(photo), jpeg);
  const textOnly = await store.capture({ id: randomUUID(), date, kind: 'recap', text: 'A second memory' });
  assert.deepEqual(store.listEntries(date, date), [textOnly, newPhoto, archived]);

  const pngBytes = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#4a7a5c' } }).png().toBuffer();
  const archivedPng: Entry = {
    id: 'life-test-archived-png', date: '2024-03-03', kind: 'recap', photo: 'synthetic-import-photo.png',
    source: { file: 'Fictional.xlsx', sheet: 'Diary', row: 5, cells: ['H5'] },
  };
  const pngDoc = JSON.stringify(archivedPng);
  store.atomic(join(store.photos, archivedPng.photo!), pngBytes);
  store.db().prepare('INSERT INTO entries VALUES (?,?,?,?,?,NULL)')
    .run(archivedPng.id, archivedPng.date, archivedPng.kind, pngDoc, store.hash(pngDoc));

  const jpgRes = await apiRoute.GET(
    new Request(`http://127.0.0.1:3210/api/photos/${photo}`, { headers: { host: '127.0.0.1:3210' } }),
    { params: Promise.resolve({ path: ['photos', photo] }) },
  );
  assert.equal(jpgRes.status, 200);
  assert.equal(jpgRes.headers.get('content-type'), 'image/jpeg');
  assert.equal(jpgRes.headers.get('x-content-type-options'), 'nosniff');

  const pngRes = await apiRoute.GET(
    new Request(`http://127.0.0.1:3210/api/photos/${archivedPng.photo}`, { headers: { host: '127.0.0.1:3210' } }),
    { params: Promise.resolve({ path: ['photos', archivedPng.photo!] }) },
  );
  assert.equal(pngRes.status, 200);
  assert.equal(pngRes.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await pngRes.arrayBuffer()), pngBytes);

  const postRes = await apiRoute.POST(
    new Request('http://127.0.0.1:3210/api/entries', {
      method: 'POST',
      headers: { host: '127.0.0.1:3210', 'content-type': 'Application/JSON; charset=utf-8' },
      body: JSON.stringify({ id: randomUUID(), date: '2024-03-04', kind: 'recap', text: 'Case-insensitive JSON header' }),
    }),
    { params: Promise.resolve({ path: ['entries'] }) },
  );
  assert.equal(postRes.status, 200);
});

test('money and meals persist distinct fields with optional kcal and separate currencies', async () => {
  const date = '2024-04-01';
  const money = { date, kind: 'money', amount: 22.15, category: ' Food ', direction: 'expense' };
  const aud = await store.capture({ ...money, id: randomUUID(), currency: 'AUD', kcal: 450 });
  const usd = await store.capture({ ...money, id: randomUUID(), currency: 'USD', direction: 'income' });
  const withCalories = await store.capture({
    date, id: randomUUID(), kind: 'meal', meal: 'Lunch', text: 'Soba', kcal: 430, amount: 22.15,
  });
  const withoutCalories = await store.capture({ date, id: randomUUID(), kind: 'meal', text: 'Tea' });
  const zeroCalories = await store.capture({ date, id: randomUUID(), kind: 'meal', kcal: 0 });

  assert.deepEqual(
    [aud, usd].map(({ amount, category, direction, currency, kcal }) => ({ amount, category, direction, currency, kcal })),
    [
      { amount: 22.15, category: 'Food', direction: 'expense', currency: 'AUD', kcal: undefined },
      { amount: 22.15, category: 'Food', direction: 'income', currency: 'USD', kcal: undefined },
    ],
  );
  assert.equal(withCalories.meal, 'Lunch');
  assert.equal(withCalories.kcal, 430);
  assert.equal(withCalories.amount, undefined);
  assert.equal(withoutCalories.kcal, undefined);
  assert.equal(zeroCalories.kcal, 0);
  await assert.rejects(store.capture({ ...money, id: randomUUID(), currency: 'AUD', amount: 22.151 }), {
    status: 400,
  });
  await assert.rejects(store.capture({ date, id: randomUUID(), kind: 'meal', kcal: 0.25 }), { status: 400 });
  assert.deepEqual(store.listEntries(date, date), [zeroCalories, withoutCalories, withCalories, usd, aud]);
});

test('journal export isolates date-filtered wording and source lineage from photos and other records', async () => {
  const date = '2024-05-01';
  const source = { file: 'Synthetic.xlsx', sheet: 'Diary', row: 3, cells: ['J3'] };
  const imported: Entry = {
    id: 'life-test-recap', date, kind: 'recap', text: '  A long day.\nKept the original words.  ',
    source: { ...source, internal: 'strip this extra metadata' },
  };
  const doc = JSON.stringify(imported);
  store.db().prepare('INSERT INTO entries VALUES (?,?,?,?,?,NULL)')
    .run(imported.id, date, imported.kind, doc, store.hash(doc));
  const pictured = await store.capture({
    id: randomUUID(), date, kind: 'recap', text: 'Fictional blue sky', photoData: photoData(jpeg),
  });
  await store.capture({ date: '2024-05-02', id: randomUUID(), kind: 'recap', photoData: photoData(jpeg) });
  await store.capture({ date: '2024-05-03', id: randomUUID(), kind: 'recap', text: 'Out of range' });
  await store.capture({
    date, id: randomUUID(), kind: 'money', amount: 18, currency: 'THB', direction: 'expense',
    category: 'Food', text: 'Expense details',
  });
  await store.capture({ date, id: randomUUID(), kind: 'meal', text: 'Meal details', kcal: 620 });
  await store.capture({ date, id: randomUUID(), kind: 'weight', kg: 71 });

  const journal = JSON.parse(JSON.stringify(exportApi.filtered('journal', date, '2024-05-02')));
  assert.deepEqual(journal, [
    { id: pictured.id, date, kind: 'recap', text: pictured.text, createdAt: pictured.createdAt },
    { id: imported.id, date, kind: 'recap', text: imported.text, source },
  ]);
  assert.throws(() => exportApi.filtered('journal', '2024-05-02', date), { status: 400 });
  assert.throws(() => exportApi.filtered('toString', '', ''), { status: 400 });
});

test('Hevy paginates each refresh and updates workouts in place using their Sydney dates', async () => {
  const token = 'synthetic-hevy-key';
  hevy.configure(token);
  const workout = {
    id: 'workout-one', title: 'Upper body', description: 'Fictional notes',
    start_time: '2024-06-30T15:30:00Z', end_time: '2024-06-30T16:15:00Z',
    exercises: [{ title: 'Bench press', sets: [{}] }],
  };
  const second = {
    id: 'workout-two', title: 'Lower body',
    start_time: '2024-07-01T01:00:00Z', end_time: '2024-07-01T02:00:00Z',
  };
  const requests: number[] = [];
  let latest = workout;
  const mockFetch: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    const page = Number(url.searchParams.get('page'));
    assert.equal(url.origin, 'https://api.hevyapp.com');
    assert.equal(url.pathname, '/v1/workouts');
    assert.equal(url.searchParams.get('pageSize'), '10');
    assert.equal(new Headers(options?.headers).get('api-key'), token);
    assert.ok(page === 1 || page === 2);
    requests.push(page);
    return Response.json({ page, page_count: 2, workouts: page === 1 ? [latest] : [second] });
  };

  assert.equal((await hevy.syncHevy(mockFetch)).count, 2);
  const initial = store.listEntries('2024-07-01', '2024-07-01').find(e => e.id === 'hevy_workout-one');
  assert.match(initial?.text ?? '', /^Upper body\n45 min\nFictional notes\nBench press\b/);
  assert.deepEqual(store.listEntries('2024-06-30', '2024-06-30'), []);
  latest = {
    ...workout, title: 'Edited upper body',
    start_time: '2024-07-01T15:30:00Z', end_time: '2024-07-01T16:15:00Z',
  };
  assert.equal((await hevy.syncHevy(mockFetch)).count, 2);
  assert.equal((await hevy.syncHevy(mockFetch)).count, 2);
  assert.deepEqual(requests, [1, 2, 1, 2, 1, 2]);
  const updated = store.listEntries('2024-07-01', '2024-07-02');
  assert.deepEqual(updated.map(({ id, date, category }) => ({ id, date, category })), [
    { id: 'hevy_workout-one', date: '2024-07-02', category: 'Edited upper body' },
    { id: 'hevy_workout-two', date: '2024-07-01', category: 'Lower body' },
  ]);
  const raw = store.db().prepare('SELECT doc FROM hevy ORDER BY id').all().map(row => JSON.parse(String(row.doc)));
  assert.deepEqual(raw, [latest, second]);
});

test('full export includes entry JSON, referenced photos, workout sources and archived originals', async () => {
  const date = '2024-08-01';
  const apiKey = 'synthetic-export-exclusion-key';
  hevy.configure(apiKey);
  const entry = await store.capture({ id: randomUUID(), date, kind: 'recap', text: 'Fictional beach', photoData: photoData(jpeg) });
  assert.ok(entry.photo);
  const archivedAs = 'Synthetic.xlsx';
  const archiveBytes = Buffer.from('Synthetic workbook fixture bytes');
  store.atomic(join(store.originals, archivedAs), archiveBytes);
  const report = { originals: [{ file: archivedAs, archivedAs, bytes: archiveBytes.length, sha256: store.hash(archiveBytes) }] };
  store.db().prepare('INSERT INTO migrations VALUES (?,?,?)')
    .run('synthetic-migration', '2024-08-01T00:00:00Z', JSON.stringify(report));
  const rawWorkout = { id: 'export-workout', title: 'Synthetic workout source' };
  store.db().prepare('INSERT INTO hevy VALUES (?,?)').run(rawWorkout.id, JSON.stringify(rawWorkout));

  const zip = unzipSync(exportApi.exportZip());
  const entries = JSON.parse(strFromU8(zip['entries.json'])) as Entry[];
  assert.deepEqual(entries.find(e => e.id === entry.id), entry);
  assert.deepEqual(Buffer.from(zip[`photos/${entry.photo}`]), jpeg);
  assert.deepEqual(Buffer.from(zip[`originals/${archivedAs}`]), archiveBytes);
  assert.deepEqual(JSON.parse(strFromU8(zip['migration-synthetic-migration.json'])), report);
  const workouts = JSON.parse(strFromU8(zip['workouts.json'])) as { id: string }[];
  assert.deepEqual(workouts.find(w => w.id === rawWorkout.id), rawWorkout);
  assert.ok(Object.keys(zip).every(name => /^(entries\.json|workouts\.json|migration-.+\.json|photos\/.+|originals\/.+)$/.test(name)));
  assert.ok(Object.values(zip).every(bytes => !Buffer.from(bytes).includes(apiKey)));
});

test('backup restores an older entry and photo, confirms verified copies, and rejects corruption', async () => {
  const date = '2024-09-01';
  const entry = await store.capture({
    id: randomUUID(), date, kind: 'recap', text: 'Fictional evening walk', photoData: photoData(jpeg),
  });
  assert.ok(entry.photo);
  const originalName = 'Synthetic restore.xlsx';
  const originalBytes = Buffer.from('Synthetic archived original');
  store.atomic(join(store.originals, originalName), originalBytes);

  const id = await backups.snapshot();
  const source = join(backups.snapshots, id);
  const manifest = backups.verify(source);
  assert.equal(manifest.count, store.listEntries().length);
  assert.ok(backups.unconfirmed().includes(id));
  assert.throws(() => backups.acknowledge(id, 'wrong-receipt'), { message: 'Copy receipt mismatch' });
  assert.ok(backups.unconfirmed().includes(id));
  const afterSnapshot = await store.capture({
    id: randomUUID(), date, kind: 'recap', text: 'Recorded after the snapshot',
  });

  const target = join(testHome, 'restored');
  assert.deepEqual(backups.restore(source, target), manifest);
  assert.deepEqual(readFileSync(join(target, 'photos', entry.photo)), jpeg);
  assert.deepEqual(readFileSync(join(target, 'originals', originalName)), originalBytes);
  const restoredDb = new DatabaseSync(join(target, 'life.sqlite'), { readOnly: true });
  try {
    const find = restoredDb.prepare('SELECT doc FROM entries WHERE id=?');
    assert.deepEqual(JSON.parse(String(find.get(entry.id)?.doc)), entry);
    assert.equal(find.get(afterSnapshot.id), undefined);
  } finally {
    restoredDb.close();
  }
  assert.throws(() => backups.restore(source, target), { message: 'Restore destination must be new' });

  const receipt = store.hash(readFileSync(join(target, 'manifest.json')));
  backups.acknowledge(id, receipt);
  assert.equal(store.meta<{ id: string }>('lastCopy')?.id, id);
  assert.equal(backups.unconfirmed().includes(id), false);
  assert.throws(() => backups.acknowledge(id, receipt), { message: 'Unknown or already copied snapshot' });

  writeFileSync(join(target, 'photos', entry.photo), 'corrupt photo');
  assert.throws(() => backups.verify(target), { message: 'Backup checksum mismatch' });
  const failedTarget = join(testHome, 'failed-restore');
  assert.throws(() => backups.restore(target, failedTarget), { message: 'Backup checksum mismatch' });
  assert.equal(existsSync(failedTarget), false);
});

test('backup verification rejects an original workbook omitted from the manifest', async () => {
  const archivedAs = 'Synthetic manifest omission.xlsx';
  const bytes = Buffer.from('Synthetic workbook tracked by a migration report');
  const sha256 = store.hash(bytes);
  const report = { originals: [{ file: archivedAs, archivedAs, bytes: bytes.length, sha256 }] };
  store.atomic(join(store.originals, archivedAs), bytes);
  store.db().prepare('INSERT INTO migrations VALUES (?,?,?)')
    .run('synthetic-manifest-migration', '2024-10-01T00:00:00Z', JSON.stringify(report));

  const id = await backups.snapshot();
  const source = join(backups.snapshots, id);
  const manifest = backups.verify(source);
  const member = `originals/${archivedAs}`;
  assert.equal(manifest.files[member], sha256);
  delete manifest.files[member];
  store.atomic(join(source, 'manifest.json'), JSON.stringify(manifest));
  assert.deepEqual(readFileSync(join(source, member)), bytes);
  assert.throws(() => backups.verify(source), { status: 400 });
});

function request(path: string, data?: unknown) {
  const params = Promise.resolve({ path: path.split('?')[0].split('/') });
  const req = new Request('http://127.0.0.1:3210/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { host: '127.0.0.1:3210', 'content-type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return (data === undefined ? apiRoute.GET : apiRoute.POST)(req, { params });
}

test('edit moves a legacy capture between dates while preserving its kind and creation fingerprint', async () => {
  const draft = { date: '2024-11-01', kind: 'money', text: 'Old note', direction: 'expense', currency: 'AUD', amount: 17, category: 'Food' };
  const id = randomUUID();
  const payload = { id, ...draft };
  const legacy = { id, date: draft.date, kind: draft.kind, text: draft.text, direction: draft.direction, currency: draft.currency, amount: draft.amount, category: draft.category };
  const createdAt = '2024-11-01T11:00:00.000Z';
  const fingerprint = store.hash(JSON.stringify(legacy));
  store.db().prepare('INSERT INTO entries VALUES (?,?,?,?,?,NULL)')
    .run(id, draft.date, draft.kind, JSON.stringify({ ...legacy, createdAt }), fingerprint);

  const change = {
    opId: randomUUID(), id, baseRevision: 0, action: 'edit',
    draft: { ...draft, date: '2024-11-02', text: 'Edited note' },
  };
  const wrongKind = await request('changes', { ...change, draft: { ...change.draft, kind: 'note' } });
  assert.equal(wrongKind.status, 400);
  const response = await request('changes', change);
  assert.equal(response.status, 200);
  const { entry } = await response.json();
  assert.deepEqual(entry, { id, ...change.draft, createdAt, revision: 1 });
  assert.deepEqual(await store.capture(payload), entry);
  assert.deepEqual(store.listEntries(draft.date, draft.date), []);
  assert.deepEqual(store.listEntries(change.draft.date, change.draft.date), [entry]);
  assert.equal(store.db().prepare('SELECT fingerprint FROM entries WHERE id=?').get(id)?.fingerprint, fingerprint);

  const stale = await request('changes', { ...change, opId: randomUUID() });
  assert.equal(stale.status, 409);
  assert.deepEqual((await stale.json()).current, entry);
  const retry = await request('changes', change);
  assert.deepEqual(await retry.json(), { entry });
  const reused = await request('changes', { ...change, draft: { ...change.draft, text: 'Unexpected replay' } });
  assert.equal(reused.status, 409);

  const workout = await request('changes', { opId: randomUUID(), id: 'hevy_workout-one', baseRevision: 0, action: 'delete' });
  assert.equal(workout.status, 403);
});

test('trash expires after 30 days and prevents old captures from reappearing', async () => {
  const date = '2024-11-03';
  const input = { id: randomUUID(), date, kind: 'recap', photoData: photoData(sizedJpeg(jpeg.length + 8)) };
  const entry = await store.capture(input);
  assert.equal(entry.revision, 0);
  const change = { opId: randomUUID(), id: entry.id, baseRevision: 0, action: 'delete' };
  const { entry: deleted } = await (await request('changes', change)).json();
  assert.equal(deleted.revision, 1);
  assert.ok(deleted.deletedAt);
  assert.deepEqual((await (await request('entries?from='+date+'&to='+date)).json()).entries, []);
  assert.deepEqual((await (await request('entries?from='+date+'&to='+date+'&includeTrash=1')).json()).entries, [deleted]);
  assert.equal((await request('photos/'+entry.photo)).status, 200);
  assert.deepEqual(await store.capture(input), deleted);

  const restore = { ...change, opId: randomUUID(), baseRevision: 1, action: 'restore' };
  const { entry: restored } = await (await request('changes', restore)).json();
  assert.deepEqual(restored, { ...entry, revision: 2 });
  assert.deepEqual(await (await request('changes', change)).json(), { entry: restored });

  const { entry: deletedAgain } = await (await request('changes', { ...change, opId: randomUUID(), baseRevision: 2 })).json();
  deletedAgain.deletedAt = new Date(Date.now() - 30*24*60*60*1000).toISOString();
  store.db().prepare('UPDATE entries SET doc=? WHERE id=?').run(JSON.stringify(deletedAgain), entry.id);
  assert.deepEqual(store.listEntriesWithTrash(date, date), []);
  assert.equal((await request('photos/'+entry.photo)).status, 404);
  assert.equal((await request('changes', { ...restore, opId: randomUUID(), baseRevision: 3 })).status, 410);
  await assert.rejects(store.capture(input), { status: 410 });
});

test('cover selection and detached photos stay consistent across retries', async () => {
  const date = '2024-11-04';
  const first = await store.capture({ id: randomUUID(), date, kind: 'recap', text: 'Caption', photoData: photoData(jpeg) });
  const retake = { id: randomUUID(), date, kind: 'recap', photoData: photoData(sizedJpeg(jpeg.length + 16)), makeCover: true };
  const second = await store.capture(retake);
  assert.ok(second.coverAt);
  const cover = { opId: randomUUID(), id: first.id, baseRevision: 0, action: 'cover' };
  const { entry: covered } = await (await request('changes', cover)).json();
  assert.ok(covered.coverAt > second.coverAt);
  assert.deepEqual(await store.capture(retake), second);

  const change = { opId: randomUUID(), id: first.id, baseRevision: 1, action: 'removePhoto' };
  const { entry: caption, related } = await (await request('changes', change)).json();
  assert.equal(caption.text, first.text);
  assert.equal(caption.photo, undefined);
  assert.equal(caption.coverAt, undefined);
  assert.equal(related.id, change.opId);
  assert.equal(related.photo, first.photo);
  assert.ok(related.deletedAt);
  assert.deepEqual(store.listEntries(date, date), [second, caption]);
  assert.deepEqual(await (await request('changes', change)).json(), { entry: caption, related });
  const restore = { opId: randomUUID(), id: related.id, baseRevision: related.revision, action: 'restore' };
  const { entry: restored } = await (await request('changes', restore)).json();
  assert.equal(restored.deletedAt, undefined);
  assert.deepEqual(await (await request('changes', change)).json(), { entry: caption, related: restored });

  const removal = { opId: randomUUID(), id: second.id, baseRevision: 0, action: 'removePhoto' };
  const { entry: trashed, related: split } = await (await request('changes', removal)).json();
  assert.equal(split, undefined);
  assert.equal(trashed.photo, second.photo);
  assert.ok(trashed.deletedAt);
});
test('search checks owner, bounds, content and same-ID workout replacement',async()=>{
 const params=Promise.resolve({path:['search']});
 const denied=await apiRoute.POST(new Request('https://fixture.invalid/api/search',{method:'POST',headers:{host:'fixture.invalid'}}),{params});
 assert.equal(denied.status,403);
 for(const body of [{query:' '},{query:'a'.repeat(257)},{query:'gym',mode:'trash'},{query:'gym',filters:{min:'0'}},{query:'gym',cursor:-1}]){
  assert.equal((await request('search',body)).status,400);
 }
 const id=randomUUID(),date='2025-01-13';
 const workout={id,date,kind:'workout',text:'marble gym',revision:1,source:{file:'hidden',cells:['secret']}};
 store.db().prepare('insert into entries(id,day,kind,doc,fingerprint) values(?,?,?,?,?)').run(id,date,'workout',JSON.stringify(workout),'unchanged');
 const search=async(query:string)=>(await (await request('search',{query})).json()).exact;
 const first=(await search('marble'))[0];
 assert.equal(first.id,id);
 assert.ok(!JSON.stringify(first).includes('secret'));
 store.db().prepare('update entries set doc=? where id=?').run(JSON.stringify({...workout,text:'marble rowing'}),id);
 assert.notEqual((await search('marble'))[0].fingerprint,first.fingerprint);
 assert.equal((await search('marble gym')).length,0);
});

test('day ratings are independent, guarded, recoverable and filterable',async()=>{
 const day='2023-02-01',other='2023-02-02';
 const set=(baseRevision:number,rating:string|null)=>({day,baseRevision,rating,opId:randomUUID()});
 const first=set(0,'good');
 const denied=await apiRoute.POST(new Request('https://fiction.invalid/api/ratings',{method:'POST',headers:{host:'fiction.invalid'}}),{params:Promise.resolve({path:['ratings']})});
 assert.equal(denied.status,403);
 for(const bad of [set(0,'blue'),{...first,day:'9999-01-01'},{...first,day:'2023-02-29'}])assert.equal((await request('ratings',bad)).status,400);
 const post=async (body:object)=>request('ratings',body);
 assert.equal((await (await post(first)).json()).current.revision,1);
 assert.equal((await (await post(first)).json()).current.revision,1);
 assert.equal((await post(set(0,'mid'))).status,409);
 const find=async(rating:string,mode:string,query='')=>(await (await request('search',{query,mode,filters:{rating,from:day,to:other}})).json()).exact;
 for(const mode of ['days','entries']){
  assert.equal((await find('good',mode))[0].type,'rating');
  assert.equal((await find('unrated',mode)).length,0);
 }
 await store.capture({date:other,id:randomUUID(),kind:'meal',text:'Pepper stew'});
 assert.equal((await find('unrated','days','pepper'))[0].date,other);
 assert.equal((await find('good','entries','pepper')).length,0);
 const zip=unzipSync(exportApi.exportZip());
 assert.equal(JSON.parse(strFromU8(zip['ratings.json']))[0].rating,'good');
 assert.equal((await (await request('export?scope=journal&from='+day+'&to='+day)).json()).ratings.length,1);
 assert.equal((await (await request('export?scope=money')).json()).ratings,undefined);
 const clear=await (await post(set(1,null))).json();
 assert.equal(clear.current.revision,2);
 assert.equal(clear.current.rating,null);
 assert.equal((await post(set(1,'mid'))).status,409);
 const id=await backups.snapshot();
 const target=join(testHome,'rating-restore');
 backups.restore(join(backups.snapshots,id),target);
 const d=new DatabaseSync(join(target,'life.sqlite'),{readOnly:true});
 const restored=d.prepare('select rating,revision from day_ratings where day=?').get(day);
 assert.equal(restored?.rating,null);assert.equal(restored?.revision,2);d.close();
});
