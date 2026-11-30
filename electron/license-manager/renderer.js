const bridge = window.licenseManager;
const keyState = document.getElementById('key-state');
const keyPath = document.getElementById('key-path');
const keyNote = document.getElementById('new-key-note');
const publicKeyHolder = {value: ''};
const form = document.getElementById('license-form');
const issueButton = document.getElementById('issue');
const formMessage = document.getElementById('form-message');
const resultSection = document.getElementById('result');
const tierInput = document.getElementById('tier');
const daysInput = document.getElementById('days');
const durationField = document.getElementById('duration-field');

function setKeyReady(path, isNew) {
  keyState.textContent = 'Signing key ready';
  keyState.classList.add('ready');
  keyPath.textContent = path;
  keyNote.classList.toggle('hidden', !isNew);
}

document.getElementById('select-key').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  const result = await bridge.selectKey();
  button.disabled = false;
  if (result.canceled) return;
  if (result.error) {
    formMessage.textContent = result.error;
    formMessage.classList.remove('success');
    return;
  }
  formMessage.textContent = '';
  setKeyReady(result.keyPath, false);
  publicKeyHolder.value = '';
});

document.getElementById('create-key').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  const result = await bridge.createKey();
  button.disabled = false;
  if (result.canceled) return;
  if (result.error) {
    formMessage.textContent = result.error;
    formMessage.classList.remove('success');
    return;
  }
  publicKeyHolder.value = result.publicKeyPem;
  formMessage.textContent = '';
  setKeyReady(result.keyPath, true);
});

document.getElementById('export-public').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  const result = await bridge.exportPublicKey(publicKeyHolder.value);
  button.disabled = false;
  if (result.canceled) return;
  formMessage.textContent = result.error || `Public key exported to ${result.filePath}`;
  formMessage.classList.toggle('success', !result.error);
});

tierInput.addEventListener('change', () => {
  const isLifetime = tierInput.value === 'lifetime';
  durationField.classList.toggle('hidden', isLifetime);
  if (tierInput.value === 'trial' && daysInput.value === '365') daysInput.value = '14';
  if (tierInput.value === 'annual' && daysInput.value === '14') daysInput.value = '365';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!form.reportValidity()) return;

  issueButton.disabled = true;
  issueButton.textContent = 'Creating license…';
  formMessage.textContent = '';
  formMessage.classList.remove('success');
  resultSection.classList.add('hidden');

  const details = {
    tier: tierInput.value,
    machineId: document.getElementById('machine').value,
    customer: document.getElementById('customer').value,
    email: document.getElementById('email').value,
    days: tierInput.value === 'lifetime' ? undefined : daysInput.value,
  };
  const result = await bridge.issue(details);

  issueButton.disabled = false;
  issueButton.textContent = 'Create and save license';
  if (result.canceled) return;
  if (result.error) {
    formMessage.textContent = result.error;
    return;
  }

  document.getElementById('result-title').textContent = `License ${result.licenseId}`;
  document.getElementById('saved-path').textContent = `Saved to ${result.outputPath}`;
  document.getElementById('license-key').value = result.licenseKey;
  resultSection.classList.remove('hidden');
  formMessage.textContent = '';
});

document.getElementById('copy-key').addEventListener('click', async event => {
  const button = event.currentTarget;
  const message = document.getElementById('copy-message');
  try {
    await navigator.clipboard.writeText(document.getElementById('license-key').value);
    message.textContent = 'Activation key copied.';
    message.classList.add('success');
  } catch (error) {
    message.textContent = `Could not copy the key: ${error.message}`;
    message.classList.remove('success');
  }
  button.blur();
});
