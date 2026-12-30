import { t, translatePage } from './language.js';

translatePage();
const button = document.querySelector('#install-app');
const status = document.querySelector('#install-status');
let installation;

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installation = event;
  button.hidden = false;
});

button.addEventListener('click', async () => {
  if (!installation) return;
  const prompt = installation;
  installation = undefined;
  button.hidden = true;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === 'accepted') showInstalled();
  } catch {
    // The browser menu remains available.
  }
});

function showInstalled() {
  button.hidden = true;
  status.hidden = false;
  status.textContent = t('Aplikácia je nainštalovaná.', 'App installed.');
}

window.addEventListener('appinstalled', showInstalled);
if (matchMedia('(display-mode: standalone)').matches) showInstalled();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
