// @ts-check
const { app, BrowserWindow, ipcMain, Menu, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const http = require('node:http');

/** @type {BrowserWindow | null} */
let mainWindow = null;

/** @type {any} */
let serverProcess = null;

// ─── Embedded Server Configuration ───────────────────────────────────────────

const SERVER_PORT = 3001; // Use 3001 to avoid conflicts with dev servers

/**
 * Resolves the absolute path to the compiled server entry point.
 * In packaged builds the app.asar contains the electron/ folder,
 * and the server dist is copied alongside it under resources/server/.
 * In development (pnpm desktop) the relative path from the project root works.
 */
function getServerPath() {
  if (app.isPackaged) {
    // In packaged app: prefer index.cjs so NODE_PATH is respected by Node CJS loader
    const cjsPath = path.join(process.resourcesPath, 'server', 'index.cjs');
    if (fs.existsSync(cjsPath)) return cjsPath;
    return path.join(process.resourcesPath, 'server', 'index.js');
  }
  // Development: prefer dist-server/index.cjs relative to project root
  const devCjsPath = path.join(__dirname, '..', 'dist-server', 'index.cjs');
  if (fs.existsSync(devCjsPath)) return devCjsPath;
  return path.join(__dirname, '..', 'dist-server', 'index.js');
}

/**
 * Resolves the directory where the compiled server lives — used as cwd
 * so relative paths (retail.db, uploads/, chats/) resolve correctly.
 */
function getServerCwd() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'server');
  }
  return path.join(__dirname, '..');
}

/**
 * Returns the path where persistent data (database, uploads) should be stored.
 * In packaged mode we use app.getPath('userData') so data survives updates.
 * In dev mode we use the project root (existing behavior).
 */
function getDataDir() {
  if (app.isPackaged) {
    return app.getPath('userData');
  }
  return path.join(__dirname, '..');
}

/**
 * Waits until the embedded server responds on /api/ping.
 * @param {number} port
 * @param {number} maxAttempts
 * @param {number} intervalMs
 * @returns {Promise<boolean>}
 */
function waitForServer(port, maxAttempts = 60, intervalMs = 500) {
  return new Promise((resolve) => {
    let attempts = 0;
    const check = () => {
      attempts++;
      const req = http.get(`http://127.0.0.1:${port}/api/ping`, (res) => {
        if (res.statusCode === 200) {
          resolve(true);
        } else {
          retry();
        }
      });
      req.on('error', retry);
      req.setTimeout(200, () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (attempts >= maxAttempts) {
        resolve(false);
      } else {
        setTimeout(check, intervalMs);
      }
    };
    check();
  });
}

/**
 * Starts the embedded Express server as a child process.
 * Resolves with true when the server is ready, false on failure.
 * @returns {Promise<boolean>}
 */
async function startEmbeddedServer() {
  const serverEntry = getServerPath();
  const serverCwd = getServerCwd();
  const dataDir = getDataDir();

  if (!fs.existsSync(serverEntry)) {
    console.error(`[Server] Compiled server not found at: ${serverEntry}`);
    console.error('[Server] Run "pnpm build:server" first, or use "pnpm build" for a full build.');
    return false;
  }

  // Ensure uploads folder exists in the data directory
  const uploadsDir = path.join(dataDir, 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  console.log(`[Server] Starting embedded server from: ${serverEntry}`);
  console.log(`[Server] Working directory: ${serverCwd}`);
  console.log(`[Server] Data directory: ${dataDir}`);

  const executable = process.execPath;
  /** @type {Record<string, string | undefined>} */
  const spawnEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    PORT: String(SERVER_PORT),
    NODE_ENV: 'production',
    // Store database and data files in the persistent userData directory
    DB_PATH: path.join(dataDir, 'retail.db'),
    DATA_DIR: dataDir,
    // Generate a stable JWT secret per installation stored in userData
    JWT_SECRET: getOrCreateJwtSecret(dataDir),
    // Tell the server where to store uploads
    UPLOADS_DIR: uploadsDir,
  };
  if (app.isPackaged) {
    spawnEnv.NODE_PATH = [
      path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules'),
      path.join(process.resourcesPath, 'app.asar', 'node_modules'),
      path.join(process.resourcesPath, 'server', 'node_modules'),
    ].join(path.delimiter);
  }

  const proc = spawn(executable, [serverEntry], {
    cwd: serverCwd,
    env: spawnEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess = proc;

  const logFile = path.join(dataDir, 'server.log');

  proc.stdout?.on('data', (data) => {
    const text = data.toString();
    console.log(`[Server] ${text.trim()}`);
    try { fs.appendFileSync(logFile, `[STDOUT] ${text}`); } catch {}
  });

  proc.stderr?.on('data', (data) => {
    const text = data.toString();
    console.error(`[Server ERR] ${text.trim()}`);
    try { fs.appendFileSync(logFile, `[STDERR] ${text}`); } catch {}
  });

  proc.on('exit', (code, signal) => {
    const exitMsg = `[Server] Process exited with code=${code} signal=${signal}\n`;
    console.log(exitMsg.trim());
    try { fs.appendFileSync(logFile, exitMsg); } catch {}
    serverProcess = null;
    // If window is still open and server stopped, show error with restart button
    if (mainWindow && !mainWindow.isDestroyed()) {
      const errorHtml = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;background:#0f172a;color:#e2e8f0;font-family:sans-serif;text-align:center;padding:2rem;">
          <div style="font-size:3rem;margin-bottom:12px;">⚠️</div>
          <div style="font-size:1.35rem;font-weight:700;color:#f87171;margin-bottom:8px;">The local server stopped unexpectedly</div>
          <p style="color:#94a3b8;font-size:0.9rem;margin-bottom:20px;">Please click below to restart the embedded server, or restart the application.</p>
          <button id="restartBtn" onclick="this.disabled=true;this.innerText='Restarting...';window.location.reload();" style="padding:10px 24px;background:#6366f1;color:white;border:none;border-radius:8px;font-size:1rem;font-weight:600;cursor:pointer;">Restart Server</button>
        </div>
      `;
      mainWindow.webContents.executeJavaScript(
        `document.body.innerHTML = \`${errorHtml.replace(/`/g, '\\`')}\``
      ).catch(() => {});
    }
  });

  proc.on('error', (err) => {
    console.error(`[Server] Failed to start: ${err.message}`);
  });

  console.log(`[Server] Waiting for server to be ready on port ${SERVER_PORT}...`);
  const ready = await waitForServer(SERVER_PORT);

  if (ready) {
    console.log(`[Server] ✅ Embedded server ready at http://127.0.0.1:${SERVER_PORT}`);
  } else {
    console.error(`[Server] ❌ Server did not become ready within timeout`);
  }

  return ready;
}

/**
 * Reads or creates a persistent JWT secret for this installation.
 * @param {string} dataDir
 * @returns {string}
 */
function getOrCreateJwtSecret(dataDir) {
  const secretFile = path.join(dataDir, '.jwt_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const secret = fs.readFileSync(secretFile, 'utf-8').trim();
      if (secret && secret.length >= 32) return secret;
    }
    // Generate a new random secret
    const { randomBytes } = require('node:crypto');
    const newSecret = randomBytes(48).toString('hex');
    fs.writeFileSync(secretFile, newSecret, 'utf-8');
    return newSecret;
  } catch (err) {
    console.warn('[Config] Could not persist JWT secret:', err);
    return 'nexusflow-offline-fallback-secret-change-me';
  }
}

/**
 * Kills the embedded server process gracefully.
 */
function stopEmbeddedServer() {
  if (serverProcess && !serverProcess.killed) {
    console.log('[Server] Stopping embedded server...');
    try {
      serverProcess.kill('SIGTERM');
      // Force kill after 3 seconds if SIGTERM didn't work (Windows)
      setTimeout(() => {
        if (serverProcess && !serverProcess.killed) {
          serverProcess.kill('SIGKILL');
        }
      }, 3000);
    } catch (err) {
      console.warn('[Server] Error during shutdown:', err);
    }
  }
}

// ─── Splash / Loading Window ─────────────────────────────────────────────────

/**
 * Creates and returns a small splash window shown while the server boots.
 * @returns {BrowserWindow}
 */
function createSplashWindow() {
  const splash = new BrowserWindow({
    width: 420,
    height: 260,
    resizable: false,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });

  const splashHtml = `
<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    height: 100vh; background: rgba(15,23,42,0.97); border-radius: 16px;
    color: #e2e8f0; font-family: 'Segoe UI', system-ui, sans-serif;
    border: 1px solid rgba(99,102,241,0.3);
    -webkit-app-region: drag;
  }
  .logo { font-size: 2.8rem; margin-bottom: 8px; }
  h1 { font-size: 1.4rem; font-weight: 700; color: #818cf8; margin-bottom: 4px; letter-spacing: 0.03em; }
  p { font-size: 0.8rem; color: #64748b; margin-bottom: 28px; }
  .bar { width: 200px; height: 4px; background: rgba(99,102,241,0.2); border-radius: 2px; overflow: hidden; }
  .bar-inner {
    height: 100%; width: 0%; background: linear-gradient(90deg,#6366f1,#a78bfa);
    border-radius: 2px;
    animation: progress 8s ease-out forwards;
  }
  @keyframes progress {
    0% { width: 0%; }
    30% { width: 45%; }
    60% { width: 70%; }
    85% { width: 88%; }
    100% { width: 96%; }
  }
  .status { font-size: 0.72rem; color: #475569; margin-top: 12px; }
</style>
</head>
<body>
  <div class="logo">🏪</div>
  <h1>Sherif Garments</h1>
  <p>Offline Edition</p>
  <div class="bar"><div class="bar-inner"></div></div>
  <div class="status">Starting local server…</div>
</body>
</html>`;

  splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`);
  return splash;
}

// ─── Main Window ──────────────────────────────────────────────────────────────

/**
 * Creates the main POS window and loads the embedded server URL.
 */
async function createMainWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');

  // Show splash while server boots
  const splash = createSplashWindow();

  // Start embedded server
  const serverReady = await startEmbeddedServer();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'Sherif Garments',
    show: false, // don't show until loaded
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false // allows connecting to localhost without CORS issues
    }
  });

  setupAppMenu();

  if (!serverReady) {
    // Show an inline error page
    const errorHtml = `
<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><title>Server Error</title>
<style>
  body { display:flex;align-items:center;justify-content:center;height:100vh;
    background:#0f172a;color:#f87171;font-family:sans-serif;font-size:1rem;
    flex-direction:column;gap:12px;text-align:center;padding:2rem; }
  h1 { color:#e2e8f0;font-size:1.4rem; }
  pre { background:#1e293b;padding:1rem;border-radius:8px;color:#94a3b8;font-size:0.8rem;max-width:500px;white-space:pre-wrap; }
  button { margin-top:8px;padding:10px 24px;background:#6366f1;color:white;border:none;border-radius:8px;cursor:pointer;font-size:1rem; }
  button:hover { background:#4f46e5; }
</style>
</head>
<body>
  <div style="font-size:3rem">⚠️</div>
  <h1>Could not start local server</h1>
  <p>The embedded POS server failed to start. This usually means the application bundle is incomplete.</p>
  <pre>Expected server at:\n${getServerPath()}</pre>
  <button onclick="location.reload()">Retry</button>
</body>
</html>`;
    mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errorHtml)}`);
  } else {
    mainWindow.loadURL(`http://127.0.0.1:${SERVER_PORT}`);
  }

  mainWindow.once('ready-to-show', () => {
    splash.destroy();
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Handle page reload failures gracefully
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    if (!validatedURL.startsWith('data:')) {
      console.warn(`Page load failed [${errorCode}]: ${errorDescription} — ${validatedURL}`);
      // Try to restart the server and reload
      dialog.showMessageBox({
        type: 'warning',
        title: 'Connection Lost',
        message: 'Lost connection to local server.',
        detail: 'The local POS server may have crashed. Would you like to restart it?',
        buttons: ['Restart Server', 'Close App'],
        defaultId: 0
      }).then(async ({ response }) => {
        if (response === 0) {
          stopEmbeddedServer();
          const ok = await startEmbeddedServer();
          if (ok) {
            mainWindow?.loadURL(`http://127.0.0.1:${SERVER_PORT}`);
          }
        } else {
          app.quit();
        }
      });
    }
  });
}

// ─── App Menu ─────────────────────────────────────────────────────────────────

function setupAppMenu() {
  const isMac = process.platform === 'darwin';

  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'POS',
      submenu: [
        {
          label: 'Reload POS Screen',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow?.webContents.reload()
        },
        {
          label: 'Hard Reload (Clear Cache)',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => mainWindow?.webContents.reloadIgnoringCache()
        },
        { type: 'separator' },
        {
          label: 'Print Receipt',
          accelerator: 'CmdOrCtrl+P',
          click: () => {
            mainWindow?.webContents.print({ silent: false, printBackground: true });
          }
        },
        { type: 'separator' },
        {
          label: 'Open Data Folder',
          click: () => shell.openPath(getDataDir())
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        {
          label: 'Toggle Developer Tools',
          accelerator: 'F12',
          click: () => mainWindow?.webContents.toggleDevTools()
        }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: `Server: http://127.0.0.1:${SERVER_PORT}`,
          enabled: false
        },
        { type: 'separator' },
        {
          label: 'Restart Local Server',
          click: async () => {
            stopEmbeddedServer();
            const ok = await startEmbeddedServer();
            if (ok && mainWindow) {
              mainWindow.loadURL(`http://127.0.0.1:${SERVER_PORT}`);
            }
          }
        },
        { type: 'separator' },
        {
          label: 'Online Documentation',
          click: () => shell.openExternal('https://github.com')
        }
      ]
    }
  ];

  // @ts-ignore
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// ─── IPC Handlers (kept for preload compatibility) ────────────────────────────

ipcMain.handle('switch-server', () => {
  // In offline mode, there's no external server to switch to.
  // Just reload the local server URL.
  if (mainWindow) {
    mainWindow.loadURL(`http://127.0.0.1:${SERVER_PORT}`);
  }
  return { ok: true };
});

ipcMain.handle('get-config', () => {
  return {
    lastServerUrl: `http://127.0.0.1:${SERVER_PORT}`,
    autoConnect: true,
    history: [`http://127.0.0.1:${SERVER_PORT}`],
    subnets: [],
    offlineMode: true
  };
});

ipcMain.handle('save-config', (_event, cfg) => {
  // Config saving is a no-op in offline mode; server is always local.
  return { ok: true };
});

ipcMain.handle('scan-lan', async () => {
  // No LAN scanning needed in offline mode.
  return [];
});

ipcMain.handle('test-server', async (_event, url) => {
  return { ok: url.includes('127.0.0.1') || url.includes('localhost') };
});

ipcMain.handle('connect-server', async (_event, { url }) => {
  if (mainWindow) {
    mainWindow.loadURL(url);
  }
  return { ok: true };
});

ipcMain.handle('close-app', () => app.quit());
ipcMain.handle('minimize-app', () => mainWindow?.minimize());
ipcMain.handle('maximize-app', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});

// ─── Printer IPC Handlers ────────────────────────────────────────────────────

ipcMain.handle('get-printers', async () => {
  if (!mainWindow) return [];
  try {
    const printers = await mainWindow.webContents.getPrintersAsync();
    return printers || [];
  } catch (err) {
    console.error('[Printer] Error fetching installed printers:', err);
    return [];
  }
});

ipcMain.handle('print-receipt', async (_event, options = {}) => {
  const {
    silent = false,
    deviceName = '',
    pageSize = '80mm',
    copies = 1,
    html = ''
  } = options;

  // Print standalone HTML in a hidden background BrowserWindow
  if (html) {
    return new Promise((resolve) => {
      const printWin = new BrowserWindow({
        show: false,
        width: 400,
        height: 600,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true
        }
      });

      const paperCss = pageSize === '58mm'
        ? '@page { size: 58mm auto; margin: 0; } body { width: 50mm; margin: 0 auto; padding: 2mm 1mm; }'
        : '@page { size: 80mm auto; margin: 0; } body { width: 72mm; margin: 0 auto; padding: 2mm 1mm; }';

      const fullHtml = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <style>
            * { box-sizing: border-box; }
            ${paperCss}
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
              font-size: 12px;
              color: #000;
              background: #fff;
              line-height: 1.35;
            }
          </style>
        </head>
        <body>
          ${html}
        </body>
        </html>
      `;

      printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(fullHtml)}`);

      printWin.webContents.on('did-finish-load', () => {
        const printOpts = {
          silent: Boolean(silent),
          printBackground: true,
          copies: Math.max(1, Number(copies) || 1),
          margins: { marginType: 'none' }
        };
        if (deviceName) {
          printOpts.deviceName = deviceName;
        }

        printWin.webContents.print(printOpts, (success, failureReason) => {
          printWin.close();
          resolve({ success, error: failureReason || null });
        });
      });
    });
  }

  // Otherwise print current main window
  if (!mainWindow) {
    return { success: false, error: 'Main window not ready' };
  }

  return new Promise((resolve) => {
    const printOpts = {
      silent: Boolean(silent),
      printBackground: true,
      copies: Math.max(1, Number(copies) || 1),
      margins: { marginType: 'none' }
    };
    if (deviceName) {
      printOpts.deviceName = deviceName;
    }

    mainWindow.webContents.print(printOpts, (success, failureReason) => {
      resolve({ success, error: failureReason || null });
    });
  });
});

// ─── App Lifecycle ────────────────────────────────────────────────────────────

app.whenReady().then(() => {
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  stopEmbeddedServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  stopEmbeddedServer();
});

// Ensure server is killed if the process itself is killed
process.on('exit', () => {
  stopEmbeddedServer();
});
