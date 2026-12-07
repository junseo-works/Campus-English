const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { openDb } = require('./src/db');
const engine = require('./src/engine');

let db;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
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
