export const FLOW_KEY = "portfolio.spotify.connection.v1";
export const SCOPES = ["user-read-currently-playing", "user-read-recently-played"];
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function authorization(clientId, redirectUri) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(64)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const url = new URL("https://accounts.spotify.com/authorize");
  url.search = new URLSearchParams({
    client_id: clientId, response_type: "code", redirect_uri: redirectUri,
    scope: SCOPES.join(" "), state, code_challenge_method: "S256", code_challenge: base64url(new Uint8Array(digest)),
  }).toString();
  return { clientId, redirectUri, verifier, state, createdAt: Date.now(), url: url.href };
}

export function validCallback(flow, state, redirectUri, now = Date.now()) {
  return Boolean(flow && typeof state === "string" && state && flow.state === state && flow.redirectUri === redirectUri
    && typeof flow.verifier === "string" && flow.verifier.length >= 43
    && typeof flow.clientId === "string" && /^[a-f0-9]{32}$/i.test(flow.clientId)
    && Number.isFinite(flow.createdAt) && now >= flow.createdAt && now - flow.createdAt < 600000);
}

export async function exchange(flow, code, fetcher = fetch) {
  const response = await fetcher("https://accounts.spotify.com/api/token", {
    method: "POST", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: flow.clientId, code_verifier: flow.verifier, code, redirect_uri: flow.redirectUri }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || typeof data?.refresh_token !== "string" || !data.refresh_token) throw new Error("Spotify could not finish the connection. Check your app’s access and redirect URI, then connect again.");
  const granted = new Set(typeof data.scope === "string" ? data.scope.split(" ") : []);
  if (!SCOPES.every(scope => granted.has(scope))) throw new Error("Both read-only listening permissions are needed. Connect again and approve them in Spotify.");
  return data.refresh_token;
}
