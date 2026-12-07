const path = require('node:path');
const { app, BrowserWindow, ipcMain, Notification, screen } = require('electron');
const { openDb } = require('./src/db');
const engine = require('./src/engine');

let db;
let win;

// Test clock: `npm start -- --today=2026-12-10` runs the app as if it were that local date.
// It also switches to a separate data folder so fake dates never mix with real study records.
const TODAY = process.argv.find((a) => a.startsWith('--today='))?.slice('--today='.length);
if (TODAY !== undefined) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(TODAY) && engine.localDate(new Date(`${TODAY}T12:00:00`)) === TODAY;
  if (!valid) throw new Error(`--today는 YYYY-MM-DD 형식의 실제 날짜여야 합니다: ${TODAY}`);
  app.setPath('userData', `${app.getPath('userData')}-test`);
}
const FILL_DAYS = process.argv.find((a) => a.startsWith('--fill-days='))?.slice('--fill-days='.length);
if (FILL_DAYS !== undefined && (TODAY === undefined || !/^[1-9]\d?$/.test(FILL_DAYS))) {
  throw new Error('--fill-days=N(1~99)은 --today와 함께 써야 합니다');
}
const now = () => (TODAY ? new Date(`${TODAY}T12:00:00`) : new Date()); // noon: safely inside the local day
const today = () => engine.localDate(now());

function createWindow() {
  // Fit the work area: a 1366x768 laptop at 125-150% scale has far less than 820px of height.
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1280, area.width),
    height: Math.min(820, area.height),
    minWidth: 900,
    minHeight: 560,
    autoHideMenuBar: true, // Windows/Linux: no File/Edit menu bar (Alt shows it)
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// Windows shows notifications only for an app with a user model id (same as build.appId).
if (process.platform === 'win32') app.setAppUserModelId('kr.campus-english.app');

app.whenReady().then(() => {
  db = openDb(path.join(app.getPath('userData'), 'app.db'));
  engine.syncSeed(db, path.join(__dirname, 'data', 'seed'));
  if (FILL_DAYS) console.log(`--fill-days: 레슨 ${require('./src/demo').fillHistory(db, today(), Number(FILL_DAYS))}개 기록을 만들었습니다 (이미 기록이 있으면 0)`);

  ipcMain.handle('path:get', () => engine.getPath(db));
  ipcMain.handle('stats:get', () => ({ ...engine.getStats(db, today()), testDate: TODAY !== undefined }));
  ipcMain.handle('lesson:questions', (_e, lessonId) => engine.getLessonQuestions(db, lessonId));
  ipcMain.handle('answer:submit', (_e, questionId, answer, { mode, retry } = {}) =>
    engine.submitAnswer(db, questionId, answer, { mode: mode === 'review' ? 'review' : 'lesson', retry: retry === true, today: today() }));
  ipcMain.handle('lesson:finish', (_e, lessonId, result) => engine.finishLesson(db, lessonId, result, now()));
  ipcMain.handle('review:questions', () => engine.getReviewQuestions(db, today()));
  ipcMain.handle('review:finish', (_e, result) => engine.finishReview(db, result, now()));
  ipcMain.handle('stats:detail', () => engine.getStatsDetail(db, today()));
  ipcMain.handle('settings:get', () => engine.getSettings(db));
  ipcMain.handle('settings:set', (_e, patch) => {
    const s = engine.setSettings(db, patch);
    checkReminder();
    return s;
  });
  ipcMain.handle('progress:reset', () => engine.resetProgress(db));
  ipcMain.handle('demo:fill', () => require('./src/demo').fillDemo(db, today()));
  setInterval(checkReminder, 30 * 1000);

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Reminder while the app is running. The date follows --today in test mode; the time is always the real clock.
let notifiedDay = null;
function checkReminder() {
  const d = new Date();
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (!Notification.isSupported() || !engine.reminderDue(db, { today: today(), time, notifiedDay })) return;
  notifiedDay = today();
  const n = new Notification({ title: '캠퍼스 잉글리시', body: '오늘 아직 공부하지 않았어요. 몇 분만 해 볼까요?' });
  n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } });
  n.show();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => db?.close());
