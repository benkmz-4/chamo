// Chamo connector for Claude: a remote MCP server with its own sign-in. See README.md.
import { AuthorizationError, CimdFetchError, OAuthError, OAuthProvider, insufficientScope } from '@cloudflare/workers-oauth-provider';
import { PUBLIC_URL, REDIRECTS, SCOPE } from './config.js';
import { memberStatus, refreshSession } from './firebase.js';
import { message, signIn } from './page.js';

export { UserRoutes } from './user.js';

const MCP = {
  fetch(request, env, ctx) {
    if (!ctx.auth.scope.includes(SCOPE)) return insufficientScope(ctx.auth, [SCOPE]);
    const { uid, idToken } = ctx.props;
    // The object is chosen by the user ID in the verified token. Nothing in the request can change it.
    return env.USER.get(env.USER.idFromName(uid)).serve(request, { uid, idToken });
  },
};

async function authorize(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  if (request.method === 'GET') {
    const asked = await oauth.parseAuthRequest(request);
    if (!REDIRECTS.includes(asked.redirectUri)) return message('This app can’t connect', 'Chamo only accepts connections from Claude.', 403);
    const details = await oauth.describeConsent(asked);
    return signIn(details, await oauth.beginConsent(asked));
  }
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });

  const form = await request.formData(), handle = String(form.get('handle') || '');
  if (form.get('decision') !== 'approve') { const { headers } = await oauth.denyConsent(request, handle); return new Response(null, { status: 302, headers }); }
  let s;
  try { s = await refreshSession(String(form.get('session') || '')); }
  catch (e) { return e.code === 'signin' ? message('Sign-in failed', 'Go back to Claude and connect again.', 401) : message('Try again in a moment', e.message, 503); }
  const status = await memberStatus(s.idToken, s.uid);
  if (status !== 'approved') return message(status === 'blocked' ? 'This account is blocked' : 'Waiting for approval', status === 'blocked' ? 'The site owner has blocked this Chamo account.' : 'The site owner has not approved this Chamo account yet. Connect again once it is approved.', 403);
  const ok = await oauth.approveConsent(request, handle, { scope: [SCOPE, 'offline_access'] });
  const { redirectTo } = await oauth.completeAuthorization({ request: ok.request, userId: s.uid, metadata: {}, scope: ok.request.scope, props: { uid: s.uid, refresh: s.refresh } });
  ok.headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers: ok.headers });
}

// The map app was once published at this address by mistake. Browsers that opened it keep a copy that would hide the sign-in page:
// this replacement for its sw.js removes that copy.
const NO_APP = `self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.map(x=>caches.delete(x)))).then(()=>self.registration.unregister()).then(()=>self.clients.matchAll({type:'window'})).then(w=>Promise.all(w.map(c=>c.navigate(c.url))))));`;

const pages = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === '/authorize') return await authorize(request, env);
      if (pathname === '/' && request.method === 'GET') return message('Chamo connector', `To use your Chamo routes in Claude, add a custom connector in Claude with this address: ${PUBLIC_URL}/mcp`, 200);
      if (pathname === '/sw.js') return new Response(NO_APP, { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' } });
      return new Response('Not found', { status: 404 });
    } catch (e) {
      if (e instanceof AuthorizationError && e.redirectTo && REDIRECTS.includes(e.redirectUri)) return Response.redirect(e.redirectTo, 302);
      if (e instanceof AuthorizationError) return message('This sign-in can’t continue', 'It expired, was already used, or was opened in another browser. Go back to Claude and connect again.');
      if (e instanceof CimdFetchError) return message('This app can’t connect', 'Its identity could not be checked. Try again in a few minutes.');
      console.error('page', e.message);
      return message('Something went wrong', 'Try again in a moment.', 500);
    }
  },
};

export default new OAuthProvider({
  apiRoute: '/mcp',
  apiHandler: MCP,
  defaultHandler: pages,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/oauth/token',
  scopesSupported: [SCOPE, 'offline_access'],
  requiredScopes: [SCOPE],
  resourceMetadata: { resource: PUBLIC_URL + '/mcp', authorization_servers: [PUBLIC_URL], resource_name: 'Chamo' },
  clientIdMetadataDocumentEnabled: true, // Claude's published identity. No open registration endpoint.
  refreshTokenIdleTTL: 60 * 86400,
  // Each Claude token carries one Firebase ID token and never outlives it. The Firebase refresh token stays in the encrypted grant.
  // So a new password, a disabled account or a deleted one ends the connection within the hour.
  async tokenExchangeCallback({ props }) {
    try {
      const s = await refreshSession(props.refresh);
      if (s.uid !== props.uid) throw new OAuthError('invalid_grant', { description: 'Sign in again' });
      return { accessTokenProps: { uid: s.uid, idToken: s.idToken }, newProps: { uid: s.uid, refresh: s.refresh }, accessTokenTTL: Math.max(60, s.expiresIn - 120) };
    } catch (e) {
      if (e instanceof OAuthError) throw e;
      if (e.code === 'signin') throw new OAuthError('invalid_grant', { description: 'Sign in again' });
      throw new OAuthError('temporarily_unavailable', { description: 'Chamo accounts are unavailable', statusCode: 503, headers: { 'Retry-After': '30' } });
    }
  },
});
