'use strict';

/**
 * Central security helpers for the Electron main process.
 *
 * Threat model: the renderer is treated as untrusted (it renders remote/AI
 * content and third-party plugin code). Every IPC entry point must prove it
 * comes from the main frame of a window Imhotep OS itself created.
 */

const path = require('path');

const trustedWebContents = new Set();

/** Mark a BrowserWindow's webContents as a trusted IPC peer. */
function trustWebContents(wc) {
  if (!wc) return;
  trustedWebContents.add(wc.id);
  wc.once('destroyed', () => trustedWebContents.delete(wc.id));
}

/** True only for the main frame of a trusted Imhotep window. */
function isTrustedEvent(event) {
  if (!event || !event.sender) return false;
  if (!trustedWebContents.has(event.sender.id)) return false;

  const frame = event.senderFrame;
  const mainFrame = event.sender.mainFrame;
  if (!frame || !mainFrame) return false;

  // Reject IPC coming from sub-frames, iframes or embedded webviews.
  return frame.routingId === mainFrame.routingId && frame.processId === mainFrame.processId;
}

/** Wrap ipcMain.handle with a trusted-sender check. */
function registerHandle(ipcMain, channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedEvent(event)) {
      throw new Error(`Blocked IPC call on "${channel}" from an untrusted sender.`);
    }
    return handler(event, ...args);
  });
}

/** Wrap ipcMain.on with a trusted-sender check. */
function registerListener(ipcMain, channel, handler) {
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrustedEvent(event)) return;
    try {
      handler(event, ...args);
    } catch (err) {
      console.error(`[ipc:${channel}]`, err);
    }
  });
}

/** Basic path validation for renderer-supplied paths. */
function validateSafePath(p) {
  if (typeof p !== 'string' || p.length === 0 || p.includes('\0')) {
    throw new Error('Invalid path format.');
  }
  return p;
}

/**
 * Resolve `requestPath` inside `root`. Returns null when the resolved path
 * escapes the root (used by the local preview HTTP servers).
 */
function resolveWithin(root, requestPath) {
  const rootResolved = path.resolve(root);
  const rel = String(requestPath || '').replace(/^[/\\]+/, '');
  const target = path.resolve(rootResolved, rel);
  const relative = path.relative(rootResolved, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return target;
}

function isSafeExternalUrl(raw) {
  try {
    const u = new URL(String(raw));
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isLoopbackHttpUrl(raw) {
  try {
    const u = new URL(String(raw));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Serialize a value for safe embedding inside an inline <script>. */
function serializeForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

module.exports = {
  trustWebContents,
  isTrustedEvent,
  registerHandle,
  registerListener,
  validateSafePath,
  resolveWithin,
  isSafeExternalUrl,
  isLoopbackHttpUrl,
  escapeHtml,
  serializeForScript,
};
