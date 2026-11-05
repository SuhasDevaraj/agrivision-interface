const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const notice = $('#workspaceToast');
let noticeTimer;
function toast(message) { notice.textContent = message; notice.classList.add('show'); clearTimeout(noticeTimer); noticeTimer = setTimeout(() => notice.classList.remove('show'), 3200); }
function readStore(key, fallback = []) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function writeStore(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
function safe(value) { return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch])); }
const viewTitles = { fields:'Field details', records:'Farm records', crop:'Crop analysis', services:'Market & services', assistant:'Assistant & memory', visual:'Visual workspace' };

function showView(name) {
  const key = viewTitles[name] ? name : 'fields';
  $$('.workspace-view').forEach(view => view.classList.toggle('hidden', view.id !== `view-${key}`));
  $$('.workspace-nav [data-view]').forEach(link => link.classList.toggle('active', link.dataset.view === key));
  $('#crumbName').textContent = viewTitles[key];
  if (location.hash !== `#${key}`) history.replaceState(null, '', `#${key}`);
  if (key === 'records') { renderActivities(); renderReminders(); }
  if (key === 'assistant') renderMemory();
  if (key === 'crop') renderObservations();
}
$$('.workspace-nav [data-view]').forEach(link => link.addEventListener('click', event => { event.preventDefault(); showView(link.dataset.view); }));
window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
showView(location.hash.slice(1) || 'fields');

const sampleFields = {
  A: { moisture: 38, path: 'M0 52 C50 46 68 60 110 56 S170 61 220 75 S270 70 330 85 S390 92 440 102 S500 92 550 116 S620 123 700 138' },
  B: { moisture: 29, path: 'M0 30 C50 39 68 40 110 48 S170 57 220 62 S270 83 330 74 S390 96 440 106 S500 116 550 129 S620 140 700 151' }
};
$$('[data-zone]').forEach(button => button.addEventListener('click', () => {
  $$('[data-zone]').forEach(item => item.classList.toggle('selected', item === button));
  const zone = sampleFields[button.dataset.zone]; $('#fieldMoisture').textContent = `${zone.moisture}%`; $('#moistureBar').style.width = `${zone.moisture}%`; $('#historyPath').setAttribute('d', zone.path);
}));

$('#editProfile').addEventListener('click', () => {
  const profile = { crop: $('#cropProfile').value.trim(), planting: $('#plantDate').value, soil: $('#soilType').value.trim(), stage: $('#growthStage').value.trim() };
  writeStore('agriFieldProfile', profile); toast('Field profile saved on this device.');
});
const storedProfile = readStore('agriFieldProfile', null);
if (storedProfile) { $('#cropProfile').value = storedProfile.crop || ''; $('#plantDate').value = storedProfile.planting || ''; $('#soilType').value = storedProfile.soil || ''; $('#growthStage').value = storedProfile.stage || ''; }
$('#soilReport').addEventListener('change', event => { $('#soilReportName').textContent = event.target.files[0]?.name || 'No report selected'; });

function renderActivities() {
  const rows = readStore('agriActivities');
  $('#activityRows').innerHTML = rows.length ? rows.map(item => `<tr><td>${safe(item.date)}</td><td>${safe(item.type)}</td><td>${safe(item.field)}</td><td>${safe(item.note)}</td></tr>`).join('') : '<tr><td colspan="4" class="empty-row">No activities recorded yet.</td></tr>';
}
$('#activityForm').addEventListener('submit', event => {
  event.preventDefault(); const rows = readStore('agriActivities');
  rows.unshift({ date: new Date().toLocaleDateString(), type: $('#activityType').value, field: $('#activityField').value, note: $('#activityNote').value.trim() });
  writeStore('agriActivities', rows); event.target.reset(); renderActivities(); toast('Activity saved locally.');
});
$('#clearRecords').addEventListener('click', () => { if (confirm('Clear all farm activities saved in this browser?')) { localStorage.removeItem('agriActivities'); renderActivities(); } });

function renderReminders() {
  const reminders = readStore('agriReminders');
  $('#reminderList').innerHTML = reminders.length ? reminders.map((item, index) => `<div class="local-row"><span><b>${safe(item.text)}</b><small>${safe(item.date)}</small></span><button data-remove-reminder="${index}" aria-label="Remove reminder">×</button></div>`).join('') : '<div class="empty-inline">No reminders yet.</div>';
}
$('#reminderForm').addEventListener('submit', event => {
  event.preventDefault(); const reminders = readStore('agriReminders'); reminders.unshift({ text: $('#reminderText').value.trim(), date: $('#reminderDate').value }); writeStore('agriReminders', reminders); event.target.reset(); renderReminders(); toast('Reminder saved on this device.');
});

$('#plantImage').addEventListener('change', event => {
  const file = event.target.files[0], preview = $('#imagePreview');
  if (!file) { preview.innerHTML = '<span>No image selected</span>'; return; }
  if (!file.type.startsWith('image/')) { toast('Choose an image file for the local preview.'); event.target.value = ''; return; }
  const url = URL.createObjectURL(file); preview.innerHTML = `<img alt="Selected plant or field image" src="${url}"><span>${safe(file.name)}</span>`;
  $('#analyzeImage').disabled = false;
});
$('#analyzeImage').addEventListener('click', () => toast('No image analysis service is connected. Your image remains in this browser.'));
$('#observationForm').addEventListener('submit', event => {
  event.preventDefault(); const items = readStore('agriObservations'); items.unshift({ zone: $('#observationZone').value, note: $('#observationText').value.trim(), stage: $('#observationStage').value.trim(), date: new Date().toLocaleDateString() }); writeStore('agriObservations', items); event.target.reset(); renderObservations(); toast('Observation saved locally.');
});
function renderObservations() {
  const items = readStore('agriObservations'); $('#observationList').innerHTML = items.length ? items.slice(0, 5).map(item => `<div class="local-row"><span><b>${safe(item.zone)} · ${safe(item.date)}</b><small>${safe(item.note)}${item.stage ? ` · ${safe(item.stage)}` : ''}</small></span></div>`).join('') : '<div class="empty-inline">No saved observations.</div>';
}

$('#marketForm').addEventListener('submit', event => { event.preventDefault(); $('#marketResult').textContent = `Query prepared for ${$('#marketCrop').value.trim()} near ${$('#marketLocation').value.trim()}. A connected source must return the market, reported range, unit, source and update time.`; });
$('#planningForm').addEventListener('submit', event => { event.preventDefault(); $('#planningResult').textContent = `Planning request prepared for ${$('#planCrop').value.trim()} with the context you entered. No crop suitability result is available until trusted local agronomy data is connected.`; });
$$('[data-notice]').forEach(button => button.addEventListener('click', () => toast(button.dataset.notice)));

$('#memoryToggle').checked = localStorage.getItem('agriSaveMemory') === 'true';
$('#memoryToggle').addEventListener('change', event => { localStorage.setItem('agriSaveMemory', String(event.target.checked)); toast(event.target.checked ? 'Future demo questions will be saved locally.' : 'Future questions will not be saved.'); renderMemory(); });
function renderMemory() {
  const entries = readStore('agriConversationMemory');
  $('#memoryList').innerHTML = entries.length ? entries.map(item => `<article class="memory-entry"><small>${safe(item.date)}</small><b>${safe(item.question)}</b><p>${safe(item.answer)}</p></article>`).join('') : '<div class="empty-state">No saved conversations.</div>';
}
$('#clearMemory').addEventListener('click', () => { if (confirm('Clear saved assistant history from this browser?')) { localStorage.removeItem('agriConversationMemory'); renderMemory(); } });
$('#clearAllLocal').addEventListener('click', () => {
  if (!confirm('Clear farm activities, reminders, observations, saved assistant history and field profile from this browser?')) return;
  ['agriActivities','agriReminders','agriObservations','agriConversationMemory','agriFieldProfile','agriSaveMemory'].forEach(key => localStorage.removeItem(key));
  $('#memoryToggle').checked = false;
  renderActivities(); renderReminders(); renderObservations(); renderMemory(); toast('Local AgriVision records cleared.');
});
$('#languageSetting').addEventListener('change', () => toast('Language preference applies when a speech service is connected.'));
$('#reminderList').addEventListener('click', event => {
  const button = event.target.closest('[data-remove-reminder]'); if (!button) return;
  const items = readStore('agriReminders'); items.splice(Number(button.dataset.removeReminder), 1); writeStore('agriReminders', items); renderReminders();
});

renderActivities(); renderReminders(); renderObservations(); renderMemory();
