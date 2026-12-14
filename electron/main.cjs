const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {fileURLToPath} = require('node:url');
const {app, BrowserWindow, dialog, ipcMain, safeStorage, shell} = require('electron');
const {createLicenseManager} = require('./licenseManager.cjs');

const appName = 'OmniGeo by Maodo — Geospatial Batch Processing Workbench';
let licenseManager = null;

function getFileGdbExporterPath() {
  const platformFolder = process.platform;
  const executableName = process.platform === 'win32' ? 'FileGdbExporter.exe' : 'FileGdbExporter';
  const resourcesRoot = app.isPackaged
    ? process.resourcesPath
    : path.join(app.getAppPath(), 'resources');
  return path.join(resourcesRoot, 'filegdb-exporter', platformFolder, executableName);
}

async function exportFileGdb(request) {
  if (!request || !Array.isArray(request.datasets) || request.datasets.length === 0) {
    throw new Error('File Geodatabase export requires at least one dataset.');
  }

  const executablePath = getFileGdbExporterPath();
  if (!fs.existsSync(executablePath)) {
    throw new Error(`The bundled GDAL File Geodatabase exporter is missing for ${process.platform}. Rebuild the desktop app with the FileGDB runtime.`);
  }

  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'omnigeo-filegdb-'));
  const inputPath = path.join(tempDir, 'request.json');
  const outputPath = path.join(tempDir, 'output.zip');

  try {
    await fs.promises.writeFile(inputPath, JSON.stringify(request), 'utf8');
    const result = await new Promise((resolve, reject) => {
      const child = spawn(executablePath, ['--input', inputPath, '--output', outputPath], {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => {
        stderr = `${stderr}${chunk}`.slice(-12000);
      });
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({code, signal, stderr}));
    });

    if (result.code !== 0) {
      const reason = result.stderr.trim() || `Exporter exited with signal ${result.signal || 'unknown'}.`;
      throw new Error(`GDAL File Geodatabase export failed: ${reason}`);
    }

    return new Uint8Array(await fs.promises.readFile(outputPath));
  } finally {
    await fs.promises.rm(tempDir, {recursive: true, force: true});
  }
}

function openExternalUrl(value) {
  const url = new URL(value);
  if (url.protocol === 'https:' || url.protocol === 'http:') {
    void shell.openExternal(url.href).catch(error => {
      console.error(`Could not open external URL: ${url.href}`, error);
    });
  }
}

function registerIpcHandlers() {
  licenseManager = createLicenseManager({
    userDataPath: app.getPath('userData'),
    safeStorage,
  });

  ipcMain.handle('license:get-status', () => {
    return licenseManager.getStatus();
  });

  ipcMain.handle('license:activate', (_event, rawKey) => {
    return licenseManager.activateLicense(rawKey);
  });

  ipcMain.handle('license:start-trial', () => {
    return licenseManager.startLocalTrial();
  });

  ipcMain.handle('license:deactivate', () => {
    return licenseManager.deactivateLicense();
  });

  ipcMain.handle('license:import-file', async (event) => {
    const ownerWindow = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(ownerWindow || undefined, {
      title: 'Import OmniGeo License File',
      properties: ['openFile'],
      filters: [
        {name: 'OmniGeo License Files', extensions: ['omnigeo-lic', 'lic', 'txt', 'json']},
        {name: 'All Files', extensions: ['*']},
      ],
    });

    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return {ok: false, canceled: true, error: null, status: licenseManager.getStatus()};
    }

    try {
      const content = fs.readFileSync(result.filePaths[0], 'utf8');
      return licenseManager.activateLicense(content);
    } catch (err) {
      return {
        ok: false,
        canceled: false,
        error: `Could not read license file: ${err.message}`,
        status: licenseManager.getStatus(),
      };
    }
  });

  ipcMain.handle('filegdb:export', (_event, request) => exportFileGdb(request));
}

async function createWindow() {
  const indexPath = path.join(app.getAppPath(), 'dist', 'index.html');
  const preloadPath = path.join(__dirname, 'preload.cjs');
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1024,
    minHeight: 700,
    title: appName,
    backgroundColor: '#0D1413',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({url}) => {
    openExternalUrl(url);
    return {action: 'deny'};
  });

  window.webContents.on('will-navigate', (event, value) => {
    let url;
    try {
      url = new URL(value);
    } catch (error) {
      event.preventDefault();
      console.error(`Blocked invalid navigation URL: ${value}`, error);
      return;
    }

    if (
      url.protocol === 'file:' &&
      path.resolve(fileURLToPath(url)).toLowerCase() === indexPath.toLowerCase()
    ) {
      return;
    }

    event.preventDefault();
    openExternalUrl(url.href);
  });

  try {
    await window.loadFile(indexPath);
  } catch (error) {
    console.error(`Could not load the OmniGeo workbench: ${indexPath}`, error);
    dialog.showErrorBox(
      'OmniGeo could not start',
      `The workbench could not be loaded from:\n${indexPath}\n\n${error.message}`,
    );
    window.close();
  }
}

app.whenReady().then(() => {
  registerIpcHandlers();
  void createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
}).catch(error => {
  console.error('OmniGeo failed to initialize:', error);
  dialog.showErrorBox('OmniGeo could not start', error.message);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
