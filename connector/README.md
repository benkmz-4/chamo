# Chamo connector for Claude

A remote MCP server. Each user adds its address to Claude, signs in with their Chamo account, and Claude can then read that person's saved routes. It cannot change anything.

Address once deployed: `https://chamo-connector.slope-tracks-app.workers.dev/mcp`

## What Claude can call

| Tool | Answer |
| - | - |
| `list_routes` | Every saved route: sport, group, distance, climb, altitudes, steepest part of the track, time at the user's pace, start |
| `get_route` | One route: description, profile, ground of 30° or more under the line (IGN heights), times, daylight limits |
| `get_conditions` | One route on one day: Météo-France bulletin matched to its altitudes and aspects, Open-Meteo forecast |

The figures use the app's own formulas (`src/route.js`, `src/bulletin.js`). If you change `analyse`, `estimate`, `tourTimes`, `aspTerrain` or `parseBRA` in the app, change them here too, and bump `CALC` in `src/user.js`.

Strava is not involved. Chamo's Strava link is never read, because Strava's API policy forbids sending that data to an AI. Users can connect [Strava's own connector](https://support.strava.com/en-us/articles/15401531-strava-mcp-connector) to Claude next to this one.

## How users are kept apart

1. The password goes from the browser straight to Firebase. This server receives the Firebase session only.
2. Claude gets its own token, bound to that Firebase user ID. OAuth is handled by Cloudflare's [workers-oauth-provider](https://github.com/cloudflare/workers-oauth-provider): PKCE, single-use codes, rotating refresh tokens, stored as hashes with the session encrypted.
3. Every database read uses the user's own Firebase ID token, so `firestore.rules` refuses anyone else's routes even if this code were wrong. It also refuses pending and blocked accounts, at once.
4. Each user has their own Durable Object. It keeps route summaries (name excluded), start points and ground steepness, and deletes them after 30 days without use.
5. Sign-ins can only be sent back to `https://claude.ai/api/mcp/auth_callback`.

Good to know: Firebase has no read-only sessions. The connector only contains read requests, but the encrypted session it keeps would allow changes, so protect the Cloudflare account that hosts it. A connection ends after 60 days without use, or within an hour of a password change or of the account being disabled.

## Put it online

1. Cloudflare dashboard > Workers & Pages > Create > import the `chamo` repository.
2. Name `chamo-connector`, root directory `connector` (without it Cloudflare publishes the map app instead), no build command, deploy command `npx wrangler deploy`.
3. Deploy. The storage and the link to the existing backend (`misty-king-2118`) come from `wrangler.jsonc`. There is no secret to enter.
4. In Claude: Customize > Connectors > Add custom connector, paste the address above, sign in with a Chamo account.

If the Worker gets another address, change `PUBLIC_URL` in `src/config.js`.

It is built for the Workers Free plan. Route calculations run in the Durable Object, whose [CPU limit is 30 s](https://developers.cloudflare.com/durable-objects/platform/limits/) instead of the [10 ms of a plain request](https://developers.cloudflare.com/workers/platform/limits/).

## Tests

`npm ci`, then `npm test` for the calculations. `npm run test:e2e` runs the built Worker against the Firebase emulators with the real `firestore.rules` (needs Java and `firebase-tools` 14).
