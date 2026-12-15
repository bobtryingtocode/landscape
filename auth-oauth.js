// Pure helpers for Google sign-in via Supabase Auth (PKCE).
// Loaded by index.html as a classic script and required by tests. No secrets live here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.LandscapeOAuth = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SUPABASE_PROJECT_REF = 'glhdrtscwjnfwbzyquii';
  const DEFAULT_APP_ORIGIN = 'https://landscape-henna.vercel.app';

  // Web returns to the site root so /index.html and / share one allow-list entry.
  // The iPhone app returns through the HTTPS bridge, which forwards the PKCE code
  // to landscape:// — the verifier stays in the app webview that started the flow.
  function callbackUrl({ native, origin, hostedOrigin } = {}) {
    if (native) {
      const hosted = String(hostedOrigin || '').replace(/\/$/, '');
      if (!hosted) {
        const err = new Error('Rebuild the iPhone app with LANDSCAPE_API set to your hosted site so OAuth can return to Landscape.');
        err.code = 'native_origin';
        throw err;
      }
      return hosted + '/api/auth-native-callback';
    }
    const base = String(origin || '').replace(/\/$/, '');
    if (!/^https?:\/\//.test(base)) {
      const err = new Error('OAuth needs the hosted app');
      err.code = 'hosted_origin';
      throw err;
    }
    return base + '/?auth=callback';
  }

  function parseAuthReturn(url, base) {
    let u;
    try { u = new URL(url, base || 'https://landscape.local'); }
    catch (_) { return { error: 'Invalid sign-in return link' }; }
    const q = u.searchParams;
    const hash = u.hash ? new URLSearchParams(u.hash.replace(/^#/, '')) : new URLSearchParams();
    const err = q.get('error') || hash.get('error');
    const desc = q.get('error_description') || hash.get('error_description') || q.get('error_code') || hash.get('error_code');
    if (err) return { error: desc || err, error_code: err };
    return {
      code: q.get('code') || hash.get('code') || '',
      access_token: hash.get('access_token') || q.get('access_token') || '',
      refresh_token: hash.get('refresh_token') || q.get('refresh_token') || '',
    };
  }

  // Shown when Auth settings report Google (and the other wanted providers) as off.
  // The callback URI is Supabase's, not the app's — that is what Google Cloud must allow.
  function googleSetupHint({ supabaseUrl, appUrl } = {}) {
    const url = String(supabaseUrl || '').replace(/\/$/, '');
    let ref = SUPABASE_PROJECT_REF;
    try { ref = new URL(url).hostname.split('.')[0] || ref; } catch (_) {}
    const callback = url ? (url + '/auth/v1/callback') : ('https://' + SUPABASE_PROJECT_REF + '.supabase.co/auth/v1/callback');
    const app = String(appUrl || DEFAULT_APP_ORIGIN).replace(/\/$/, '');
    return 'Google sign-in is not switched on yet. In Google Cloud create a Web application OAuth client and set Authorized redirect URI to ' + callback + '. In Supabase project ' + ref + ', open Authentication → Providers, enable Google, and paste the client ID and secret (never commit them). Set Site URL to ' + app + ' and add redirect URLs: ' + app + '/**, ' + app + '/?auth=callback, http://localhost:3000/**, http://127.0.0.1:3000/**, ' + app + '/api/auth-native-callback, and landscape://auth/callback.';
  }

  return { callbackUrl, parseAuthReturn, googleSetupHint, SUPABASE_PROJECT_REF, DEFAULT_APP_ORIGIN };
});
