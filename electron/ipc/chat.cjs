'use strict';

const fs = require('fs');
const path = require('path');
const { registerHandle, validateSafePath } = require('../lib/security.cjs');

/** Project-bound chat history stored in <folder>/.imhotep/chat.json */
function registerChat(ipcMain) {
  registerHandle(ipcMain, 'load-chat-history', async (_event, folderPath) => {
    try {
      const chatFile = path.join(validateSafePath(folderPath), '.imhotep', 'chat.json');
      if (fs.existsSync(chatFile)) {
        return JSON.parse(fs.readFileSync(chatFile, 'utf8'));
      }
      return null;
    } catch (e) {
      console.error('Failed to load chat history:', e);
      return null;
    }
  });

  registerHandle(ipcMain, 'save-chat-history', async (_event, folderPath, messages) => {
    try {
      const imhotepDir = path.join(validateSafePath(folderPath), '.imhotep');
      if (!fs.existsSync(imhotepDir)) {
        fs.mkdirSync(imhotepDir, { recursive: true });
      }
      fs.writeFileSync(path.join(imhotepDir, 'chat.json'), JSON.stringify(messages, null, 2), 'utf8');
      return { success: true };
    } catch (e) {
      console.error('Failed to save chat history:', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerChat };
