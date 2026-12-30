'use strict';

const os = require('os');
const { registerListener } = require('../lib/security.cjs');

/** Integrated terminal via node-pty. */
function registerTerminal(ipcMain) {
  let ptyProcess = null;

  registerListener(ipcMain, 'start-terminal', (event, folderPath) => {
    if (ptyProcess) return;
    try {
      const pty = require('node-pty');
      const shell = os.platform() === 'win32' ? 'powershell.exe' : 'bash';
      const cwd = typeof folderPath === 'string' && folderPath
        ? folderPath
        : (process.env.USERPROFILE || process.env.HOME || process.cwd());

      ptyProcess = pty.spawn(shell, [], {
        name: 'xterm-color',
        cols: 80,
        rows: 30,
        cwd,
        env: process.env,
      });

      ptyProcess.onData((data) => {
        if (!event.sender.isDestroyed()) event.sender.send('terminal-data', data);
      });

      ptyProcess.onExit(() => {
        ptyProcess = null;
        if (!event.sender.isDestroyed()) {
          event.sender.send('terminal-data', '\r\n\x1b[31m[Terminal Process Exited]\x1b[0m\r\n');
        }
      });
    } catch (err) {
      event.sender.send(
        'terminal-data',
        `\r\n\x1b[31m[PTY Error]: Failed to start terminal.\r\n${err.message}\x1b[0m\r\n`,
      );
    }
  });

  registerListener(ipcMain, 'write-terminal', (_event, data) => {
    if (ptyProcess && typeof data === 'string') ptyProcess.write(data);
  });

  registerListener(ipcMain, 'resize-terminal', (_event, cols, rows) => {
    if (!ptyProcess) return;
    const c = Number(cols);
    const r = Number(rows);
    if (!Number.isFinite(c) || !Number.isFinite(r) || c < 1 || r < 1) return;
    try {
      ptyProcess.resize(Math.floor(c), Math.floor(r));
    } catch {
      /* ignore invalid resize */
    }
  });
}

module.exports = { registerTerminal };
