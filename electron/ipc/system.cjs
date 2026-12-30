'use strict';

const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { app } = require('electron');
const { registerHandle } = require('../lib/security.cjs');

function registerSystem(ipcMain) {
  registerHandle(ipcMain, 'start-local-servers', async () => {
    try {
      if (process.platform === 'win32') {
        // Try to start Ollama in the background if it is installed
        const ollama = spawn('ollama', ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
        ollama.on('error', () => { /* Ollama not installed */ });
        ollama.unref();

        // Try to start LM Studio from its standard install path
        const lmstudioPath = process.env.LOCALAPPDATA + '\\LM-Studio\\LM Studio.exe';
        if (fs.existsSync(lmstudioPath)) {
          const lms = spawn(lmstudioPath, [], { detached: true, stdio: 'ignore' });
          lms.on('error', () => { /* ignore */ });
          lms.unref();
        }
      }
      return true;
    } catch {
      return false;
    }
  });

  registerHandle(ipcMain, 'get-system-specs', async () => {
    const totalRAM = os.totalmem();
    let gpuInfo = null;
    let freeDisk = 0;
    try {
      if (app.getGPUInfo) gpuInfo = await app.getGPUInfo('complete');
    } catch { /* ignore */ }
    try {
      const stat = fs.statfsSync(app.getPath('userData'));
      freeDisk = stat.bfree * stat.bsize;
    } catch {
      try {
        const stat = fs.statfsSync(process.platform === 'win32' ? 'C:\\' : '/');
        freeDisk = stat.bfree * stat.bsize;
      } catch { /* ignore */ }
    }
    return { totalRAM, platform: os.platform(), cpus: os.cpus(), gpuInfo, freeDisk };
  });
}

module.exports = { registerSystem };
