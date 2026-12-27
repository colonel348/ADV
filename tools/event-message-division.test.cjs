const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/event-media.js'), 'utf8');
const context = vm.createContext({ window: {} });
vm.runInContext(source, context);

function expand(data) {
  return JSON.parse(JSON.stringify(
    context.window.EventMedia.expandDividedActionMessages(data)
  ));
}

test('msgDiv 1 splits an A message at the first full-width space', () => {
  assert.deepEqual(expand([
    { msgId: 'A', msgTxt: 'first　second　third', msgDiv: '1', chrNm: 'name' }
  ]), [
    { msgId: 'A', msgTxt: 'first', chrNm: 'name' },
    { msgId: 'A', msgTxt: 'second　third', chrNm: 'name' }
  ]);
});

test('msgDiv 2 splits an A message at the second full-width space', () => {
  assert.deepEqual(expand([
    { msgId: 'A', msgTxt: 'first　second　third', msgDiv: '2' }
  ]), [
    { msgId: 'A', msgTxt: 'first　second' },
    { msgId: 'A', msgTxt: 'third' }
  ]);
});

test('invalid divisions and non-A messages remain unchanged', () => {
  const data = [
    { msgId: 'A', msgTxt: 'no divider', msgDiv: '1' },
    { msgId: 'L', msgTxt: 'first　second', msgDiv: '1' }
  ];
  assert.deepEqual(expand(data), data);
});
