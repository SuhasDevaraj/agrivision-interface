# AgriVision farm operations interface

A responsive, dark farm operations dashboard built with static HTML, CSS and JavaScript. The main page is designed around the supplied farm dashboard and voice assistant references. The phone display remains available at `hologram.html`.

## What works in this interface

- Dashboard cards for two soil moisture zones, soil temperature, room temperature, light level and rain sensor state.
- Sensor trend chart with moisture, soil-temperature and light views.
- Optional ESP32 status polling and sensor updates.
- Irrigation controls for two valves, pump start/stop and an emergency stop request. Controls stay locked until the farm controller returns valid status and sensor responses. Opening a valve or starting the pump requires an in-page confirmation; the command includes a 120-second limit.
- On-demand camera preview through the browser, and a mobile photo picker that can open the phone's rear camera. Photos are only shown locally; they are not uploaded or analysed.
- Typed farm questions and tap-to-speak voice input. Replies use browser speech recognition and speech synthesis when supported. The laptop browser uses its selected audio output, such as the laptop speakers.
- A phone display page with touch controls for pan, zoom and rotation.

Readings are clearly marked as sample data until a farm controller responds. Voice answers are local rule-based replies based on the displayed readings; they are not an AI service. Forecasts, crop diagnosis, market prices and government scheme lookups are not connected.

## ESP32 API contract

Enter an API base URL for each controller through **Connection setup**. Farm controller endpoints are required for live farm values and irrigation commands. Lens/voice and motion endpoints are optional.

- `GET /api/status` → `{"online":true,"deviceId":"farm-esp32","firmware":"1.0.0","updatedAt":"2026-11-06T01:00:00+05:30"}`
- `GET /api/sensors` → `{"soilMoisture":{"A":38,"B":29},"soilTemperatureC":22.4,"roomTemperatureC":27.8,"lightLux":8240,"raining":false,"valves":{"A":false,"B":false},"motorRunning":false}`
- `POST /api/valves/A` or `POST /api/valves/B` with `{"open":true,"durationSeconds":120}` (closing uses `{"open":false,"durationSeconds":0}`)
- `POST /api/motor` with `{"running":true,"durationSeconds":120}`
- `POST /api/emergency-stop` with `{"stop":true}`
- Optional voice/motion controllers provide `GET /api/status` and may provide `GET /api/sensors`, e.g. `{"motionDetected":true}`.

All responses must be JSON. The browser polls every 5 seconds. A controller or gateway must allow CORS for the dashboard origin and the `GET, POST, OPTIONS` methods with the `Content-Type` header. The public Render page is HTTPS, so browsers block direct plain-HTTP ESP addresses from it. Use a trusted HTTPS bridge with CORS, or serve a local copy of the dashboard on the farm network. The ESP must enforce valve interlocks, timeouts and a physical emergency stop independently; a dashboard command alone is not a safety mechanism.

The interface does not include board-specific ESP firmware because sensor models, wiring pins, relay polarity and the current firmware API were not provided. Do not connect actuator hardware until its own shutoff and interlocks are configured and checked.

## Deploy

The site is configured as a Render static site in `render.yaml`. There is no build step or server-side component.

