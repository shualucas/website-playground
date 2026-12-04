# Spotify listening connection

The existing footer reads the owner's current song and five recently played tracks from Spotify. Visitors never sign in. Playback controls, device details, private account information, and credentials are not exposed. The existing layout, dithered album transitions, history panel, keyboard behavior, reduced motion, and mobile hiding remain intact.

## Create the app

1. In the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), create an app for this portfolio and select **Web API**.
2. Add this exact redirect URI: `https://joshglucas.com/spotify-connect.html`.
3. Copy its **Client ID**. A client secret is not needed: the private helper uses Authorization Code with PKCE.
4. Use the Spotify account that owns the app, with an active Premium subscription. Development-mode apps currently require Premium on the developer account; allowlist the listening account under Users and Access if it differs from the owner.

Sources: [Spotify development mode](https://developer.spotify.com/documentation/web-api/concepts/quota-modes), [PKCE](https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow), [loopback redirects](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri).

## Connect in a regular browser

Open `https://joshglucas.com/spotify-connect.html`, enter the app's Client ID, and select **Connect Spotify**. Approve the two read-only scopes:

- `user-read-currently-playing`
- `user-read-recently-played`

The HTTPS callback returns to that same browser tab. The helper checks a random OAuth state and ten-minute expiry, removes the one-time authorization code from the URL, and exchanges it directly with Spotify using S256 PKCE. Only the pending verifier/state are held in session storage; the returned refresh token stays in the owner tab's masked field until copied or cleared. It is not sent to the portfolio server, logged, or saved in browser storage. No analytics or third-party scripts are loaded. The helper is marked noindex/no-store and has a restrictive content security policy.

Copy the values directly into Vercel's private server environment using the page's **Copy ID** and **Copy token** buttons. Do not share them in chat. This public setup page only authorizes the Spotify account signing in; it cannot edit the website or update its server environment. Visitors never need to use it.

## Optional local connection

The local CLI remains available. Add `http://127.0.0.1:43821/callback` as an additional Spotify redirect URI and run the helper in the checkout **on the same computer as the browser used to authorize Spotify**:

```sh
npm run connect:spotify -- --client-id YOUR_CLIENT_ID
```

The helper binds to loopback only, checks OAuth state and granted scopes, and shuts down after connecting or ten minutes. It saves the two variables in ignored `.env.local` with owner-only permissions while preserving other entries. The token is never printed or returned to the browser. A Cloud helper cannot receive a loopback callback from a browser on the user's own computer; use the HTTPS helper above instead.

Restart Vite after connecting locally. Active music shows the current song; paused playback shows “last listened”; no active device falls back to recent history. Ads and podcast episodes are not presented as songs.

## Publish

In Vercel → website-playground → Settings → Environment Variables, add the values from the HTTPS helper (or `.env.local` for the CLI flow) as **server-only** variables:

- `SPOTIFY_CLIENT_ID`
- `SPOTIFY_REFRESH_TOKEN` (mark sensitive)

Set the Production scope and, if desired, Preview. Do not use `VITE_` prefixes. Never paste a refresh token, client secret, or access token into chat, source files, screenshots, or build commands. Add the values through Vercel's private environment settings, then deploy the Spotify change. The former Last.fm variables are no longer read and can be removed once the Spotify deployment is verified.

Confirm `/api/listening` returns HTTP 200 and shows the correct song. After stopping playback, check “last listened” and the five-song disclosure. Normal automated browser tests mock the endpoint; do not run repeated tests against production.

## Caching and failures

Successful snapshots are cached/coalesced in a warm server instance for 20 seconds and shared at Vercel's CDN for 20 seconds. Access tokens are refreshed server-side before expiry. Visitors poll every 20 seconds while their tab is visible, with no overlapping requests. Failed browser requests back off to 40, 80, 160, and then 300 seconds, honoring a longer server `Retry-After`. Unconfigured connections retry after 15 minutes. Returning to a visible tab honors an existing cooldown.

The server separately backs off upstream failures and honors Spotify rate-limit delays. If its warm instance has an earlier successful snapshot, it returns that snapshot as stale, explicitly clears live playback, and asks the client to retry later. Otherwise it returns a sanitized error. The last good data is in memory, not durable storage: a cold instance cannot recover an earlier snapshot. CDN hits avoid upstream reads, but polling still counts as CDN traffic.

Logs contain only a fixed event/code and numeric upstream status. Provider messages, headers, URLs, credentials, and raw exceptions are excluded. Diagnostic codes:

| Code | Action |
| --- | --- |
| `LISTENING_NOT_CONFIGURED` | Add both server variables and redeploy. |
| `SPOTIFY_RECONNECT_REQUIRED` | Check Premium, app/user access and granted permissions, then rerun the connection helper and update the deployed refresh token. |
| `SPOTIFY_RATE_LIMITED` | Wait for `Retry-After`; the widget retains known data when available. |
| `SPOTIFY_TIMEOUT`, `SPOTIFY_HTTP_ERROR` | Retry with backoff; inspect the sanitized upstream status. |
| `SPOTIFY_INVALID_RESPONSE`, `LISTENING_LOOKUP_FAILED` | Inspect server diagnostics and the provider response contract without logging secrets. |

Spotify currently documents a six-month refresh-token lifetime. The owner will need to reconnect before expiry; refreshing access tokens does not extend that lifetime. Revoking the app in Spotify also requires reconnecting. See [refreshing tokens](https://developer.spotify.com/documentation/web-api/tutorials/refreshing-tokens).

## Checks

```sh
npm run test:listening
npm run test:listening:ui -- --project=ui
npm run build
```
