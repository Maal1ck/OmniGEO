/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Ed25519 signing helpers for the license CLI and desktop app.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const LICENSE_PREFIX = 'OMNIGEO-LIC-V1';
const MACHINE_ID_PATTERN = /^OMNI-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/;

function toBase64Url(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function createSigningKeyPair() {
  return crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: {type: 'spki', format: 'pem'},
    privateKeyEncoding: {type: 'pkcs8', format: 'pem'},
  });
}

function issueLicense({tier, machineId, customer, email, days, privateKeyPem, now = new Date()}) {
  const normalizedTier = String(tier || '').toLowerCase();
  if (!['trial', 'annual', 'lifetime'].includes(normalizedTier)) {
    throw new Error('Tier must be trial, annual, or lifetime.');
  }

  const normalizedMachineId = String(machineId || '').trim().toUpperCase();
  if (normalizedMachineId !== '*' && !MACHINE_ID_PATTERN.test(normalizedMachineId)) {
    throw new Error('Machine ID must be OMNI-XXXX-XXXX-XXXX or * for any machine.');
  }

  const normalizedCustomer = String(customer || '').trim();
  if (!normalizedCustomer) {
    throw new Error('Customer or organization name is required.');
  }

  if (!privateKeyPem) {
    throw new Error('Choose a private signing key before issuing a license.');
  }

  let privateKey;
  try {
    privateKey = crypto.createPrivateKey(privateKeyPem);
  } catch (error) {
    throw new Error(`Could not read the private signing key: ${error.message}`);
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('The selected private key is not an Ed25519 key.');
  }

  const issuedAt = new Date(now);
  if (!Number.isFinite(issuedAt.getTime())) {
    throw new Error('Issue date is invalid.');
  }

  let expiresAt = null;
  if (normalizedTier !== 'lifetime') {
    const defaultDays = normalizedTier === 'trial' ? 14 : 365;
    const durationDays = days === undefined || days === '' ? defaultDays : Number(days);
    if (!Number.isSafeInteger(durationDays) || durationDays < 1) {
      throw new Error('License duration must be a whole number greater than zero.');
    }

    expiresAt = new Date(issuedAt.getTime() + durationDays * 24 * 60 * 60 * 1000).toISOString();
  }

  const licenseId = `LIC-${issuedAt.getUTCFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const payload = {
    v: 1,
    licenseId,
    tier: normalizedTier,
    customer: normalizedCustomer,
    ...(String(email || '').trim() ? {email: String(email).trim()} : {}),
    machineId: normalizedMachineId,
    issuedAt: issuedAt.toISOString(),
    expiresAt,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const signature = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKey);

  return {
    ...payload,
    licenseKey: `${LICENSE_PREFIX}.${payloadB64}.${toBase64Url(signature)}`,
  };
}

function writeLicenseFile(license, outputPath) {
  const fileContent = {
    product: 'OmniGeo Desktop',
    licenseId: license.licenseId,
    tier: license.tier,
    customer: license.customer,
    machineId: license.machineId,
    issuedAt: license.issuedAt,
    expiresAt: license.expiresAt,
    licenseKey: license.licenseKey,
  };
  fs.writeFileSync(path.resolve(outputPath), `${JSON.stringify(fileContent, null, 2)}\n`, 'utf8');
}

module.exports = {
  createSigningKeyPair,
  issueLicense,
  writeLicenseFile,
};
