'use strict';

const path = require('path');
const { BrowserWindow } = require('electron');
const { registerHandle, isLoopbackHttpUrl, isSafeExternalUrl } = require('../lib/security.cjs');

function registerWindowControls(ipcMain, { getMainWindow, createWindow, shell }) {
  registerHandle(ipcMain, 'new-window', () => {
    createWindow();
  });

  registerHandle(ipcMain, 'toggle-devtools', (event) => {
    event.sender.toggleDevTools();
  });

  registerHandle(ipcMain, 'minimize-window', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || getMainWindow();
    if (win) win.minimize();
  });

  registerHandle(ipcMain, 'maximize-window', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || getMainWindow();
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  registerHandle(ipcMain, 'close-window', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || getMainWindow();
    if (win) win.close();
  });

  // Detached Run Studio preview: hardened window, loopback URLs only.
  registerHandle(ipcMain, 'open-preview-window', (_event, url) => {
    if (!isLoopbackHttpUrl(url)) {
      throw new Error('Preview window only accepts http(s) URLs on localhost / 127.0.0.1.');
    }
    const previewWin = new BrowserWindow({
      width: 1024,
      height: 768,
      title: 'Imhotep OS - Detached Run Studio',
      icon: path.join(__dirname, '../../build/icon.png'),
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
      },
    });
    previewWin.setMenuBarVisibility(false);
    previewWin.webContents.setWindowOpenHandler(({ url: target }) => {
      if (isSafeExternalUrl(target)) shell.openExternal(target);
      return { action: 'deny' };
    });
    previewWin.webContents.on('will-navigate', (event, target) => {
      if (!isLoopbackHttpUrl(target)) {
        event.preventDefault();
        if (isSafeExternalUrl(target)) shell.openExternal(target);
      }
    });
    previewWin.loadURL(String(url));
    return true;
  });
}

module.exports = { registerWindowControls };
