const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const toast = $('#toast');
let toastTimer;
let cameraStream = null;
let capturedObjectUrl = null;
let activeMetric = 'moisture';
let zoom = 1;
let pollingTimer = null;
const sample = { moistureA:38, moistureB:29, soilTemperatureC:22.4, roomTemperatureC:27.8, lightLux:8240, raining:false, valves:{A:false,B:false}, motorRunning:false };
const farmData = { ...sample };
const roleState = { farm:false, lens:false, gesture:false };
const historyKey = 'agrivisionSensorHistoryV1';
const historySampleInterval = 5 * 60 * 1000;
let historyRecords = (() => {
  try {
    const value = JSON.parse(localStorage.getItem(historyKey) || '[]');
    return Array.isArray(value) ? value.filter(item => item && Number.isFinite(Date.parse(item.timestamp))).slice(-9000) : [];
  } catch { return []; }
})();
const metricMeta = {
  moisture:{ title:'Soil moisture', color:'#a6df70', min:15, max:55, unit:'%' },
  soilTemp:{ title:'Soil temperature', color:'#74b8e1', min:15, max:35, unit:'°C' },
  light:{ title:'Light level', color:'#e2c873', min:0, max:12000, unit:' lux' }
};
function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3400);
}
function formatNumber(value, digits = 0) {
  return Number(value).toLocaleString('en-IN', { maximumFractionDigits:digits, minimumFractionDigits:digits });
}
function setText(id, value) { const node = document.getElementById(id); if (node) node.textContent = value; }
function safeJson(value) { try { return JSON.parse(value); } catch { return null; } }
function readEndpoints() { return safeJson(localStorage.getItem('agriEspEndpoints') || '') || {farm:'',lens:'',gesture:'',brain:''}; }
function endpointFor(role) { return (readEndpoints()[role] || '').trim().replace(/\/+$/, ''); }
function showDate() {
  const now = new Date();
  setText('currentDate', now.toLocaleDateString('en-IN', { weekday:'short', day:'numeric', month:'short', year:'numeric' }));
  setText('todayLabel', now.toLocaleDateString('en-IN', { weekday:'long', month:'long', day:'numeric' }).toUpperCase());
}
function updateMetricView() {
  const avg = Math.round((Number(farmData.moistureA) + Number(farmData.moistureB)) / 2);
  setText('moistureAverage', formatNumber(avg));
  setText('moistureA', formatNumber(farmData.moistureA) + '%');
  setText('moistureB', formatNumber(farmData.moistureB) + '%');
  setText('mapMoistureA', formatNumber(farmData.moistureA) + '%');
  setText('mapMoistureB', formatNumber(farmData.moistureB) + '%');
  setText('controlMoistureA', formatNumber(farmData.moistureA) + '%');
  setText('controlMoistureB', formatNumber(farmData.moistureB) + '%');
  $('#moistureABar').style.width = Math.max(0, Math.min(100, farmData.moistureA)) + '%';
  $('#moistureBBar').style.width = Math.max(0, Math.min(100, farmData.moistureB)) + '%';
  setText('soilTemp', formatNumber(farmData.soilTemperatureC, 1));
  setText('roomTemp', formatNumber(farmData.roomTemperatureC, 1));
  setText('lightLux', formatNumber(farmData.lightLux));
  const rain = Boolean(farmData.raining);
  setText('rainState', rain ? 'Rain detected' : 'Dry');
  setText('rainNote', rain ? 'WET SENSOR' : 'NO RAIN DETECTED');
  setText('rainUpdated', roleState.farm ? 'Updated from farm ESP' : 'Sensor state · sample');
  $('#rainTrack').style.width = rain ? '78%' : '4%';
  updateAdvice();
  updateValves();
  drawChart();
}
function updateAdvice() {
  const threshold = window.moistureReviewThreshold ? window.moistureReviewThreshold() : 30;
  const low = [];
  if (Number(farmData.moistureA) < threshold) low.push('Zone A');
  if (Number(farmData.moistureB) < threshold) low.push('Zone B');
  if (low.length) {
    setText('adviceTitle', 'Review ' + low.join(' and ') + ' before watering');
    setText('adviceText', (roleState.farm ? 'Live soil readings are below ' : 'Sample soil readings are below ') + threshold + '% in ' + low.join(' and ') + '. Check local forecast and field conditions before deciding.');
  } else {
    setText('adviceTitle', 'Soil moisture is above the review point');
    setText('adviceText', (roleState.farm ? 'Both live zones' : 'Both sample zones') + ' are at or above the configured review point. Check the forecast and field conditions before watering.');
  }
  if (window.forecastWateringHint) {
    const forecastHint = window.forecastWateringHint();
    if (forecastHint) setText('adviceText', ($('#adviceText').textContent + ' ' + forecastHint).trim());
  }
}
function updateValves() {
  ['A','B'].forEach(zone => {
    const open = Boolean(farmData.valves?.[zone]);
    const state = $('#valveState' + zone);
    state.classList.toggle('open', open);
    state.innerHTML = '<i></i>' + (open ? 'Open' : 'Closed');
    const button = $('[data-valve="' + zone + '"]');
    button.textContent = open ? 'Close' : 'Open';
    button.disabled = !roleState.farm;
  });
  $('#motorButton').disabled = !roleState.farm;
  $('#motorButton').textContent = farmData.motorRunning ? 'Stop pump' : 'Start pump';
  setText('motorState', farmData.motorRunning ? 'Running · farm controller' : (roleState.farm ? 'Stopped · ready' : 'Stopped · controller not connected'));
  $('#stopAllButton').disabled = !roleState.farm;
}
function setRoleBadge(role, status, online) {
  const badge = $('#' + role + 'StatusBadge');
  if (!badge) return;
  badge.textContent = status;
  badge.classList.toggle('online', Boolean(online));
}
function updateConnectionView() {
  const onlineCount = Object.values(roleState).filter(Boolean).length;
  const farmOnline = roleState.farm;
  $('#dataState').classList.toggle('live', farmOnline);
  $('#dataState').innerHTML = '<i></i>' + (farmOnline ? 'LIVE SENSOR DATA' : 'SAMPLE DATA');
  $('#sidebarConnectionDot').classList.toggle('connected', onlineCount > 0);
  setText('sidebarConnection', farmOnline ? 'Farm ESP online' : (onlineCount ? onlineCount + ' ESP online' : 'Demo mode'));
  $('#irrigationLock').classList.toggle('online', farmOnline);
  setText('irrigationLock', farmOnline ? 'CONTROLLER ONLINE' : 'DEMO LOCKED');
  setText('footerDataNote', farmOnline ? 'Live sensors · farm controller online' : 'Sample readings · no farm ESP connection');
  if (farmOnline) {
    setText('soilTempNote', 'Farm controller · live');
    setText('roomTempNote', 'Farm ambient · live');
    setText('lightNote', 'Light sensor · live');
    setText('rainUpdated', 'Farm controller · live');
  } else {
    setText('soilTempNote', 'Root zone · sample');
    setText('roomTempNote', 'Farm ambient · sample');
    setText('lightNote', 'Light sensor · sample');
    setText('rainUpdated', 'Sensor state · sample');
  }
  $$('[data-valve]').forEach(button => button.disabled = !farmOnline);
  $('#motorButton').disabled = !farmOnline;
  $('#stopAllButton').disabled = !farmOnline;
  if (!farmOnline) { farmData.valves = {A:false,B:false}; farmData.motorRunning = false; }
  updateValves();
}
function parseMoisture(payload, zone) {
  const numeric = value => value === undefined || value === null || value === '' ? NaN : Number(value);
  const letter = zone;
  const lower = zone.toLowerCase();
  if (Array.isArray(payload.soilMoisture)) {
    const row = payload.soilMoisture.find(item => String(item.zone || item.id || '').toUpperCase().endsWith(letter));
    if (row) return numeric(row.value ?? row.percent ?? row.moisture);
  }
  if (payload.soilMoisture && !Array.isArray(payload.soilMoisture)) {
    const row = payload.soilMoisture[letter] ?? payload.soilMoisture[lower];
    if (row !== undefined) return numeric(typeof row === 'object' ? row.value ?? row.percent : row);
  }
  const key = letter === 'A' ? ['soilMoistureA','moistureA','zoneA'] : ['soilMoistureB','moistureB','zoneB'];
  for (const name of key) if (payload[name] !== undefined) return numeric(typeof payload[name] === 'object' ? payload[name].value ?? payload[name].percent : payload[name]);
  return undefined;
}
function normalizeHistoryRecord(input) {
  if (!input || typeof input !== 'object') return null;
  const source = input.sensors && typeof input.sensors === 'object' ? {...input,...input.sensors} : input;
  const timestamp = source.timestamp || source.recordedAt || source.createdAt || source.at || source.time || source.updatedAt;
  const date = timestamp ? new Date(timestamp) : null;
  if (!date || !Number.isFinite(date.getTime())) return null;
  const a = parseMoisture(source,'A'), b = parseMoisture(source,'B');
  const numeric = value => value === undefined || value === null || value === '' ? NaN : Number(value);
  const soil = numeric(source.soilTemperatureC ?? source.soilTempC ?? source.soilTemperature);
  const room = numeric(source.roomTemperatureC ?? source.roomTempC ?? source.roomTemperature);
  const lux = numeric(source.lightLux ?? source.lux ?? source.light);
  const rainValue = source.raining ?? source.rain;
  const record = {
    timestamp:date.toISOString(), moistureA:Number.isFinite(a) ? Math.max(0,Math.min(100,a)) : null,
    moistureB:Number.isFinite(b) ? Math.max(0,Math.min(100,b)) : null,
    soilTemperatureC:Number.isFinite(soil) ? soil : null,
    roomTemperatureC:Number.isFinite(room) ? room : null,
    lightLux:Number.isFinite(lux) ? lux : null,
    raining:rainValue === undefined ? null : (typeof rainValue === 'string' ? /wet|rain|true|1/i.test(rainValue) : Boolean(rainValue)),
    valves:source.valves && typeof source.valves === 'object' ? {A:Boolean(source.valves.A ?? source.valves.zoneA),B:Boolean(source.valves.B ?? source.valves.zoneB)} : null,
    motorRunning:source.motorRunning === undefined ? null : Boolean(source.motorRunning)
  };
  return [record.moistureA,record.moistureB,record.soilTemperatureC,record.roomTemperatureC,record.lightLux,record.raining].some(value => value !== null) ? record : null;
}
function persistHistory() {
  const cutoff = Date.now() - 31 * 24 * 60 * 60 * 1000;
  historyRecords = historyRecords
    .filter(item => Date.parse(item.timestamp) >= cutoff)
    .sort((a,b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
    .slice(-9000);
  try { localStorage.setItem(historyKey,JSON.stringify(historyRecords)); } catch { /* Keep current session usable if browser storage is full. */ }
  updateHistoryView();
  window.dispatchEvent(new CustomEvent('agri-history-updated'));
}
function mergeHistory(items) {
  if (!Array.isArray(items)) return 0;
  const byTime = new Map(historyRecords.map(item => [Date.parse(item.timestamp),item]));
  let added = 0;
  for (const item of items) {
    const record = normalizeHistoryRecord(item);
    if (!record) continue;
    const key = Date.parse(record.timestamp);
    if (!byTime.has(key)) added++;
    byTime.set(key,{...(byTime.get(key) || {}),...record});
  }
  historyRecords = [...byTime.values()];
  if (added) persistHistory();
  return added;
}
function recordFarmSample() {
  if (!roleState.farm) return;
  const latest = historyRecords.length ? Date.parse(historyRecords[historyRecords.length-1].timestamp) : 0;
  if (Date.now() - latest < historySampleInterval) return;
  mergeHistory([{
    timestamp:new Date().toISOString(), moistureA:farmData.moistureA, moistureB:farmData.moistureB,
    soilTemperatureC:farmData.soilTemperatureC, roomTemperatureC:farmData.roomTemperatureC,
    lightLux:farmData.lightLux, raining:farmData.raining, valves:farmData.valves, motorRunning:farmData.motorRunning
  }]);
}
function historyValue(record, metric) {
  if (metric === 'moisture') {
    const values = [record.moistureA,record.moistureB].filter(Number.isFinite);
    return values.length ? values.reduce((sum,value) => sum + value,0) / values.length : null;
  }
  return metric === 'soilTemp' ? record.soilTemperatureC : record.lightLux;
}
function updateHistoryView() {
  if (!$('#trendChart')) return;
  const day = 24 * 60 * 60 * 1000;
  const visible = historyRecords.filter(item => Date.parse(item.timestamp) >= Date.now() - 7 * day);
  const samples = visible.map(item => historyValue(item,activeMetric)).filter(Number.isFinite);
  const note = $('#historyStatus');
  if (note) note.textContent = samples.length
    ? 'Saved on this device · ' + samples.length + ' ESP readings in the past 7 days'
    : historyRecords.length
      ? 'No ' + metricMeta[activeMetric].title.toLowerCase() + ' readings are present in the saved history yet'
      : 'Automatic history begins when the farm ESP is online. Past ESP records are imported when its history API is available.';
  const now = new Date();
  ['chartDate1','chartDate2','chartDate3','chartDate4'].forEach((id,index) => {
    const date = new Date(now.getTime() - (6 - index * 2) * 24 * 60 * 60 * 1000);
    setText(id,date.toLocaleDateString('en-IN',{day:'numeric',month:'short'}));
  });
  drawChart();
}
window.getAgriSensorHistorySummary = (days = 7) => {
  const span = Math.max(1,Math.min(31,Number(days) || 7));
  const cutoff = Date.now() - span * 24 * 60 * 60 * 1000;
  const records = historyRecords.filter(item => Date.parse(item.timestamp) >= cutoff);
  const groups = new Map();
  const average = values => values.length ? Math.round(values.reduce((sum,value) => sum + value,0) / values.length * 10) / 10 : null;
  for (const record of records) {
    const date = record.timestamp.slice(0,10);
    if (!groups.has(date)) groups.set(date,[]);
    groups.get(date).push(record);
  }
  const daily = [...groups.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([date,rows]) => {
    const values = key => rows.map(row => row[key]).filter(Number.isFinite);
    const a = values('moistureA'), b = values('moistureB');
    return {
      date, readings:rows.length, zoneAMoistureAveragePercent:average(a), zoneAMoistureMinPercent:a.length ? Math.min(...a) : null,
      zoneBMoistureAveragePercent:average(b), zoneBMoistureMinPercent:b.length ? Math.min(...b) : null,
      soilTemperatureAverageC:average(values('soilTemperatureC')), roomTemperatureAverageC:average(values('roomTemperatureC')),
      lightAverageLux:average(values('lightLux')), rainDetectedReadings:rows.filter(row => row.raining === true).length
    };
  });
  return {source:'automatically saved ESP sensor readings; no manually entered history',periodDays:span,readingCount:records.length,firstReading:records[0]?.timestamp || null,lastReading:records.at(-1)?.timestamp || null,daily};
};
async function importControllerHistory() {
  const now = new Date();
  const today = [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  if (localStorage.getItem('agrivisionHistoryBackfillDate') === today) return;
  localStorage.setItem('agrivisionHistoryBackfillDate',today);
  try {
    const result = await apiRequest('farm','/api/history?days=30');
    const rows = result.samples || result.records || result.history || result.data;
    const added = mergeHistory(rows);
    if (added) notify('Imported ' + added + ' past sensor readings from the farm controller.');
  } catch { /* Older firmware may not offer stored history; live capture starts now. */ }
}
function applySensors(payload) {
  const a = parseMoisture(payload, 'A');
  const b = parseMoisture(payload, 'B');
  if (Number.isFinite(a)) farmData.moistureA = Math.max(0, Math.min(100, a));
  if (Number.isFinite(b)) farmData.moistureB = Math.max(0, Math.min(100, b));
  const soil = payload.soilTemperatureC ?? payload.soilTempC ?? payload.soilTemperature;
  const room = payload.roomTemperatureC ?? payload.roomTempC ?? payload.roomTemperature;
  const lux = payload.lightLux ?? payload.lux ?? payload.light;
  if (soil !== undefined && soil !== null && Number.isFinite(Number(soil))) farmData.soilTemperatureC = Number(soil);
  if (room !== undefined && room !== null && Number.isFinite(Number(room))) farmData.roomTemperatureC = Number(room);
  if (lux !== undefined && lux !== null && Number.isFinite(Number(lux))) farmData.lightLux = Number(lux);
  if (payload.raining !== undefined) farmData.raining = Boolean(payload.raining);
  else if (payload.rain !== undefined) farmData.raining = typeof payload.rain === 'string' ? /wet|rain/i.test(payload.rain) : Boolean(payload.rain);
  if (payload.valves) farmData.valves = {A:Boolean(payload.valves.A ?? payload.valves.zoneA),B:Boolean(payload.valves.B ?? payload.valves.zoneB)};
  if (payload.valveAOpen !== undefined) farmData.valves.A = Boolean(payload.valveAOpen);
  if (payload.valveBOpen !== undefined) farmData.valves.B = Boolean(payload.valveBOpen);
  if (payload.motorRunning !== undefined) farmData.motorRunning = Boolean(payload.motorRunning);
  updateMetricView();
}
function urlFor(role, path) {
  const base = endpointFor(role);
  if (!base) throw new Error('No endpoint saved for this controller.');
  const target = new URL(base);
  if (location.protocol === 'https:' && target.protocol !== 'https:') {
    throw new Error('The public dashboard is HTTPS; browsers block plain HTTP ESP addresses. Add a secure HTTPS bridge.');
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') throw new Error('Use an HTTP or HTTPS API address.');
  return new URL(path, target.href.endsWith('/') ? target.href : target.href + '/').href;
}
async function apiRequest(role, path, options = {}) {
  const url = urlFor(role, path);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers: options.body ? {'Content-Type':'application/json'} : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache:'no-store',
      signal:controller.signal
    });
    if (!response.ok) throw new Error('Controller returned ' + response.status + '. Check its API and CORS settings.');
    const type = response.headers.get('content-type') || '';
    if (!type.includes('application/json')) throw new Error('Controller API must return JSON.');
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Controller did not answer in time.');
    if (error instanceof TypeError) throw new Error('Could not reach the controller. Check its secure address, network and CORS settings.');
    throw error;
  } finally { clearTimeout(timer); }
}
async function pollRole(role) {
  if (!endpointFor(role)) { roleState[role] = false; return; }
  try {
    const status = await apiRequest(role, '/api/status');
    if (status.online === false) throw new Error('Controller reports offline.');
    if (role === 'farm') {
      const sensorPayload = await apiRequest(role, '/api/sensors');
      applySensors(sensorPayload);
      if (status.valves) farmData.valves = {A:Boolean(status.valves.A),B:Boolean(status.valves.B)};
      if (status.motorRunning !== undefined) farmData.motorRunning = Boolean(status.motorRunning);
      setRoleBadge('farm','ONLINE',true);
      setText('farmFirmware', status.firmware || status.deviceId || 'Farm controller');
      setText('farmLastSeen', status.updatedAt ? new Date(status.updatedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : 'just now');
      roleState.farm = true;
      recordFarmSample();
      importControllerHistory();
    } else if (role === 'lens') {
      const lensSensors = await apiRequest(role, '/api/sensors').catch(() => ({}));
      setRoleBadge('lens','ESP ONLINE',true);
      setText('lensFirmware', status.firmware || status.deviceId || (lensSensors.motionDetected ? 'Motion detected' : 'Controller ready'));
      setText('lensLastSeen', 'just now');
    } else {
      const motion = await apiRequest(role, '/api/sensors').catch(() => ({}));
      setRoleBadge('gesture','ESP ONLINE',true);
      setText('gestureFirmware', motion.motionDetected ? 'Motion detected' : (status.firmware || status.deviceId || 'Motion sensor ready'));
      setText('gestureLastSeen', 'just now');
    }
    roleState[role] = true;
  } catch (error) {
    roleState[role] = false;
    setRoleBadge(role, endpointFor(role) ? 'OFFLINE' : (role === 'lens' ? 'BROWSER AUDIO' : 'NOT CONNECTED'), false);
    setText(role + 'Firmware', endpointFor(role) ? error.message : (role === 'farm' ? 'Waiting for endpoint' : 'Optional ESP connection'));
    setText(role + 'LastSeen', '—');
  }
}
async function refreshControllers(showNotice = false) {
  const endpoints = readEndpoints();
  if (!endpoints.farm && !endpoints.lens && !endpoints.gesture) {
    roleState.farm = roleState.lens = roleState.gesture = false;
    setRoleBadge('farm','NOT CONNECTED',false);
    setRoleBadge('lens','BROWSER AUDIO',false);
    setRoleBadge('gesture','NOT CONNECTED',false);
    updateConnectionView();
    if (showNotice) notify('No ESP addresses are set. Open Connection setup to add your controller addresses.');
    return;
  }
  await Promise.all(['farm','lens','gesture'].map(pollRole));
  updateConnectionView();
  if (showNotice) notify(roleState.farm ? 'Farm controller connected. Live sensor data is on.' : 'No farm controller responded. Check the saved secure endpoint.');
}
function beginPolling() {
  if (pollingTimer) clearInterval(pollingTimer);
  if (Object.values(readEndpoints()).some(Boolean)) {
    refreshControllers(false);
    pollingTimer = setInterval(() => refreshControllers(false), 5000);
  } else {
    pollingTimer = null;
    refreshControllers(false);
  }
}
function openSettings() {
  const saved = readEndpoints();
  $('#farmEndpoint').value = saved.farm || '';
  $('#lensEndpoint').value = saved.lens || '';
  $('#gestureEndpoint').value = saved.gesture || '';
  $('#brainEndpoint').value = saved.brain || '';
  $('#deviceDialog').showModal();
}
$('#openDeviceSettings').addEventListener('click', openSettings);
$('#topDeviceSettings').addEventListener('click', openSettings);
$('#deviceSettingsInline').addEventListener('click', openSettings);
$('#cancelSettings').addEventListener('click', () => $('#deviceDialog').close());
$('#connectionForm').addEventListener('submit', async event => {
  event.preventDefault();
  const endpoints = {
    farm:$('#farmEndpoint').value.trim(),
    lens:$('#lensEndpoint').value.trim(),
    gesture:$('#gestureEndpoint').value.trim(),
    brain:$('#brainEndpoint').value.trim()
  };
  try {
    for (const value of Object.values(endpoints)) if (value && !/^https?:\/\//i.test(value)) throw new Error('Service addresses must start with https:// or http://.');
    localStorage.setItem('agriEspEndpoints', JSON.stringify(endpoints));
    $('#deviceDialog').close();
    beginPolling();
    await refreshControllers(true);
  } catch (error) { notify(error.message); }
});
$('#forgetEndpoints').addEventListener('click', () => {
  localStorage.removeItem('agriEspEndpoints');
  $('#farmEndpoint').value = ''; $('#lensEndpoint').value = ''; $('#gestureEndpoint').value = '';
  $('#brainEndpoint').value = '';
  roleState.farm = roleState.lens = roleState.gesture = false;
  setRoleBadge('farm','NOT CONNECTED',false); setRoleBadge('lens','BROWSER AUDIO',false); setRoleBadge('gesture','NOT CONNECTED',false);
  if (pollingTimer) clearInterval(pollingTimer);
  updateConnectionView();
  notify('Saved controller addresses were cleared from this browser.');
});
$('#refreshButton').addEventListener('click', () => refreshControllers(true));
$('#sidebarRefresh').addEventListener('click', () => refreshControllers(true));

async function sendFarmCommand(path, body) {
  if (!roleState.farm) { notify('Connect the farm controller before using irrigation controls.'); return null; }
  try { return await apiRequest('farm', path, {method:'POST',body}); }
  catch (error) { roleState.farm = false; updateConnectionView(); notify('Command was not sent: ' + error.message); return null; }
}
$$('[data-valve]').forEach(button => button.addEventListener('click', async () => {
  const zone = button.dataset.valve;
  const open = !farmData.valves[zone];
  if (open && !window.confirm('Open the Zone ' + zone + ' valve for up to 2 minutes? Check the field and water supply first. The controller must shut it automatically.')) return;
  const result = await sendFarmCommand('/api/valves/' + zone, {open, durationSeconds:open ? 120 : 0});
  if (!result) return;
  farmData.valves[zone] = result.open !== undefined ? Boolean(result.open) : open;
  if (result.motorRunning !== undefined) farmData.motorRunning = Boolean(result.motorRunning);
  updateValves();
  notify('Zone ' + zone + ' valve command confirmed by the controller.');
}));
$('#motorButton').addEventListener('click', async () => {
  const running = !farmData.motorRunning;
  if (running && !window.confirm('Start the irrigation pump? Confirm the correct zone is open and stay near the physical stop.')) return;
  const result = await sendFarmCommand('/api/motor', {running, durationSeconds:running ? 120 : 0});
  if (!result) return;
  farmData.motorRunning = result.running !== undefined ? Boolean(result.running) : running;
  updateValves();
  notify(farmData.motorRunning ? 'Pump started.' : 'Pump stopped.');
});
$('#stopAllButton').addEventListener('click', async () => {
  const result = await sendFarmCommand('/api/emergency-stop', {stop:true});
  if (!result) return;
  farmData.motorRunning = false; farmData.valves = {A:false,B:false};
  updateValves();
  notify('Stop command sent. Confirm the pump and valves physically stopped.');
});

function answerQuestion(question) {
  const q = question.toLowerCase();
  const origin = roleState.farm ? 'Live farm readings: ' : 'Sample readings: ';
  let answer;
  if (q.includes('soil temperature') || q.includes('root temperature')) answer = origin + 'soil temperature is ' + formatNumber(farmData.soilTemperatureC,1) + ' degrees Celsius.';
  else if (q.includes('room temperature') || q.includes('air temperature')) answer = origin + 'room temperature is ' + formatNumber(farmData.roomTemperatureC,1) + ' degrees Celsius.';
  else if (q.includes('light') || q.includes('lux')) answer = origin + 'the light sensor reads ' + formatNumber(farmData.lightLux) + ' lux.';
  else if (q.includes('rain')) answer = origin + (farmData.raining ? 'the rain sensor is detecting rain.' : 'the rain sensor is dry.') + (window.forecastWateringHint ? ' ' + window.forecastWateringHint() : ' Set your farm town in Weather for a forecast.');
  else if (q.includes('moisture') || q.includes('soil water')) answer = origin + 'Zone A is ' + formatNumber(farmData.moistureA) + ' percent and Zone B is ' + formatNumber(farmData.moistureB) + ' percent.';
  else if (q.includes('water') || q.includes('irrigat')) {
    const low = [];
    if (farmData.moistureA < 30) low.push('Zone A');
    if (farmData.moistureB < 30) low.push('Zone B');
    const threshold = window.moistureReviewThreshold ? window.moistureReviewThreshold() : 30;
    answer = origin + (low.length ? low.join(' and ') + ' are below the ' + threshold + ' percent review point. ' : 'both zones are above the ' + threshold + ' percent review point. ') + 'The rain sensor is ' + (farmData.raining ? 'wet' : 'dry') + '. ' + (window.forecastWateringHint ? window.forecastWateringHint() : 'Set your farm town in Weather for a forecast.') + ' I have not opened any valves.';
  } else if (q.includes('plant') || q.includes('disease') || q.includes('crop')) answer = 'Plant image review can capture and show a photo locally. An AI crop analysis service is not connected yet, so I cannot identify disease or crop quality.';
  else answer = 'I can report soil moisture, soil and room temperature, light, rain status, and irrigation state. Live answers need the farm ESP connection; crop analysis, forecast, market data and government services are not connected.';
  setText('responseText', answer);
  setText('voicePrompt', question);
  setText('voiceStatus', roleState.farm ? 'ANSWERED FROM LIVE SENSORS' : 'ANSWERED FROM SAMPLE DATA');
  const sensorQuestion = /soil temperature|root temperature|room temperature|air temperature|\blight\b|\blux\b|\brain sensor|is it raining|\bmoisture\b|soil water|\bvalve\b|\bpump\b|\bwater\b|irrigat/i.test(question);
  if (!sensorQuestion && window.askFarmBrain) {
    setText('voiceStatus','ASKING AGRIVISION FARM BRAIN');
    setText('responseText','Checking the configured farm brain and current sources…');
    window.askFarmBrain(question, {target:'assistant'});
  } else speak(answer);
  return answer;
}
$('#askForm').addEventListener('submit', event => {
  event.preventDefault();
  const question = $('#askInput').value.trim();
  if (!question) return;
  answerQuestion(question);
  $('#askInput').value = '';
});
$$('[data-question]').forEach(button => button.addEventListener('click', () => answerQuestion(button.dataset.question)));
$('#jumpAssistant').addEventListener('click', () => $('#assistant').scrollIntoView({behavior:'smooth',block:'center'}));
function speak(text) {
  if (window.speakFarmReply && window.speakFarmReply(text, () => speakInBrowser(text))) {
    setText('speakerStatus','Preparing AgriVision voice on this device');
    return;
  }
  speakInBrowser(text);
}
function speakInBrowser(text) {
  if (!('speechSynthesis' in window)) { setText('speakerStatus','Speech output is not available in this browser'); return; }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-IN';
  utterance.rate = 0.95;
  window.speechSynthesis.speak(utterance);
  setText('speakerStatus','Speaking through this device');
  utterance.onend = () => setText('speakerStatus','Voice replies use this device');
}
$('#testSpeaker').addEventListener('click', () => speak('AgriVision audio is ready on this device.'));
let recognition = null;
$('#micButton').addEventListener('click', () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { notify('This browser does not support voice input. Type your question below instead.'); return; }
  if (recognition) { recognition.abort(); recognition = null; }
  recognition = new SpeechRecognition();
  recognition.lang = 'en-IN';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  $('#voiceOrb').classList.add('listening');
  setText('voiceStatus','LISTENING');
  setText('voicePrompt','Say a short farm question');
  recognition.onresult = event => {
    const heard = event.results[0][0].transcript;
    setText('voicePrompt','“' + heard + '”');
    answerQuestion(heard);
  };
  recognition.onerror = event => {
    setText('voiceStatus','VOICE INPUT STOPPED');
    setText('voicePrompt',event.error === 'not-allowed' ? 'Allow microphone access, then tap again' : 'Try again or type your question');
    notify(event.error === 'not-allowed' ? 'Microphone access was not allowed.' : 'Could not hear that. You can type your question.');
  };
  recognition.onend = () => { $('#voiceOrb').classList.remove('listening'); if ($('#voiceStatus').textContent === 'LISTENING') setText('voiceStatus','READY WHEN YOU ARE'); };
  try { recognition.start(); }
  catch { $('#voiceOrb').classList.remove('listening'); notify('Voice input could not start. Check microphone access.'); }
});

function setCameraMode(mode) {
  const live = mode === 'live';
  const image = mode === 'image';
  $('#fieldIllustration').classList.toggle('hidden', live || image);
  $('#cameraVideo').classList.toggle('hidden', !live);
  $('#capturedImage').classList.toggle('hidden', !image);
  $('#cameraOverlay').classList.toggle('hidden', !live);
  $('#cameraEmpty').classList.toggle('hidden', live || image);
  setText('fieldMode', live ? 'LIVE CAMERA' : image ? 'LOCAL PHOTO' : 'FIELD MAP');
  setText('captureStatus', live ? 'Camera is on' : image ? 'Photo preview · stored on this device' : 'Camera is off');
  setText('cameraStatusBadge', live ? 'CAMERA ON' : image ? 'PHOTO READY' : 'CAMERA OFF');
}
async function startCamera() {
  $('#capturedImage').classList.add('hidden');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setCameraMode('empty');
    notify('Live camera needs a supported secure browser. Use Take photo on your phone instead.');
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    $('#cameraVideo').srcObject = cameraStream;
    setCameraMode('live');
    notify('Camera is on. The live preview stays in this browser.');
  } catch (error) {
    cameraStream = null;
    setCameraMode('empty');
    notify(error.name === 'NotAllowedError' ? 'Allow camera access in your browser, or use Take photo on your phone.' : 'Could not open the camera. Try Take photo on your phone.');
  }
}
function stopCamera() {
  if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
  cameraStream = null;
  $('#cameraVideo').srcObject = null;
  setCameraMode('map');
}
function captureFromVideo() {
  const video = $('#cameraVideo');
  if (!cameraStream || !video.videoWidth) { $('#phoneCameraInput').click(); return; }
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video,0,0);
  $('#capturedImage').src = canvas.toDataURL('image/jpeg',0.88);
  setCameraMode('image');
  notify('Photo captured locally. No image was uploaded or analysed.');
}
function showSelectedPhoto(file) {
  if (!file || !file.type.startsWith('image/')) { notify('Choose an image from your camera or photo library.'); return; }
  if (capturedObjectUrl) URL.revokeObjectURL(capturedObjectUrl);
  capturedObjectUrl = URL.createObjectURL(file);
  $('#capturedImage').src = capturedObjectUrl;
  setCameraMode('image');
  notify('Photo opened on this device. No image was uploaded or analysed.');
}
$('#startCamera').addEventListener('click', startCamera);
$('#deviceCameraAction').addEventListener('click', () => { $('#field').scrollIntoView({behavior:'smooth'}); startCamera(); });
$('#capturePhoto').addEventListener('click', captureFromVideo);
$('#phoneCameraButton').addEventListener('click', () => $('#phoneCameraInput').click());
$('#phoneCameraInput').addEventListener('change', event => { showSelectedPhoto(event.target.files[0]); event.target.value = ''; });
$('#stopCamera').addEventListener('click', stopCamera);
window.addEventListener('pagehide', () => { if (cameraStream) cameraStream.getTracks().forEach(track => track.stop()); });
function setZoom(next) {
  zoom = Math.max(1,Math.min(2.4,next));
  const target = !$('#cameraVideo').classList.contains('hidden') ? $('#cameraVideo') : !$('#capturedImage').classList.contains('hidden') ? $('#capturedImage') : $('#fieldIllustration');
  target.style.transform = 'scale(' + zoom + ')';
  target.style.transformOrigin = 'center center';
}
$('#zoomIn').addEventListener('click', () => setZoom(zoom + 0.2));
$('#zoomOut').addEventListener('click', () => setZoom(zoom - 0.2));
$('#fitView').addEventListener('click', () => setZoom(1));

function drawChart() {
  const canvas = $('#trendChart');
  if (!canvas) return;
  const box = canvas.getBoundingClientRect();
  if (box.width < 5 || box.height < 5) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(box.width * ratio);
  canvas.height = Math.round(box.height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio,ratio);
  const width = box.width, height = box.height;
  const meta = metricMeta[activeMetric];
  const records = historyRecords.filter(item => Date.parse(item.timestamp) >= Date.now() - 7 * 24 * 60 * 60 * 1000);
  const source = records.map(item => ({time:Date.parse(item.timestamp),value:historyValue(item,activeMetric)})).filter(item => Number.isFinite(item.value));
  const stride = Math.max(1,Math.ceil(source.length / 60));
  const values = source.filter((item,index) => index % stride === 0 || index === source.length - 1);
  ctx.clearRect(0,0,width,height);
  ctx.strokeStyle = '#2a372e';
  ctx.lineWidth = 1;
  for (let i=0;i<4;i++) {
    const y = 4 + (height - 8) * i / 3;
    ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(width,y); ctx.stroke();
  }
  if (!values.length) return;
  const points = values.map((item,index) => ({
    x:Math.max(2,Math.min(width - 2,(item.time - (Date.now() - 7 * 24 * 60 * 60 * 1000)) / (7 * 24 * 60 * 60 * 1000) * (width - 4) + 2)),
    y:height - 5 - (Math.max(meta.min,Math.min(meta.max,item.value))-meta.min)/(meta.max-meta.min)*(height-12)
  }));
  if (points.length > 1) {
    const fill = ctx.createLinearGradient(0,0,0,height);
    fill.addColorStop(0,meta.color + '48'); fill.addColorStop(1,meta.color + '00');
    ctx.beginPath(); points.forEach((point,index) => index ? ctx.lineTo(point.x,point.y) : ctx.moveTo(point.x,point.y));
    ctx.lineTo(width-2,height); ctx.lineTo(2,height); ctx.closePath(); ctx.fillStyle=fill; ctx.fill();
    ctx.beginPath(); points.forEach((point,index) => index ? ctx.lineTo(point.x,point.y) : ctx.moveTo(point.x,point.y));
    ctx.strokeStyle=meta.color; ctx.lineWidth=2; ctx.lineJoin='round'; ctx.lineCap='round'; ctx.stroke();
  }
  const last=points[points.length-1];
  ctx.beginPath(); ctx.arc(last.x,last.y,3.2,0,Math.PI*2); ctx.fillStyle=meta.color; ctx.fill();
}
$$('[data-metric]').forEach(button => button.addEventListener('click', () => {
  activeMetric = button.dataset.metric;
  $$('[data-metric]').forEach(item => item.classList.toggle('selected',item===button));
  const meta = metricMeta[activeMetric];
  setText('chartLegendName',meta.title);
  const mid=(meta.min+meta.max)/2;
  setText('chartYTop',formatNumber(meta.max) + meta.unit);
  setText('chartYMid',formatNumber(mid) + meta.unit);
  setText('chartYBottom',formatNumber(meta.min) + meta.unit);
  drawChart();
  updateHistoryView();
}));
$$('.nav-link[href^="#"]').forEach(link => link.addEventListener('click', () => {
  $$('.nav-link').forEach(item => item.classList.toggle('active',item===link));
}));
window.addEventListener('resize',drawChart);
showDate();
updateMetricView();
updateConnectionView();
updateHistoryView();
beginPolling();
