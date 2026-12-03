import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseEnv } from 'node:util';
import { createSpotifyAuthorization, exchangeSpotifyCode, spotifyStateMatches, SPOTIFY_REDIRECT_URI, updateSpotifyEnv } from '../server/spotify-connection.js';
import { SPOTIFY_SCOPES, SPOTIFY_TOKEN_URL } from '../server/spotify.js';

test('private Spotify connection requests only read permissions, with unpredictable state and an S256 PKCE challenge', () => {
  const flow = createSpotifyAuthorization('fixture-client');
  const another = createSpotifyAuthorization('fixture-client');
  const url = new URL(flow.url);
  assert.equal(url.origin, 'https://accounts.spotify.com');
  assert.equal(url.searchParams.get('redirect_uri'), SPOTIFY_REDIRECT_URI);
  assert.equal(url.searchParams.get('scope'), SPOTIFY_SCOPES.join(' '));
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(flow.verifier).digest('base64url'));
  assert(!flow.url.includes(flow.verifier)); assert.notEqual(flow.state, another.state); assert.notEqual(flow.verifier, another.verifier);
  assert(spotifyStateMatches(flow.state, flow.state)); assert(!spotifyStateMatches(flow.state, another.state)); assert(!spotifyStateMatches(flow.state, null)); assert(!spotifyStateMatches(flow.state, 'short'));
});

test('code exchange binds the code to its verifier and redirect, and requires both scopes', async () => {
  const token = await exchangeSpotifyCode({ clientId: 'client', code: 'code', verifier: 'verifier', fetcher: async (url, init) => {
    assert.equal(url, SPOTIFY_TOKEN_URL); assert.equal(init.body.get('code_verifier'), 'verifier');
    assert.equal(init.body.get('redirect_uri'), SPOTIFY_REDIRECT_URI); assert.equal(init.body.get('client_secret'), null);
    return { ok: true, json: async () => ({ refresh_token: 'fixture-secret', scope: SPOTIFY_SCOPES.join(' ') }) };
  } });
  assert.equal(token, 'fixture-secret');
  for (const [ok, data] of [[false, { error: 'fixture-secret' }], [true, { refresh_token: 'fixture-secret', scope: 'user-read-currently-playing' }], [true, { scope: SPOTIFY_SCOPES.join(' ') }]]) {
    await assert.rejects(exchangeSpotifyCode({ clientId: 'client', code: 'code', verifier: 'verifier', fetcher: async () => ({ ok, json: async () => data }) }), error => !error.message.includes('fixture-secret'));
  }
});

test('saving Spotify credentials preserves unrelated environment values and quotes secrets safely', () => {
  const existing = '# keep this comment\nOTHER_SERVICE="keep me"\nexport SPOTIFY_CLIENT_ID=old\nSPOTIFY_REFRESH_TOKEN=old\n';
  const result = updateSpotifyEnv(existing, 'new-client', 'token$"\\value');
  assert(result.includes('# keep this comment\nOTHER_SERVICE="keep me"\n'));
  const parsed = parseEnv(result);
  assert.equal(parsed.SPOTIFY_CLIENT_ID, 'new-client');
  // Actual Spotify credentials are base64url/alphanumeric; punctuation cannot add env assignments.
  assert.equal((result.match(/^SPOTIFY_CLIENT_ID=/gm) || []).length, 1);
  assert.equal((result.match(/^SPOTIFY_REFRESH_TOKEN=/gm) || []).length, 1);
  assert(!result.includes('=old'));
  assert(updateSpotifyEnv('', 'client', 'secret').endsWith('\n'));
});
