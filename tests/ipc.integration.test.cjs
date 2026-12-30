'use strict';

/**
 * Integration tests for the Electron main-process modules.
 *
 * Electron itself is replaced with a small in-memory fake (via Module._load),
 * so every IPC handler can be exercised against real files, a real git
 * repository and the real Run Studio HTTP server without opening a window.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Module = require('module');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'imhotep-it-'));
const userData = path.join(tmpRoot, 'userData');
fs.mkdirSync(userData, { recursive: true });

const calls = {
  openExternal: [],
  messageBoxes: [],
  dialogs: [],
  windows: [],
};
const dialogQueue = [];
let encryptionAvailable = true;

const fakeElectron = {
  app: {
    getPath: (name) => (name === 'userData' ? userData : tmpRoot),
    getGPUInfo: async () => null,
  },
  safeStorage: {
    isEncryptionAvailable: () => encryptionAvailable,
    encryptString: (value) => Buffer.from('ENC:' + Buffer.from(value, 'utf8').toString('base64'), 'utf8'),
    decryptString: (buffer) => {
      const raw = buffer.toString('utf8');
      if (!raw.startsWith('ENC:')) throw new Error('not encrypted');
      return Buffer.from(raw.slice(4), 'base64').toString('utf8');
    },
  },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async (...args) => {
      const options = args.length > 1 ? args[1] : args[0];
      calls.messageBoxes.push(options);
      return { response: dialogQueue.length ? dialogQueue.shift() : 0 };
    },
  },
  shell: {
    openExternal: async (url) => {
      calls.openExternal.push(url);
    },
    showItemInFolder: (p) => {
      calls.openExternal.push('reveal:' + p);
    },
  },
  BrowserWindow: class FakeBrowserWindow {
    constructor(options) {
      this.options = options;
      this.loadedUrl = null;
      this.windowOpenHandler = null;
      this.navigationHandlers = {};
      this.webContents = {
        id: 1000 + calls.windows.length,
        setWindowOpenHandler: (fn) => {
          this.windowOpenHandler = fn;
        },
        on: (name, fn) => {
          this.navigationHandlers[name] = fn;
        },
        openDevTools() {},
        send() {},
      };
      calls.windows.push(this);
    }
    static fromWebContents(wc) {
      return (wc && wc.__win) || null;
    }
    static getFocusedWindow() {
      return null;
    }
    static getAllWindows() {
      return calls.windows;
    }
    setMenuBarVisibility() {}
    loadURL(url) {
      this.loadedUrl = url;
      return Promise.resolve();
    }
    isDestroyed() {
      return false;
    }
    minimize() {}
    maximize() {}
    unmaximize() {}
    close() {}
    isMaximized() {
      return false;
    }
  },
  desktopCapturer: { getSources: async () => [] },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request) {
  if (request === 'electron') return fakeElectron;
  return originalLoad.apply(this, arguments);
};

const security = require('../electron/lib/security.cjs');
const { registerFilesystem } = require('../electron/ipc/fs.cjs');
const { registerGit } = require('../electron/ipc/git.cjs');
const { registerTerminal } = require('../electron/ipc/terminal.cjs');
const { registerTsWatcher } = require('../electron/ipc/ts-watcher.cjs');
const { registerOsAgent } = require('../electron/ipc/os-agent.cjs');
const { registerPlugins } = require('../electron/ipc/plugins.cjs');
const { registerSecrets } = require('../electron/ipc/secrets.cjs');
const { registerChat } = require('../electron/ipc/chat.cjs');
const { registerAuth } = require('../electron/ipc/auth.cjs');
const { registerSystem } = require('../electron/ipc/system.cjs');
const { registerWindowControls } = require('../electron/ipc/window.cjs');
const { registerRunStudio, detectProjectType, shutdownRunStudio } = require('../electron/run-studio.cjs');

const handlers = new Map();
const ipcMain = {
  handle: (channel, fn) => handlers.set(channel, fn),
  on: (channel, fn) => handlers.set(channel, fn),
};

const sent = [];
const fakeWin = {
  webContents: { send: (channel, payload) => sent.push({ channel, payload }) },
  isDestroyed: () => false,
  minimize() {},
  maximize() {},
  unmaximize() {},
  close() {},
  isMaximized: () => false,
};

const trustedEvent = {
  sender: {
    id: 7,
    mainFrame: { routingId: 0, processId: 11 },
    send: (channel, payload) => sent.push({ channel, payload }),
    isDestroyed: () => false,
    toggleDevTools() {},
  },
  senderFrame: { routingId: 0, processId: 11 },
};
security.trustWebContents({ id: 7, once() {} });

const deps = { getMainWindow: () => fakeWin, createWindow: () => {}, dialog: fakeElectron.dialog, shell: fakeElectron.shell };
registerFilesystem(ipcMain, deps);
registerGit(ipcMain, deps);
registerTerminal(ipcMain);
registerTsWatcher(ipcMain);
registerOsAgent(ipcMain, deps);
registerPlugins(ipcMain, deps);
registerSecrets(ipcMain);
registerChat(ipcMain);
registerAuth(ipcMain);
registerSystem(ipcMain);
registerWindowControls(ipcMain, deps);
registerRunStudio(ipcMain, deps);

const invoke = (channel, ...args) => handlers.get(channel)(trustedEvent, ...args);

function httpRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = null, stopAtHeaders = false }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      if (stopAtHeaders) {
        resolve({ status: res.statusCode, headers: res.headers, body: '' });
        res.destroy();
        req.destroy();
        return;
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('IPC security: all channels registered and untrusted senders are blocked', async () => {
  for (const channel of [
    'read-file', 'write-file', 'git-status', 'serve-folder', 'secrets-get-all', 'plugin-load-all',
    'google-login', 'os-action', 'run-shell', 'open-external', 'open-preview-window', 'start-terminal',
    'start-ts-watcher', 'save-chat-history', 'get-system-specs', 'take-screenshot', 'save-file-dialog',
  ]) {
    assert.ok(handlers.has(channel), `missing channel: ${channel}`);
  }

  const untrusted = {
    sender: { id: 999, mainFrame: { routingId: 0, processId: 1 } },
    senderFrame: { routingId: 0, processId: 1 },
  };
  await assert.rejects(() => handlers.get('read-file')(untrusted, 'x'), /Blocked IPC call/);
  await assert.rejects(() => handlers.get('secrets-get-all')(untrusted), /Blocked IPC call/);

  // Same trusted webContents but a sub-frame (iframe / webview) is rejected.
  const subFrame = {
    sender: trustedEvent.sender,
    senderFrame: { routingId: 5, processId: 11 },
  };
  await assert.rejects(() => handlers.get('open-external')(subFrame, 'https://example.com'), /Blocked IPC call/);
});

test('Filesystem IPC: create, read, write, rename, search, replace, delete', async () => {
  const ws = path.join(tmpRoot, 'workspace');
  await invoke('create-dir', ws);
  assert.equal(fs.existsSync(ws), true);

  const fileA = path.join(ws, 'alpha.js');
  const fileB = path.join(ws, 'beta.js');
  assert.equal(await invoke('create-file', fileA), true);
  assert.equal(await invoke('write-file', fileA, 'const needle = 1;\n// Needle here\n'), true);
  assert.match(await invoke('read-file', fileA), /const needle/);

  await invoke('write-file', fileB, 'second Needle file\n');
  const tree = await invoke('read-dir', ws);
  assert.deepEqual(tree.map((n) => n.name), ['alpha.js', 'beta.js']);
  assert.equal(tree[0].lang, 'js');

  const found = await invoke('search-files', ws, 'needle');
  assert.equal(found.length, 3);
  assert.ok(found.every((r) => path.basename(r.filePath).startsWith('alpha') || path.basename(r.filePath).startsWith('beta')));

  const replaced = await invoke('replace-in-files', [
    { path: fileA, search: 'needle', replace: 'replaced' },
    { path: fileB, search: 'Needle', replace: '$&$&' }, // replacement text stays literal ($ is not a capture group)
  ]);
  assert.equal(replaced, 2);
  const contentA = await invoke('read-file', fileA);
  // Replacement is case-sensitive: only the lowercase "needle" was replaced.
  assert.match(contentA, /const replaced = 1;/);
  assert.match(contentA, /\/\/ Needle here/);
  assert.equal((contentA.match(/replaced/g) || []).length, 1);
  assert.match(await invoke('read-file', fileB), /\$&\$&/);

  const renamed = path.join(ws, 'gamma.js');
  assert.deepEqual(await invoke('rename-path', fileA, renamed), { success: true });
  assert.equal(fs.existsSync(fileA), false);
  assert.equal(fs.existsSync(renamed), true);

  assert.equal(await invoke('delete-path', renamed), true);
  assert.equal(fs.existsSync(renamed), false);

  // Invalid inputs are rejected instead of touching disk.
  await assert.rejects(() => invoke('write-file', fileB, 123), /File content must be a string/);
  // rename-path and read-file report validation errors as values (legacy contract).
  const badRename = await invoke('rename-path', '', fileB);
  assert.equal(badRename.success, false);
  assert.match(badRename.error, /Invalid path format/);
  assert.match(await invoke('read-file', ''), /^Error reading file: Invalid path format/);
  assert.match(await invoke('read-file', 'bad\0path'), /^Error reading file: Invalid path format/);
});

test('Git IPC: init, commit, log, branches, diff, blame via argv arrays', async () => {
  const repo = path.join(tmpRoot, 'repo');
  fs.mkdirSync(repo);
  process.env.GIT_AUTHOR_NAME = 'Imhotep Test';
  process.env.GIT_AUTHOR_EMAIL = 'test@imhotep.local';
  process.env.GIT_COMMITTER_NAME = 'Imhotep Test';
  process.env.GIT_COMMITTER_EMAIL = 'test@imhotep.local';

  assert.equal(await invoke('git-init', repo), true);

  fs.writeFileSync(path.join(repo, 'readme.txt'), 'line one\nline two\n', 'utf8');
  assert.equal(await invoke('git-commit', repo, 'initial commit'), true);

  const status0 = await invoke('git-status', repo);
  assert.equal(status0.isRepo, true);
  assert.deepEqual(status0.files, []);
  assert.ok(status0.branch.length > 0);

  const log = await invoke('git-log', repo, 5);
  assert.equal(log.length, 1);
  assert.equal(log[0].subject, 'initial commit');
  assert.equal(log[0].author, 'Imhotep Test');
  assert.equal(log[0].hash.length, 7);

  const branches0 = await invoke('git-branches', repo);
  assert.ok(branches0.current.length > 0);
  const mainBranch = branches0.current;

  assert.deepEqual(await invoke('git-create-branch', repo, 'feature/test-1'), { success: true });
  assert.deepEqual(await invoke('git-checkout', repo, mainBranch), { success: true });

  // Branch name validation (shell injection / option injection).
  for (const bad of ['main; calc.exe', '-D', 'a b', '$(whoami)', '']) {
    await assert.rejects(() => invoke('git-checkout', repo, bad), /Invalid branch name/);
    await assert.rejects(() => invoke('git-create-branch', repo, bad), /Invalid branch name/);
  }

  fs.writeFileSync(path.join(repo, 'readme.txt'), 'line one changed\nline two\n', 'utf8');
  const dirty = await invoke('git-status', repo);
  assert.deepEqual(dirty.files.map((f) => f.file), ['readme.txt']);
  const diff = await invoke('git-diff', repo, path.join(repo, 'readme.txt'));
  assert.match(diff.diff, /-line one/);
  assert.match(diff.diff, /\+line one changed/);

  const blame = await invoke('git-blame', repo, path.join(repo, 'readme.txt'));
  assert.equal(blame.length, 2);
  assert.equal(blame[0].content, 'line one changed');
  assert.equal(blame[1].content, 'line two');
  assert.equal(blame[1].author, 'Imhotep Test');

  // A file outside the repository must not be blamed.
  const outside = path.join(tmpRoot, 'outside.txt');
  fs.writeFileSync(outside, 'secret\n', 'utf8');
  assert.deepEqual(await invoke('git-blame', repo, outside), []);

  // Non-repo folder reports cleanly instead of throwing.
  const nonRepo = path.join(tmpRoot, 'not-a-repo');
  fs.mkdirSync(nonRepo);
  assert.deepEqual(await invoke('git-status', nonRepo), { isRepo: false, files: [], branch: '' });
});

test('Secrets IPC: safeStorage vault encrypts at rest, whitelists keys, supports clearing', async () => {
  assert.deepEqual(await invoke('secrets-get-all'), {});
  assert.equal(await invoke('secrets-set', 'openRouterKey', 'sk-or-test-123'), true);
  assert.equal(await invoke('secrets-set', 'googleKey', 'AIza-test-456'), true);

  const vaultRaw = fs.readFileSync(path.join(userData, 'secrets.json'), 'utf8');
  assert.equal(vaultRaw.includes('sk-or-test-123'), false, 'plaintext key leaked to disk');
  assert.equal(vaultRaw.includes('AIza-test-456'), false, 'plaintext key leaked to disk');

  assert.deepEqual(await invoke('secrets-get-all'), {
    openRouterKey: 'sk-or-test-123',
    googleKey: 'AIza-test-456',
  });

  await assert.rejects(() => invoke('secrets-set', 'evilKey', 'x'), /Unknown secret key/);
  await assert.rejects(() => invoke('secrets-set', 'openRouterKey', 42), /must be a string/);

  assert.equal(await invoke('secrets-set', 'googleKey', ''), true);
  assert.deepEqual(await invoke('secrets-get-all'), { openRouterKey: 'sk-or-test-123' });

  encryptionAvailable = false;
  await assert.rejects(() => invoke('secrets-set', 'googleKey', 'nope'), /encryption is not available/);
  assert.deepEqual(await invoke('secrets-get-all'), {});
  encryptionAvailable = true;
});

test('Plugins IPC: name validation, hash-bound approval prompt, re-approval on change, delete', async () => {
  await assert.rejects(() => invoke('plugin-save', '../evil', 'x'), /Invalid plugin name/);
  await assert.rejects(() => invoke('plugin-save', 'bad/name', 'x'), /Invalid plugin name/);
  await assert.rejects(() => invoke('plugin-save', 'ok', 123), /must be a string/);

  assert.equal(await invoke('plugin-save', 'hello-plugin', 'window.__p = 1;'), true);

  calls.messageBoxes.length = 0;
  dialogQueue.push(1); // Allow
  const first = await invoke('plugin-load-all');
  assert.equal(first.length, 1);
  assert.equal(first[0].name, 'hello-plugin');
  assert.equal(first[0].code, 'window.__p = 1;');
  assert.equal(calls.messageBoxes.length, 1);
  assert.match(calls.messageBoxes[0].message, /hello-plugin/);

  // Already approved with the same hash: no new prompt.
  const second = await invoke('plugin-load-all');
  assert.equal(second.length, 1);
  assert.equal(calls.messageBoxes.length, 1);

  // File changed -> hash differs -> prompt again; this time the user blocks it.
  await invoke('plugin-save', 'hello-plugin', 'window.__p = 2;');
  dialogQueue.push(0); // Block
  const third = await invoke('plugin-load-all');
  assert.deepEqual(third, []);
  assert.equal(calls.messageBoxes.length, 2);

  assert.equal(await invoke('plugin-delete', 'hello-plugin'), true);
  assert.deepEqual(await invoke('plugin-load-all'), []);
  await assert.rejects(() => invoke('plugin-delete', '../x'), /Invalid plugin name/);
});

test('Chat history IPC: per-project save and load', async () => {
  const project = path.join(tmpRoot, 'chat-project');
  fs.mkdirSync(project);
  assert.equal(await invoke('load-chat-history', project), null);

  const messages = [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'hi' }];
  assert.deepEqual(await invoke('save-chat-history', project, messages), { success: true });
  assert.equal(fs.existsSync(path.join(project, '.imhotep', 'chat.json')), true);
  assert.deepEqual(await invoke('load-chat-history', project), messages);
});

test('OS Agent IPC: run-shell requires confirmation and validates commands', async () => {
  calls.messageBoxes.length = 0;
  dialogQueue.push(0); // Cancel
  const cancelled = await invoke('run-shell', 'node -e "console.log(1)"', tmpRoot);
  assert.equal(cancelled.stdout, '');
  assert.match(cancelled.error, /cancelled/i);
  assert.equal(calls.messageBoxes.length, 1);
  assert.equal(calls.messageBoxes[0].title, 'Confirm shell command');

  dialogQueue.push(1); // Run
  const ran = await invoke('run-shell', 'node -e "console.log(\'it-ok\')"', tmpRoot);
  assert.match(ran.stdout, /it-ok/);
  assert.equal(ran.error, null);

  const empty = await invoke('run-shell', '   ', tmpRoot);
  assert.match(empty.error, /Empty command/);
  const tooLong = await invoke('run-shell', 'x'.repeat(4001), tmpRoot);
  assert.match(tooLong.error, /too long/);
  assert.equal(calls.messageBoxes.length, 2);

  dialogQueue.push(1);
  const withBadCwd = await invoke('run-shell', 'node -e "console.log(process.cwd())"', path.join(tmpRoot, 'does-not-exist'));
  assert.equal(withBadCwd.error, null);
  // A missing working directory falls back to the app directory, never crashes.
  assert.equal(withBadCwd.stdout.trim().toLowerCase(), process.cwd().toLowerCase());
});

test('Window IPC: external URLs, preview window hardening, controls', async () => {
  calls.openExternal.length = 0;
  await assert.rejects(() => invoke('open-external', 'javascript:alert(1)'), /only http\(s\) URLs/);
  await assert.rejects(() => invoke('open-external', 'file:///C:/Windows/calc.exe'), /only http\(s\) URLs/);
  await assert.rejects(() => invoke('open-external', 'not a url'), /only http\(s\) URLs/);
  assert.equal(await invoke('open-external', 'https://openrouter.ai/keys'), true);
  assert.deepEqual(calls.openExternal, ['https://openrouter.ai/keys']);

  await assert.rejects(() => invoke('open-preview-window', 'https://example.com'), /only accepts/);
  await assert.rejects(() => invoke('open-preview-window', 'file:///C:/Windows/win.ini'), /only accepts/);
  await assert.rejects(() => invoke('open-preview-window', 'http://localhost.evil.com'), /only accepts/);

  const before = calls.windows.length;
  assert.equal(await invoke('open-preview-window', 'http://127.0.0.1:4321/'), true);
  assert.equal(calls.windows.length, before + 1);
  const preview = calls.windows[before];
  assert.match(preview.loadedUrl, /^http:\/\/127\.0\.0\.1:4321\//);
  assert.equal(preview.options.webPreferences.sandbox, true);
  assert.equal(preview.options.webPreferences.nodeIntegration, false);
  assert.equal(preview.options.webPreferences.contextIsolation, true);
  assert.equal(preview.options.webPreferences.preload, undefined);

  // window.open is denied; http(s) links are delegated to the system browser.
  calls.openExternal.length = 0;
  assert.deepEqual(preview.windowOpenHandler({ url: 'https://example.com/docs' }), { action: 'deny' });
  assert.deepEqual(preview.windowOpenHandler({ url: 'javascript:alert(1)' }), { action: 'deny' });
  assert.deepEqual(calls.openExternal, ['https://example.com/docs']);

  // Navigating the preview away from loopback is blocked.
  calls.openExternal.length = 0;
  let prevented = false;
  preview.navigationHandlers['will-navigate']({ preventDefault: () => { prevented = true; } }, 'https://evil.example');
  assert.equal(prevented, true);
  prevented = false;
  preview.navigationHandlers['will-navigate']({ preventDefault: () => { prevented = true; } }, 'http://127.0.0.1:4321/next');
  assert.equal(prevented, false);
  assert.deepEqual(calls.openExternal, ['https://evil.example']);

  // Window controls never throw for trusted senders.
  assert.equal(await invoke('close-window'), undefined);
  assert.equal(await invoke('minimize-window'), undefined);
  assert.equal(await invoke('maximize-window'), undefined);
  assert.equal(await invoke('toggle-devtools'), undefined);
});

test('Auth IPC: Google login is optional and has no built-in client ID', async () => {
  const saved = process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_ID;
  try {
    await assert.rejects(() => invoke('google-login'), /not configured/);
  } finally {
    if (saved !== undefined) process.env.GOOGLE_CLIENT_ID = saved;
  }
  const source = fs.readFileSync(require.resolve('../electron/ipc/auth.cjs'), 'utf8');
  assert.equal(/apps\.googleusercontent\.com/.test(source), false);
});

test('System IPC: get-system-specs returns machine data', async () => {
  const specs = await invoke('get-system-specs');
  assert.equal(specs.platform, os.platform());
  assert.ok(specs.totalRAM > 0);
  assert.ok(Array.isArray(specs.cpus));
});

test('Run Studio: project detection, token-protected API, command allowlist, traversal blocking', async () => {
  const project = path.join(tmpRoot, "weird & 'proj'");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'demo', scripts: { dev: 'vite' } }), 'utf8');
  fs.writeFileSync(path.join(project, 'hello.txt'), 'static-ok', 'utf8');
  fs.writeFileSync(path.join(tmpRoot, 'topsecret.txt'), 'TOPSECRET', 'utf8');

  const info = detectProjectType(project);
  assert.equal(info.type, 'node');
  assert.ok(info.commands.some((c) => c.cmd === 'npm run dev'));

  const port = await invoke('serve-folder', project);
  assert.ok(Number.isInteger(port) && port > 0);

  // Without index.html, "/" serves the smart dashboard with an escaped folder
  // name and a session token embedded in the page.
  const dash = await httpRequest({ port, reqPath: '/' });
  assert.equal(dash.status, 200);
  assert.equal(dash.body.includes('weird & \'proj\''), false, 'folder name was not HTML-escaped');
  assert.match(dash.body, /weird &amp; .*proj/);
  const tokenMatch = dash.body.match(/const API_TOKEN = "([a-f0-9]{48})"/);
  assert.ok(tokenMatch, 'API token missing from dashboard');
  const token = tokenMatch[1];

  // Static file inside the root works.
  const staticRes = await httpRequest({ port, reqPath: '/hello.txt' });
  assert.equal(staticRes.status, 200);
  assert.match(staticRes.body, /static-ok/);

  // Traversal attempts never leak files outside the served folder.
  for (const reqPath of ['/../topsecret.txt', '/..%2ftopsecret.txt', '/%2e%2e%2ftopsecret.txt', '/assets/../../topsecret.txt']) {
    const res = await httpRequest({ port, reqPath });
    assert.equal(res.body.includes('TOPSECRET'), false, `traversal leaked for ${reqPath}`);
  }

  // Non-loopback Host header (DNS rebinding) is rejected.
  const badHost = await httpRequest({ port, reqPath: '/', headers: { Host: 'evil.example' } });
  assert.equal(badHost.status, 403);

  // Every /__api/* route requires the session token.
  for (const [method, reqPath] of [
    ['GET', '/__api/output'],
    ['POST', '/__api/run'],
    ['POST', '/__api/stop'],
    ['GET', '/__api/flutter_devices'],
  ]) {
    const res = await httpRequest({ port, method, reqPath, body: method === 'POST' ? JSON.stringify({ cmd: 'npm run dev' }) : null });
    assert.equal(res.status, 403, `${method} ${reqPath} must require a token`);
  }

  // A wrong token is rejected.
  const wrongToken = await httpRequest({ port, reqPath: '/__api/output?token=' + '0'.repeat(48) });
  assert.equal(wrongToken.status, 403);

  // The built-in "__OPEN_SIMULATOR__" action is allowed and notifies the window.
  const openSim = await httpRequest({
    port,
    method: 'POST',
    reqPath: `/__api/run?token=${token}`,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd: '__OPEN_SIMULATOR__' }),
  });
  assert.equal(openSim.status, 200);
  assert.ok(sent.some((m) => m.channel === 'trigger-simulator'), 'simulator trigger was not sent to the window');

  // A valid token opens the SSE stream and receives the queued output + exit.
  const sse = await httpRequest({ port, reqPath: `/__api/output?token=${token}` });
  assert.equal(sse.status, 200);
  assert.match(String(sse.headers['content-type']), /text\/event-stream/);
  assert.equal(sse.headers['access-control-allow-origin'], undefined);
  assert.match(sse.body, /Opening Simulator/);
  assert.match(sse.body, /"type":"exit"/);

  // Commands that were not detected for this project are rejected.
  const disallowed = await httpRequest({
    port,
    method: 'POST',
    reqPath: `/__api/run?token=${token}`,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd: 'calc.exe' }),
  });
  assert.equal(disallowed.status, 403);
  assert.match(disallowed.body, /not allowed/i);

  const missingCmd = await httpRequest({
    port,
    method: 'POST',
    reqPath: `/__api/run?token=${token}`,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(missingCmd.status, 400);

  const stop = await httpRequest({ port, method: 'POST', reqPath: `/__api/stop?token=${token}` });
  assert.equal(stop.status, 200);

  // Non-existent folder is rejected before any server work.
  await assert.rejects(() => invoke('serve-folder', path.join(tmpRoot, 'nope')), /does not exist/);
  await assert.rejects(() => invoke('serve-folder', ''));

  shutdownRunStudio();
});

test.after(() => {
  shutdownRunStudio();
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    /* best effort cleanup */
  }
});
