const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/event.js'), 'utf8');
const actionSource = source.slice(source.indexOf('function playSeamlessMovie('), source.indexOf('function fadeOutVideo('));

function makeVideo() {
  const events = {};
  return {
    dataset: {}, style: {}, duration: 1, currentTime: 1,
    classList: { add() {}, remove() {} },
    addEventListener(name, fn) { events[name] = fn; },
    pause() {}, load() {}, events
  };
}

function setup() {
  const frames = [];
  const timers = [];
  const fades = [];
  const videoA = makeVideo();
  const context = vm.createContext({
    eventVideoPrefetcher: null, aPlaybackSequence: 0, loopPlaybackSequence: 0,
    loopWatchActive: false, currentData: [{ movId: 'evt1' }, { msgId: 'A' }, { movId: 'evt2' }],
    currentIndex: 0, moviePattern: 'A', currentVideo: null, isReturningToSelection: false,
    videoA, videoL1: makeVideo(), videoL2: makeVideo(),
    openingSceneTransitionActive: false, waitMovie: false, isBusy: true,
    FIRST_A_MSG_DELAY_TIME: 100,
    getCurrentMovItemIndex: () => 0, cancelLoopWarmup() {},
    requestAnimationFrame: callback => frames.push(callback),
    setTimeout: (callback, delay) => timers.push({ callback, delay }),
    setFade: (...args) => fades.push(args), refreshEventVideoPrefetch() {},
    startActionVideoPlayback() {}, runAfterVideoFrame: (video, callback) => callback(),
    nextStep() {}, isIntegratedWhiteActionIndex: () => false,
    FIRST_LOOP_FADE_SWITCH_BEFORE: .6, FINAL_ACTION_FADE_BEFORE: 2,
    ACTION_ONLY_FADE_BEFORE: .55, ACTION_SWITCH_BEFORE: .16
  });
  vm.runInContext(actionSource, context);
  return { context, frames, timers, fades, videoA };
}

test('A-video end monitoring starts only after the new video actually presents a frame', () => {
  const s = setup();
  s.context.playSeamlessMovie('next.mp4', '', 'evt1');
  assert.equal(s.frames.length, 1);
  s.frames.shift()();
  assert.equal(s.frames.length, 0);
  assert.equal(s.fades.length, 0);
});

test('an old A-video end watcher cannot fade or advance a later playback', () => {
  const s = setup();
  s.context.playSeamlessMovie('next.mp4', '', 'evt1');
  s.frames.shift()();
  s.videoA.events.playing();
  s.videoA.duration = 10;
  s.videoA.currentTime = 1;
  s.timers.shift().callback();
  assert.equal(s.frames.length, 1);
  const fadesBefore = s.fades.length;
  s.context.aPlaybackSequence++;
  s.videoA.currentTime = 10;
  s.frames.shift()();
  assert.equal(s.fades.length, fadesBefore);
  assert.equal(s.frames.length, 0);
});
