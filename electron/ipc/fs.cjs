'use strict';

const fs = require('fs');
const path = require('path');
const chokidar = require('chokidar');
const { registerHandle, validateSafePath } = require('../lib/security.cjs');

const IGNORED_DIRS = new Set(['node_modules', 'dist-electron', 'dist', 'build', 'target']);

async function readDirectoryRecursive(dirPath) {
  try {
    const items = await fs.promises.readdir(dirPath, { withFileTypes: true });

    const nodePromises = items.map(async (item) => {
      if (item.name.startsWith('.') || IGNORED_DIRS.has(item.name)) return null;

      const fullPath = path.join(dirPath, item.name);
      if (item.isDirectory()) {
        return {
          name: item.name,
          type: 'dir',
          path: fullPath,
          children: await readDirectoryRecursive(fullPath),
        };
      }
      const ext = item.name.split('.').pop() || '';
      return { name: item.name, type: 'file', path: fullPath, lang: ext };
    });

    const nodes = (await Promise.all(nodePromises)).filter(Boolean);
    nodes.sort((a, b) => {
      if (a.type === b.type) return a.name.localeCompare(b.name);
      return a.type === 'dir' ? -1 : 1;
    });
    return nodes;
  } catch {
    return [];
  }
}

async function searchInDir(dirPath, query, results = []) {
  try {
    const items = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const item of items) {
      if (item.name.startsWith('.') || IGNORED_DIRS.has(item.name)) continue;
      const fullPath = path.join(dirPath, item.name);
      if (item.isDirectory()) {
        await searchInDir(fullPath, query, results);
      } else {
        try {
          const content = await fs.promises.readFile(fullPath, 'utf-8');
          if (!content.toLowerCase().includes(query.toLowerCase())) continue;
          content.split('\n').forEach((line, index) => {
            if (line.toLowerCase().includes(query.toLowerCase())) {
              results.push({
                fileName: item.name,
                filePath: fullPath,
                lineNumber: index + 1,
                lineContent: line.trim(),
              });
            }
          });
        } catch {
          /* ignore unreadable/binary files */
        }
      }
    }
  } catch {
    /* ignore unreadable dirs */
  }
  return results;
}

function registerFilesystem(ipcMain, { dialog, getMainWindow }) {
  registerHandle(ipcMain, 'save-file-dialog', async () => {
    const result = await dialog.showSaveDialog(getMainWindow(), {
      title: 'Save File',
      filters: [
        { name: 'HTML (*.html; *.htm)', extensions: ['html', 'htm'] },
        { name: 'JavaScript (*.js; *.jsx)', extensions: ['js', 'jsx'] },
        { name: 'TypeScript (*.ts; *.tsx)', extensions: ['ts', 'tsx'] },
        { name: 'CSS (*.css)', extensions: ['css'] },
        { name: 'JSON (*.json)', extensions: ['json'] },
        { name: 'Markdown (*.md)', extensions: ['md'] },
        { name: 'All Files (*.*)', extensions: ['*'] },
      ],
    });
    if (result.canceled) return null;
    return result.filePath;
  });

  registerHandle(ipcMain, 'select-file', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'] });
    if (result.canceled) return null;
    return result.filePaths[0];
  });

  registerHandle(ipcMain, 'select-folder', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (result.canceled) return null;
    return result.filePaths[0];
  });

  registerHandle(ipcMain, 'read-dir', async (_event, folderPath) => {
    return readDirectoryRecursive(validateSafePath(folderPath));
  });

  registerHandle(ipcMain, 'read-file', async (_event, filePath) => {
    try {
      return await fs.promises.readFile(validateSafePath(filePath), 'utf-8');
    } catch (e) {
      return `Error reading file: ${e.message}`;
    }
  });

  registerHandle(ipcMain, 'write-file', async (_event, filePath, content) => {
    try {
      if (typeof content !== 'string') throw new Error('File content must be a string.');
      await fs.promises.writeFile(validateSafePath(filePath), content, 'utf-8');
      return true;
    } catch (e) {
      throw new Error(`Failed to save file: ${e.message}`);
    }
  });

  registerHandle(ipcMain, 'create-file', async (_event, filePath) => {
    try {
      await fs.promises.writeFile(validateSafePath(filePath), '', 'utf-8');
      return true;
    } catch (e) {
      throw new Error(`Failed to create file: ${e.message}`);
    }
  });

  registerHandle(ipcMain, 'create-dir', async (_event, dirPath) => {
    try {
      await fs.promises.mkdir(validateSafePath(dirPath), { recursive: true });
      return true;
    } catch (e) {
      throw new Error(`Failed to create directory: ${e.message}`);
    }
  });

  registerHandle(ipcMain, 'delete-path', async (_event, pathToRemove) => {
    try {
      await fs.promises.rm(validateSafePath(pathToRemove), { recursive: true, force: true });
      return true;
    } catch (e) {
      throw new Error(`Failed to delete: ${e.message}`);
    }
  });

  registerHandle(ipcMain, 'rename-path', async (_event, oldPath, newPath) => {
    try {
      await fs.promises.rename(validateSafePath(oldPath), validateSafePath(newPath));
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  registerHandle(ipcMain, 'search-files', async (_event, folderPath, query) => {
    if (typeof folderPath !== 'string' || typeof query !== 'string' || !folderPath || !query) return [];
    return searchInDir(validateSafePath(folderPath), query);
  });

  registerHandle(ipcMain, 'replace-in-files', async (_event, replacements) => {
    // replacements: Array of { path, search, replace }
    if (!Array.isArray(replacements)) return 0;
    let replacedCount = 0;
    for (const rep of replacements) {
      try {
        if (!rep || typeof rep !== 'object') continue;
        const filePath = validateSafePath(rep.path);
        if (typeof rep.search !== 'string' || !rep.search || typeof rep.replace !== 'string') continue;
        const content = await fs.promises.readFile(filePath, 'utf-8');
        const escapeRegExp = (string) => string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escapeRegExp(rep.search), 'g');
        const newContent = content.replace(regex, () => rep.replace);
        if (newContent !== content) {
          await fs.promises.writeFile(filePath, newContent, 'utf-8');
          replacedCount++;
        }
      } catch (e) {
        console.error(`Failed to replace in ${rep && rep.path}`, e);
      }
    }
    return replacedCount;
  });

  // ─── FILE WATCHER (CHOKIDAR) ───────────────────────────────────────────────
  let currentWatcher = null;
  registerHandle(ipcMain, 'watch-folder', async (_event, folderPath) => {
    if (currentWatcher) {
      await currentWatcher.close();
      currentWatcher = null;
    }
    if (typeof folderPath !== 'string' || !folderPath) return;

    currentWatcher = chokidar.watch(validateSafePath(folderPath), {
      ignored: [/(^|[\/\\])\../, /node_modules/, /dist/, /\.git/],
      persistent: true,
      ignoreInitial: true,
    });

    const notifyChange = () => {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send('fs-change');
    };

    currentWatcher
      .on('add', notifyChange)
      .on('unlink', notifyChange)
      .on('addDir', notifyChange)
      .on('unlinkDir', notifyChange);

    return { success: true };
  });
}

module.exports = { registerFilesystem, readDirectoryRecursive, searchInDir };
