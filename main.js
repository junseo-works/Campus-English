const path = require('node:path');
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');
const { openDb } = require('./src/db');
const engine = require('./src/engine');

let db;

function setApiKey(key) {
  if (typeof key !== 'string' || !key.trim()) throw new Error('API 키가 비어 있습니다.');
  // Never fall back to plaintext: refuse if the OS keychain is unavailable.
  if (!safeStorage.isEncryptionAvailable()) throw new Error('이 컴퓨터에서는 키를 암호화할 수 없습니다.');
  const encrypted = safeStorage.encryptString(key.trim()).toString('base64');
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run('api_key', encrypted);
}

// Main-process only; the key is never sent to the renderer. Used by the AI module (week 3).
function getApiKey() {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('api_key');
  return row ? safeStorage.decryptString(Buffer.from(row.value, 'base64')) : null;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 750,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  db = openDb(path.join(app.getPath('userData'), 'app.db'));
  engine.seedIfEmpty(db, path.join(__dirname, 'data', 'seed'));

  ipcMain.handle('settings:setApiKey', (_e, key) => setApiKey(key));
  ipcMain.handle('settings:hasApiKey', () => getApiKey() !== null);
  ipcMain.handle('path:get', () => engine.getPath(db));
  ipcMain.handle('stats:get', () => engine.getStats(db));
  ipcMain.handle('lesson:questions', (_e, lessonId) => engine.getLessonQuestions(db, lessonId));
  ipcMain.handle('lesson:submit', (_e, questionId, answer) => engine.submitAnswer(db, questionId, answer));
  ipcMain.handle('lesson:finish', (_e, lessonId, result) => engine.finishLesson(db, lessonId, result));

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => db?.close());
