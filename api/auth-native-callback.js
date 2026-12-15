// HTTPS bridge for Capacitor OAuth: Supabase redirects here after Google/GitHub/Apple,
// then we 302 to landscape:// so SFSafariViewController reliably opens the app.
// Dashboard: add this URL (and landscape://auth/callback) under Supabase → Authentication → URL Configuration → Redirect URLs.

module.exports = (req, res) => {
  try {
    const incoming = new URL(req.url || '/', 'https://landscape.local');
    const deep = new URL('landscape://auth/callback');
    incoming.searchParams.forEach((value, key) => {
      deep.searchParams.set(key, value);
    });
    // Hash fragments never reach the server; PKCE uses ?code= so query is enough.
    res.statusCode = 302;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Location', deep.toString());
    res.end();
  } catch (e) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Invalid OAuth callback.');
  }
};
