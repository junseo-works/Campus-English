const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getPath: () => ipcRenderer.invoke('path:get'),
  getStats: () => ipcRenderer.invoke('stats:get'),
  getLessonQuestions: (lessonId) => ipcRenderer.invoke('lesson:questions', lessonId),
  submitAnswer: (questionId, answer) => ipcRenderer.invoke('lesson:submit', questionId, answer),
  finishLesson: (lessonId, result) => ipcRenderer.invoke('lesson:finish', lessonId, result),
});
