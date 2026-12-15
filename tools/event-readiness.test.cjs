const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../js/event.js'), 'utf8');
const showSource = source.slice(source.indexOf('function showCurrent('), source.indexOf('function showTitle('));
const whiteSource = source.slice(source.indexOf('function startFirstLoopDoubleBuffer('), source.indexOf('function runAfterLoopPlaybackConfirmed('));

function setup() {
  const timers = [];
  const frames = [];
  const confirmations = [];
  const displayed = [];
  const fades = [];
  const loop = { classList: { contains: () => true } };
  const context = vm.createContext({
    currentData: [{ msgId: 'L', msgTxt: 'message' }], currentIndex: 0,
    currentVideo: loop, activeLoopVideo: loop, videoA: { style: {}, classList: { remove() {} }, pause() {} },
    waitMovie: false, firstLoopPresentationPending: false, isReturningToSelection: false,
    chrId: 'AK', moviePattern: 'L', loopPlaybackSequence: 1,
    FIRST_LOOP_WHITE_WAIT: 1500,
    isIntegratedWhiteActionIndex: () => false, isActionMessageIndex: () => false,
    setFade: (...args) => fades.push(args),
    setTimeout: callback => timers.push(callback),
    requestAnimationFrame: callback => frames.push(callback),
    runAfterLoopPlaybackConfirmed: (video, callback) => confirmations.push(callback),
    changeMessage: (...args) => displayed.push(args),
    startLoopDoubleBuffer() {},
  });
  vm.runInContext(showSource + whiteSource, context);
  return { context, timers, frames, confirmations, displayed, fades };
}

test('L message waits for a rendered frame even after fixed display timers expire', () => {
  const s = setup();
  s.context.showCurrent();
  assert.equal(s.timers.length, 0);
  assert.equal(s.displayed.length, 0);
  s.confirmations.shift()();
  s.timers.shift()();
  assert.equal(s.displayed.length, 1);
});

test('frame callback from a previous message cannot display its text', () => {
  const s = setup();
  s.context.showCurrent();
  s.context.currentIndex = 1;
  s.confirmations.shift()();
  assert.equal(s.timers.length, 0);
});

test('white transition keeps messages hidden until the actual video is ready', () => {
  const s = setup();
  s.context.startFirstLoopDoubleBuffer('loop.mp4');
  s.context.showCurrent();
  assert.equal(s.context.firstLoopPresentationPending, true);
  s.timers.shift()();
  assert.equal(s.fades.length, 1);
  assert.equal(s.displayed.length, 0);
  s.confirmations.shift()();
  s.timers.shift()();
  assert.equal(s.context.firstLoopPresentationPending, false);
  assert.equal(s.fades.at(-1)[0], false);
  s.frames.shift()();
  s.confirmations.shift()();
  s.timers.shift()();
  assert.equal(s.displayed.length, 1);
});

test('starting a waiting L video does not also schedule its message immediately', () => {
  const s = setup();
  s.context.waitMovie = true;
  s.context.waitItem = { movId: 'evt2' };
  let started = false;
  s.context.playMovie = () => { started = true; };
  s.context.showCurrent();
  assert.equal(started, true);
  assert.equal(s.timers.length, 0);
});

test('a white transition belonging to a previous event cannot reveal the new event', () => {
  const s = setup();
  s.context.startFirstLoopDoubleBuffer('loop.mp4');
  s.context.currentData = [{ msgId: 'L', msgTxt: 'new event' }];
  s.timers.shift()();
  assert.equal(s.confirmations.length, 0);
  assert.equal(s.fades.length, 1);
});
