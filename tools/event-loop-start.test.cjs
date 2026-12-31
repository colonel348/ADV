const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/event.js'), 'utf8');
const warmupSource = source.slice(source.indexOf('function cancelLoopWarmup('), source.indexOf('function clearSpecialSceneTimers('));
const startSource = source.slice(source.indexOf('function startLoopDoubleBuffer('), source.indexOf('function watchLoopSeamless('));

function makeVideo() {
  const classes = new Set();
  const frames = [];
  return {
    dataset: {}, style: {}, readyState: 2, seeking: false, currentTime: 0,
    classList: {
      add(...names) { names.forEach(name => classes.add(name)); },
      remove(...names) { names.forEach(name => classes.delete(name)); },
      contains(name) { return classes.has(name); }
    },
    play() { return Promise.resolve(); },
    pause() { this.pauses = (this.pauses || 0) + 1; },
    requestVideoFrameCallback(callback) { frames.push(callback); },
    addEventListener() {}, frames
  };
}

function setup() {
  const a = makeVideo();
  const l1 = makeVideo();
  const l2 = makeVideo();
  const frames = [];
  const timers = [];
  const context = vm.createContext({
    loopWarmupTokens: new WeakMap(), loopWatchActive: false, loopPlaybackSequence: 0,
    activeLoopVideo: l1, standbyLoopVideo: l2, videoL1: l1, videoL2: l2, videoA: a,
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    isReturningToSelection: false,
    playEventVideo: (video, valid, onStarted) => video.play().then(() => { if (valid()) onStarted(); }),
    setLoopVideoSource() {}, prepareStandbyLoopVideo() {}, watchLoopSeamless() {},
    requestAnimationFrame: callback => frames.push(callback),
    setTimeout: callback => timers.push(callback)
  });
  vm.runInContext(warmupSource + startSource, context);
  return { context, a, l1, l2, frames, timers };
}

test('a pending warmup cannot stop or rewind the actual loop playback', async () => {
  const s = setup();
  s.context.warmupLoopVideo(s.l1);
  await Promise.resolve();
  assert.equal(s.l1.frames.length, 1);
  s.context.startLoopDoubleBuffer('loop.mp4');
  s.l1.currentTime = 1;
  const pauses = s.l1.pauses;
  s.l1.frames.shift()();
  assert.equal(s.l1.currentTime, 1);
  assert.equal(s.l1.pauses, pauses);
});

test('opening loop stays hidden until its frame has been confirmed', async () => {
  const s = setup();
  s.context.startLoopDoubleBuffer('loop.mp4', false, false);
  s.frames.shift()();
  await Promise.resolve();
  assert.equal(s.l1.classList.contains('show'), false);
});

test('callbacks from an old loop cannot start or alter a newer loop', async () => {
  const s = setup();
  s.context.startLoopDoubleBuffer('first.mp4');
  s.context.startLoopDoubleBuffer('second.mp4');
  s.frames.shift()();
  await Promise.resolve();
  assert.equal(s.l1.classList.contains('show'), false);
  s.a.classList.add('show');
  s.timers.shift()();
  assert.equal(s.a.classList.contains('show'), true);
});
