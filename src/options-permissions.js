import { t } from './i18n.js';
import { hasAllSites, setAllSites } from './permissions.js';

async function setUpAllSites () {
  const box = document.getElementById('allSites');
  box.checked = await hasAllSites();
  box.addEventListener('input', (event) => event.stopPropagation());
  box.addEventListener('change', async () => {
    box.checked = await setAllSites(box.checked).catch(() => hasAllSites());
  });
}

function setUpMicPermission () {
  const card = document.getElementById('mic-permission');
  if (location.hash !== '#microphone') {
    return;
  }
  card.hidden = false;
  card.scrollIntoView({ block: 'start' });
  const status = document.getElementById('mic-status');
  document.getElementById('mic-allow').addEventListener('click', async () => {
    let granted = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      granted = true;
    } catch {
      granted = false;
    }
    status.hidden = false;
    status.textContent = t(granted ? 'voice.permissionGranted' : 'voice.permissionBlocked');
    status.classList.toggle('is-blocked', !granted);
  });
}

export function mountPermissions () {
  setUpMicPermission();
  setUpAllSites();
}
