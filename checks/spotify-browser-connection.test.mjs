import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { authorization, exchange, SCOPES, validCallback } from "../public/spotify-connect/oauth.js";

const clientId = "a".repeat(32), redirectUri = "https://joshglucas.com/spotify-connect.html";

test("browser connection uses a fresh state and S256 PKCE without exposing its verifier in the authorization URL", async () => {
  const flow = await authorization(clientId, redirectUri), another = await authorization(clientId, redirectUri);
  const url = new URL(flow.url);
  assert.equal(url.origin, "https://accounts.spotify.com");
  assert.equal(url.searchParams.get("scope"), SCOPES.join(" "));
  assert.equal(url.searchParams.get("redirect_uri"), redirectUri);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), createHash("sha256").update(flow.verifier).digest("base64url"));
  assert.notEqual(flow.state, another.state); assert.notEqual(flow.verifier, another.verifier);
  assert(!flow.url.includes(flow.verifier)); assert.equal(url.searchParams.get("client_secret"), null);
});

test("callback requires the same browser state and redirect within ten minutes", async () => {
  const flow = await authorization(clientId, redirectUri);
  assert(validCallback(flow, flow.state, redirectUri, flow.createdAt));
  assert(!validCallback(flow, "wrong", redirectUri));
  assert(!validCallback(flow, null, redirectUri));
  assert(!validCallback(null, flow.state, redirectUri));
  assert(!validCallback(flow, flow.state, "https://other.example/spotify-connect.html"));
  assert(!validCallback(flow, flow.state, redirectUri, flow.createdAt + 600000));
  assert(!validCallback(flow, flow.state, redirectUri, flow.createdAt - 1));
});

test("token exchange goes directly to Spotify with the bound verifier and both read-only scopes", async () => {
  const flow = await authorization(clientId, redirectUri);
  const token = await exchange(flow, "fixture-code", async (url, init) => {
    assert.equal(url, "https://accounts.spotify.com/api/token");
    assert.equal(init.method, "POST"); assert.equal(init.cache, "no-store"); assert.equal(init.credentials, "omit");
    assert.equal(init.body.get("code_verifier"), flow.verifier); assert.equal(init.body.get("client_id"), clientId);
    assert.equal(init.body.get("redirect_uri"), redirectUri); assert.equal(init.body.get("code"), "fixture-code");
    return { ok: true, json: async () => ({ refresh_token: "fixture-secret", scope: SCOPES.join(" ") }) };
  });
  assert.equal(token, "fixture-secret");
  for (const [ok, data] of [[false, { error: "fixture-secret" }], [true, { refresh_token: "fixture-secret", scope: SCOPES[0] }], [true, {}]]) {
    await assert.rejects(exchange(flow, "fixture-code", async () => ({ ok, json: async () => data })), error => !error.message.includes("fixture-secret"));
  }
});
