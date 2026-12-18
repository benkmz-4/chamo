# Slope tracks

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
