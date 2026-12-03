import test from 'node:test';
import assert from 'node:assert/strict';
import { createListeningHandler } from '../api/listening.js';
import { SPOTIFY_TOKEN_URL } from '../server/spotify.js';

const response = () => ({ headers: {}, statusCode: 0, body: '', setHeader(k, v) { this.headers[k] = v; }, end(body = '') { this.body = body; } });
const song = name => ({ type: 'track', name, artists: [{ name: 'Fixture artist' }], external_urls: { spotify: 'https://open.spotify.com/track/fixture' }, album: { images: [{ url: 'https://example.com/large.jpg' }] } });
const json = (data, status = 200, retryAfter = null) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => retryAfter }, json: async () => data });
const options = fetcher => ({ clientId: 'fixture-client', refreshToken: 'fixture-refresh-secret', fetcher, logger: () => {} });
const fixture = async url => url === SPOTIFY_TOKEN_URL ? json({ access_token: 'fixture-access-secret', expires_in: 3600 }) : url.endsWith('currently-playing') ? json({ is_playing: true, item: song('Current') }) : json({ items: Array.from({ length: 5 }, (_, i) => ({ track: song(`Past ${i}`), played_at: '2026-12-03T00:00:00Z' })) });

test('an unconfigured account makes no external request and requests a slow retry', async () => {
  const res = response();
  await createListeningHandler({ fetcher: () => { throw Error('Unexpected fetch'); } })({ method: 'GET' }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).code, 'LISTENING_NOT_CONFIGURED');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers['Retry-After'], '900');
});

test('listening is read-only', async () => {
  const res = response();
  await createListeningHandler({ fetcher: () => { throw Error('Unexpected fetch'); } })({ method: 'POST' }, res);
  assert.equal(res.statusCode, 405); assert.equal(res.headers.Allow, 'GET');
});

test('returns current playback and five past tracks, with a shared 20-second cache and no exposed credentials', async () => {
  let calls = 0, now = 0;
  const handler = createListeningHandler({ ...options(async (...args) => { calls++; return fixture(...args); }), clock: () => now });
  const a = response(), b = response(), c = response();
  await handler({ method: 'GET' }, a); now = 19999; await handler({ method: 'GET' }, b);
  assert.equal(calls, 3); assert.equal(b.body, a.body);
  const data = JSON.parse(a.body);
  assert.equal(data.track.playing, true); assert.equal(data.track.artwork, 'https://example.com/large.jpg');
  assert.deepEqual(data.recent.map(track => track.title), ['Past 0', 'Past 1', 'Past 2', 'Past 3', 'Past 4']);
  assert(data.recent.every(track => !track.playing)); assert(!a.body.includes('secret'));
  assert.equal(a.headers['Cache-Control'], 'public, max-age=0, s-maxage=20');
  now = 20000; await handler({ method: 'GET' }, c); assert.equal(calls, 5);
});

test('simultaneous visitors share one upstream snapshot and token refresh', async () => {
  let finish, calls = 0;
  const handler = createListeningHandler(options(async url => {
    calls++;
    if (url === SPOTIFY_TOKEN_URL) return new Promise(resolve => { finish = resolve; });
    return fixture(url);
  }));
  const a = response(), b = response();
  const pending = [handler({ method: 'GET' }, a), handler({ method: 'GET' }, b)];
  finish(json({ access_token: 'access', expires_in: 3600 })); await Promise.all(pending);
  assert.equal(calls, 3); assert.equal(a.body, b.body); assert.equal(a.statusCode, 200);
});

test('empty listening history and missing artwork have usable values', async () => {
  for (const tracks of [[], [{ track: { type: 'track', name: 'No art', artists: [{ name: 'Artist' }] } }]]) {
    const res = response();
    await createListeningHandler(options(async url => url === SPOTIFY_TOKEN_URL ? fixture(url) : url.endsWith('currently-playing') ? json(null, 204) : json({ items: tracks })))({ method: 'GET' }, res);
    const data = JSON.parse(res.body);
    if (!tracks.length) assert.deepEqual(data, { track: null, recent: [] });
    else { assert.equal(data.track.artwork, ''); assert(data.track.url.startsWith('https://open.spotify.com/search/')); assert.equal(data.track.playing, false); }
  }
});

test('upstream failure returns a safe error and coalesces repeated failures during cooldown', async () => {
  let calls = 0, now = 0; const logs = [];
  const handler = createListeningHandler({ ...options(async () => { calls++; throw Error('fixture-refresh-secret'); }), clock: () => now, logger: entry => logs.push(entry) });
  const a = response(), b = response(), c = response();
  await handler({ method: 'GET' }, a);
  assert.equal(a.statusCode, 502); assert(!a.body.includes('secret')); assert.equal(a.headers['Cache-Control'], 'no-store');
  assert.equal(a.headers['Retry-After'], '60');
  now = 10000; await handler({ method: 'GET' }, b); assert.equal(calls, 1); assert.equal(b.headers['Retry-After'], '50');
  now = 60000; await handler({ method: 'GET' }, c); assert.equal(calls, 2); assert.equal(c.headers['Retry-After'], '120');
  assert.deepEqual(logs, Array(2).fill({ event: 'listening_lookup_failed', code: 'LISTENING_LOOKUP_FAILED' }));
});

test('failed refresh retains the known song, marks it stale and stops claiming live playback, then recovers', async () => {
  let now = 0, failing = false;
  const handler = createListeningHandler({ ...options(async url => { if (failing) throw Error('offline'); return fixture(url); }), clock: () => now });
  const fresh = response(); await handler({ method: 'GET' }, fresh);
  failing = true; now = 20000;
  const stale = response(); await handler({ method: 'GET' }, stale);
  const data = JSON.parse(stale.body);
  assert.equal(stale.statusCode, 200); assert.equal(data.stale, true); assert.equal(data.track.title, 'Current'); assert.equal(data.track.playing, false); assert.equal(data.recent.length, 5);
  assert.equal(stale.headers['Cache-Control'], 'no-store'); assert.equal(stale.headers['Retry-After'], '60');
  failing = false; now = 80000;
  const recovered = response(); await handler({ method: 'GET' }, recovered);
  assert.equal(JSON.parse(recovered.body).track.playing, true); assert.equal(JSON.parse(recovered.body).stale, undefined);
});

test('expired authorization, rate limits and malformed responses get safe codes and appropriate retry delays', async () => {
  for (const [fetcher, code, status, retry] of [
    [async () => json({ error: 'invalid_grant', error_description: 'fixture-refresh-secret' }, 400), 'SPOTIFY_RECONNECT_REQUIRED', 503, '900'],
    [async () => json({ error: 'fixture-refresh-secret' }, 429, '180'), 'SPOTIFY_RATE_LIMITED', 502, '180'],
    [async () => json({ error: 'fixture-refresh-secret' }, 503), 'SPOTIFY_HTTP_ERROR', 502, '60'],
    [async () => json({ unexpected: 'fixture-refresh-secret' }), 'SPOTIFY_INVALID_RESPONSE', 502, '60'],
    [async () => { throw new DOMException('fixture-refresh-secret', 'TimeoutError'); }, 'SPOTIFY_TIMEOUT', 502, '60'],
  ]) {
    const res = response(), logs = [];
    await createListeningHandler({ ...options(fetcher), logger: event => logs.push(event) })({ method: 'GET' }, res);
    assert.equal(res.statusCode, status); assert.equal(res.headers['Retry-After'], retry);
    assert.equal(JSON.parse(res.body).code, code); assert.equal(logs[0].code, code);
    assert(!JSON.stringify([res, logs]).includes('fixture-refresh-secret'));
  }
});
