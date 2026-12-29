'use strict';

const { app, BrowserWindow, dialog, Menu } = require('electron');
const { createServer } = require('./server.cjs');
const engine = require('./engine.cjs');

const port = 18770;
const url = `http://127.0.0.1:${port}/`;
let window;
let server;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    engine.dispose();
    server?.close();
  });
  app.whenReady().then(async () => {
    app.setAppUserModelId('local.shoutan.gocoach');
    Menu.setApplicationMenu(null);
    server = createServer(port, app.getVersion());
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    window = new BrowserWindow({
      width: 1360,
      height: 960,
      minWidth: 700,
      minHeight: 580,
      backgroundColor: '#f7f6ef',
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.once('ready-to-show', () => window.show());
    await window.loadURL(url);
  }).catch(error => {
    const message = error.code === 'EADDRINUSE'
      ? `本地端口 ${port} 已被其他程序占用。关闭占用端口的程序后，请重新打开围棋教练。`
      : error.message;
    dialog.showErrorBox('围棋教练启动失败', message);
    app.quit();
  });
}
