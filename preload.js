const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getPath: () => ipcRenderer.invoke('path:get'),
  getStats: () => ipcRenderer.invoke('stats:get'),
  getLessonQuestions: (lessonId) => ipcRenderer.invoke('lesson:questions', lessonId),
  submitAnswer: (questionId, answer, opts) => ipcRenderer.invoke('answer:submit', questionId, answer, opts),
  finishLesson: (lessonId, result) => ipcRenderer.invoke('lesson:finish', lessonId, result),
  getReviewQuestions: () => ipcRenderer.invoke('review:questions'),
  finishReview: (result) => ipcRenderer.invoke('review:finish', result),
  getStatsDetail: () => ipcRenderer.invoke('stats:detail'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  resetProgress: () => ipcRenderer.invoke('progress:reset'),
  fillDemo: () => ipcRenderer.invoke('demo:fill'),
});
