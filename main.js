const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { openDb } = require('./src/db');
const engine = require('./src/engine');

let db;

// Test clock: `npm start -- --today=2026-12-10` runs the app as if it were that local date.
// It also switches to a separate data folder so fake dates never mix with real study records.
const TODAY = process.argv.find((a) => a.startsWith('--today='))?.slice('--today='.length);
if (TODAY !== undefined) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(TODAY) && engine.localDate(new Date(`${TODAY}T12:00:00`)) === TODAY;
  if (!valid) throw new Error(`--today는 YYYY-MM-DD 형식의 실제 날짜여야 합니다: ${TODAY}`);
  app.setPath('userData', `${app.getPath('userData')}-test`);
}
const now = () => (TODAY ? new Date(`${TODAY}T12:00:00`) : new Date()); // noon: safely inside the local day
const today = () => engine.localDate(now());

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
  engine.syncSeed(db, path.join(__dirname, 'data', 'seed'));

  ipcMain.handle('path:get', () => engine.getPath(db));
  ipcMain.handle('stats:get', () => ({ ...engine.getStats(db, today()), testDate: TODAY !== undefined }));
  ipcMain.handle('lesson:questions', (_e, lessonId) => engine.getLessonQuestions(db, lessonId));
  ipcMain.handle('answer:submit', (_e, questionId, answer, { mode, retry } = {}) =>
    engine.submitAnswer(db, questionId, answer, { mode: mode === 'review' ? 'review' : 'lesson', retry: retry === true, today: today() }));
  ipcMain.handle('lesson:finish', (_e, lessonId, result) => engine.finishLesson(db, lessonId, result, now()));
  ipcMain.handle('review:questions', () => engine.getReviewQuestions(db, today()));
  ipcMain.handle('review:finish', (_e, result) => engine.finishReview(db, result, now()));

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => db?.close());
