import { test, expect } from "./support/portfolio.js";

test.use({ webgl: false });
const clientId = "a".repeat(32);
const state = "fixture-authorization-state";
const token = "fixture-private-refresh-token";
const flowKey = "portfolio.spotify.connection.v1";
const scopes = "user-read-currently-playing user-read-recently-played";

async function seedFlow(page, age = 0) {
  await page.addInitScript(({ clientId, state, flowKey, age }) => {
    if (!location.pathname.endsWith("spotify-connect.html")) return;
    sessionStorage.setItem(flowKey, JSON.stringify({ clientId, state, verifier: "v".repeat(64), redirectUri: `${location.origin}/spotify-connect.html`, createdAt: Date.now() - age }));
  }, { clientId, state, flowKey, age });
}

test("normal-browser setup shows the HTTPS callback instructions and starts read-only PKCE authorization", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("https://accounts.spotify.com/authorize?**", route => route.fulfill({ contentType: "text/html", body: "<p>Spotify authorization fixture</p>" }));
  await page.goto(`/spotify-connect.html?client_id=${clientId}`);
  await expect(page.locator("#client-id")).toHaveValue(clientId);
  await expect(page.locator("#redirect")).toHaveText("http://127.0.0.1:3000/spotify-connect.html");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow, noarchive");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const button of await page.locator("button:visible").all()) expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  const request = page.waitForRequest("https://accounts.spotify.com/authorize?**");
  await page.getByRole("button", { name: "Connect Spotify", exact: true }).click();
  const url = new URL((await request).url());
  expect(url.searchParams.get("client_id")).toBe(clientId);
  expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:3000/spotify-connect.html");
  expect(url.searchParams.get("scope")).toBe(scopes);
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.get("state").length).toBeGreaterThan(32);
  expect(url.searchParams.get("client_secret")).toBeNull();
});

test("successful callback removes authorization URL data and keeps the token only in the owner tab until copied or cleared", async ({ page }) => {
  await seedFlow(page);
  let tokenRequests = 0, sitePosts = 0;
  page.on("request", request => { if (request.url().startsWith("http://127.0.0.1:3000/") && request.method() === "POST") sitePosts++; });
  await page.route("https://accounts.spotify.com/api/token", route => {
    tokenRequests++;
    const body = new URLSearchParams(route.request().postData());
    expect(body.get("code_verifier")).toBe("v".repeat(64));
    expect(body.get("code")).toBe("fixture-code");
    return route.fulfill({ json: { refresh_token: token, scope: scopes } });
  });
  await page.goto(`/spotify-connect.html?code=fixture-code&state=${state}`);
  await expect(page.getByRole("heading", { name: "Spotify is connected." })).toBeVisible();
  await expect(page.locator("#refresh-token")).toHaveAttribute("type", "password");
  await expect(page.locator("#refresh-token")).toHaveValue(token);
  expect(page.url()).toBe("http://127.0.0.1:3000/spotify-connect.html");
  expect(await page.evaluate(key => sessionStorage.getItem(key), flowKey)).toBeNull();
  const stored = await page.evaluate(() => JSON.stringify({ session: { ...sessionStorage }, local: { ...localStorage } }));
  expect(stored).not.toContain(token); expect(tokenRequests).toBe(1); expect(sitePosts).toBe(0);
  await page.evaluate(() => { navigator.clipboard.writeText = async value => { window.fixtureClipboard = value; }; });
  await page.getByRole("button", { name: "Copy token", exact: true }).click();
  expect(await page.evaluate(() => window.fixtureClipboard)).toBe(token);
  await page.getByRole("button", { name: "Clear this tab" }).click();
  await expect(page.locator("#refresh-token")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Connect Spotify", exact: true })).toBeVisible();
});

for (const [name, suppliedState, age] of [["mismatched", "wrong", 0], ["expired", state, 700000]]) {
  test(`${name} state never exchanges a code`, async ({ page }) => {
    let requests = 0;
    await page.route("https://accounts.spotify.com/api/token", route => { requests++; return route.fulfill({ json: {} }); });
    await seedFlow(page, age);
    await page.goto(`/spotify-connect.html?code=fixture-code&state=${suppliedState}`);
    await expect(page.getByRole("status")).toContainText("expired or was opened in a different tab");
    expect(requests).toBe(0); expect(page.url()).not.toContain("code=");
  });
}

test("provider rejection and cancelled consent do not expose provider messages or credentials", async ({ page }) => {
  await seedFlow(page);
  let requests = 0;
  await page.route("https://accounts.spotify.com/api/token", route => { requests++; return route.fulfill({ status: 400, json: { error: token } }); });
  await page.goto(`/spotify-connect.html?code=fixture-code&state=${state}`);
  await expect(page.getByRole("status")).toContainText("Spotify could not finish");
  await expect(page.locator("body")).not.toContainText(token);
  await expect(page.locator("#refresh-token")).toHaveValue("");
  expect(requests).toBe(1);
  await page.goto(`/spotify-connect.html?error=access_denied&state=${state}`);
  await expect(page.getByRole("status")).toContainText("cancelled"); expect(requests).toBe(1);
});
