'use strict';

const fs = require('fs');
const { exec } = require('child_process');
const { desktopCapturer, dialog, BrowserWindow } = require('electron');
const { registerHandle } = require('../lib/security.cjs');

/**
 * Computer-use (OS Agent) handlers.
 *
 * SECURITY: user/AI-controlled strings are NEVER interpolated into the
 * PowerShell script. The script is static and receives its inputs through
 * base64-encoded environment variables, so no quoting trick can inject code.
 */

const ALLOWED_ACTIONS = new Set(['mouse_move', 'left_click', 'right_click', 'type_text', 'press_key']);

const MAX_COORD = 100000;
const MAX_TEXT_LENGTH = 10000;
const SHELL_TIMEOUT_MS = 120000;
const SHELL_MAX_BUFFER = 4 * 1024 * 1024;

const POWERSHELL_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$action = $env:IMHOTEP_OS_ACTION
$json = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:IMHOTEP_OS_PARAMS_B64))
$p = $json | ConvertFrom-Json

if ($action -eq 'mouse_move') {
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point([int]$p.x, [int]$p.y)
} elseif ($action -eq 'left_click' -or $action -eq 'right_click') {
  $code = @"
using System;
using System.Runtime.InteropServices;
public class OS {
    [DllImport("user32.dll")]
    public static extern void mouse_event(int dwFlags, int dx, int dy, int cButtons, int dwExtraInfo);
    public static void LeftClick() { mouse_event(0x02, 0, 0, 0, 0); mouse_event(0x04, 0, 0, 0, 0); }
    public static void RightClick() { mouse_event(0x08, 0, 0, 0, 0); mouse_event(0x10, 0, 0, 0, 0); }
}
"@
  Add-Type -TypeDefinition $code
  if ($action -eq 'left_click') { [OS]::LeftClick() } else { [OS]::RightClick() }
} elseif ($action -eq 'type_text') {
  $prev = $null
  try { $prev = Get-Clipboard -Raw -ErrorAction SilentlyContinue } catch { $prev = $null }
  Set-Clipboard -Value ([string]$p.text)
  Start-Sleep -Milliseconds 80
  [System.Windows.Forms.SendKeys]::SendWait('^v')
  Start-Sleep -Milliseconds 150
  if ($null -ne $prev) { try { Set-Clipboard -Value $prev } catch { } }
} elseif ($action -eq 'press_key') {
  [System.Windows.Forms.SendKeys]::SendWait([string]$p.key)
}
`;

const KEY_ALIASES = {
  enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}',
  space: ' ', backspace: '{BACKSPACE}', delete: '{DELETE}', del: '{DELETE}',
  insert: '{INSERT}', up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}',
  home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
  f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}', f6: '{F6}',
  f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}',
};

function translateBaseKey(k) {
  if (KEY_ALIASES[k]) return KEY_ALIASES[k];
  if (/^[a-z0-9]$/.test(k)) return k;
  return null;
}

/** Translate "ctrl+shift+s" / "enter" / "a" into SendKeys notation, or null if invalid. */
function translateKey(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (!key || key.length > 40) return null;

  const parts = key.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const base = parts.pop();
  const baseToken = translateBaseKey(base);
  if (!baseToken) return null;

  let mods = '';
  for (const mod of parts) {
    if (mod === 'ctrl' || mod === 'control') mods += '^';
    else if (mod === 'alt') mods += '%';
    else if (mod === 'shift') mods += '+';
    else return null;
  }
  return mods + baseToken;
}

/** Validate and normalize renderer-provided os-action parameters. */
function sanitizeOsAction(action, params) {
  if (typeof action !== 'string' || !ALLOWED_ACTIONS.has(action)) return null;
  const p = params && typeof params === 'object' ? params : {};

  if (action === 'mouse_move') {
    const x = Number(p.x);
    const y = Number(p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < 0 || y < 0 || x > MAX_COORD || y > MAX_COORD) return null;
    return { action, params: { x: Math.round(x), y: Math.round(y) } };
  }
  if (action === 'type_text') {
    if (typeof p.text !== 'string' || p.text.length === 0 || p.text.length > MAX_TEXT_LENGTH) return null;
    return { action, params: { text: p.text } };
  }
  if (action === 'press_key') {
    const key = translateKey(p.key);
    if (!key) return null;
    return { action, params: { key } };
  }
  return { action, params: {} };
}

function registerOsAgent(ipcMain, { getMainWindow }) {
  // 1. Vision: Take Screenshot
  registerHandle(ipcMain, 'take-screenshot', async () => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1920, height: 1080 },
      });
      if (sources.length > 0) return sources[0].thumbnail.toDataURL();
      return null;
    } catch (e) {
      console.error('Screenshot error:', e);
      return null;
    }
  });

  // 2. Mouse & Keyboard via a static PowerShell script + env-var transport
  registerHandle(ipcMain, 'os-action', async (_event, action, params) => {
    if (process.platform !== 'win32') return false;
    const clean = sanitizeOsAction(action, params);
    if (!clean) return false;

    const encodedParams = Buffer.from(JSON.stringify(clean.params), 'utf8').toString('base64');

    return new Promise((resolve) => {
      exec(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', POWERSHELL_SCRIPT],
        {
          env: {
            ...process.env,
            IMHOTEP_OS_ACTION: clean.action,
            IMHOTEP_OS_PARAMS_B64: encodedParams,
          },
          windowsHide: true,
          timeout: 15000,
        },
        (err) => resolve(!err),
      );
    });
  });

  // 3. Shell command for the OS Agent — always requires explicit user approval.
  registerHandle(ipcMain, 'run-shell', async (event, command, cwd) => {
    if (typeof command !== 'string' || !command.trim()) {
      return { stdout: '', stderr: '', error: 'Empty command.' };
    }
    if (command.length > 4000) {
      return { stdout: '', stderr: '', error: 'Command is too long.' };
    }

    const win = BrowserWindow.fromWebContents(event.sender) || getMainWindow();
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Cancel', 'Run command'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Confirm shell command',
      message: 'Imhotep OS Agent wants to run a shell command on this computer.',
      detail: command.length > 1000 ? `${command.slice(0, 1000)}…` : command,
    });
    if (response !== 1) {
      return { stdout: '', stderr: '', error: 'Command cancelled by user.' };
    }

    let workdir = process.cwd();
    if (typeof cwd === 'string' && cwd) {
      try {
        if (fs.statSync(cwd).isDirectory()) workdir = cwd;
      } catch {
        /* fall back to process.cwd() */
      }
    }

    return new Promise((resolve) => {
      exec(command, { cwd: workdir, timeout: SHELL_TIMEOUT_MS, maxBuffer: SHELL_MAX_BUFFER, windowsHide: true }, (error, stdout, stderr) => {
        resolve({ stdout: stdout || '', stderr: stderr || '', error: error ? error.message : null });
      });
    });
  });
}

module.exports = { registerOsAgent, sanitizeOsAction, translateKey, ALLOWED_ACTIONS };
