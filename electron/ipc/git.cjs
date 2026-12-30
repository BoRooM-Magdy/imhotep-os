'use strict';

const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { registerHandle, validateSafePath, isSafeExternalUrl } = require('../lib/security.cjs');

const execFileAsync = promisify(execFile);

// Branch names are passed as argv (never through a shell). This is a second
// line of defence that also keeps obviously malformed refs out of git.
const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,200}$/;

async function runGit(args, cwd) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      encoding: 'utf-8',
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { stdout: stdout || '', stderr: stderr || '' };
  } catch (err) {
    // git writes normal stderr on failure; surface it to the caller.
    const e = new Error((err.stderr && String(err.stderr).trim()) || err.message || 'git command failed');
    e.stdout = err.stdout || '';
    e.stderr = err.stderr || '';
    throw e;
  }
}

function registerGit(ipcMain, { shell }) {
  registerHandle(ipcMain, 'git-status', async (_event, folderPath) => {
    if (!folderPath) return { isRepo: false, files: [], branch: '' };
    const cwd = validateSafePath(folderPath);
    try {
      await runGit(['rev-parse', '--is-inside-work-tree'], cwd);
      const [{ stdout: statusOutput }, { stdout: branchRaw }] = await Promise.all([
        runGit(['status', '--porcelain'], cwd),
        runGit(['rev-parse', '--abbrev-ref', 'HEAD'], cwd),
      ]);
      const files = statusOutput
        .split('\n')
        .filter(Boolean)
        .map((line) => ({ status: line.slice(0, 2).trim(), file: line.slice(3).trim() }));
      return { isRepo: true, files, branch: branchRaw.trim() };
    } catch {
      return { isRepo: false, files: [], branch: '' };
    }
  });

  registerHandle(ipcMain, 'git-commit', async (_event, folderPath, commitMessage) => {
    if (!folderPath || !commitMessage || typeof commitMessage !== 'string') return false;
    const cwd = validateSafePath(folderPath);
    try {
      await runGit(['add', '.', '--'], cwd);
      await runGit(['commit', '-m', commitMessage], cwd);
      return true;
    } catch (e) {
      throw new Error(`Git commit failed: ${e.message}`);
    }
  });

  registerHandle(ipcMain, 'git-init', async (_event, folderPath) => {
    if (!folderPath) return false;
    try {
      await runGit(['init'], validateSafePath(folderPath));
      return true;
    } catch (e) {
      throw new Error(`Git init failed: ${e.message}`);
    }
  });

  registerHandle(ipcMain, 'git-push', async (_event, folderPath) => {
    try {
      const { stdout, stderr } = await runGit(['push'], validateSafePath(folderPath));
      return { success: true, output: stdout + stderr };
    } catch (e) {
      throw new Error(e.message || 'Push failed');
    }
  });

  registerHandle(ipcMain, 'git-pull', async (_event, folderPath) => {
    try {
      const { stdout, stderr } = await runGit(['pull'], validateSafePath(folderPath));
      return { success: true, output: stdout + stderr };
    } catch (e) {
      throw new Error(e.message || 'Pull failed');
    }
  });

  registerHandle(ipcMain, 'git-fetch', async (_event, folderPath) => {
    try {
      const { stdout, stderr } = await runGit(['fetch', '--all'], validateSafePath(folderPath));
      return { success: true, output: stdout + stderr };
    } catch (e) {
      throw new Error(e.message || 'Fetch failed');
    }
  });

  registerHandle(ipcMain, 'git-branches', async (_event, folderPath) => {
    const cwd = validateSafePath(folderPath);
    try {
      const [{ stdout: local }, { stdout: currentRaw }] = await Promise.all([
        runGit(['branch'], cwd),
        runGit(['rev-parse', '--abbrev-ref', 'HEAD'], cwd),
      ]);
      const branches = local
        .split('\n')
        .map((b) => b.replace('*', '').trim())
        .filter(Boolean);
      return { branches, current: currentRaw.trim() };
    } catch {
      return { branches: [], current: '' };
    }
  });

  registerHandle(ipcMain, 'git-checkout', async (_event, folderPath, branchName) => {
    if (typeof branchName !== 'string' || !BRANCH_RE.test(branchName) || branchName.startsWith('-')) {
      throw new Error('Invalid branch name.');
    }
    try {
      await runGit(['checkout', branchName], validateSafePath(folderPath));
      return { success: true };
    } catch (e) {
      throw new Error(e.message || 'Checkout failed');
    }
  });

  registerHandle(ipcMain, 'git-create-branch', async (_event, folderPath, branchName) => {
    if (typeof branchName !== 'string' || !BRANCH_RE.test(branchName) || branchName.startsWith('-')) {
      throw new Error('Invalid branch name.');
    }
    try {
      await runGit(['checkout', '-b', branchName], validateSafePath(folderPath));
      return { success: true };
    } catch (e) {
      throw new Error(e.message || 'Create branch failed');
    }
  });

  registerHandle(ipcMain, 'git-log', async (_event, folderPath, limit = 30) => {
    const n = Number.isFinite(Number(limit)) ? Math.min(Math.max(Math.floor(Number(limit)), 1), 500) : 30;
    try {
      const { stdout } = await runGit(
        ['log', '--oneline', '--format=%H|%s|%an|%ar', `-${n}`],
        validateSafePath(folderPath),
      );
      return stdout
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [hash, subject, author, time] = line.split('|');
          return { hash: hash && hash.slice(0, 7), fullHash: hash, subject, author, time };
        });
    } catch {
      return [];
    }
  });

  registerHandle(ipcMain, 'git-blame', async (_event, folderPath, filePath) => {
    try {
      const cwd = validateSafePath(folderPath);
      const relative = path.relative(cwd, validateSafePath(filePath)).replace(/\\/g, '/');
      if (relative.startsWith('..') || path.isAbsolute(relative)) return [];
      const { stdout } = await runGit(['blame', '--line-porcelain', '--', relative], cwd);
      const lines = [];
      let current = {};
      for (const line of stdout.split('\n')) {
        if (/^[0-9a-f]{40}/.test(line)) {
          current = { hash: line.slice(0, 7) };
        } else if (line.startsWith('author ')) {
          current.author = line.slice(7);
        } else if (line.startsWith('author-time ')) {
          current.time = new Date(parseInt(line.slice(12), 10) * 1000).toLocaleDateString();
        } else if (line.startsWith('summary ')) {
          current.summary = line.slice(8);
        } else if (line.startsWith('\t')) {
          lines.push({ ...current, content: line.slice(1) });
          current = {};
        }
      }
      return lines;
    } catch {
      return [];
    }
  });

  registerHandle(ipcMain, 'git-diff', async (_event, folderPath, filePath) => {
    try {
      const cwd = validateSafePath(folderPath);
      const args = ['diff', 'HEAD'];
      if (filePath) {
        const relative = path.relative(cwd, validateSafePath(filePath)).replace(/\\/g, '/');
        if (relative.startsWith('..') || path.isAbsolute(relative)) return { diff: '' };
        args.push('--', relative);
      }
      const { stdout } = await runGit(args, cwd);
      return { diff: stdout };
    } catch {
      return { diff: '' };
    }
  });

  registerHandle(ipcMain, 'reveal-in-explorer', async (_event, filePath) => {
    shell.showItemInFolder(validateSafePath(filePath));
  });

  registerHandle(ipcMain, 'open-in-terminal', async (_event, folderPath) => {
    const cwd = validateSafePath(folderPath);
    const { spawn } = require('child_process');
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', 'powershell.exe'], { cwd, detached: true, shell: false });
    } else if (process.platform === 'darwin') {
      spawn('open', ['-a', 'Terminal', cwd], { detached: true });
    } else {
      spawn('x-terminal-emulator', [], { cwd, detached: true });
    }
    return true;
  });

  registerHandle(ipcMain, 'open-external', async (_event, url) => {
    if (!isSafeExternalUrl(url)) {
      throw new Error('Blocked: only http(s) URLs may be opened externally.');
    }
    await shell.openExternal(String(url));
    return true;
  });
}

module.exports = { registerGit };
