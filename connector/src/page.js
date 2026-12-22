// The sign-in page Claude opens. The password goes from the browser straight to Firebase; this server only receives the resulting session.
import { APP_URL, FIREBASE_KEY } from './config.js';

export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const CSS = `:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;font:16px/1.5 system-ui,sans-serif;background:#eef2ef;color:#17231d}
main{width:100%;max-width:400px;background:#fff;border-radius:16px;padding:28px;box-shadow:0 8px 30px #0002}h1{font-size:22px;line-height:1.25;margin:0 0 12px}p{margin:0 0 12px}ul{margin:0 0 16px;padding-left:20px}
label{display:block;margin:0 0 12px;font-weight:600}input{display:block;width:100%;margin-top:4px;padding:11px;font:inherit;border:1px solid #8a9a91;border-radius:9px;background:transparent;color:inherit}
button{width:100%;padding:12px;font:inherit;font-weight:600;border-radius:9px;border:1px solid #1f5c43;background:#1f5c43;color:#fff;cursor:pointer}button.no{margin-top:4px;background:transparent;color:inherit;border-color:#8a9a91}button:disabled{opacity:.6}
#msg{color:#b3261e;min-height:1.5em;margin:8px 0 0}.small{font-size:14px;opacity:.8;margin:14px 0 0}a{color:inherit}
@media(prefers-color-scheme:dark){body{background:#101814;color:#e6eee9}main{background:#1a2520}#msg{color:#ffb4ab}}`;

const SCRIPT = `const f=document.getElementById('in'),m=document.getElementById('msg'),b=document.getElementById('go');
const say={INVALID_LOGIN_CREDENTIALS:'Wrong email or password.',INVALID_PASSWORD:'Wrong email or password.',EMAIL_NOT_FOUND:'Wrong email or password.',INVALID_EMAIL:'That email address does not look right.',USER_DISABLED:'This account is disabled.',TOO_MANY_ATTEMPTS_TRY_LATER:'Too many tries. Wait a few minutes.'};
f.addEventListener('submit',async e=>{e.preventDefault();b.disabled=true;m.textContent='Signing in…';
try{const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_KEY}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:document.getElementById('email').value.trim(),password:document.getElementById('pass').value,returnSecureToken:true})});
const j=await r.json();if(!r.ok)throw new Error(say[String(j.error&&j.error.message).split(' ')[0]]||'Could not sign in. Try again.');
document.getElementById('session').value=j.refreshToken;document.getElementById('pass').value='';HTMLFormElement.prototype.submit.call(f)}
catch(x){m.textContent=x instanceof TypeError?'No connection to the account service.':x.message;b.disabled=false}});`;

function html(title, body, { status = 200, headers = new Headers(), script = false } = {}) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  // form-action also covers the redirect that follows the form, hence claude.ai
  headers.set('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src https://identitytoolkit.googleapis.com; form-action 'self' https://claude.ai; frame-ancestors 'none'; base-uri 'none'`);
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style nonce="${nonce}">${CSS}</style><main>${body}</main>${script ? `<script nonce="${nonce}">${SCRIPT}</script>` : ''}</html>`, { status, headers });
}

export const message = (title, text, status = 400) => html(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p><p class="small"><a href="${APP_URL}">Open Chamo</a></p>`, { status });

export function signIn(details, { handle, headers }) {
  const name = esc(details.clientName);
  return html('Connect Chamo', `<h1>Let ${name} read your Chamo routes?</h1>
<p>Published by <b>${esc(details.clientDomain || 'an unverified app')}</b>. Access is sent to <b>${esc(details.redirectHost)}</b>.</p>
<ul><li>It can read your saved routes, their descriptions and your pace.</li><li>It can't change or delete anything.</li><li>It can't see your safety contact or your Strava link.</li></ul>
<form id="in" method="post" action="/authorize"><input type="hidden" name="handle" value="${esc(handle)}"><input type="hidden" name="decision" value="approve"><input type="hidden" name="session" id="session">
<label>Chamo email<input id="email" type="email" autocomplete="username" required></label><label>Password<input id="pass" type="password" autocomplete="current-password" required></label>
<button id="go">Sign in and allow</button><p id="msg" role="alert"></p></form>
<form method="post" action="/authorize"><input type="hidden" name="handle" value="${esc(handle)}"><input type="hidden" name="decision" value="deny"><button class="no">Cancel</button></form>
<p class="small">Forgot your password? Reset it in <a href="${APP_URL}">Chamo</a>, under Profile.</p>`, { headers, script: true });
}
