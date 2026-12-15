const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../js/event-media.js'), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(fetcher, maxBytes = 100) {
  const tasks = [];
  const calls = [];
  const revoked = [];
  const blobs = [];
  const context = vm.createContext({
    window: {}, Blob, AbortController,
    fetch: (src, options) => { calls.push(src); return fetcher(src, options); },
    URL: {
      createObjectURL(blob) { blobs.push(blob); return 'blob:' + blobs.length; },
      revokeObjectURL(url) { revoked.push(url); },
    },
    setTimeout(fn, delay) { if (delay === 100) tasks.push(fn); return fn; },
    clearTimeout() {},
  });
  vm.runInContext(source, context);
  const prefetch = context.window.EventMedia.createVideoPrefetcher(maxBytes);
  return { prefetch, tasks, calls, revoked, blobs };
}

function response(size) {
  return new Response(new Uint8Array(size), { headers: { 'content-length': String(size) } });
}

test('downloads serially and reuses completed bytes as a playable Blob URL', async () => {
  const s = setup(async () => response(4));
  s.prefetch.update(['a.mp4', 'b.mp4']);
  assert.equal(s.prefetch.resolve('a.mp4'), 'a.mp4');
  await flush();
  assert.deepEqual(s.calls, ['a.mp4']);
  assert.equal(s.prefetch.resolve('a.mp4'), 'blob:1');
  assert.equal(s.blobs[0].type, 'video/mp4');
  s.tasks.shift()();
  await flush();
  assert.deepEqual(s.calls, ['a.mp4', 'b.mp4']);
  assert.equal(s.prefetch.resolve('b.mp4'), 'blob:2');
});

test('retains protected playback URLs and frees videos behind the playback window', async () => {
  const s = setup(async () => response(4));
  s.prefetch.update(['a']);
  await flush();
  s.prefetch.update(['b'], ['a']);
  await flush();
  assert.equal(s.prefetch.resolve('a'), 'blob:1');
  s.prefetch.update([], ['b']);
  assert.deepEqual(s.revoked, ['blob:1']);
  assert.equal(s.prefetch.resolve('b'), 'blob:2');
  s.prefetch.dispose();
  assert.deepEqual(s.revoked, ['blob:1', 'blob:2']);
});

test('HTTP errors fall back to the original URL and do not block later videos', async () => {
  const s = setup(async src => src === 'missing' ? new Response(null, { status: 404 }) : response(4));
  s.prefetch.update(['missing', 'good']);
  await flush();
  assert.equal(s.prefetch.resolve('missing'), 'missing');
  s.tasks.shift()();
  await flush();
  assert.equal(s.prefetch.resolve('good'), 'blob:1');
});

test('memory limit stops extra buffering and continues after old playback data is released', async () => {
  const s = setup(async () => response(6), 10);
  s.prefetch.update(['a', 'b']);
  await flush();
  s.tasks.shift()();
  await flush();
  assert.equal(s.prefetch.resolve('b'), 'b');
  assert.equal(s.blobs.length, 1);
  s.prefetch.update(['b']);
  await flush();
  assert.equal(s.prefetch.resolve('b'), 'blob:2');
});

test('waiting playback aborts the background transfer and can resume it', async () => {
  let attempts = 0;
  let aborted = false;
  const s = setup((src, { signal }) => {
    if (++attempts > 1) return Promise.resolve(response(4));
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => {
      aborted = true;
      reject(new Error('aborted'));
    }));
  });
  s.prefetch.update(['a']);
  s.prefetch.pause();
  await flush();
  assert.equal(aborted, true);
  assert.equal(s.tasks.length, 0);
  s.prefetch.update(['a']);
  await flush();
  assert.equal(s.prefetch.resolve('a'), 'blob:1');
});

test('disposing during a transfer cannot publish a late Blob URL', async () => {
  let finish;
  const s = setup(() => new Promise(resolve => { finish = resolve; }));
  s.prefetch.update(['a']);
  s.prefetch.dispose();
  finish(response(4));
  await flush();
  assert.equal(s.blobs.length, 0);
  assert.equal(s.tasks.length, 0);
});

test('streamed response without content-length also respects the memory limit', async () => {
  const s = setup(async () => new Response(new Uint8Array(11)), 10);
  s.prefetch.update(['a']);
  await flush();
  assert.equal(s.blobs.length, 0);
  assert.equal(s.prefetch.resolve('a'), 'a');
});

test('runtime planning covers later A/L, integrated W and S/E backgrounds in playback order', () => {
  let queued;
  const prefetch = { dispose() {}, pause() {}, resolve: src => src,
    update(urls, protectedUrls) { queued = { urls: Array.from(urls), protectedUrls: Array.from(protectedUrls) }; } };
  const video = { addEventListener() {}, src: 'http://test/12.evt-A.mp4' };
  const context = vm.createContext({
    window: { addEventListener() {} }, URL, location: { href: 'http://test/' },
    EventMedia: { createVideoPrefetcher: () => prefetch },
    tgtEvtData: { evtId: 'test' },
    getEvtDir: () => '.',
    getMoviePath: (evt, movId, n, type) => `${movId.slice(3)}${n}.evt-${type}.mp4`,
  });
  const eventSource = fs.readFileSync(path.join(__dirname, '../js/event.js'), 'utf8');
  vm.runInContext(eventSource, context);
  context.testVideo = video;
  vm.runInContext(`
    currentData = [
      {movId:'evt1'}, {msgId:'S'},
      {movId:'evt2'}, {msgId:'L'}, {msgId:'A'}, {msgId:'L'},
      {movId:'evt3'}, {msgId:'W'},
      {movId:'evt4'}, {msgId:'E'}
    ];
    videoA = videoL1 = videoL2 = videoB = currentVideo = testVideo;
    currentIndex = 1;
    initializeEventVideoPrefetch();
    refreshEventVideoPrefetch();
  `, context);
  assert.deepEqual(queued.urls, [
    '21.evt-L.mp4', '22.evt-A.mp4', '23.evt-L.mp4', '31.evt-A.mp4',
    './41.evt-B.mp4', './11.evt-B.mp4',
  ]);
  vm.runInContext('currentIndex = 9; refreshEventVideoPrefetch();', context);
  assert.equal(queued.urls.at(-1), '42.evt-L.mp4');
  assert.ok(queued.protectedUrls.includes('31.evt-A.mp4'));
});
