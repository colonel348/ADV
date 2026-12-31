const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/event.js'), 'utf8');
const recoverySource = source.slice(source.indexOf('function clearVideoPlaybackRecovery('), source.indexOf('let autoTimer = null;'));
const frameSource = source.slice(source.indexOf('function runAfterVideoFrame('), source.indexOf('function prepareOpeningMainVideo('));
const messageTimerSource = source.slice(source.indexOf('function scheduleCurrentMessageAction('), source.indexOf('function startAutoNext('));

function setup() {
  const timers = new Map();
  const elements = new Map();
  const frames = [];
  let timerId = 0;
  const document = {
    getElementById(id) { return elements.get(id) || null; },
    createElement() { return { hidden: true }; }
  };
  elements.set('app', { appendChild(element) { elements.set(element.id, element); } });
  const context = vm.createContext({
    document, videoPlaybackRecovery: null, currentData: [], isReturningToSelection: false,
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(callback) { frames.push(callback); }
  });
  context.currentIndex = 0;
  vm.runInContext(recoverySource + frameSource + messageTimerSource, context);
  return { context, timers, elements, frames };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('rejected playback exposes a user-gesture retry and resumes after success', async () => {
  const s = setup();
  let attempts = 0;
  let started = 0;
  let propagationStopped = false;
  const video = { play() { return ++attempts <= 4 ? Promise.reject(new Error('blocked')) : Promise.resolve(); } };
  s.context.playEventVideo(video, () => true, () => started++);
  for (let i = 0; i < 4; i++) {
    await flush();
    const retry = [...s.timers.entries()].find(([, timer]) => timer.delay === 500);
    if (retry) { s.timers.delete(retry[0]); retry[1].callback(); }
  }
  const button = s.elements.get('eventVideoRetry');
  assert.equal(button.hidden, false);
  button.onclick({ stopPropagation() { propagationStopped = true; } });
  await flush();
  assert.equal(propagationStopped, true);
  assert.equal(started, 1);
  assert.equal(button.hidden, true);
  assert.equal(video.muted, true);
});

test('cancelled playback cannot reveal a retry button from a late rejection', async () => {
  const s = setup();
  let reject;
  s.context.playEventVideo({ play: () => new Promise((resolve, fail) => { reject = fail; }) }, () => true);
  s.context.clearVideoPlaybackRecovery();
  reject(new Error('late'));
  await flush();
  assert.equal(s.elements.has('eventVideoRetry'), false);
});

test('frame confirmation falls back to actual time progress if the browser omits the frame callback', () => {
  const s = setup();
  let confirmed = 0;
  const video = { paused: false, seeking: false, readyState: 2, currentTime: 0,
    requestVideoFrameCallback() {} };
  s.context.runAfterVideoFrame(video, () => confirmed++);
  video.currentTime = 0.1;
  s.frames.shift()();
  assert.equal(confirmed, 1);
});

test('a frame wait belonging to a previous video cannot confirm a replacement', () => {
  const s = setup();
  let confirmed = 0;
  let active = true;
  const video = { paused: false, seeking: false, readyState: 2, currentTime: 0,
    requestVideoFrameCallback() {} };
  s.context.runAfterVideoFrame(video, () => confirmed++, () => active);
  active = false;
  video.currentTime = 0.1;
  s.frames.shift()();
  assert.equal(confirmed, 0);
  assert.equal(s.frames.length, 0);
});

test('an old message timer cannot advance a new message or event', () => {
  const s = setup();
  let advances = 0;
  s.context.scheduleCurrentMessageAction(() => advances++, 100);
  const first = [...s.timers.values()][0].callback;
  s.context.currentIndex = 1;
  first();
  assert.equal(advances, 0);
  s.context.scheduleCurrentMessageAction(() => advances++, 100);
  const second = [...s.timers.values()][1].callback;
  s.context.currentData = [];
  second();
  assert.equal(advances, 0);
  s.context.scheduleCurrentMessageAction(() => advances++, 100);
  [...s.timers.values()][2].callback();
  assert.equal(advances, 1);
});
