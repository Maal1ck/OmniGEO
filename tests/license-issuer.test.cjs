const assert = require('node:assert/strict');
const test = require('node:test');
const {createSigningKeyPair, issueLicense} = require('../electron/license-manager/issuer.cjs');
const {verifySignedLicenseKey} = require('../electron/licenseManager.cjs');

const now = new Date('2026-01-01T00:00:00.000Z');

test('issues a machine-bound annual license verified by the desktop license manager', () => {
  const {privateKey, publicKey} = createSigningKeyPair();
  const license = issueLicense({
    tier: 'annual',
    machineId: 'omni-7f3a-9c12-4b8e',
    customer: ' Example Org ',
    email: 'admin@example.com',
    days: 30,
    privateKeyPem: privateKey,
    now,
  });

  const verified = verifySignedLicenseKey(license.licenseKey, 'OMNI-7F3A-9C12-4B8E', now.getTime(), publicKey);
  assert.equal(verified.valid, true);
  assert.equal(verified.payload.customer, 'Example Org');
  assert.equal(verified.payload.email, 'admin@example.com');
  assert.equal(verified.payload.expiresAt, '2026-01-31T00:00:00.000Z');
});

test('supports an indefinite master license and rejects malformed issue details', () => {
  const {privateKey} = createSigningKeyPair();
  const license = issueLicense({
    tier: 'lifetime',
    machineId: '*',
    customer: 'Owner',
    privateKeyPem: privateKey,
    now,
  });

  assert.equal(license.expiresAt, null);
  assert.throws(() => issueLicense({
    tier: 'annual',
    machineId: 'not-a-machine',
    customer: 'Example',
    privateKeyPem: privateKey,
    now,
  }), /Machine ID/);
  assert.throws(() => issueLicense({
    tier: 'annual',
    machineId: '*',
    customer: 'Example',
    days: 0,
    privateKeyPem: privateKey,
    now,
  }), /duration/);
});
