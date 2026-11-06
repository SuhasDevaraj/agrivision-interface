import http from 'node:http';
import { URL } from 'node:url';

const PORT = Number(process.env.PORT || 10000);
const ALLOWED_ORIGINS = new Set((process.env.AGRI_ALLOWED_ORIGINS || 'https://agrivision-interface.onrender.com,http://localhost:8000,http://127.0.0.1:8000').split(',').map(value => value.trim()).filter(Boolean));
const WINDOW_MS = 15 * 60 * 1000;
const limits = new Map();
const MAX_BODY = 7 * 1024 * 1024;
const MODEL = process.env.OPENAI_MODEL || 'gpt-5.4-mini';
const displayStates = new Map();

function reply(response, status, value, extraHeaders = {}) {
  response.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', ...extraHeaders });
  response.end(JSON.stringify(value));
}

function rateAllowed(request, bucket, maximum, dailyMaximum) {
  const forwarded = String(request.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const address = forwarded || request.socket.remoteAddress || 'unknown';
  const key = bucket + ':' + address;
  const now = Date.now();
  const current = limits.get(key);
  if (!current || current.until <= now) {
    limits.set(key, { count:1, until:now + WINDOW_MS });
    return true;
  }
  if (current.count >= maximum) return false;
  current.count += 1;
  const day = new Date().toISOString().slice(0,10);
  const dailyKey = 'daily:' + bucket + ':' + day;
  const daily = limits.get(dailyKey) || { count:0, until:Date.now() + 24 * 60 * 60 * 1000 };
  if (dailyMaximum && daily.count >= dailyMaximum) return false;
  daily.count += 1;
  limits.set(dailyKey,daily);
  return true;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request is too large.'), { status:413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('Request must contain JSON.'), { status:400 })); }
    });
    request.on('error', reject);
  });
}

function collectCitations(response) {
  const citations = [];
  for (const item of response?.output || []) {
    for (const content of item.content || []) {
      for (const annotation of content.annotations || []) {
        if (annotation.type === 'url_citation' && annotation.url && !citations.some(item => item.url === annotation.url)) {
          citations.push({ title:annotation.title || annotation.url, url:annotation.url });
        }
      }
    }
  }
  return citations.slice(0, 8);
}

const farmInstructions = `You are AgriVision, a cautious and helpful assistant for a farmer. Answer the farmer's actual question in clear, practical language. Answer ordinary non-agriculture questions too; do not force unrelated questions into a farm context. Use web search for current facts, daily updates and claims that may have changed, and cite relevant sources. For farm matters, prefer official agricultural, meteorological, government and market sources. Clearly distinguish measured sensor readings, automatically recorded sensor history, forecasts, general guidance and assumptions. Treat sample sensor readings as sample data. Do not invent sensor data, prices, scheme eligibility, subsidies, product quality grades or diagnoses. A plant photo supports preliminary screening only; recommend a qualified local agriculture professional for confirmation. Never prescribe a pesticide, dosage or treatment that is not verified on an applicable official label. Irrigation recommendations are advisory only: do not claim you actuated a valve or pump. Consider rain forecast uncertainty, crop and soil context, sensor calibration and both zones. If critical details are missing, say what is needed. For government assistance, provide the official link and say that location, crop, season and eligibility must be confirmed. Keep answers concise, and include source links when web results were used.`;

async function handleBrain(body) {
  if (!process.env.OPENAI_API_KEY) return { status:503, error:'The secure AI service has no OPENAI_API_KEY configured yet.' };
  const question = String(body.question || '').trim().slice(0, 6000);
  if (!question) return { status:400, error:'Add a question first.' };
  const context = body.context && typeof body.context === 'object' ? JSON.stringify(body.context).slice(0, 9000) : '{}';
  const content = [{ type:'input_text', text:`Farmer question: ${question}\n\nFarm context supplied by the dashboard (may contain sample data): ${context}` }];
  if (body.image) {
    const image = String(body.image);
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 6 * 1024 * 1024) return { status:400, error:'Use a JPEG, PNG or WebP image smaller than 4 MB.' };
    content.push({ type:'input_image', image_url:image, detail:'auto' });
  }
  const upstream = await fetch('https://api.openai.com/v1/responses', {
    method:'POST',
    headers:{ 'Authorization':'Bearer ' + process.env.OPENAI_API_KEY, 'Content-Type':'application/json' },
    body:JSON.stringify({
      model:MODEL,
      instructions:farmInstructions,
      input:[{ role:'user', content }],
      tools:[{ type:'web_search' }],
      max_output_tokens:750
    }),
    signal:AbortSignal.timeout(90000)
  });
  if (!upstream.ok) {
    const code = upstream.status;
    return { status:502, error:code === 401 ? 'The AI provider rejected the saved key. Check the key in the Render service settings.' : code === 429 ? 'The AI provider is rate limited or has no available usage. Try later or check its billing settings.' : 'The AI provider could not answer right now.' };
  }
  const data = await upstream.json();
  const answer = String(data.output_text || '').trim();
  if (!answer) return { status:502, error:'The AI service returned an empty answer. Try again.' };
  return { status:200, answer, citations:collectCitations(data), model:MODEL };
}

async function handleMarket(url) {
  const apiKey = process.env.DATA_GOV_API_KEY;
  const resourceId = process.env.DATA_GOV_RESOURCE_ID;
  if (!apiKey || !resourceId) return { status:503, error:'Live mandi prices need DATA_GOV_API_KEY and DATA_GOV_RESOURCE_ID in the secure service settings.' };
  const commodity = (url.searchParams.get('commodity') || '').trim().slice(0,80);
  if (!commodity) return { status:400, error:'Enter a commodity name.' };
  const upstreamUrl = new URL('https://api.data.gov.in/resource/' + encodeURIComponent(resourceId));
  upstreamUrl.searchParams.set('api-key', apiKey);
  upstreamUrl.searchParams.set('format', 'json');
  upstreamUrl.searchParams.set('limit', '25');
  for (const [parameter, field] of [['state','state'],['district','district'],['commodity','commodity']]) {
    const value = (url.searchParams.get(parameter) || '').trim().slice(0,80);
    if (value) upstreamUrl.searchParams.set('filters[' + field + ']', value);
  }
  const upstream = await fetch(upstreamUrl, { signal:AbortSignal.timeout(25000) });
  if (!upstream.ok) return { status:502, error:'The official mandi data service did not return a result. Try again or open the official dataset.' };
  const data = await upstream.json();
  return { status:200, records:Array.isArray(data.records) ? data.records : [], count:Number(data.count || data.records?.length || 0), source:'data.gov.in / AGMARKNET', updatedAt:new Date().toISOString() };
}

async function handleVoice(body, response) {
  const key = process.env.ELEVENLABS_API_KEY;
  const voiceId = process.env.ELEVENLABS_VOICE_ID;
  if (!key || !voiceId) return reply(response, 503, { error:'ElevenLabs voice needs ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID in the secure service settings.' });
  const text = String(body.text || '').trim().slice(0,2500);
  if (!text) return reply(response,400,{ error:'There is no reply text to speak.' });
  const upstream = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(voiceId) + '?output_format=mp3_44100_128', {
    method:'POST', headers:{ 'xi-api-key':key, 'Content-Type':'application/json', 'Accept':'audio/mpeg' },
    body:JSON.stringify({ text, model_id:process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2' }),
    signal:AbortSignal.timeout(45000)
  });
  if (!upstream.ok) return reply(response,502,{ error:'ElevenLabs could not create audio. Check the saved key, voice ID and account usage.' });
  response.writeHead(200,{ 'Content-Type':'audio/mpeg', 'Cache-Control':'no-store' });
  response.end(Buffer.from(await upstream.arrayBuffer()));
}

const server = http.createServer(async (request, response) => {
  const origin = request.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply(response,403,{ error:'This website is not allowed to use the AgriVision service.' });
  const cors = origin ? { 'Access-Control-Allow-Origin':origin, 'Vary':'Origin', 'Access-Control-Allow-Methods':'GET,POST,OPTIONS', 'Access-Control-Allow-Headers':'Content-Type' } : {};
  if (request.method === 'OPTIONS') { response.writeHead(204,cors); return response.end(); }
  const url = new URL(request.url,'http://localhost');
  if (request.method === 'GET' && url.pathname === '/health') return reply(response,200,{ ok:true, service:'AgriVision secure farm brain', model:MODEL, aiReady:Boolean(process.env.OPENAI_API_KEY), voiceReady:Boolean(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID), marketReady:Boolean(process.env.DATA_GOV_API_KEY && process.env.DATA_GOV_RESOURCE_ID), timestamp:new Date().toISOString() },cors);
  try {
    const displayMatch = url.pathname.match(/^\/api\/display\/([A-Za-z0-9_-]{24,80})$/);
    if (displayMatch && request.method === 'GET') {
      if (!rateAllowed(request,'display-read',240,30000)) return reply(response,429,{ error:'Display refresh limit reached.' },cors);
      const state = displayStates.get(displayMatch[1]);
      if (!state || state.expiresAt < Date.now()) { displayStates.delete(displayMatch[1]); return reply(response,404,{ error:'Waiting for the laptop dashboard to share live sensor readings.' },cors); }
      return reply(response,200,{ online:true, sensors:state.sensors, updatedAt:new Date(state.updatedAt).toISOString() },cors);
    }
    if (displayMatch && request.method === 'POST') {
      if (!rateAllowed(request,'display-write',240,30000)) return reply(response,429,{ error:'Display update limit reached.' },cors);
      const body = await readBody(request);
      const s = body.sensors || {};
      const valid = ['moistureA','moistureB'].every(key => Number.isFinite(Number(s[key])) && Number(s[key]) >= 0 && Number(s[key]) <= 100)
        && ['soilTemperatureC','roomTemperatureC','lightLux'].every(key => Number.isFinite(Number(s[key])));
      if (!valid) return reply(response,400,{ error:'Valid live sensor readings are required.' },cors);
      const token = displayMatch[1];
      if (displayStates.size > 200 && !displayStates.has(token)) displayStates.delete(displayStates.keys().next().value);
      const safeSensors = {
        moistureA:Number(s.moistureA), moistureB:Number(s.moistureB), soilTemperatureC:Number(s.soilTemperatureC),
        roomTemperatureC:Number(s.roomTemperatureC), lightLux:Number(s.lightLux), raining:Boolean(s.raining),
        valves:{ A:Boolean(s.valves?.A), B:Boolean(s.valves?.B) }, motorRunning:Boolean(s.motorRunning),
        moistureThreshold:Number.isFinite(Number(s.moistureThreshold)) ? Math.max(1,Math.min(99,Number(s.moistureThreshold))) : 30
      };
      displayStates.set(token,{sensors:safeSensors,updatedAt:Date.now(),expiresAt:Date.now()+90000});
      return reply(response,200,{ ok:true, updatedAt:new Date().toISOString() },cors);
    }
    if (request.method === 'POST' && url.pathname === '/api/brain') {
      if (!rateAllowed(request,'brain',18,35)) return reply(response,429,{ error:'The AI request limit was reached for this browser or this service today. Try again later.' },cors);
      const body = await readBody(request);
      const result = await handleBrain(body);
      return reply(response,result.status,result,cors);
    }
    if (request.method === 'GET' && url.pathname === '/api/market') {
      if (!rateAllowed(request,'market',30,150)) return reply(response,429,{ error:'The market-data request limit was reached. Please try again later.' },cors);
      const result = await handleMarket(url);
      return reply(response,result.status,result,cors);
    }
    if (request.method === 'POST' && url.pathname === '/api/tts') {
      if (!rateAllowed(request,'voice',20,40)) return reply(response,429,{ error:'The voice request limit was reached. Please try again later.' },cors);
      const body = await readBody(request);
      return await handleVoice(body,response);
    }
    return reply(response,404,{ error:'AgriVision service route not found.' },cors);
  } catch (error) {
    const status = error.status || (error.name === 'TimeoutError' ? 504 : 500);
    return reply(response,status,{ error:status === 413 ? 'Request is too large.' : 'The secure service could not complete this request. Try again.' },cors);
  }
});

server.listen(PORT,'0.0.0.0',() => console.log('AgriVision service ready on port ' + PORT));
