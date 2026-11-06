(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const API_DEFAULT = 'https://agrivision-brain.onrender.com';
  const memoryKey = 'agrivisionFarmMemoryV1';
  const profileKey = 'agrivisionFarmProfileV1';
  const weatherKey = 'agrivisionWeatherLocationV1';
  const dailyUpdateKey = 'agrivisionDailyUpdateV1';
  let forecast = null;
  let apiHealth = null;
  let droneObjectUrl = null;
  let dailyUpdateInFlight = false;

  const parse = (value, fallback) => { try { return JSON.parse(value) ?? fallback; } catch { return fallback; } };
  const getProfile = () => parse(localStorage.getItem(profileKey), {});
  const getMemory = () => parse(localStorage.getItem(memoryKey), []);
  function apiBase() {
    const endpoints = parse(localStorage.getItem('agriEspEndpoints'), {});
    return String(endpoints.brain || API_DEFAULT).trim().replace(/\/+$/, '');
  }
  function putText(node, value) { if (node) node.textContent = value; }
  function serviceStatus(id, text, live = false) {
    const node = document.getElementById(id);
    if (!node) return;
    node.textContent = text;
    node.classList.toggle('live', live);
  }
  function currentContext(extra = {}) {
    const sensors = typeof farmData === 'undefined' ? {} : {
      source:roleState.farm ? 'live ESP readings' : 'sample data',
      zoneAMoisturePercent:farmData.moistureA,
      zoneBMoisturePercent:farmData.moistureB,
      soilTemperatureC:farmData.soilTemperatureC,
      roomTemperatureC:farmData.roomTemperatureC,
      lightLux:farmData.lightLux,
      rainSensorWet:farmData.raining,
      valves:farmData.valves,
      pumpRunning:farmData.motorRunning
    };
    return { sensors, fieldProfile:getProfile(), forecast:forecast ? {
      location:forecast.location,
      currentTemperatureC:forecast.current.temperature_2m,
      rainChanceNext24HoursPercent:forecast.rainChance24,
      nextRainWindow:forecast.nextRain,
      updatedAt:forecast.updatedAt,
      note:'Forecast estimates are uncertain.'
    } : null, localDate:new Date().toLocaleDateString('en-IN'), ...extra };
  }

  async function checkBrain() {
    try {
      const response = await fetch(apiBase() + '/health', { signal:AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('service offline');
      apiHealth = await response.json();
      serviceStatus('planServiceState',apiHealth.aiReady ? 'AI READY' : 'AI KEY NEEDED',apiHealth.aiReady);
      serviceStatus('marketState',apiHealth.marketReady ? 'LIVE DATA READY' : 'OFFICIAL DATA SOURCE',apiHealth.marketReady);
      if (apiHealth.voiceReady) putText($('#speakerStatus'),'AgriVision voice is ready; browser speech is the backup');
    } catch {
      apiHealth = null;
      serviceStatus('planServiceState','AI SERVICE OFFLINE');
      serviceStatus('marketState','OFFICIAL DATA SOURCE');
    }
  }

  function renderAnswer(node, data) {
    if (!node) return;
    node.replaceChildren();
    const paragraph = document.createElement('div');
    paragraph.textContent = data.answer || data.error || 'No answer was returned.';
    node.append(paragraph);
    for (const citation of data.citations || []) {
      const link = document.createElement('a');
      link.href = citation.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = citation.title || citation.url;
      node.append(link);
    }
  }

  function localDayKey() {
    const now = new Date();
    return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  }
  function showDailyUpdate(data) {
    if (!data) return;
    renderAnswer($('#dailyUpdateResult'),data);
    putText($('#dailyUpdateStatus'),'Server update · ' + new Date(data.updatedAt || Date.now()).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}));
  }
  async function refreshDailyUpdate(force = false) {
    if (dailyUpdateInFlight) return;
    let saved = parse(localStorage.getItem(dailyUpdateKey),null);
    const today = localDayKey();
    if (!force && saved?.date === today && saved.answer) {
      showDailyUpdate(saved);
      return;
    }
    if (!force && localStorage.getItem('agrivisionDailyUpdateAttemptDate') === today) return;
    const summary = window.getAgriSensorHistorySummary?.(7);
    if (!summary?.readingCount) {
      putText($('#dailyUpdateStatus'),'Waiting for automatically recorded ESP sensor readings');
      if (force) putText($('#dailyUpdateResult'),'No recorded ESP history is available yet. Connect the farm controller; AgriVision will collect sensor readings automatically and build this update from them.');
      return;
    }
    if (!apiHealth) await checkBrain();
    if (!apiHealth?.aiReady) {
      putText($('#dailyUpdateStatus'),'The secure AI service needs its key before it can prepare updates');
      if (force) putText($('#dailyUpdateResult'),'The farm server is reachable, but its AI provider key is not configured. Sensor history continues saving on this device.');
      return;
    }
    dailyUpdateInFlight = true;
    localStorage.setItem('agrivisionDailyUpdateAttemptDate',today);
    putText($('#dailyUpdateStatus'),'Reviewing recent farm readings with the secure server…');
    const context = currentContext({sensorHistory:summary});
    const question = 'Prepare today’s concise AgriVision farm update from the supplied automatic sensor-history records for the past ' + summary.periodDays + ' days. Report any moisture pattern in Zones A and B separately, soil-temperature context and observed rain readings, then give practical checks for today. The history is aggregated by day; mention its reading count and date coverage. Clearly say when there are too few days or readings for a reliable trend. Use the supplied farm profile and forecast only when present. Do not use manually written diary notes as sensor evidence, invent field conditions, claim irrigation was performed, or give unverified crop, disease, price, scheme or subsidy claims.';
    try {
      const data = await askBrain(question,{target:$('#dailyUpdateResult'),context});
      if (data) {
        saved = {date:today,updatedAt:new Date().toISOString(),answer:data.answer,citations:data.citations || []};
        localStorage.setItem(dailyUpdateKey,JSON.stringify(saved));
        showDailyUpdate(saved);
      } else putText($('#dailyUpdateStatus'),'The server could not prepare today’s update · tap Refresh update to try again');
    } finally { dailyUpdateInFlight = false; }
  }
  $('#refreshDailyUpdate').addEventListener('click',() => refreshDailyUpdate(true));
  window.addEventListener('agri-history-updated',() => refreshDailyUpdate(false));

  async function askBrain(question, options = {}) {
    const target = options.target === 'assistant' ? $('#assistantResponse #responseText') : options.target;
    if (target && options.target !== 'assistant') putText(target,'Checking current information…');
    try {
      const response = await fetch(apiBase() + '/api/brain', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ question, context:options.context || currentContext(), image:options.image || undefined }),
        signal:AbortSignal.timeout(100000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'The farm-brain service is not ready.');
      if (options.target === 'assistant') {
        putText($('#responseText'),data.answer);
        putText($('#voiceStatus'),'ANSWERED BY AGRIVISION FARM BRAIN');
        if (data.citations?.length) {
          const statusLine = document.createElement('small');
          statusLine.className = 'answer-source-count';
          statusLine.textContent = 'Sources: ' + data.citations.map(item => item.title).join(' · ');
          const responseBox = $('#assistantResponse');
          responseBox.querySelector('.answer-source-count')?.remove();
          responseBox.append(statusLine);
        }
        const browserFallback = () => {
          if (window.speechSynthesis && 'SpeechSynthesisUtterance' in window) {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(data.answer);
            utterance.lang = 'en-IN'; utterance.rate = 0.95;
            utterance.onstart = () => putText($('#speakerStatus'),'Speaking through this device');
            utterance.onend = () => putText($('#speakerStatus'),'Voice replies use this device');
            window.speechSynthesis.speak(utterance);
          }
        };
        if (window.speakFarmReply) window.speakFarmReply(data.answer,browserFallback);
        else browserFallback();
      } else renderAnswer(target,data);
      return data;
    } catch (error) {
      const message = error.name === 'TimeoutError' ? 'That request took too long. Try again.' : (error.message || 'The secure AI service is not available yet.');
      if (options.target === 'assistant') {
        putText($('#responseText'),message + ' Sensor readings remain available locally.');
        putText($('#voiceStatus'),'FARM BRAIN NOT CONNECTED');
      } else if (target) putText(target,message);
      return null;
    }
  }
  window.askFarmBrain = askBrain;

  window.speakFarmReply = (text, fallback) => {
    if (!apiHealth?.voiceReady) return false;
    fetch(apiBase() + '/api/tts',{ method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text}),signal:AbortSignal.timeout(50000) })
      .then(response => { if (!response.ok) throw new Error('voice service unavailable'); return response.blob(); })
      .then(blob => {
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        audio.play().then(() => putText($('#speakerStatus'),'Speaking with AgriVision voice')).catch(() => { URL.revokeObjectURL(url); fallback?.(); });
      })
      .catch(() => fallback?.());
    return true;
  };

  function formatWeatherCode(code) {
    const codes = {0:'Clear sky',1:'Mostly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Icy fog',51:'Light drizzle',53:'Drizzle',55:'Heavy drizzle',61:'Light rain',63:'Rain',65:'Heavy rain',71:'Light snow',73:'Snow',75:'Heavy snow',80:'Rain showers',81:'Showers',82:'Heavy showers',95:'Thunderstorm',96:'Thunderstorm with hail',99:'Severe thunderstorm'};
    return codes[code] || 'Forecast loaded';
  }
  function forecastWateringHint() {
    if (!forecast) return '';
    const chance = forecast.rainChance24;
    if (chance == null) return 'Forecast rain probability is unavailable; check current local weather before watering.';
    if (chance >= 60) return 'Forecast: rain probability reaches ' + chance + '% in the next 24 hours. Consider rechecking soil and forecast later; rain is not guaranteed.';
    if (chance >= 30) return 'Forecast: rain probability reaches ' + chance + '% in the next 24 hours. The forecast is uncertain; recheck before watering.';
    return 'Forecast rain probability is low (' + chance + '% maximum in the next 24 hours), but confirm field conditions before watering.';
  }
  window.forecastWateringHint = forecastWateringHint;
  window.checkFarmBrainService = checkBrain;
  $('#connectionForm').addEventListener('submit',() => setTimeout(checkBrain,400));

  function pairingToken() {
    let token = localStorage.getItem('agrivisionPhonePairTokenV1');
    if (!token) {
      const bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      token = [...bytes].map(value => value.toString(16).padStart(2,'0')).join('');
      localStorage.setItem('agrivisionPhonePairTokenV1',token);
    }
    return token;
  }
  function phoneDisplayLink() {
    const link = new URL('/hologram.html',location.origin);
    link.searchParams.set('farm',pairingToken());
    link.searchParams.set('api',apiBase());
    return link.href;
  }
  $('#sharePhoneDisplay').addEventListener('click',async () => {
    const url = phoneDisplayLink();
    try {
      if (navigator.share) await navigator.share({title:'AgriVision phone field display',text:'Open this link on the phone mounted behind the acrylic sheet.',url});
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); notify('Phone display link copied. Open it on the phone.'); }
      else prompt('Open this phone display link on your phone:',url);
    } catch (error) { if (error.name !== 'AbortError') prompt('Open this phone display link on your phone:',url); }
  });
  async function pushPhoneDisplay() {
    if (typeof roleState === 'undefined' || !roleState.farm || typeof farmData === 'undefined') return;
    const sensors = {
      moistureA:farmData.moistureA,moistureB:farmData.moistureB,
      soilTemperatureC:farmData.soilTemperatureC,roomTemperatureC:farmData.roomTemperatureC,
      lightLux:farmData.lightLux,raining:farmData.raining,valves:farmData.valves,
      motorRunning:farmData.motorRunning,moistureThreshold:window.moistureReviewThreshold()
    };
    try {
      await fetch(apiBase()+'/api/display/'+pairingToken(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sensors}),signal:AbortSignal.timeout(6000)});
    } catch { /* Phone pairing retries on the next refresh. */ }
  }
  setInterval(pushPhoneDisplay,12000);
  pushPhoneDisplay();

  async function loadWeather(place) {
    const state = $('#weatherState');
    putText(state,'LOOKING UP PLACE');
    try {
      const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
      geoUrl.searchParams.set('name',place);
      geoUrl.searchParams.set('count','1');
      geoUrl.searchParams.set('language','en');
      geoUrl.searchParams.set('format','json');
      const geoResponse = await fetch(geoUrl,{signal:AbortSignal.timeout(18000)});
      if (!geoResponse.ok) throw new Error('Could not search for that place.');
      const geo = await geoResponse.json();
      const location = geo.results?.[0];
      if (!location) throw new Error('No matching town found. Try adding the district or state.');
      const weatherUrl = new URL('https://api.open-meteo.com/v1/forecast');
      weatherUrl.searchParams.set('latitude',location.latitude);
      weatherUrl.searchParams.set('longitude',location.longitude);
      weatherUrl.searchParams.set('current','temperature_2m,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m');
      weatherUrl.searchParams.set('hourly','precipitation_probability,precipitation,temperature_2m');
      weatherUrl.searchParams.set('forecast_days','3');
      weatherUrl.searchParams.set('timezone','auto');
      const weatherResponse = await fetch(weatherUrl,{signal:AbortSignal.timeout(18000)});
      if (!weatherResponse.ok) throw new Error('The public forecast service did not respond.');
      const data = await weatherResponse.json();
      const hours = data.hourly?.time || [];
      const currentIndex = Math.max(0,hours.findIndex(time => time >= data.current?.time));
      const nextIndexes = hours.map((_,index) => index).filter(index => index >= currentIndex && index < currentIndex + 24);
      const probabilities = nextIndexes.map(index => data.hourly?.precipitation_probability?.[index]).filter(Number.isFinite);
      const maxChance = probabilities.length ? Math.max(...probabilities) : null;
      const nextRainIndex = nextIndexes.find(index => Number(data.hourly?.precipitation_probability?.[index] || 0) >= 40 || Number(data.hourly?.precipitation?.[index] || 0) >= 0.3);
      forecast = {
        location: [location.name,location.admin1,location.country].filter(Boolean).join(', '),
        coordinates:{latitude:location.latitude,longitude:location.longitude},
        current:data.current,
        rainChance24:maxChance,
        nextRain:nextRainIndex === undefined ? 'No likely rain window in next 24 h' : new Date(hours[nextRainIndex]).toLocaleString('en-IN',{weekday:'short',hour:'numeric',minute:'2-digit'}),
        updatedAt:new Date().toISOString()
      };
      localStorage.setItem(weatherKey,JSON.stringify({place,forecast}));
      putText($('#weatherTemp'),Math.round(data.current.temperature_2m) + '°C');
      putText($('#weatherSummary'),formatWeatherCode(data.current.weather_code) + ' · ' + location.name);
      putText($('#weatherToday'),formatWeatherCode(data.current.weather_code) + ' · ' + data.current.relative_humidity_2m + '% humidity');
      putText($('#rainNext24'),maxChance == null ? 'Unavailable' : maxChance + '% max chance');
      putText($('#nextRainTime'),forecast.nextRain);
      putText($('#weatherUpdated'),'Forecast for ' + forecast.location + ' · updated ' + new Date(forecast.updatedAt).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'}) + '. Town-level location sent to Open-Meteo. Forecast is uncertain.');
      putText(state,'FORECAST LOADED');
      state.classList.add('live');
      if (typeof updateAdvice === 'function') updateAdvice();
      return forecast;
    } catch (error) {
      forecast = null;
      putText(state,'FORECAST UNAVAILABLE');
      state.classList.remove('live');
      putText($('#weatherUpdated'),error.message || 'Check your internet connection and try again.');
      putText($('#weatherTemp'),'--°');
      putText($('#weatherSummary'),'Forecast unavailable');
      if (typeof updateAdvice === 'function') updateAdvice();
      return null;
    }
  }
  $('#weatherForm').addEventListener('submit',event => {
    event.preventDefault();
    const place = $('#farmLocation').value.trim();
    if (place.length < 2) { notify('Enter your farm town or village.'); return; }
    loadWeather(place);
  });
  $('#weatherReload').addEventListener('click',() => {
    const place = $('#farmLocation').value.trim();
    if (place) loadWeather(place); else notify('Enter your farm town or village first.');
  });
  const savedWeather = parse(localStorage.getItem(weatherKey),null);
  if (savedWeather?.place) { $('#farmLocation').value = savedWeather.place; loadWeather(savedWeather.place); }

  const thresholdInput = $('#moistureThreshold');
  const storedProfile = getProfile();
  for (const [key,id] of [['crop','planCrop'],['area','planArea'],['areaUnit','planAreaUnit'],['soilType','planSoil'],['soilPh','planPh'],['soilNotes','soilNotes'],['moistureThreshold','moistureThreshold']]) {
    if (storedProfile[key] !== undefined && $( '#' + id)) $('#' + id).value = storedProfile[key];
  }
  if ($('#memoryDate')) $('#memoryDate').value = new Date().toISOString().slice(0,10);
  window.moistureReviewThreshold = () => {
    const value = Number(getProfile().moistureThreshold || thresholdInput?.value || 30);
    return Number.isFinite(value) && value >= 1 && value <= 99 ? value : 30;
  };
  function updateZoneReview() {
    if (typeof farmData === 'undefined') return;
    const threshold = window.moistureReviewThreshold();
    for (const zone of ['A','B']) {
      const value = Number(farmData['moisture' + zone]);
      const low = value < threshold;
      putText($('#zoneReview' + zone),(roleState.farm ? 'Live sensor · ' : 'Sample reading · ') + value + '% moisture · review point ' + threshold + '%');
      putText($('#zoneStatus' + zone),low ? 'REVIEW' : 'ABOVE POINT');
      $('#zoneStatus' + zone).style.color = low ? '#e4bc75' : '#9fcf93';
    }
  }
  setInterval(updateZoneReview,2000);
  thresholdInput.addEventListener('change',() => {
    const profile = getProfile(); profile.moistureThreshold = window.moistureReviewThreshold();
    localStorage.setItem(profileKey,JSON.stringify(profile));
    if (typeof updateAdvice === 'function') updateAdvice();
  });
  if (typeof updateAdvice === 'function') updateAdvice();
  $('#cropPlanForm').addEventListener('submit',async event => {
    event.preventDefault();
    const profile = {
      crop:$('#planCrop').value.trim(), area:$('#planArea').value,
      areaUnit:$('#planAreaUnit').value, soilType:$('#planSoil').value.trim(),
      soilPh:$('#planPh').value, soilNotes:$('#soilNotes').value.trim(),
      moistureThreshold:window.moistureReviewThreshold(), location:$('#farmLocation').value.trim()
    };
    localStorage.setItem(profileKey,JSON.stringify(profile));
    const question = `Build a cautious crop-planning review for ${profile.crop}. Farm area: ${profile.area || 'not entered'} ${profile.areaUnit}. Soil type: ${profile.soilType || 'not entered'}; pH: ${profile.soilPh || 'not measured'}; soil test/season notes: ${profile.soilNotes || 'none'}. Farm location: ${profile.location || 'not entered'}. Include what is still missing, seasonal/weather considerations, official local sources and a clear note that this is planning guidance, not a guarantee.`;
    await askBrain(question,{target:$('#cropPlanResult')});
  });

  function drawMemory() {
    const list = $('#memoryList');
    const entries = getMemory();
    list.replaceChildren();
    if (!entries.length) { putText(list,'No farm notes saved on this device yet.'); return; }
    for (const entry of entries.slice(0,40)) {
      const card = document.createElement('article'); card.className = 'memory-entry';
      const header = document.createElement('header');
      const label = document.createElement('span'); label.textContent = entry.type + ' · ' + entry.date;
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove'; remove.setAttribute('aria-label','Remove farm note');
      remove.addEventListener('click',() => { localStorage.setItem(memoryKey,JSON.stringify(getMemory().filter(item => item.id !== entry.id))); drawMemory(); });
      const note = document.createElement('p'); note.textContent = entry.text;
      header.append(label,remove); card.append(header,note); list.append(card);
    }
  }
  function addMemory(type,text,date = new Date().toISOString().slice(0,10)) {
    const clean = String(text || '').trim();
    if (!clean) return false;
    const entries = getMemory();
    entries.unshift({id:globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2),type,date,text:clean,createdAt:new Date().toISOString()});
    localStorage.setItem(memoryKey,JSON.stringify(entries.slice(0,100)));
    drawMemory();
    return true;
  }
  window.addFarmMemory = addMemory;
  $('#memoryForm').addEventListener('submit',event => {
    event.preventDefault();
    if (addMemory($('#memoryType').value,$('#memoryText').value,$('#memoryDate').value || undefined)) {
      $('#memoryText').value = ''; notify('Farm note saved on this device.');
    }
  });
  $('#saveQuality').addEventListener('click',() => {
    if (addMemory('Harvest quality',$('#qualityNote').value)) { $('#qualityNote').value = ''; notify('Quality note added to farm memory.'); }
    else notify('Add a quality note first.');
  });
  $('#droneNoteForm').addEventListener('submit',event => {
    event.preventDefault();
    if (addMemory('Drone field review',$('#droneNote').value)) { $('#droneNote').value = ''; notify('Drone review note saved on this device.'); }
    else notify('Add a short drone review note first.');
  });
  drawMemory();

  $('#schemeForm').addEventListener('submit',async event => {
    event.preventDefault();
    const place = $('#schemePlace').value.trim();
    const crop = $('#schemeCrop').value.trim();
    const question = `Find current official Indian government agriculture schemes, crop insurance and verified subsidy information for a farmer growing ${crop || 'crop not provided'} in ${place || 'location not provided'}. Give source links, application dates if stated, eligibility details only if verified, and say to check local authorities before applying.`;
    await askBrain(question,{target:$('#schemeResult')});
  });
  $('#marketForm').addEventListener('submit',async event => {
    event.preventDefault();
    const result = $('#marketResult'); putText(result,'Requesting the official mandi-price feed…');
    const url = new URL(apiBase() + '/api/market');
    url.searchParams.set('commodity',$('#marketCrop').value.trim());
    if ($('#marketStateInput').value.trim()) url.searchParams.set('state',$('#marketStateInput').value.trim());
    if ($('#marketDistrict').value.trim()) url.searchParams.set('district',$('#marketDistrict').value.trim());
    try {
      const response = await fetch(url,{signal:AbortSignal.timeout(30000)});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Official price feed unavailable.');
      result.replaceChildren();
      if (!data.records?.length) { putText(result,'The official feed returned no matching mandi records. Check the spelling, market or date.'); return; }
      for (const row of data.records.slice(0,12)) {
        const item = document.createElement('div'); item.className = 'market-record';
        const name = document.createElement('b'); name.textContent = [row.commodity,row.variety,row.market].filter(Boolean).join(' · ') || 'Mandi record';
        const price = document.createElement('span');
        price.textContent = '₹' + (row.min_price ?? '—') + ' – ₹' + (row.max_price ?? '—') + ' · modal ₹' + (row.modal_price ?? '—') + ' / quintal';
        const meta = document.createElement('small'); meta.textContent = [row.district,row.state,row.arrival_date || row.date].filter(Boolean).join(' · ');
        item.append(name,price,meta); result.append(item);
      }
      const source = document.createElement('small'); source.textContent = 'Source: ' + (data.source || 'data.gov.in / AGMARKNET') + ' · retrieved ' + new Date(data.updatedAt).toLocaleString('en-IN') + '. Wholesale modal price is not a guaranteed farm-gate offer.';
      result.append(source);
    } catch (error) { putText(result,error.name === 'TimeoutError' ? 'The official data request timed out. Try again or open the dataset link.' : error.message + ' The official dataset link below remains available.'); }
  });

  let selectedDroneFile = null;
  $('#droneInput').addEventListener('change',event => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (droneObjectUrl) URL.revokeObjectURL(droneObjectUrl);
    droneObjectUrl = URL.createObjectURL(file); selectedDroneFile = file;
    const preview = $('#dronePreview'); preview.replaceChildren(); preview.classList.remove('hidden');
    const media = document.createElement(file.type.startsWith('video/') ? 'video' : 'img');
    media.src = droneObjectUrl;
    if (media.tagName === 'VIDEO') { media.controls = true; media.playsInline = true; }
    else media.alt = 'Drone image preview stored locally';
    preview.append(media);
    putText($('#droneNote'),'Review file: ' + file.name);
    notify('Drone file opened locally. It has not been uploaded.');
  });

  async function compressPhoto() {
    const image = $('#capturedImage');
    if (!image || image.classList.contains('hidden') || !image.src) throw new Error('Take or choose a plant photo first.');
    if (!image.complete) await new Promise((resolve,reject) => { image.onload=resolve; image.onerror=reject; });
    const maxSide = 1400; const ratio = Math.min(1,maxSide / Math.max(image.naturalWidth,image.naturalHeight));
    const canvas = document.createElement('canvas'); canvas.width = Math.round(image.naturalWidth * ratio); canvas.height = Math.round(image.naturalHeight * ratio);
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',0.78);
  }
  $('#analyzePhoto').addEventListener('click',async () => {
    const status = $('#photoAnalysisState'); const result = $('#photoAnalysisResult');
    try {
      const image = await compressPhoto();
      result.classList.remove('hidden'); putText(result,'Sending this selected photo to the configured AI provider for a first-pass review…');
      putText(status,'Image is sent only after this button is tapped.');
      const details = prompt('Add crop name and symptom details if you know them (optional):','');
      const data = await askBrain('Review this plant/produce photo for visible crop-health concerns, pest signs or quality observations. Crop/details supplied by farmer: ' + (details || 'not supplied') + '. Separate visible evidence from uncertainty; do not prescribe pesticides. Explain safe next inspection steps and when a local agriculture expert should confirm.',{target:result,image});
      if (data) putText(status,'AI review complete · not a confirmed diagnosis.');
    } catch (error) { result.classList.remove('hidden'); putText(result,error.message); }
  });
  const photo = $('#capturedImage');
  function syncHoloPhoto() {
    const holoPhoto = $('#holoPhoto');
    if (!photo?.classList.contains('hidden') && photo.src) {
      holoPhoto.src = photo.src; holoPhoto.classList.remove('hidden'); putText($('#holoFeedLabel'),'Selected photo · on device');
      $('#analyzePhoto').disabled = false;
    } else {
      holoPhoto.removeAttribute('src'); holoPhoto.classList.add('hidden'); putText($('#holoFeedLabel'),'Illustrative map'); $('#analyzePhoto').disabled = true;
    }
  }
  new MutationObserver(syncHoloPhoto).observe(photo,{attributes:true,attributeFilter:['class','src']});
  photo.addEventListener('load',syncHoloPhoto);

  const overlay = $('#holoOverlay'), scene = $('#holoScene'), stage = $('#holoStage');
  let scale = 1, rotation = 0, offsetX = 0, offsetY = 0, drag = null, pinch = null;
  const pointers = new Map();
  function drawHolo() {
    scene.style.transform = `translate(${offsetX}px,${offsetY}px) scale(${scale}) rotate(${rotation}deg)`;
    if (typeof farmData !== 'undefined') {
      putText($('#holoMoistureA'),Math.round(farmData.moistureA) + '%');
      putText($('#holoMoistureB'),Math.round(farmData.moistureB) + '%');
    }
  }
  function openHolo() { overlay.classList.remove('hidden'); document.body.style.overflow='hidden'; drawHolo(); $('#holoClose').focus(); }
  function closeHolo() { overlay.classList.add('hidden'); document.body.style.overflow=''; $('#holoOpen').focus(); }
  $('#holoOpen').addEventListener('click',openHolo);
  $('#holoNavButton').addEventListener('click',openHolo);
  $('#holoClose').addEventListener('click',closeHolo);
  overlay.addEventListener('click',event => { if (event.target === overlay) closeHolo(); });
  document.addEventListener('keydown',event => { if (event.key === 'Escape' && !overlay.classList.contains('hidden')) closeHolo(); });
  $('#holoZoomIn').addEventListener('click',() => {scale=Math.min(3,scale+0.15);drawHolo()});
  $('#holoZoomOut').addEventListener('click',() => {scale=Math.max(0.65,scale-0.15);drawHolo()});
  $('#holoRotateLeft').addEventListener('click',() => {rotation-=15;drawHolo()});
  $('#holoRotateRight').addEventListener('click',() => {rotation+=15;drawHolo()});
  $('#holoReset').addEventListener('click',() => {scale=1;rotation=0;offsetX=0;offsetY=0;drawHolo()});
  const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  stage.addEventListener('pointerdown',event => {
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY}); stage.setPointerCapture(event.pointerId);
    stage.classList.add('panning');
    if (pointers.size === 1) drag={x:event.clientX-offsetX,y:event.clientY-offsetY};
    if (pointers.size === 2) {
      const [a,b]=[...pointers.values()]; pinch={distance:distance(a,b),scale}; drag=null;
    }
  });
  stage.addEventListener('pointermove',event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if (pointers.size > 1 && pinch) { const [a,b]=[...pointers.values()]; scale=Math.max(.65,Math.min(3,pinch.scale*distance(a,b)/Math.max(1,pinch.distance))); drawHolo(); }
    else if (drag) { offsetX=event.clientX-drag.x; offsetY=event.clientY-drag.y; drawHolo(); }
  });
  const pointerEnd = event => { pointers.delete(event.pointerId); if (pointers.size < 2) pinch=null; if (!pointers.size) {drag=null;stage.classList.remove('panning')} else { const p=[...pointers.values()][0]; drag={x:p.x-offsetX,y:p.y-offsetY}; } };
  stage.addEventListener('pointerup',pointerEnd); stage.addEventListener('pointercancel',pointerEnd);
  stage.addEventListener('wheel',event => { event.preventDefault(); scale=Math.max(.65,Math.min(3,scale+(event.deltaY < 0 ? .08 : -.08))); drawHolo(); },{passive:false});
  setInterval(drawHolo,3500);

  checkBrain().then(() => refreshDailyUpdate(false));
})();
