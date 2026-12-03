import { createSpotifyReader, SpotifyError } from "../server/spotify.js";

const CACHE_MS = 20000;

export function createListeningHandler({ clientId = "", refreshToken = "", fetcher = fetch, clock = Date.now, logger = console.error } = {}) {
  const configured = Boolean(clientId.trim() && refreshToken.trim());
  const read = createSpotifyReader({ clientId: clientId.trim(), refreshToken: refreshToken.trim(), fetcher, clock });
  let cached = null, expires = 0, pending = null, failure = null, nextAttempt = 0, failures = 0;
  const refresh = async () => {
    try {
      cached = await read(AbortSignal.timeout(6500));
      expires = clock() + CACHE_MS;
      failure = null; failures = 0; nextAttempt = 0;
    } catch (error) {
      failures++;
      const code = error instanceof SpotifyError ? error.code : error?.name === "TimeoutError" ? "SPOTIFY_TIMEOUT" : "LISTENING_LOOKUP_FAILED";
      const retryAfter = Math.max(error instanceof SpotifyError ? error.retryAfter : 60, Math.min(300, 30 * 2 ** Math.min(failures, 4)));
      failure = { code, retryAfter };
      nextAttempt = clock() + retryAfter * 1000;
      const diagnostic = { event: "listening_lookup_failed", code };
      if (error instanceof SpotifyError && Number.isInteger(error.status)) diagnostic.upstreamStatus = error.status;
      // Never log provider bodies, URLs, authorization headers, tokens, or stacks.
      logger(diagnostic);
    }
  };
  return async function listening(req, res) {
    res.setHeader("Content-Type", "application/json");
    if (req.method !== "GET") {
      res.setHeader("Cache-Control", "no-store"); res.setHeader("Allow", "GET"); res.statusCode = 405; res.end(); return;
    }
    if (!configured) {
      res.setHeader("Cache-Control", "no-store"); res.setHeader("Retry-After", "900"); res.statusCode = 503;
      res.end(JSON.stringify({ code: "LISTENING_NOT_CONFIGURED", error: "Listening is not configured on this deployment." })); return;
    }
    if (clock() >= expires && clock() >= nextAttempt) pending ??= refresh().finally(() => { pending = null; });
    if (pending) await pending;
    if (failure) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((nextAttempt - clock()) / 1000))));
      res.setHeader("Cache-Control", "no-store");
      if (cached) {
        res.statusCode = 200;
        res.end(JSON.stringify({ ...cached, track: cached.track ? { ...cached.track, playing: false } : null, stale: true }));
      } else {
        res.statusCode = failure.code === "SPOTIFY_RECONNECT_REQUIRED" ? 503 : 502;
        res.end(JSON.stringify({ code: failure.code, error: "Listening history is temporarily unavailable." }));
      }
      return;
    }
    // Vercel shares successful snapshots; browsers revalidate on each scheduled poll.
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=20");
    res.statusCode = 200; res.end(JSON.stringify(cached));
  };
}

export default createListeningHandler({ clientId: process.env.SPOTIFY_CLIENT_ID, refreshToken: process.env.SPOTIFY_REFRESH_TOKEN });
