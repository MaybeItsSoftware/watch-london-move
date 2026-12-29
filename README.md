# watch-london-move

Live map of London's public transport. A Node.js backend polls the TfL
API for the whole network (buses, tube, Overground, DLR, trams), reduces
it to a compact tuple schema, and streams viewport-scoped updates over
socket.io to a WebGL frontend that draws all ~6,500 of them on a MapLibre
map: colour-coded dots at city scale, low-poly 3D models once the camera
is close enough for a vehicle to be worth looking at.

Originally a fork of [dracos/underground-live-map](https://github.com/dracos/underground-live-map)
(2010, PHP + Leaflet). That generation is archived under [`legacy/`](legacy/)
and reachable at the `legacy-php-site` tag; nothing in it is used by the
current apps.

## Architecture

- [`backend/`](backend/) — Express 5 + socket.io aggregator. Polls TfL,
  canonicalises vehicles into 9-element tuples with a string table,
  partitions them into geographic tiles, and emits full/delta payloads
  per subscribed tile. It also proxies the two TfL lookups the app makes
  on demand — `GET /stops/:id/arrivals` and `GET /line-status`
  ([`live-info.js`](backend/src/live-info.js)) — so a device never talks
  to TfL directly. Line status is cached once for every client. Route geometry is built from TfL route sequences
  and checkpointed to disk. Deploys to Railway from
  [`backend/railway.toml`](backend/railway.toml); see
  [`backend/DEPLOY.md`](backend/DEPLOY.md) for the cost model, the
  dashboard-only settings that config cannot express, and the pre-flight
  checklist.

  Every path that is cheap to ask for and expensive to serve carries a
  token-bucket budget ([`rate-limit.js`](backend/src/rate-limit.js)),
  shared between the HTTP routes and the socket handlers so a client
  cannot dodge one budget by using the other. Egress is the whole bill,
  and `vehicles:request-full` in particular is a few bytes in and a
  per-tile encode of the visible fleet out. `/health` serves liveness
  publicly and its metrics — bandwidth, cost, poll internals — only to a
  caller holding `METRICS_TOKEN`.

  Every bus in London arrives in one request to TfL's Countdown/URA
  interface ([`ura-feed.js`](backend/src/ura-feed.js)), reduced row by row
  as it streams. The Unified API's `/Mode/bus/Arrivals` carries the same
  predictions — 99.5% of matched (vehicle, stop) pairs agree exactly — but
  returns 22 keys per row where URA lets the caller name the fields it
  wants: 2.07 MB on the wire against 8.07 MB, and a poll of ~1.4 s against
  ~49 s. URA is undocumented, so
  [`ura-probe.js`](backend/scripts/ura-probe.js) re-checks it against the
  Unified feed daily.

  The last tuple field is the vehicle's `schedule`: the stops *after* the
  one it is currently heading for, flattened to `[lat, lon, secs]`
  triples, `secs` being relative to the payload's `generated_at` exactly
  as the single-stop countdown in field 7 is. TfL's feed already carries
  about eight predictions per vehicle and the backend used to keep one,
  which left a client with nothing to animate the moment a vehicle
  reached its stop. `SCHEDULE_STOPS` sets how many stops each vehicle
  carries including the current one (default 3, clamped 1..5); 1 restores
  the old single-stop behaviour and always sends an empty schedule.
- [`frontend/`](frontend/) — React 19 + TypeScript + Vite. MapLibre GL
  basemap that follows London's daylight, deck.gl layers over it,
  client-side interpolation between server ticks, and viewport-driven
  tile subscriptions. Also ships as an iOS/Android app via Capacitor —
  see [`frontend/MOBILE.md`](frontend/MOBILE.md).

  The vehicle layer has three bands. Below zoom 13.5 the whole fleet is
  one `ScatterplotLayer` of screen-sized dots; above 14.5 it is glTF
  models with route-number blinds above them; between the two they
  cross-fade. The models, the glTF loader and `@deck.gl/mesh-layers` are
  all imported lazily on first entry to that band, so a session that
  stays zoomed out never downloads them.

  Vehicle colour comes from `LIVERY_COLORS` in
  [`frontend/src/config.ts`](frontend/src/config.ts), not from the TfL
  brand colours directly: `getColor` is a multiply against a near-white
  mesh, so brand colours are lifted to a luminance floor first, and each
  bus route takes a stable variation on TfL red so 6,500 identical
  vehicles are not one indistinguishable mass.

  Models are generated, not authored — run `npm run models` in
  `frontend/` after editing
  [`scripts/generate-models/`](frontend/scripts/generate-models/).

  On the web it lives at **watchlondonmove.maybeitssoftware.co.uk**, on its
  own subdomain rather than as a path under the MaybeItsSoftware site.
  Browser storage quota is granted per origin and evicted per origin, and
  the service worker below caches ~5 MB whose entire purpose is to make
  the second visit free — on a shared origin that cache is the first
  casualty of a neighbouring app's growth, silently, and egress is the
  whole hosting bill. `base: './'` means the build would work under a
  subdirectory too; this is a deployment choice, not a constraint.

  On the web it is also an installable PWA: a hand-written service worker
  ([`public/sw.js`](frontend/public/sw.js)) caches the shell, the chunks
  and the bundled data, and
  [`public/manifest.webmanifest`](frontend/public/manifest.webmanifest)
  is what makes that reachable as an installed app on Android, desktop
  Chrome and iOS home screens. Icons come from the same roundel as the
  native ones — `npm run icons`.

## Performance

[`PERFORMANCE.md`](PERFORMANCE.md) is a measured audit of both apps: what
the per-frame and per-poll costs actually are, what was changed in
response, and a ranked backlog of what is left. Read it before optimising
anything here — several things that look wasteful are deliberate, and the
reasons are recorded.

## Bundled static data

Route geometry and the stop index are effectively static — TfL changes
route geometry a few times a year — but they were the whole of a cold
start's ~5.2 MB of backend traffic: `GET /routes` once (662 lines,
121,405 vertices) and `GET /stops?bbox=` on every camera settle above
zoom 15, out of a 33,082-stop index. Egress is the hosting bill's
dominant line, so both now ship inside the build instead:

```sh
cd frontend && npm run static-data   # against a running backend
```

That writes `public/data/routes.json`, `data-src/stops.json`,
`public/data/stops.bin` and `src/static-data-manifest.json`, quantising
every coordinate to 5 dp (~1.1 m, the same precision the backend's wire
encoder already uses). All four are **committed**, so CI and a fresh
clone build without a live backend. Regenerate them when TfL's geometry
moves.

The stops are shipped as a binary index rather than JSON — two
`Float32Array`s and a grid built at *build* time, against 2.57 MB parsed
into 33,082 objects and re-bucketed on load, which was ~100 ms of
blocking on a phone during the first zoom to street level. `stops.json`
is the source and deliberately sits outside `public/` so only the binary
ships; see [`stop-index.ts`](frontend/src/stop-index.ts). Rebuilding it
alone needs no backend:

```sh
cd frontend && npm run stop-index
```

At runtime [`frontend/src/static-data.ts`](frontend/src/static-data.ts)
resolves the bundled copy first — off the static host on web, out of the
app binary on native, so the backend serves neither — then asks
`GET /routes/version` in the background and only pulls the full
collection when the backend reports a *newer* build than the manifest
baked into the JS bundle. With no bundled copy (a dev checkout, or a
build where the script was never run) it falls back to fetching
`/routes` with the original backoff and progressive top-up.

## Tests

```sh
cd backend && npm test      # node:test, no extra dependencies
cd frontend && npm test     # vitest, in happy-dom
```

The backend suite covers the pure logic the wire format depends on: tile
bucketing and viewport resolution, tuple encoding and its validation gate,
the delta and prune behaviour of the state store, the rate limiter, station
name canonicalisation, and the stop-arrivals and line-status proxy (caching,
input validation, and failure statuses, against a stubbed TfL).

The frontend suite covers the URL-state codec, the preferences store,
geolocation, the layer and row-windowing helpers, the stop index and stop
layer, line-status severity mapping, and the stop arrivals panel.

Both run in CI on every push and pull request and gate the release and
deploy pipelines. `npm test` at the root runs both. `npm run typecheck` in
`frontend/` (also part of `npm run build`) typechecks it with `tsc -b`.
Both packages lint with oxlint — `npm run lint` at the root runs each in
turn — and both CI gates run it alongside the tests.

## Local development

```sh
./dev.sh
```

This copies `.env.example` → `.env` in each app if missing, installs
dependencies, and starts both dev servers (backend on :4010, frontend on
:5173). A TfL API key (`TFL_APP_KEY` in `backend/.env`) raises the rate
limits but is not required to start.

Per-package scripts: see the root [`package.json`](package.json) for
`build`/`lint`/`smoke` shortcuts that run in the right workspace.

## Licence

AGPL-3.0 — see [LICENSE](LICENSE). Code released earlier under MIT keeps that
notice in [NOTICE.md](NOTICE.md). The archived `legacy/` tree retains its
original licences (© 2010 Matthew Somerville, MIT; PDMarker LGPL) as
described in [`legacy/README`](legacy/README).
