# Landscape for iPhone

The web app inside a native iOS shell (Capacitor). Same features, same account, plus an in-app browser
for assessor cards and checkout, the share sheet, and a return link after checkout.

## One-time setup on a Mac
1. Install **Xcode** from the Mac App Store (free, ~15 GB), open it once and accept the license.
2. In Terminal:
   ```
   cd ~/code/landscape/mobile
   npm install
   npx cap add ios
   ./scripts/after-add-ios.sh
   npm run ios
   ```
   Xcode opens. Select the **App** target → Signing & Capabilities → pick your Team (your Apple ID works for
   running on your own phone). Plug in your iPhone, choose it at the top, press ▶.
3. Sign-in: email codes work with no extra native setup. **OAuth (Google / GitHub / Apple)** also works in the app via the in-app browser + `landscape://` return (registered by `after-add-ios.sh`). In Supabase → Authentication → URL Configuration, allow:
   - `https://<your-hosted-app>/api/auth-native-callback`
   - `landscape://auth/callback`
   Build with `LANDSCAPE_API=https://<your-hosted-app> npm run ios` so the OAuth bridge hits your deployment.

## Every time the web app changes
```
npm run ios
```
copies `../index.html` and `../auth-oauth.js` into the app, points it at your hosted API (`LANDSCAPE_API=https://… npm run ios` to override),
syncs native plugins and opens Xcode. Press ▶ again.

## App Store notes
- Credits and plans are bought through Stripe in the browser, outside the app. Apple's rules on external purchases
  differ by country; in the US, apps may link out to a web checkout. If review pushes back, the fallback is Apple
  In-App Purchase (StoreKit) for the same packs and plans — the credit ledger already supports a second source.
- Owner data is public record; say so in the App Store privacy details and in your terms.
