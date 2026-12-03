import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { SPOTIFY_SCOPES, SPOTIFY_TOKEN_URL } from "./spotify.js";

export const SPOTIFY_REDIRECT_URI = "http://127.0.0.1:43821/callback";

export function createSpotifyAuthorization(clientId, redirectUri = SPOTIFY_REDIRECT_URI) {
  const verifier = randomBytes(64).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const url = new URL("https://accounts.spotify.com/authorize");
  url.search = new URLSearchParams({
    client_id: clientId, response_type: "code", redirect_uri: redirectUri,
    scope: SPOTIFY_SCOPES.join(" "), state,
    code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  }).toString();
  return { url: url.href, state, verifier };
}

export function spotifyStateMatches(expected, supplied) {
  if (typeof supplied !== "string") return false;
  const a = Buffer.from(expected), b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function exchangeSpotifyCode({ clientId, code, verifier, redirectUri = SPOTIFY_REDIRECT_URI, fetcher = fetch }) {
  const response = await fetcher(SPOTIFY_TOKEN_URL, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || typeof data?.refresh_token !== "string" || !data.refresh_token) throw new Error("Spotify authorization failed. Re-run the connection and check the app's redirect URI.");
  const granted = new Set(typeof data.scope === "string" ? data.scope.split(" ") : []);
  if (!SPOTIFY_SCOPES.every(scope => granted.has(scope))) throw new Error("Spotify did not grant both listening permissions. Re-run the connection and approve them.");
  return data.refresh_token;
}

export function updateSpotifyEnv(existing, clientId, refreshToken) {
  const values = { SPOTIFY_CLIENT_ID: clientId, SPOTIFY_REFRESH_TOKEN: refreshToken };
  let result = existing;
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${JSON.stringify(value)}`;
    const pattern = new RegExp(`^(?:export\\s+)?${key}\\s*=.*$`, "gm");
    if (pattern.test(result)) result = result.replace(pattern, () => line);
    else result = `${result}${result && !result.endsWith("\n") ? "\n" : ""}${line}\n`;
  }
  return result;
}
