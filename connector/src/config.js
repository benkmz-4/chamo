// Where this connector is published. Sign-in tokens are bound to this exact address.
export const PUBLIC_URL = 'https://chamo-connector.slope-tracks-app.workers.dev';
export const APP_URL = 'https://benkmz-4.github.io/chamo/';

// Public identifiers, the same as in ../config.js. Access is protected by the Firestore rules, not by this key.
export const FIREBASE_KEY = 'AIzaSyCb3-t7zcRlEnHelT_JeZkynvos6L96s7A';
export const FIREBASE_PROJECT = 'slope-tracks';

// The only place sign-ins may be sent back to: Claude on the web, desktop and mobile.
export const REDIRECTS = ['https://claude.ai/api/mcp/auth_callback'];
export const SCOPE = 'routes:read';
