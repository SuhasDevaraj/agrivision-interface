# AgriVision farm operations interface

A responsive, dark farm operations dashboard built with static HTML, CSS and JavaScript. The main page is designed around the supplied farm dashboard and voice assistant references. The phone display remains available at `hologram.html`.

## What works in this interface

- Dashboard cards for two soil moisture zones, soil temperature, room temperature, light level and rain sensor state.
- Sensor trend chart with moisture, soil-temperature and light views.
- Optional ESP32 status polling and sensor updates.
- Automatic five-minute samples from a connected farm ESP, stored in this browser for up to 31 days and shown as real seven-day trends. When available, old readings are imported from the ESP history API.
- A once-per-day server-generated farm update built from automatically collected recent sensor history. Questions and scheme lookups can use OpenAI, Gemini or both, with current web sources and citations. Replies are spoken through ElevenLabs when configured, or the laptop/browser speakers.
- Irrigation controls for two valves, pump start/stop and an emergency stop request. Controls stay locked until the farm controller returns valid status and sensor responses. Opening a valve or starting the pump requires an in-page confirmation; the command includes a 120-second limit.
- On-demand camera preview through the browser, and a mobile photo picker that can open the phone's rear camera. Photos are only shown locally; they are not uploaded or analysed.
- Typed farm questions and tap-to-speak voice input. Replies use browser speech recognition and speech synthesis when supported. The laptop browser uses its selected audio output, such as the laptop speakers.
- A phone display page with touch controls for pan, zoom and rotation.

Readings are clearly marked as sample data until a farm controller responds. Live sensor questions are answered from the current readings in the browser; general, current-information and farm-advice questions use the secure server when its AI key is configured. Browser speech works without ElevenLabs. A daily server update needs saved ESP history and a configured AI provider key.

## ESP32 API contract

Enter an API base URL for each controller through **Connection setup**. Farm controller endpoints are required for live farm values and irrigation commands. Lens/voice and motion endpoints are optional.

- `GET /api/status` → `{"online":true,"deviceId":"farm-esp32","firmware":"1.0.0","updatedAt":"2026-11-06T01:00:00+05:30"}`
- `GET /api/sensors` → `{"soilMoisture":{"A":38,"B":29},"soilTemperatureC":22.4,"roomTemperatureC":27.8,"lightLux":8240,"raining":false,"valves":{"A":false,"B":false},"motorRunning":false}`
- Optional `GET /api/history?days=30` → `{"samples":[{"timestamp":"2026-11-05T10:00:00Z","soilMoisture":{"A":38,"B":29},"soilTemperatureC":22.4,"roomTemperatureC":27.8,"lightLux":8240,"raining":false}]}`. This lets the dashboard import records previously retained by the farm controller. If firmware does not expose it, the browser starts collecting readings from the time it connects; it cannot recover earlier data that was never stored.
- `POST /api/valves/A` or `POST /api/valves/B` with `{"open":true,"durationSeconds":120}` (closing uses `{"open":false,"durationSeconds":0}`)
- `POST /api/motor` with `{"running":true,"durationSeconds":120}`
- `POST /api/emergency-stop` with `{"stop":true}`
- Optional voice/motion controllers provide `GET /api/status` and may provide `GET /api/sensors`, e.g. `{"motionDetected":true}`.

All responses must be JSON. The browser polls every 5 seconds. A controller or gateway must allow CORS for the dashboard origin and the `GET, POST, OPTIONS` methods with the `Content-Type` header. The public Render page is HTTPS, so browsers block direct plain-HTTP ESP addresses from it. Use a trusted HTTPS bridge with CORS, or serve a local copy of the dashboard on the farm network. The ESP must enforce valve interlocks, timeouts and a physical emergency stop independently; a dashboard command alone is not a safety mechanism.

The interface does not include board-specific ESP firmware because sensor models, wiring pins, relay polarity and the current firmware API were not provided. Do not connect actuator hardware until its own shutoff and interlocks are configured and checked.

## Deploy

The site is configured as a Render static site in `render.yaml`. The blueprint also adds a small Node service for private AI, market-data and text-to-speech keys. The dashboard continues to work without that service: the forecast and local farm diary work in the browser, and browser speech remains the voice fallback.

## Added farm workspace

- Town-level weather lookup and a 24-hour rain-probability summary using the Open-Meteo geocoding and forecast APIs. The town entered by the farmer is sent to Open-Meteo; no GPS location is requested. Forecast rain is a probability, not a guarantee.
- Editable land profile, crop-planning questions, and a per-zone moisture review threshold. The initial 30% threshold is only a starter setting and must be calibrated for the crop, soil, sensor depth and sensor.
- Selected plant/produce photo screening through the AI service, only after the farmer taps **Analyze selected plant photo**. The result is preliminary and is not a confirmed diagnosis.
- AGMARKNET/data.gov.in daily market price lookup when the official API key and resource ID are configured. Reported wholesale modal prices are not guaranteed farm-gate offers.
- Government schemes, PMFBY crop-insurance and mKisan official links. Eligibility is never inferred as confirmed.
- Farm diary, harvest-quality notes, and imported drone-review notes saved in the current browser's local storage. They do not sync to other devices and can be removed in the dashboard. The automatic daily sensor update is based on ESP readings, not manually entered diary notes.
- A hologram-style field view in the main dashboard, plus the separate phone display page. Touch, pointer, zoom and rotation controls are supported. A normal motion/PIR sensor cannot provide hand tracking. The view is not a true volumetric hologram.
- The dashboard can create a private, read-only phone-display link. When the live farm ESP is connected, only sensor and actuator-state readings are relayed through short-lived in-memory service state; the phone view refreshes them. Camera images, drone files, diary notes and location are not shared through this link. Pairing stops if the laptop dashboard closes or the service sleeps.
- Drone images and videos can be previewed locally. No drone stream, flight control or automated aerial review is connected without the drone's own compatible camera/feed protocol.

## Enable the secure farm-brain service

The static website cannot safely store paid provider keys. In Render, create/sync the Blueprint from this repository so the `agrivision-brain` Node web service is created alongside the existing static site. The service URL is expected to be `https://agrivision-brain.onrender.com`; if Render assigns another URL, save it under **Connection setup → Secure AI & voice service**.

Add provider credentials in the `agrivision-brain` service's **Environment** settings, never in this repository or the website:

- `OPENAI_API_KEY` enables web-grounded farmer questions, crop planning and photo screening through the Responses API. `OPENAI_MODEL` defaults to `gpt-5.4-mini`.
- `GEMINI_API_KEY` enables Gemini answers and a second-opinion view. `GEMINI_MODEL` defaults to `gemini-2.5-flash`; Gemini uses Google Search grounding for current information.
- `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` enable ElevenLabs speech. The browser still speaks when this is unavailable.
- `DATA_GOV_API_KEY` and `DATA_GOV_RESOURCE_ID` enable live market-price lookup from the official daily-price resource.
- `AGRI_ALLOWED_ORIGINS` can override the default CORS allowlist if the public site hostname changes; provide comma-separated exact origins.

API calls are metered by their providers. When OpenAI + Gemini mode is selected, a question is sent to both providers and may use quota from each. The service has simple in-memory request caps (35 AI, 40 speech and 150 market requests per day) to limit accidental use, but they are not account authentication or a guaranteed spending limit. Configure usage limits with the providers. Render's free web service can sleep when idle, so the first request can take longer. A free service does not guarantee uptime.

## ESP hardware and safe irrigation

The dashboard expects the farm controller's HTTPS JSON API described above. Browser pages on the public HTTPS site cannot directly call a typical plain-HTTP ESP address. A secure gateway with CORS, or a local copy on the farm network, is required. This project still has no board-specific firmware, pin mapping or secure ESP bridge because the sensor part numbers, GPIO assignments, relay wiring and working firmware endpoint have not been supplied.

The dashboard never waters automatically. The ESP itself must implement calibrated sensor handling, physical emergency stop, relay/valve interlocks, and a maximum run time; the dashboard also requires an in-page confirmation for pump/valve actions. Do not wire or actuate a pump based only on this page.

## Local storage and sharing

The farm profile, forecast location and diary are saved in browser local storage on that device. They are not a synced database. The AI service receives the question and the farm context when a farmer asks an AI question; a photo is transmitted only after choosing Analyze. Drone media stays in the browser and is not uploaded. The phone pairing service temporarily shares live sensor readings only and is not a permanent data store.
