/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Minimal, explicit bridge for the standalone desktop app.
 */

const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('licenseManager', {
  selectKey: () => ipcRenderer.invoke('manager:select-key'),
  createKey: () => ipcRenderer.invoke('manager:create-key'),
  exportPublicKey: publicKeyPem => ipcRenderer.invoke('manager:export-public-key', publicKeyPem),
  issue: details => ipcRenderer.invoke('manager:issue', details),
});
