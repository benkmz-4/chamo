// Firebase web config for the account + sync feature.
// These values are public identifiers, not secrets: access is protected by Firestore security rules (see firestore.rules).
// Set to null to run the app without accounts.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCb3-t7zcRlEnHelT_JeZkynvos6L96s7A",
  authDomain: "slope-tracks.firebaseapp.com",
  projectId: "slope-tracks",
  storageBucket: "slope-tracks.firebasestorage.app",
  messagingSenderId: "261281695018",
  appId: "1:261281695018:web:c6251d539ca72f509f0a53"
};

// Address of the site backend (Cloudflare Worker) that holds the API keys. Empty = each user pastes their own keys in Profile.
window.ST_API = "https://misty-king-2118.slope-tracks-app.workers.dev";

// Strava app Client ID (public, not a secret). The secret lives only in Cloudflare.
window.STRAVA_ID = "311049";
