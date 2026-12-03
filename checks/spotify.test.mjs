import test from "node:test";
import assert from "node:assert/strict";
import { createSpotifyReader, SPOTIFY_TOKEN_URL } from "../server/spotify.js";

const song = name => ({ type: "track", name, artists: [{ name: "First artist" }, { name: "Second artist" }], external_urls: { spotify: "https://open.spotify.com/track/fixture" }, album: { images: [{ url: "https://example.com/cover.jpg" }] } });
const json = (data, status = 200, retryAfter = null) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => retryAfter }, json: async () => data });
const options = fetcher => ({ clientId: "fixture-client", refreshToken: "fixture-refresh-secret", fetcher });

test("Spotify reads current playback and five recently played songs with PKCE credentials only on the server", async () => {
  const calls = [];
  const reader = createSpotifyReader(options(async (url, init) => {
    calls.push(url);
    if (url === SPOTIFY_TOKEN_URL) {
      assert.equal(init.method, "POST");
      assert.equal(init.body.get("client_id"), "fixture-client");
      assert.equal(init.body.get("refresh_token"), "fixture-refresh-secret");
      assert.equal(init.body.get("client_secret"), null);
      return json({ access_token: "fixture-access-secret", expires_in: 3600 });
    }
    assert.equal(init.headers.Authorization, "Bearer fixture-access-secret");
    return url.endsWith("currently-playing") ? json({ is_playing: true, item: song("Current") }) : json({ items: Array.from({ length: 5 }, (_, i) => ({ track: song(`Recent ${i}`), played_at: "2026-12-03T00:00:00Z" })) });
  }));
  const result = await reader(AbortSignal.timeout(1000));
  assert.equal(calls.filter(url => url === SPOTIFY_TOKEN_URL).length, 1);
  assert.equal(result.track.title, "Current");
  assert.equal(result.track.artist, "First artist, Second artist");
  assert.equal(result.track.playing, true);
  assert.equal(result.track.artwork, "https://example.com/cover.jpg");
  assert.equal(result.recent.length, 5);
  assert(result.recent.every(track => !track.playing && track.playedAt === Date.parse("2026-12-03T00:00:00Z")));
  assert(!JSON.stringify(result).includes("secret"));
});

test("Spotify handles no active device, paused playback, episodes, empty history and missing artwork", async () => {
  for (const [current, history, title] of [
    [null, [{ track: song("Last played") }], "Last played"],
    [{ is_playing: false, item: { ...song("Paused"), album: null } }, [], "Paused"],
    [{ is_playing: true, item: { type: "episode", name: "Podcast" } }, [{ track: song("Last music") }], "Last music"],
    [null, [], undefined],
  ]) {
    const reader = createSpotifyReader(options(async url => url === SPOTIFY_TOKEN_URL ? json({ access_token: "access", expires_in: 3600 }) : url.endsWith("currently-playing") ? json(current, current ? 200 : 204) : json({ items: history })));
    const result = await reader(AbortSignal.timeout(1000));
    assert.equal(result.track?.title, title);
    assert(!result.track?.playing);
    if (title === "Paused") assert.equal(result.track.artwork, "");
  }
});

test("Spotify reuses access tokens and refreshes expired tokens", async () => {
  let now = 0, refreshes = 0;
  const reader = createSpotifyReader({ ...options(async url => {
    if (url === SPOTIFY_TOKEN_URL) { refreshes++; return json({ access_token: `access-${refreshes}`, expires_in: 3600 }); }
    return url.endsWith("currently-playing") ? json(null, 204) : json({ items: [] });
  }), clock: () => now });
  await reader(); now = 20000; await reader(); assert.equal(refreshes, 1);
  now = 3600000; await reader(); assert.equal(refreshes, 2);
});

test("two expired-token responses share one refresh and only retry once", async () => {
  let refreshes = 0, reads = 0;
  const reader = createSpotifyReader(options(async (url, init) => {
    if (url === SPOTIFY_TOKEN_URL) return json({ access_token: `access-${++refreshes}`, expires_in: 3600 });
    reads++;
    if (init.headers.Authorization === "Bearer access-1") return json({ error: { message: "sensitive" } }, 401);
    return url.endsWith("currently-playing") ? json(null, 204) : json({ items: [] });
  }));
  assert.deepEqual(await reader(), { track: null, recent: [] });
  assert.equal(refreshes, 2); assert.equal(reads, 4);
});

test("Spotify exposes only safe classifications for expired authorization, rate limits and malformed payloads", async () => {
  for (const [failure, code, delay] of [
    [json({ error: "invalid_grant", error_description: "fixture-refresh-secret" }, 400), "SPOTIFY_RECONNECT_REQUIRED", 900],
    [json({ error: "fixture-refresh-secret" }, 429, "180"), "SPOTIFY_RATE_LIMITED", 180],
    [json({ error: "fixture-refresh-secret" }, 503), "SPOTIFY_HTTP_ERROR", 60],
    [json({ unexpected: "fixture-refresh-secret" }), "SPOTIFY_INVALID_RESPONSE", 60],
  ]) {
    const reader = createSpotifyReader(options(async () => failure));
    await assert.rejects(reader(), error => {
      assert.equal(error.code, code); assert.equal(error.retryAfter, delay);
      assert(!JSON.stringify(error).includes("fixture-refresh-secret"));
      return true;
    });
  }
});
