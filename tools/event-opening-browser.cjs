// Chrome smoke test for the S background-to-loop transition.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const chrome = path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-opening-check-'));
const eventDir = path.join(root, 'data/12.小豆沢こはね/32.調教-EPS2');
const files = { '/background.mp4': path.join(eventDir, '11.evt-B.mp4'), '/loop.mp4': path.join(eventDir, '12.evt-L.mp4') };
const source = fs.readFileSync(path.join(root, 'js/event.js'), 'utf8');
const part = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const functions = [
  part('function clearVideoPlaybackRecovery(', 'let autoTimer = null;'),
  part('function setLoopVideoSource(', 'function prepareLoopVideos('),
  part('function prepareLoopVideos(', 'function prepareStandbyLoopVideo('),
  part('function cancelLoopWarmup(', 'function clearSpecialSceneTimers('),
  part('function runAfterVideoFrame(', 'function prepareOpeningMainVideo('),
  part('function playOpeningLoopMovie(', 'function showCurrent('),
  part('function runAfterLoopPlaybackConfirmed(', 'function watchLoopSeamless(')
].join('\n');
const server = http.createServer((req, res) => {
  const file = files[req.url];
  if (file) {
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', fs.statSync(file).size);
    return fs.createReadStream(file).pipe(res);
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><style>
    .movie {position:absolute;width:240px;height:425px;object-fit:cover;opacity:0;transition:opacity .12s linear}
    .background-movie {z-index:3;transition:opacity .75s linear} .front {z-index:2} .show {opacity:1}
  </style><body data-result="pending"><video id="b" class="movie background-movie" muted playsinline></video>
  <video id="a" class="movie" muted playsinline></video><video id="l1" class="movie" muted playsinline></video>
  <video id="l2" class="movie" muted playsinline></video><script>
    window.onerror = message => { document.body.dataset.result='error: '+message; };
    const videoB=document.getElementById('b'),videoA=document.getElementById('a');
    const videoL1=document.getElementById('l1'),videoL2=document.getElementById('l2');
    let activeLoopVideo=videoL1,standbyLoopVideo=videoL2,currentVideo=videoB;
    let loopWatchActive=false,loopPlaybackSequence=0,openingSceneTransitionActive=true,isBusy=true;
    let videoPlaybackRecovery=null,currentData=[],isReturningToSelection=false;
    const loopWarmupTokens=new WeakMap(),eventVideoPrefetcher=null,OPENING_CROSS_FADE_TIME=500;
    function refreshEventVideoPrefetch() {} function watchLoopSeamless() {}
    function prepareStandbyLoopVideo(src) { setLoopVideoSource(standbyLoopVideo, src); }
    function scheduleSpecialScene(callback,delay) {setTimeout(callback,delay)}
    function nextStep() {
      document.body.dataset.result = videoL1.classList.contains('show') && videoB.paused ? 'passed' : 'failed';
      document.body.dataset.sizes = videoB.videoWidth+'x'+videoB.videoHeight+' / '+videoL1.videoWidth+'x'+videoL1.videoHeight;
      document.body.dataset.time = String(videoL1.currentTime);
    }
    ${functions}
    videoB.src='/background.mp4'; videoB.addEventListener('playing', () => {
      videoB.requestVideoFrameCallback(() => {
        videoB.classList.add('show');
        setTimeout(() => playOpeningLoopMovie('/loop.mp4'), 300);
      });
    }, {once:true});
    videoB.play().catch(() => document.body.dataset.result='background-error');
  </script>`);
});

(async () => {
  let child, socket;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    child = spawn(chrome, ['--headless', '--disable-gpu', '--mute-audio', '--no-first-run',
      '--no-default-browser-check', '--disable-background-networking', '--autoplay-policy=no-user-gesture-required',
      '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'], { windowsHide: true });
    child.stdout.resume(); child.stderr.resume();
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise(resolve => setTimeout(resolve, 100));
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    let id = 0;
    const pending = new Map();
    socket.addEventListener('message', event => {
      const result = JSON.parse(event.data);
      if (pending.has(result.id)) { pending.get(result.id)(result); pending.delete(result.id); }
    });
    const command = (method, params = {}) => new Promise(resolve => {
      const requestId = ++id; pending.set(requestId, resolve);
      socket.send(JSON.stringify({ id: requestId, method, params }));
    });
    await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port });
    let state;
    for (let i = 0; i < 150; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      const evaluated = await command('Runtime.evaluate', { expression: 'JSON.stringify(document.body?.dataset)' });
      state = JSON.parse(evaluated.result?.result?.value || '{}');
      if (state.result && state.result !== 'pending') break;
    }
    assert.equal(state?.result, 'passed', JSON.stringify(state));
    assert.ok(Number(state.time) > 0, JSON.stringify(state));
    console.log('PASS: Chrome displayed the L video after the B video. Video dimensions: ' + state.sizes);
  } finally {
    socket?.close();
    if (child) {
      const closed = new Promise(resolve => child.once('close', resolve));
      child.kill();
      await closed;
    }
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
