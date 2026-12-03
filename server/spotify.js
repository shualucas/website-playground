export const SPOTIFY_SCOPES = ["user-read-currently-playing", "user-read-recently-played"];
export const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
const API = "https://api.spotify.com/v1/me/player";

export class SpotifyError extends Error {
  constructor(code, status, retryAfter = 60) {
    super("Spotify listening is unavailable");
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const retryDelay = response => {
  const seconds = Number(response.headers?.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(86400, Math.ceil(seconds)) : 60;
};

async function readResponse(response, tokenRequest = false) {
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) throw new SpotifyError("SPOTIFY_RATE_LIMITED", 429, retryDelay(response));
    if (response.status === 401 || response.status === 403 || (tokenRequest && data?.error === "invalid_grant")) {
      throw new SpotifyError("SPOTIFY_RECONNECT_REQUIRED", response.status, 900);
    }
    throw new SpotifyError("SPOTIFY_HTTP_ERROR", response.status);
  }
  if (!data || typeof data !== "object") throw new SpotifyError("SPOTIFY_INVALID_RESPONSE", response.status);
  return data;
}

export function normalizeSpotifyTrack(track, { playing = false, playedAt = null } = {}) {
  if (track?.type !== "track" || typeof track.name !== "string" || !track.name) return null;
  const artists = Array.isArray(track.artists) ? track.artists.map(artist => artist?.name).filter(name => typeof name === "string" && name) : [];
  const url = track.external_urls?.spotify;
  const images = Array.isArray(track.album?.images) ? track.album.images : [];
  return {
    title: track.name,
    artist: artists.join(", ") || "Unknown artist",
    url: typeof url === "string" && url.startsWith("https://open.spotify.com/") ? url : `https://open.spotify.com/search/${encodeURIComponent([track.name, ...artists].join(" "))}`,
    artwork: images.find(image => typeof image?.url === "string" && image.url.startsWith("https://"))?.url || "",
    playing,
    playedAt: Number.isFinite(playedAt) ? playedAt : null,
  };
}

// One read-only owner connection. OAuth credentials never cross the API boundary.
export function createSpotifyReader({ clientId, refreshToken, fetcher = fetch, clock = Date.now }) {
  let accessToken = "", tokenExpires = 0, tokenPending = null;
  let currentRefreshToken = refreshToken;
  const access = async signal => {
    if (accessToken && clock() < tokenExpires) return accessToken;
    tokenPending ??= (async () => {
      const response = await fetcher(SPOTIFY_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: currentRefreshToken }),
        signal,
      });
      const data = await readResponse(response, true);
      if (typeof data?.access_token !== "string" || !data.access_token || !(Number(data.expires_in) > 0)) throw new SpotifyError("SPOTIFY_INVALID_RESPONSE", response.status);
      accessToken = data.access_token;
      tokenExpires = clock() + Math.max(1, Number(data.expires_in) - 30) * 1000;
      if (typeof data.refresh_token === "string" && data.refresh_token) currentRefreshToken = data.refresh_token;
      return accessToken;
    })().finally(() => { tokenPending = null; });
    return tokenPending;
  };
  const request = async (path, signal) => {
    const token = await access(signal);
    const send = value => fetcher(`${API}/${path}`, { headers: { Authorization: `Bearer ${value}` }, signal });
    let response = await send(token);
    if (response.status === 401) {
      // Both reads can discover expiry together; share the replacement token.
      if (accessToken === token) tokenExpires = 0;
      response = await send(await access(signal));
    }
    return readResponse(response);
  };
  return async signal => {
    const [current, history] = await Promise.all([
      request("currently-playing", signal),
      request("recently-played?limit=5", signal),
    ]);
    if (!Array.isArray(history?.items)) throw new SpotifyError("SPOTIFY_INVALID_RESPONSE", 200);
    const recent = history.items.map(item => normalizeSpotifyTrack(item?.track, { playedAt: Date.parse(item?.played_at) })).filter(Boolean).slice(0, 5);
    const track = normalizeSpotifyTrack(current?.item, { playing: current?.is_playing === true }) || recent[0] || null;
    return { track, recent };
  };
}
