'use strict';

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');
const { registerHandle } = require('../lib/security.cjs');

/**
 * API-key vault backed by the OS credential protector (Electron safeStorage:
 * DPAPI on Windows, Keychain on macOS, libsecret on Linux).
 * Keys are never written to localStorage or to disk in plain text.
 */

const ALLOWED_KEYS = new Set(['openRouterKey', 'googleKey']);

function vaultFile() {
  return path.join(app.getPath('userData'), 'secrets.json');
}

function readVault() {
  try {
    const raw = fs.readFileSync(vaultFile(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeVault(vault) {
  const file = vaultFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(vault, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function registerSecrets(ipcMain) {
  registerHandle(ipcMain, 'secrets-get-all', async () => {
    if (!safeStorage.isEncryptionAvailable()) return {};
    const vault = readVault();
    const out = {};
    for (const key of ALLOWED_KEYS) {
      if (typeof vault[key] !== 'string' || !vault[key]) continue;
      try {
        out[key] = safeStorage.decryptString(Buffer.from(vault[key], 'base64'));
      } catch {
        /* corrupt entry — ignore */
      }
    }
    return out;
  });

  registerHandle(ipcMain, 'secrets-set', async (_event, key, value) => {
    if (typeof key !== 'string' || !ALLOWED_KEYS.has(key)) {
      throw new Error('Unknown secret key.');
    }
    if (typeof value !== 'string') {
      throw new Error('Secret value must be a string.');
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('OS encryption is not available on this machine.');
    }
    const vault = readVault();
    if (value.length === 0) {
      delete vault[key];
    } else {
      vault[key] = safeStorage.encryptString(value).toString('base64');
    }
    writeVault(vault);
    return true;
  });
}

module.exports = { registerSecrets, ALLOWED_KEYS };
