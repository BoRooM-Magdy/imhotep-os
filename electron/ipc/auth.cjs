'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { app, shell } = require('electron');
const { registerHandle, escapeHtml } = require('../lib/security.cjs');

/**
 * Optional Google OAuth sign-in.
 *
 * Google sign-in only works when the user/deployer provides their own OAuth
 * client ID (GOOGLE_CLIENT_ID env var, or googleClientId in
 * <userData>/config.json). Without it the handler rejects with a clear message
 * and the app keeps working through the local profile sign-in.
 */

const OAUTH_PORT = 8440;
const REDIRECT_URI = `http://127.0.0.1:${OAUTH_PORT}/callback`;

function resolveGoogleClientId() {
  if (process.env.GOOGLE_CLIENT_ID) return process.env.GOOGLE_CLIENT_ID.trim();

  const candidates = [
    path.join(app.getPath('userData'), 'config.json'),
    path.join(process.cwd(), 'config.json'),
  ];
  for (const configPath of candidates) {
    try {
      if (!fs.existsSync(configPath)) continue;
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (typeof config.googleClientId === 'string' && config.googleClientId.trim()) {
        return config.googleClientId.trim();
      }
    } catch {
      /* ignore malformed config */
    }
  }
  return null;
}

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><title>${escapeHtml(title)}</title>
<style>
  body { margin:0; background:#0d0e12; color:#c8c8d4; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
         display:flex; align-items:center; justify-content:center; min-height:100vh; }
  .box { max-width:440px; padding:36px; border-radius:14px; background:#111218; border:1px solid rgba(212,175,55,0.2); text-align:center; }
  h1 { color:#D4AF37; font-size:20px; margin:0 0 12px; letter-spacing:0.04em; }
  p { font-size:13px; line-height:1.7; color:#9999b0; margin:0; }
  strong { color:#e8e8f0; }
</style></head><body><div class="box"><h1>${escapeHtml(title)}</h1>${body}</div></body></html>`;
}

function registerAuth(ipcMain) {
  let oauthServer = null;

  registerHandle(ipcMain, 'google-login', async () => {
    const clientId = resolveGoogleClientId();
    if (!clientId) {
      throw new Error(
        'Google sign-in is not configured on this install. Use the local profile to continue, ' +
        'or set GOOGLE_CLIENT_ID (see README) to enable Google sign-in.',
      );
    }

    if (oauthServer) {
      try { oauthServer.close(); } catch { /* already closed */ }
      oauthServer = null;
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        try { if (oauthServer) oauthServer.close(); } catch { /* ignore */ }
        oauthServer = null;
        fn(value);
      };

      oauthServer = http.createServer(async (req, res) => {
        const parsedUrl = new URL(req.url, `http://${req.headers.host || `127.0.0.1:${OAUTH_PORT}`}`);
        const pathname = parsedUrl.pathname;

        if (pathname === '/callback') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!DOCTYPE html><html><body><script>
            if (window.location.hash) {
              const params = new URLSearchParams(window.location.hash.substring(1));
              const token = params.get('access_token');
              if (token) {
                window.location.href = '/token-received?access_token=' + encodeURIComponent(token);
              } else {
                document.body.textContent = 'Access token not found in the Google response.';
              }
            } else {
              document.body.textContent = 'Access token not found in the Google response.';
            }
          </script></body></html>`);
          return;
        }

        if (pathname === '/token-received') {
          const token = parsedUrl.searchParams.get('access_token');
          if (!token) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(page('Sign-in failed', '<p>Google did not return an access token.</p>'));
            return;
          }
          try {
            const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!infoRes.ok) throw new Error('Google rejected the sign-in token.');
            const data = await infoRes.json();
            const email = typeof data.email === 'string' ? data.email : '';
            const name = typeof data.name === 'string' && data.name ? data.name : email.split('@')[0];
            if (!email) throw new Error('Google did not return an email address.');

            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(page(
              'Signed in',
              `<p>Signed in as <strong>${escapeHtml(email)}</strong>.<br>You can close this tab and return to Imhotep OS.</p>
               <script>setTimeout(() => window.close(), 2500);</script>`,
            ));
            finish(resolve, { email, name });
          } catch (e) {
            res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(page('Sign-in failed', `<p>${escapeHtml(e.message || 'Unknown error')}</p>`));
            finish(reject, new Error(e.message || 'Google sign-in failed.'));
          }
          return;
        }

        res.writeHead(404);
        res.end();
      });

      oauthServer.on('error', (e) => {
        finish(reject, new Error(`Could not start the local sign-in server on port ${OAUTH_PORT}: ${e.message}`));
      });

      oauthServer.listen(OAUTH_PORT, '127.0.0.1', () => {
        const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
          client_id: clientId,
          redirect_uri: REDIRECT_URI,
          response_type: 'token',
          scope: 'openid email profile',
          prompt: 'select_account',
        }).toString();
        shell.openExternal(authUrl);
      });
    });
  });
}

module.exports = { registerAuth };
