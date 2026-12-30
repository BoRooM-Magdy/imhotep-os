'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, dialog, BrowserWindow } = require('electron');
const { registerHandle } = require('../lib/security.cjs');

/**
 * Plugin store. Plugin code runs inside the renderer (it is user-supplied
 * JavaScript), so every plugin must be explicitly approved by the user before
 * it is handed to the renderer. Approval is bound to the file's SHA-256 hash,
 * meaning any later modification of the plugin file triggers a new prompt.
 */

const PLUGIN_NAME_RE = /^[A-Za-z0-9 _-]{1,64}$/;

function pluginsDir() {
  return path.join(app.getPath('userData'), 'plugins');
}

function approvalsFile() {
  return path.join(app.getPath('userData'), 'plugin-approvals.json');
}

function readApprovals() {
  try {
    const parsed = JSON.parse(fs.readFileSync(approvalsFile(), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeApprovals(data) {
  try {
    fs.writeFileSync(approvalsFile(), JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to persist plugin approvals:', e);
  }
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function registerPlugins(ipcMain, { getMainWindow }) {
  registerHandle(ipcMain, 'plugin-save', async (_event, pluginName, code) => {
    if (typeof pluginName !== 'string' || !PLUGIN_NAME_RE.test(pluginName)) {
      throw new Error('Invalid plugin name.');
    }
    if (typeof code !== 'string') throw new Error('Plugin code must be a string.');
    const dir = pluginsDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${pluginName}.js`), code, 'utf-8');
    return true;
  });

  registerHandle(ipcMain, 'plugin-load-all', async () => {
    try {
      const dir = pluginsDir();
      if (!fs.existsSync(dir)) return [];
      const approvals = readApprovals();
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
      const approved = [];

      for (const file of files) {
        const name = file.replace(/\.js$/, '');
        const code = fs.readFileSync(path.join(dir, file), 'utf-8');
        const hash = sha256(code);
        const record = approvals[name];

        if (record && record.hash === hash) {
          if (record.allow) approved.push({ name, code });
          continue;
        }

        const win = getMainWindow() || BrowserWindow.getFocusedWindow();
        const { response } = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: ['Block', 'Allow plugin'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: 'Plugin approval',
          message: `Allow the plugin "${name}" to run in Imhotep OS?`,
          detail: 'Plugins are local code with access to editor actions and app APIs. Only allow plugins you trust.',
        });
        const allow = response === 1;
        approvals[name] = { hash, allow };
        writeApprovals(approvals);
        if (allow) approved.push({ name, code });
      }
      return approved;
    } catch (error) {
      console.error('Failed to load plugins:', error);
      return [];
    }
  });

  registerHandle(ipcMain, 'plugin-delete', async (_event, pluginName) => {
    if (typeof pluginName !== 'string' || !PLUGIN_NAME_RE.test(pluginName)) {
      throw new Error('Invalid plugin name.');
    }
    const filePath = path.join(pluginsDir(), `${pluginName}.js`);
    if (fs.existsSync(filePath)) {
      await fs.promises.unlink(filePath);
    }
    const approvals = readApprovals();
    if (Object.prototype.hasOwnProperty.call(approvals, pluginName)) {
      delete approvals[pluginName];
      writeApprovals(approvals);
    }
    return true;
  });
}

module.exports = { registerPlugins };
