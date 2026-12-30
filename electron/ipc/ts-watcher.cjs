'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { registerListener } = require('../lib/security.cjs');

/** Background `tsc --noEmit --watch` used by the Problems panel. */
function registerTsWatcher(ipcMain) {
  let tsWatcherProcess = null;

  const stop = () => {
    if (tsWatcherProcess) {
      try { tsWatcherProcess.kill(); } catch { /* already dead */ }
      tsWatcherProcess = null;
    }
  };

  registerListener(ipcMain, 'start-ts-watcher', (event, folderPath) => {
    stop();
    if (typeof folderPath !== 'string' || !folderPath) return;

    const tsconfigPath = path.join(folderPath, 'tsconfig.json');
    if (!fs.existsSync(tsconfigPath)) {
      event.sender.send('ts-problems', []);
      return;
    }

    const npx = os.platform() === 'win32' ? 'npx.cmd' : 'npx';
    tsWatcherProcess = spawn(npx, ['tsc', '--noEmit', '--watch'], { cwd: folderPath });

    let problems = [];

    tsWatcherProcess.stdout.on('data', (data) => {
      const lines = data.toString().split('\n');

      lines.forEach((line) => {
        if (line.includes('Starting compilation') || line.includes('File change detected')) {
          problems = [];
        }

        // Parse TS errors: src/app/App.tsx(10,5): error TS1005: message
        const match = line.match(/(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)/);
        if (match) {
          problems.push({
            file: path.basename(match[1]),
            fullPath: path.resolve(folderPath, match[1]),
            startLine: parseInt(match[2], 10),
            startColumn: parseInt(match[3], 10),
            severity: match[4] === 'error' ? 'error' : 'warning',
            source: match[5],
            message: match[6],
          });
        }

        if (line.includes('Found') && line.includes('errors. Watching for file changes')) {
          if (!event.sender.isDestroyed()) event.sender.send('ts-problems', problems);
        }
      });
    });

    tsWatcherProcess.on('exit', () => {
      tsWatcherProcess = null;
    });
  });

  registerListener(ipcMain, 'stop-ts-watcher', stop);
}

module.exports = { registerTsWatcher };
