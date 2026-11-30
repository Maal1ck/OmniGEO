/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Standalone offline license manager desktop application.
 */

const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const {fileURLToPath} = require('node:url');
const {app, BrowserWindow, dialog, ipcMain} = require('electron');
const {createSigningKeyPair, issueLicense, writeLicenseFile} = require('./issuer.cjs');

let signingKeyPem = null;

function isEd25519PrivateKey(pem) {
  const key = crypto.createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('The selected private key is not an Ed25519 key.');
  }
}

function registerHandlers() {
  ipcMain.handle('manager:select-key', async () => {
    try {
      const result = await dialog.showOpenDialog({
        title: 'Choose your private signing key',
        properties: ['openFile'],
        filters: [{name: 'PEM Private Key', extensions: ['pem', 'key']}, {name: 'All Files', extensions: ['*']}],
      });
      if (result.canceled || result.filePaths.length === 0) return {canceled: true};
      const selectedPath = result.filePaths[0];
      const keyPem = fs.readFileSync(selectedPath, 'utf8');
      isEd25519PrivateKey(keyPem);
      signingKeyPem = keyPem;
      return {canceled: false, keyPath: selectedPath};
    } catch (error) {
      return {canceled: false, error: `Could not use that signing key: ${error.message}`};
    }
  });

  ipcMain.handle('manager:create-key', async () => {
    try {
      const result = await dialog.showSaveDialog({
        title: 'Save private signing key',
        defaultPath: 'omnigeo-private.pem',
        filters: [{name: 'PEM Private Key', extensions: ['pem']}],
      });
      if (result.canceled || !result.filePath) return {canceled: true};
      const pair = createSigningKeyPair();
      fs.writeFileSync(result.filePath, pair.privateKey, {encoding: 'utf8', mode: 0o600});
      signingKeyPem = pair.privateKey;
      return {canceled: false, keyPath: result.filePath, publicKeyPem: pair.publicKey};
    } catch (error) {
      return {canceled: false, error: `Could not save the signing key: ${error.message}`};
    }
  });

  ipcMain.handle('manager:export-public-key', async (_event, publicKeyPem) => {
    if (typeof publicKeyPem !== 'string' || !publicKeyPem.includes('BEGIN PUBLIC KEY')) {
      return {error: 'There is no public key to export.'};
    }
    try {
      const result = await dialog.showSaveDialog({
        title: 'Export OmniGeo public key',
        defaultPath: 'omnigeo-public.pem',
        filters: [{name: 'PEM Public Key', extensions: ['pem']}],
      });
      if (result.canceled || !result.filePath) return {canceled: true};
      fs.writeFileSync(result.filePath, publicKeyPem, 'utf8');
      return {canceled: false, filePath: result.filePath};
    } catch (error) {
      return {canceled: false, error: `Could not export the public key: ${error.message}`};
    }
  });

  ipcMain.handle('manager:issue', async (_event, details) => {
    if (!signingKeyPem) {
      return {error: 'Choose or create a private signing key first.'};
    }

    try {
      const license = issueLicense({...details, privateKeyPem: signingKeyPem});
      const safeCustomer = String(license.customer).replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 60) || 'customer';
      const result = await dialog.showSaveDialog({
        title: 'Save OmniGeo license',
        defaultPath: `${safeCustomer}-${license.tier}.omnigeo-lic`,
        filters: [{name: 'OmniGeo License', extensions: ['omnigeo-lic']}],
      });
      if (result.canceled || !result.filePath) return {canceled: true};

      writeLicenseFile(license, result.filePath);
      return {
        canceled: false,
        licenseId: license.licenseId,
        licenseKey: license.licenseKey,
        outputPath: result.filePath,
        expiresAt: license.expiresAt,
      };
    } catch (error) {
      return {error: error.message};
    }
  });
}

async function createWindow() {
  const indexPath = path.join(__dirname, 'index.html');
  const window = new BrowserWindow({
    width: 900,
    height: 900,
    minWidth: 720,
    minHeight: 700,
    title: 'OmniGeo License Manager',
    backgroundColor: '#0d1413',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  window.webContents.on('will-navigate', (event, url) => {
    try {
      if (path.resolve(fileURLToPath(url)).toLowerCase() !== path.resolve(indexPath).toLowerCase()) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
  await window.loadFile(indexPath);
}

app.whenReady().then(() => {
  registerHandlers();
  return createWindow();
}).catch(error => {
  console.error('OmniGeo License Manager failed to start:', error);
  dialog.showErrorBox('License Manager could not start', error.message);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
