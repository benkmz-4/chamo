# Chamo (formerly Slope tracks)

Offline GPX viewer with the IGN slope map. Installable on iPhone (Safari → Share → Add to Home Screen).

- Add GPX files; they are stored on the device (IndexedDB), never uploaded.
- IGN *Carte des pentes* overlay (30–35°, 35–40°, 40–45°, >45°) over Plan IGN or aerial photos.
- Tracks coloured by their own gradient from GPX elevations, with an elevation profile.
- "Save around selected track" / "Save visible area" store IGN tiles for offline use.

Map data © IGN Géoplateforme (data.geopf.fr). OpenTopoMap is available online only. Map library: Leaflet 1.9.4 (BSD-2), inlined in index.html.

## Accounts and sync (optional)

Sign-in with email + password (Firebase Auth) and track sync through Cloud Firestore, free Spark plan.
Tracks are stored gzip-compressed under `users/{uid}/tracks/{id}`; `firestore.rules` restricts each user to their own tracks.
Set the web config in `config.js` (`window.FIREBASE_CONFIG = {...}`); with `null` the app runs without accounts.
Firebase JS SDK 13.3.0 compat builds are vendored in `vendor/` so the app shell works offline.
After changing `src/index.src.html`, run `build.py` and bump `V` in `sw.js`.

## Share a tour

"Share tour" (on the selected route) writes a view-only copy to `shares/{random id}` and opens WhatsApp (`https://wa.me/<number>?text=…`) with departure, estimated return and a link to `view.html#<id>`.
Estimate: uphill sections DIN 33466 (larger of climb time and distance time, plus half the smaller); downhill sections drop ÷ downhill pace; plus breaks. Pace and safety contact live in Profile (synced to `users/{uid}`).

## Avalanche bulletin (BERA)
The BERA button opens "Mountain conditions": Avalanche, Snow (bulletin snow depth, fresh snow, snow quality + Open-Meteo model snowfall) and Weather (Open-Meteo hourly forecast with Météo-France models, CC BY 4.0, free for non-commercial use; plus the bulletin freezing level and wind). Avalanche data: the Météo-France bulletin for the massif in the map area, from the official "Bulletins Avalanche" API (DPBRA, portail-api.meteofrance.fr). Each user pastes their own free API key in Profile (kept in their account). The last bulletin per massif is saved on the device for offline use.

## Route page and "Copy for Claude"
"Page" on a route makes a fixed view-only link (view.html#id, same link every time for that route) and copies a text summary of the route to paste into a Claude chat.

The ↗ button in Route details opens that page. A page that this device has not yet seen online (`web.pub`) is saved to the server first and opened after (v91): opening it at once showed "Route not found", because the page loaded before the route had arrived. If saving takes over 4 s or the browser blocks the new window, the "Public web page" dialog takes over, and its button unlocks once the page is online.

## My heatmap
Import your Strava bulk export (.zip, or the GPX/TCX/FIT files). Stays on the device. Drawn with a white edge, darker where you pass often (v92). Map content > My heatmap: Violet (default, stands out most on the slope map) or Orange, remembered on the device.

## Offline areas and compass
"Choose an area to save…" shows a frame on the map with the tile count and size before saving; "Show saved areas on the map" draws what is stored (from zoom-13 slope tiles). The GPS dot shows a direction cone from the phone compass (iPhone asks for permission on the first tap).

## Webcams
Only the webcams you pin: "Add a webcam", tap the map, give a name, the webcam page link and optionally a direct image link. Hidden by default; stored in your profile (synced when signed in).

## Dangerous slopes on the route (BERA)
Optional ("Flag dangerous slopes on the selected route"). For the selected route, terrain aspect and steepness come from IGN heights 15 m around a point every ~40 m. Sections on terrain of 30° or more whose aspect is one of the bulletin's dangerous slopes, in the altitude band with the higher risk, are shown in red on the map and the chart. Needs the Météo-France key; an aid, not a substitute for reading the bulletin.

## Map orientation and weak signal (v24)

- Two-finger twist rotates the map (on a laptop: Shift + two-finger swipe or mouse wheel, or Ctrl + drag / right-button drag; Chrome does not pass a trackpad twist on to web pages). The compass button under BERA shows where north is: tap it to go back to north up; tap it when north is up to make the map follow the direction you face (turns location and compass on; on a laptop it explains how to rotate instead). A twist only starts rotating after about 12°, so pinch-zooming does not tilt the map.
- Rotation uses [leaflet-rotate](https://github.com/Raruto/leaflet-rotate) 0.6.2, GPL-3.0, vendored with its licence in `vendor/leaflet-rotate/` and inlined by `build.py`.
- The app now opens from its saved copy straight away, even on weak 3G, and refreshes in the background. A new release still shows the "Reload" banner.

## Home location and a clean start (v95)

Profile > Home location sets where the map opens: an address (IGN geocoding, `address` index, France only), the current position, or the map as it is. Saved as `home: {name, lat, lon, z}` in `users/{uid}` and on the device; no rule change. Without it the map opens where it was left. A home that arrives from the account after the start moves the map only if nobody has touched it yet (`hmLate`). It is not sent to the companion or read by the Claude connector.

Every start shows no route on the map and keeps the groups closed: `visible` and the open groups (`openG`) last until the app is closed. Opening a route opens its group. A shared link still opens its own routes. This applies to a real start, not to coming back to an app the phone kept in the background.

## Send to watch (v93)

Route details → Export → "Send to watch" (one Export button for the watch and the GPX file since v94) uploads the route to the user's own [Ride with GPS](https://ridewithgps.com) account and pins it. Ride with GPS [syncs pinned routes to Garmin Connect](https://support.ridewithgps.com/hc/en-us/articles/12212873378075-Garmin-Connect), so the route reaches the watch as a course. A free account is enough for [sending to a device](https://support.ridewithgps.com/hc/en-us/articles/7135435357851-Send-to-Device) and for [the API](https://ridewithgps.com/api/v1/doc/terms).

- Setup, once for the site: create an API client on [ridewithgps.com/api/api_clients](https://ridewithgps.com/api/api_clients) with the redirect URI `https://benkmz-4.github.io/chamo/`, add its two values to the Worker as secrets `RWGPS_ID` and `RWGPS_SECRET`, and deploy `worker/worker.js`. Until then the app says it is not set up.
- Setup, once per user: a Ride with GPS account with Garmin Connect linked under Settings > Connected Services, then "Connect Ride with GPS" in Chamo (OAuth).
- The Worker relays only the calls in `RW_CALLS`: upload, update, follow an upload, pin, unpin. The user's token is kept in `users/{uid}.rwgps`, with the Ride with GPS id of each route sent. No rule change.
- The route is set to private right after the upload. The API has no privacy setting for the upload itself: until then it has the account's default privacy.
- Sending again updates the same route, then unpins and pins it, because only a new pin starts a sync.
- Limit: 50 routes on a Fenix, says Ride with GPS.

## Route planner (v32)

"Draw a route" and Edit open a Komoot-style planner: tap the map to add stops, drag a stop to move it, drag the line to add a stop and reshape, undo/redo (also Ctrl/Cmd+Z), reverse, back to start, sport (Hike, Ski tour, MTB, Road bike). With "Follow trails" on, each leg between two stops is routed by [openrouteservice](https://openrouteservice.org) (free Standard plan: 2,000 routes a day, 40 a minute) with the user's own key from Profile (stored in their account, never in the repo). Without a key, offline, or with Follow trails off, stops are joined by straight lines. Editing an existing route puts a stop about every km and keeps the recorded line between stops; only the legs next to a moved or added stop are recalculated. Live stats (distance, time at your pace, climb, steepest), way types (from openrouteservice) and the elevation profile update as you edit.

### Planner fixes (v33)
- Laptop: the planner panel stops above the elevation chart.
- Stops list: drag the ⋮⋮ handle to reorder stops; changed sections are re-routed.
- "Which trails to follow" (Hiking paths / MTB / Road bike) only shows when Follow trails is on.
- Opening an existing route keeps its recorded line; "Snap all sections to trails" re-routes it.
- Profile: "Test key" checks the openrouteservice key and shows the exact error.

### Site backend, owner and user approval (v35)
- New accounts are "pending" until the owner approves them in Profile > Site admin. Pending or blocked accounts keep their routes on the device but don't sync, plan with trails or read bulletins.
- `worker/worker.js` is a Cloudflare Worker that holds the openrouteservice and Météo-France keys (secrets `ORS_KEY`, `MF_KEY`) and serves approved users only. It checks the Firebase ID token by reading `members/{uid}` through the Firestore REST API with that token. Bulletins are cached 15 min (massif list 1 day).
- `config.js` `window.ST_API` = the worker address. Empty = old behaviour, where each user pastes their own keys.
- `firestore.rules` has an `OWNER_UID` placeholder. Profile > "Copy database rules" fills in the signed-in user's ID.
- Planner: each section has its own Trails / Straight button (stop list, or tap a stop). Map content and Layers stay available while editing.

## MTB trails (v37, v39)

Map content > Bike > "MTB trails" shows trails from [OpenStreetMap](https://www.openstreetmap.org/copyright): paths and tracks that have an `mtb:scale` grade or belong to an MTB route with a difficulty colour. The route colour wins; otherwise grades 0, 1, 2 and 3+ are shown as green, blue, red and black (this app's own mapping). Ways closed to bikes are left out. There is no live open/closed status.

- Areas (v39): 27 areas cover the French Alps. "Choose areas" lists them; the ones you switch on are downloaded, kept on the device (`slope-mtb` cache) and work offline. The choice is per device. Annecy and the Aravis is on by default. Trails are drawn from zoom 10.
- Data: one file per area in `mtb/`, listed in `mtb/index.json`.
- Add an area: add it to `mtb/areas.json`, run `python3 tools/mtb_extract.py <id>`, commit `mtb/`. Refresh everything: run it without an id. No new app version is needed for data changes: phones pick up a changed area the next time they are online.
- `.github/workflows/mtb-refresh.yml` does that refresh on GitHub. It only runs by hand (Actions > Refresh MTB trails > Run workflow) until its monthly `schedule` lines are uncommented.
- The files in `mtb/` are © OpenStreetMap contributors, available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

### Multisport and route page (v40)
- Each route has a sport (Ski touring, MTB, e-MTB, Trail running, Hiking), an optional difficulty and a description. They're stored in the GPX: `<st:sport>`, `<st:diff>`, `<metadata><desc>`, plus a standard `<trk><type>`. Routes with no sport count as Ski touring.
- Routes list: sport filter chips and an icon per route. One tap on a route (list or map line) opens its page: the side panel on a laptop, a bottom sheet on iPhone (drag the top up for everything, down to hide it).
- Route page sections:
  - stats
  - actions
  - avalanche bulletin of the start's massif (ski only)
  - 3-day Open-Meteo forecast at the start, with the 0 °C level and the last 3 days of snow or rain
  - description
  - details: start/end place from api-adresse.data.gouv.fr, highest and lowest points, longest climb, steepest part
  - way types for planned routes
- Profile: pace per sport. Time estimates use the route's sport. The planner's trail type follows the sport (MTB trails for bikes, paths otherwise, straight lines by default for ski).

## 3D view (v53)

The "3D" button under the compass shows the same map on real terrain; tap "2D" to go back. The flat map stays the default. Drag to move, two fingers (or right-drag / Ctrl+drag on a laptop) to turn and tilt. The base map, slope map, ski routes, pistes, heatmap, MTB trails, routes, webcams and position all show in 3D. Planning a route, saving an area and placing a webcam switch back to the flat map.

- Library: [MapLibre GL JS](https://maplibre.org) 6.23.1 (BSD-3-Clause) in `vendor/maplibre/`, about 430 KB compressed. It isn't part of the first load: it is fetched when 3D is opened, or quietly in the background 12 s after the app starts, and kept in its own cache (`GL` in `sw.js`; change that name when the library is updated).
- Terrain: IGN RGE ALTI heights (WMS-Raster, no key, Licence Ouverte 2.0) at true scale, up to zoom 14 (about 7 m per pixel in the Alps). Where IGN has no heights (Switzerland, Italy away from the border), [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/), about 25 m in Europe, [sources and credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- Offline: "Save offline" now also stores the heights (zoom 10 to 14). For an area saved before v53, save it again: only the missing files are downloaded.

## My heatmap and the sport filter
Strava types map to the route list filters: Backcountry Ski = Ski; Mountain Bike Ride = MTB; E-Mountain Bike Ride and E-Bike Ride = e-MTB; Trail Run = Trail; Hike, Walk, Snowshoe = Hike. Other types (Ride, Run, Alpine Ski, ...) show only under All.

## Route companion (v61)

"Ask about this route" in Route details answers questions to prepare a route ("What should I watch for tomorrow?").

- Owner's switch (v62): Profile > Site admin > "Companion on for everyone". It writes `ai` on every `members/{uid}` document, which only the owner can change under the existing rules; new users get the current setting when they are approved. The Worker reads it for each question and refuses when it is off. Only approved, signed-in users see it.
- Who answers: the free built-in assistant, for everyone. v61 to v65 also let users plug in their own Claude API key; that was removed in v66 because it is billed per question, and the app now deletes any key left in the browser.
- What is sent: route, description, slope of the track, terrain of 30° or more under the route (IGN heights), pace, Météo-France bulletin, Open-Meteo forecast, sunrise and sunset. Loaded again for each question; anything missing or old is written under the answer. Never sent: safety contact and Strava data ([Strava's API policy](https://www.strava.com/legal/api_policy) forbids using it with AI).
- Built-in assistant: `POST /ai/chat` on the Worker, for approved users, through a Workers AI binding named `AI`. Models are in `AI_MODELS` (gpt-oss-120b, then Mistral Small 3.1). The [free allowance](https://developers.cloudflare.com/workers-ai/platform/pricing/) is 10,000 neurons a day for the whole site, roughly 50 questions; on the Workers Free plan it then stops until 00:00 UTC. `AI_PER_DAY` limits each user to about 15 questions (counted in memory, so approximate).
- Facts block (v67, `aiCard`): above each answer the app itself writes the risk by altitude with the matching km, dangerous aspects, steepest ground, forecast with units, times, and word for word every hazard in the bulletin with its warning signs, placed on the route. A hazard is greyed, with the reason, only when the bulletin puts it more than 100 m above or below the route (v68, `braItems`, `braAlt`). Each hazard shows its name and where it is; its text unfolds. The line about turning back at once is written by the app, and a correction appears under an answer that ties turning back to a place (v69, `lateTurn`). The day comes from the question (`askDay`). The assistant only adds a short comment, and the block shows even when the assistant fails. It appears again in a conversation only when something in it changed.
- Worked out by the app, not by the model (v64, `aiFacts`): which days the bulletin covers, which part of the route is in which risk band, ground on the dangerous aspects, timetable with the way back, latest start. If the bulletin doesn't cover the day asked about, an amber note above the answer says so, whatever the model writes. From 15:30 on, a bulletin that ends the same day is checked again every 15 min.
- The terrain check follows the line every 40 m, also between points that are far apart (v64; before, a drawn route was only checked at its own points). It looks at the ground under the line, not at the slopes above it.
- The instructions given to the assistant are `AI_SYS` in `src/index.src.html`, so they can change without touching the Worker.
- Conversations are kept per route on the device, readable offline.

## Help page (v73)

`faq.html` (panel > Help) is a separate page, written by hand: no build step, `faq.html#offline` opens one question. It is in the app shell, so it opens offline; its pictures (`faq/*.webp`) are in their own cache, `FAQ` in `sw.js`: change that name when a picture changes.

The pictures come from the real app with sample routes, a made-up account, bulletin and forecast, never a real user's data. When a screen changes, run `node tools/faq/shots.js` (all) or `node tools/faq/shots.js planner share` (some).

## Pace from Strava (v74)

Profile > Your pace > "Use my Strava averages" (shown when Strava is connected) fills in the pace of each sport. The numbers can be edited, and nothing is saved before Save.

- Outings: the last 8 of each sport in the past 12 months, by Strava type: Backcountry Ski, Hike and Snowshoe, Trail Run, Mountain Bike Ride, E-Mountain Bike Ride. E-Bike Ride and Walk are left out (mopeds and commutes, town walks).
- Calculation (`paceParts`, `paceAvg`): time, distance and altitude of each outing, cut in 100 m pieces. Uphill and downhill are metres of height per hour on pieces of 5% or more, flat is the speed under 3%. Standing time and climbs too fast for legs (lifts, shuttles) are left out. A number stays as it was when there is too little to go on (300 m of height, 2 km of flat).
- Backend: `GET /strava/streams?id=` on the Worker. One tap makes up to 40 Strava requests; the limit is per app, not per user ([rate limits](https://developers.strava.com/docs/rate-limits/)).
- Averages are saved apart from the pace typed by hand (`stvPace`, not `up`/`down`/`flat`/`paces`), and deleted when Strava is disconnected. The companion, "Copy for AI" and the Claude connector only use the typed pace (`ownPace`), because [Strava's API policy](https://www.strava.com/legal/api_policy) (5.3) forbids using its data, or figures derived from it, with AI.

## Claude connector (in `connector/`, not live yet)

Lets a user ask Claude about their own saved routes ("Which of my tours suits Thursday?"). Read-only, one sign-in per user, a separate Cloudflare Worker from `worker/`. See [connector/README.md](connector/README.md).

## Place and peak search (v72)
The magnifier button next to "Map content" finds peaks, passes, huts, lakes, villages and other named places, and puts a pin on the one you pick. Tap the pin to remove it; while planning a route, tapping it adds the place as a stop.

- Source: the IGN Géoplateforme [geocoding service](https://data.geopf.fr/geocodage/getCapabilities) (`poi` index), no key. It covers France only.
- Sent to IGN: the text typed and the centre of the map (rounded to about 100 m), so nearby places come first.
- Two requests per search: everything, then only peaks, passes, huts, lakes, glaciers and towns. `psRank` puts them in order.
- A town's own point at IGN is the middle of its territory, so the app uses the village of the same name when there is one.
- Needs a connection. The last 6 places you picked are kept on the device and work offline.

## Profile pages and passwords (v77)

- Profile is a menu with one page per subject: Account and password, Your pace, Safety contact, Strava and heatmap, and Site admin (owner only: users, companion switch, backend test). "API keys" only shows when `ST_API` is empty. The Save bar is only on pages with something to save. Leaving with unsaved changes takes a second tap.
- "Forgot password?" on the sign-in page and "Email me a reset link" in Profile use Firebase's own [password reset email](https://firebase.google.com/docs/auth/web/manage-users). No email service is needed. Limit on the free Spark plan: [150 reset emails a day](https://firebase.google.com/docs/auth/limits). The email and its page follow the browser's language. Sender name and text: Firebase console > Authentication > Templates.
- The sign-in page never says whether an account exists for an email: with [email enumeration protection](https://docs.cloud.google.com/identity-platform/docs/admin/email-enumeration-protection), Firebase does not tell the app.
- Changing or resetting a password [ends the sessions on other devices](https://firebase.google.com/docs/auth/admin/manage-sessions), including the Claude connector's.

## Duplicate a route (v78)

Route ⋯ > "Duplicate route" saves a copy as "Name (copy)" with the same group, sport, difficulty and description, then opens it in the planner. The copy exists (and syncs) before any edit, so closing the planner without saving keeps an identical copy; "Delete route" in the planner removes it.

## Remove a section while editing (v79)

Planner > "Remove a section": pick where the part begins and ends (on the map or on the elevation chart), adjust the two red dots, then Remove.

- In the middle of a route, the two ends stay joined by a straight line and the next taps on the map draw the new part there (`E.fill` is the section they go in) until "Done". Follow trails applies to the new part as usual. The straight line is not snapped to trails right away, because the shortest trail is often the part just removed.
- At the start or the end, the route just gets shorter. If the two ends are within 10 m of each other (a detour, a small loop), they are joined.
- The rest of the line is kept point for point (`stopAt` splits a section without changing it). Undo and redo cover all of it.
- Where the route passes twice (out and back), taps on the map take the shortest section; the chart picks an exact pass.
- Distance, height and slope at the pointer show in the chart's title row (v86), so nothing covers the line while you choose.

## Other routes while editing (v80)

The planner hides every other route, so only the one being drawn or edited is on the map. The eye in its top bar shows them again; the choice is remembered on the device (`st.planOthers`). The eye only appears when another route would be visible. The routes' own show/hide setting is not changed: closing the planner brings back what was there (`trackShow` decides for every route).

## Share several routes (v83)

Routes panel > ↗ (right of the search box), or route ⋯ > "Share with other routes": pick 2 to 4 routes and send one link. `view.html#<id>` shows them numbered on one map with a card each; `view.html#<id>/2` is the full page of the second one.

- One `shares/{id}` document holds them all, with the same fields as a single tour, so `firestore.rules` did not change. Its `gz` is `{"v":1,"routes":[{name,up,dn,gpx}]}` instead of a GPX; `view.html` tells them apart by the first character.
- It is a copy at the time of sharing. The GPX is rebuilt from the points: recording times, sensor data and the group name are left out.
- Same protection as a tour link: the send buttons unlock once the link is read back from the server, and links sent in the last 3 days are put back if missing (`shareHeal`).

## Open a shared link in the app (v87)

`view.html` > "Open in Chamo" opens `./#shared=<id>` (`#shared=<id>/2` for the second route of a set). It works for sets, tour links and public web pages. Pasting a link, or a message that contains one, in the search box does the same.

- The routes are previews (`t.shared` in `T`): on the map with the slopes, 3D and Route details, but never written to the device, synced, or listed with the user's own (`ownT`). They can't be edited or shared before they are saved.
- "Save" makes a separate copy with a new id, without recording times or the sender's group name. No account: on this device only. Account waiting for approval: on this device, synced once approved.
- A route the user already has is opened instead of shown twice (`inMine`): same points, or saved earlier from this link on this device (`st.shared.saved`). For the owner of the link (`inResolve`) also the route id (in sets shared from v87), the public page id, recent shares, then a unique same name, so an original changed since is still found.
- No change to `firestore.rules`: anyone with the link could already read a share. Nothing else of the sender's account is reachable.
- iPhone: links open in the browser, and a Home Screen app has [its own storage](https://bugs.webkit.org/show_bug.cgi?id=181849), hence the paste option. Safari [deletes a site's storage](https://webkit.org/tracking-prevention/) after 7 days without a visit; Home Screen apps are exempt.
