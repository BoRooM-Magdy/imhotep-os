'use strict';

/**
 * Imhotep OS — Electron main entry point.
 *
 * This file only wires the app lifecycle and window creation together.
 * All IPC handlers live in ./ipc/*.cjs, Run Studio + its local preview
 * servers live in ./run-studio.cjs, and every handler is wrapped with the
 * trusted-sender check from ./lib/security.cjs.
 */

const path = require('path');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');

const { trustWebContents, isSafeExternalUrl } = require('./lib/security.cjs');

const { registerFilesystem } = require('./ipc/fs.cjs');
const { registerGit } = require('./ipc/git.cjs');
const { registerTerminal } = require('./ipc/terminal.cjs');
const { registerTsWatcher } = require('./ipc/ts-watcher.cjs');
const { registerOsAgent } = require('./ipc/os-agent.cjs');
const { registerPlugins } = require('./ipc/plugins.cjs');
const { registerSecrets } = require('./ipc/secrets.cjs');
const { registerChat } = require('./ipc/chat.cjs');
const { registerAuth } = require('./ipc/auth.cjs');
const { registerSystem } = require('./ipc/system.cjs');
const { registerWindowControls } = require('./ipc/window.cjs');
const { registerRunStudio } = require('./run-studio.cjs');

const DEV_SERVER_URL = 'http://localhost:5173';
const isDev = process.env.NODE_ENV === 'development';

// Optional isolation hook (used by automated E2E runs): keep all user data
// (settings, secrets vault, localStorage) in a directory of the caller's choice.
if (process.env.IMHOTEP_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.IMHOTEP_USER_DATA_DIR));
}

let mainWindow = null;

function getMainWindow() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function createWindow() {
  const splashWindow = new BrowserWindow({
    width: 600,
    height: 400,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    icon: path.join(__dirname, '../build/icon.png'),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  splashWindow.loadFile(path.join(__dirname, '../splash/index.html'));

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    frame: false, // frameless window with a custom titlebar
    icon: path.join(__dirname, '../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
    autoHideMenuBar: true,
    backgroundColor: '#0d0e12',
  });

  mainWindow = win;
  trustWebContents(win.webContents);

  // Navigation hardening: the renderer may never navigate away from the app
  // bundle. Any external http(s) link is handed to the system browser instead.
  win.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(DEV_SERVER_URL) : url.startsWith('file://');
    if (allowed) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) shell.openExternal(url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev) {
    win.loadURL(DEV_SERVER_URL);
    win.webContents.openDevTools();
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
    win.webContents.on('console-message', (_e, _level, msg, line) => console.log('RENDERER:', msg, 'Line:', line));
  }

  setTimeout(() => {
    if (!splashWindow.isDestroyed()) splashWindow.close();
    if (!win.isDestroyed()) win.show();
  }, 4000);

  return win;
}

// ─── Register IPC modules (all handlers are sender-validated) ───────────────────
const deps = { getMainWindow, createWindow, dialog, shell };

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

// ─── Webview hardening ───────────────────────────────────────────────────────────
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (_e, webPreferences) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
  });
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
