'use strict';
/* global WebSocket */

/**
 * End-to-end smoke test of the built Imhotep OS Electron app driven over the
 * Chrome DevTools Protocol (no Playwright / extra dependencies required).
 *
 * Prerequisites:
 *   npm run build   (the app loads dist/index.html)
 *   npm run test:e2e
 *
 * The app is launched with an isolated userData directory and a throw-away
 * project folder; both are removed afterwards. Screenshots are written to
 * <temp>/opencode/e2e-{login,main,models}.png for manual inspection.
 */

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const filesDir = path.resolve(__dirname, '..');
const electronExe = path.join(
  filesDir,
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron',
);
const outDir = path.join(os.tmpdir(), 'opencode');
fs.mkdirSync(outDir, { recursive: true });
const debugPort = Number(process.env.E2E_DEBUG_PORT || 9333);
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'imhotep-e2e-userdata-'));
const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'imhotep-e2e-project-'));
fs.writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify({ name: 'e2e-demo', scripts: { dev: 'vite' } }));
fs.writeFileSync(path.join(projectDir, 'hello.txt'), 'e2e-static-ok');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`);
};

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function getJson(url) {
  const res = await fetch(url);
  return res.json();
}

function httpReq(port, method, reqPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function main() {
  const child = spawn(electronExe, ['.', `--remote-debugging-port=${debugPort}`], {
    cwd: filesDir,
    env: { ...process.env, IMHOTEP_USER_DATA_DIR: userDataDir, NODE_ENV: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let mainOut = '';
  let mainErr = '';
  child.stdout.on('data', (d) => { mainOut += d.toString(); });
  child.stderr.on('data', (d) => { mainErr += d.toString(); });

  let ws = null;
  try {
    // 1. Wait for the CDP endpoint and the app page target.
    let target = null;
    for (let i = 0; i < 60 && !target; i++) {
      try {
        const list = await getJson(`http://127.0.0.1:${debugPort}/json/list`);
        target = list.find((t) => t.type === 'page' && t.url.includes('dist/index.html'));
      } catch { /* not ready yet */ }
      if (!target) await sleep(500);
    }
    if (!target) throw new Error('App page target not found on CDP. stderr: ' + mainErr.slice(-800));
    check('Electron app launched and loaded dist/index.html', true, target.title);

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('CDP websocket failed'));
    });

    let nextId = 1;
    const pending = new Map();
    const consoleErrors = [];
    const pageExceptions = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(msg.params.args.map((a) => a.value || a.description || '').join(' '));
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        pageExceptions.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      }
      return r.result.value;
    };
    const waitFor = async (expr, timeoutMs = 15000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await evaluate(`Boolean(${expr})`)) return true;
        await sleep(200);
      }
      return false;
    };
    const shot = async (targetPath) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(targetPath, Buffer.from(data, 'base64'));
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Log.enable');

    // 2. Login screen.
    const hasLogin = await waitFor(`document.querySelector('#login-identifier')`);
    check('Login screen renders (#login-identifier present)', hasLogin);
    await sleep(500);
    const loginInfo = await evaluate(`(() => {
      const input = document.querySelector('#login-identifier');
      const submit = document.querySelector('form button[type="submit"]');
      const google = [...document.querySelectorAll('button')].map(b => b.textContent.trim()).find(t => /Google/i.test(t));
      return {
        title: document.title,
        hasInput: !!input,
        hasSubmit: !!submit && submit.textContent.trim(),
        googleLabel: google || null,
        hasPasswordField: !!document.querySelector('input[type="password"]'),
        electronAPI: Object.keys(window.electronAPI || {}).sort(),
      };
    })()`);
    check('Page title is "Imhotep OS"', loginInfo.title === 'Imhotep OS', loginInfo.title);
    check('Simple local sign-in: one text field, no password field', loginInfo.hasInput && !loginInfo.hasPasswordField, `submit=${loginInfo.hasSubmit}`);
    check('Google sign-in is optional and clearly labeled', /optional/i.test(loginInfo.googleLabel || ''), loginInfo.googleLabel || 'missing');
    check('window.electronAPI preload bridge exposed', loginInfo.electronAPI.length > 20, `${loginInfo.electronAPI.length} methods`);
    await shot(path.join(outDir, 'e2e-login.png'));

    // 3. IPC round-trips from the real renderer.
    const secretsBefore = await evaluate(`(async () => { try { const s = await window.electronAPI.getSecrets(); return { ok: true, keys: Object.keys(s || {}) }; } catch (e) { return { ok: false, error: e.message }; } })()`);
    check('IPC secrets-get-all works from renderer', secretsBefore.ok, JSON.stringify(secretsBefore));
    const specs = await evaluate(`window.electronAPI.getSystemSpecs().then(s => ({ platform: s.platform, ram: s.totalRAM, cpus: s.cpus.length }))`);
    check('IPC get-system-specs returns machine data', specs.platform === 'win32' && specs.ram > 0 && specs.cpus > 0, JSON.stringify(specs));
    const vaultRoundtrip = await evaluate(`(async () => {
      try {
        await window.electronAPI.setSecret('googleKey', 'e2e-temp-secret');
        const a = await window.electronAPI.getSecrets();
        await window.electronAPI.setSecret('googleKey', '');
        const b = await window.electronAPI.getSecrets();
        return { stored: a.googleKey === 'e2e-temp-secret', cleared: !b.googleKey };
      } catch (e) { return { error: e.message }; }
    })()`);
    check('IPC secrets-set/get round-trip through safeStorage vault', vaultRoundtrip.stored === true && vaultRoundtrip.cleared === true, JSON.stringify(vaultRoundtrip));
    const vaultDisk = fs.readFileSync(path.join(userDataDir, 'secrets.json'), 'utf8');
    check('Vault file is encrypted (no plaintext secret on disk)', !vaultDisk.includes('e2e-temp-secret'), vaultDisk.slice(0, 60));
    const badExternal = await evaluate(`window.electronAPI.openExternal('javascript:alert(1)').then(() => 'ALLOWED').catch(e => 'BLOCKED: ' + e.message)`);
    check('IPC open-external blocks javascript: URLs', String(badExternal).startsWith('BLOCKED'), String(badExternal));
    const badBranch = await evaluate(`window.electronAPI.gitCheckout(${JSON.stringify(projectDir)}, 'main; calc.exe').then(() => 'ALLOWED').catch(e => 'REJECTED: ' + e.message)`);
    check('IPC git-checkout rejects branch-name injection', String(badBranch).startsWith('REJECTED'), String(badBranch));
    const dirList = await evaluate(`window.electronAPI.readDir(${JSON.stringify(path.join(filesDir, 'tests'))}).then(r => r.map(n => n.name))`);
    check('IPC read-dir lists a folder', Array.isArray(dirList) && dirList.includes('security.test.cjs'), JSON.stringify(dirList));
    const chat = await evaluate(`(async () => {
      const p = ${JSON.stringify(projectDir)};
      const saved = await window.electronAPI.saveChatHistory(p, [{ role: 'user', content: 'e2e ping' }]);
      const loaded = await window.electronAPI.loadChatHistory(p);
      return { saved, loaded };
    })()`);
    check('IPC chat history save/load works', chat.saved?.success === true && chat.loaded?.[0]?.content === 'e2e ping', JSON.stringify(chat));
    const gitStatus = await evaluate(`window.electronAPI.getGitStatus(${JSON.stringify(filesDir)})`);
    check('IPC git-status works on the real repository', gitStatus.isRepo === true, `branch=${gitStatus.branch} files=${gitStatus.files.length}`);

    // 4. Run Studio server via real IPC.
    const port = await evaluate(`window.electronAPI.serveFolder(${JSON.stringify(projectDir)})`);
    check('IPC serve-folder returns a local port', Number.isInteger(port) && port > 0, `port=${port}`);
    const dash = await httpReq(port, 'GET', '/');
    const tokenMatch = dash.body.match(/const API_TOKEN = "([a-f0-9]{48})"/);
    check('Run Studio dashboard served with session token', dash.status === 200 && !!tokenMatch);
    const token = tokenMatch ? tokenMatch[1] : '';
    const noToken = await httpReq(port, 'GET', '/__api/output');
    check('Run Studio API rejects requests without token', noToken.status === 403, `status=${noToken.status}`);
    const badCmd = await httpReq(port, 'POST', `/__api/run?token=${token}`, { 'Content-Type': 'application/json' }, JSON.stringify({ cmd: 'calc.exe' }));
    check('Run Studio rejects non-allowlisted command', badCmd.status === 403, `status=${badCmd.status}`);
    const staticFile = await httpReq(port, 'GET', '/hello.txt');
    check('Run Studio serves project static file', staticFile.status === 200 && staticFile.body === 'e2e-static-ok', staticFile.body.slice(0, 40));

    // 5. Local sign-in flow.
    await evaluate(`(() => {
      const input = document.querySelector('#login-identifier');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'e2e@example.com');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return input.value;
    })()`);
    const submitLabel = await evaluate(`document.querySelector('form button[type="submit"]').textContent.trim()`);
    await evaluate(`document.querySelector('form button[type="submit"]').click(); true`);
    const loggedIn = await waitFor(`!document.querySelector('#login-identifier') && document.body.innerText.includes('Imhotep OS')`, 10000);
    check(`Local sign-in works ("${submitLabel}" with email)`, loggedIn);
    const profile = await evaluate(`localStorage.getItem('imhotep_profile')`);
    check('Local profile stored on device', !!profile && profile.includes('e2e@example.com'), profile || 'null');
    const mainUi = await evaluate(`(() => ({
      buttons: document.querySelectorAll('button').length,
      viewport: { w: window.innerWidth, h: window.innerHeight },
    }))()`);
    check('Main studio UI renders after sign-in', mainUi.buttons > 5 && mainUi.viewport.w > 800, `${mainUi.buttons} buttons, ${mainUi.viewport.w}x${mainUi.viewport.h}`);
    await sleep(1200);
    await shot(path.join(outDir, 'e2e-main.png'));

    // 6. Panel interaction that does not open native dialogs.
    const clicked = await evaluate(`(() => {
      const target = [...document.querySelectorAll('button')].find(b => /Models Hub|Models/i.test(b.textContent));
      if (target) { target.click(); return target.textContent.trim(); }
      return null;
    })()`);
    await sleep(800);
    const rootAlive = await evaluate(`Boolean(document.querySelector('#root') && document.querySelector('#root').children.length)`);
    check('Clicking a studio panel button does not crash the UI', rootAlive, clicked ? `clicked: ${clicked}` : 'no Models button visible');
    await shot(path.join(outDir, 'e2e-models.png'));

    // 7. Renderer health.
    const benign = (line) => /DevTools|Autofill|Electron Security Warning|GPU|gpu_|Failed to load resource.*favicon/i.test(line);
    const realConsoleErrors = consoleErrors.filter((l) => !benign(l));
    const realExceptions = pageExceptions.filter((l) => !benign(l));
    check('No uncaught renderer exceptions', realExceptions.length === 0, realExceptions.slice(0, 3).join(' | '));
    check('No unexpected console errors', realConsoleErrors.length === 0, realConsoleErrors.slice(0, 3).join(' | '));

    // 8. Main process sanity (stdout/stderr from Electron).
    // The negative IPC tests above intentionally trigger two logged handler errors.
    const expectedTestNoise = /Error occurred in handler for '(open-external|git-checkout)'/;
    const mainErrors = mainErr.split(/\r?\n/).filter((l) => /Error|Exception|Uncaught|Blocked IPC/i.test(l) && !/DevTools|GPU|gpu_|Autofill|Request Autofill/i.test(l) && !expectedTestNoise.test(l));
    check('Main process reported no errors', mainErrors.length === 0, mainErrors.slice(0, 3).join(' | '));
    check('Run Studio server started in main process', /Run server listening on \d+/.test(mainOut), (mainOut.match(/Run server listening on \d+/) || [''])[0]);
  } finally {
    try { if (ws) ws.close(); } catch { /* ignore */ }
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already exited */ }
    await sleep(500);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    try { fs.rmSync(projectDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('E2E FATAL:', e.stack || e.message);
  process.exit(2);
});
