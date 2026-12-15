// Dependency-free Chrome smoke test: node tools/event-prefetch-browser.cjs
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const chrome = path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-prefetch-check-'));
const videoPath = path.join(root, 'data/12.小豆沢こはね/32.調教-EPS2/11.evt-B.mp4');
const server = http.createServer((req, res) => {
  if (req.url === '/event-media.js') {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(fs.readFileSync(path.join(root, 'js/event-media.js')));
  }
  if (req.url === '/sample.mp4') {
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', fs.statSync(videoPath).size);
    return fs.createReadStream(videoPath).pipe(res);
  }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><body data-result="pending"><video muted playsinline></video>
    <script src="/event-media.js"></script><script>
    const prefetch = EventMedia.createVideoPrefetcher();
    prefetch.update(['/sample.mp4']);
    const poll = setInterval(() => {
      const src = prefetch.resolve('/sample.mp4');
      if (!src.startsWith('blob:')) return;
      clearInterval(poll);
      const video = document.querySelector('video');
      video.onloadedmetadata = () => {
        document.body.dataset.duration = video.duration;
        video.requestVideoFrameCallback(() => {
          document.body.dataset.result = video.duration === 6 ? 'passed' : 'wrong-duration';
          video.pause();
          prefetch.dispose();
        });
        video.play().catch(() => document.body.dataset.result = 'play-error');
      };
      video.onerror = () => document.body.dataset.result = 'media-error';
      video.src = src;
      video.load();
    }, 50);
    </script>`);
});

(async () => {
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const args = ['--headless', '--disable-gpu', '--mute-audio', '--no-first-run',
      '--no-default-browser-check', '--disable-background-networking',
      '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'];
    const child = spawn(chrome, args, { windowsHide: true });
    child.stdout.resume();
    child.stderr.resume();
    const timeout = setTimeout(() => child.kill(), 30000);
    const closed = new Promise(resolve => child.once('close', resolve));
    let socket;
    try {
      const portFile = path.join(profile, 'DevToolsActivePort');
      for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
      const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
      await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
      let nextId = 0;
      const pending = new Map();
      socket.addEventListener('message', event => {
        const result = JSON.parse(event.data);
        if (pending.has(result.id)) {
          pending.get(result.id)(result);
          pending.delete(result.id);
        }
      });
      const command = (method, params = {}) => new Promise(resolve => {
        const id = ++nextId;
        pending.set(id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      });
      await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port });
      let result;
      for (let i = 0; i < 150; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        const evaluated = await command('Runtime.evaluate', { expression: 'document.body?.dataset.result' });
        result = evaluated.result?.result?.value;
        if (result && result !== 'pending') break;
      }
      assert.equal(result, 'passed');
      console.log('PASS: Chrome rendered a frame from the prefetched 6-second MP4 Blob.');
    } finally {
      socket?.close();
      clearTimeout(timeout);
      child.kill();
      await closed;
    }
  } finally {
    server.close();
    // Only delete the absolute temporary profile created above.
    if (path.dirname(profile) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith('adv-prefetch-check-')) {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
