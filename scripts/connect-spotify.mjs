import { createServer } from "node:http";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { loadEnv } from "vite";
import { createSpotifyAuthorization, exchangeSpotifyCode, spotifyStateMatches, SPOTIFY_REDIRECT_URI, updateSpotifyEnv } from "../server/spotify-connection.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log(`Connect the portfolio to your Spotify account using PKCE (no client secret).
Run this on the computer whose browser you will authorize in.
Register this exact redirect URI in the Spotify app: ${SPOTIFY_REDIRECT_URI}
Usage: npm run connect:spotify -- --client-id YOUR_CLIENT_ID
The refresh token is saved only to ignored .env.local, never printed.
Then add SPOTIFY_CLIENT_ID and SPOTIFY_REFRESH_TOKEN to Vercel's server environment.
See docs/spotify-listening.md.`);
} else {
  try {
    const env = loadEnv("development", root, "SPOTIFY_");
    const index = args.indexOf("--client-id");
    let clientId = (index >= 0 ? args[index + 1] : env.SPOTIFY_CLIENT_ID) || "";
    if (!clientId && process.stdin.isTTY) {
      const input = createInterface({ input: process.stdin, output: process.stdout });
      try { clientId = await input.question("Spotify Client ID (not the client secret): "); } finally { input.close(); }
    }
    clientId = clientId.trim();
    if (!/^[a-f0-9]{32}$/i.test(clientId)) throw new Error("Supply the Spotify app's 32-character Client ID using --client-id.");
    const authorization = createSpotifyAuthorization(clientId);
    const redirect = new URL(SPOTIFY_REDIRECT_URI);
    const envPath = resolve(root, ".env.local");
    let busy = false;
    await new Promise((done, reject) => {
      const server = createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
        const url = new URL(req.url, SPOTIFY_REDIRECT_URI);
        if (req.method !== "GET" || url.pathname !== redirect.pathname) { res.writeHead(404); res.end("Not found."); return; }
        if (!spotifyStateMatches(authorization.state, url.searchParams.get("state"))) { res.writeHead(400); res.end("Invalid authorization state. Use the connection link from your terminal."); return; }
        if (busy) { res.writeHead(409); res.end("Connection is already being processed."); return; }
        busy = true;
        try {
          const code = url.searchParams.get("code");
          if (url.searchParams.has("error") || !code) throw new Error("Spotify authorization was declined. Re-run the command when ready.");
          const refreshToken = await exchangeSpotifyCode({ clientId, code, verifier: authorization.verifier });
          const existing = await readFile(envPath, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; });
          const temporary = resolve(root, `.env.spotify-${process.pid}.tmp`);
          try {
            await writeFile(temporary, updateSpotifyEnv(existing, clientId, refreshToken), { mode: 0o600, flag: "wx" });
            await rename(temporary, envPath);
          } finally { await rm(temporary, { force: true }); }
          res.end("Spotify is connected. You can close this tab and return to the terminal.");
          console.log("Connected. Credentials saved privately in .env.local; no tokens were printed.\nAdd SPOTIFY_CLIENT_ID and SPOTIFY_REFRESH_TOKEN from that file to Vercel's server environment, then deploy. Restart Vite for local testing.");
          finish();
        } catch (error) {
          res.writeHead(400); res.end("Connection failed. Return to the terminal and retry.");
          // Only our fixed messages may reach the terminal; never print raw fetch errors.
          finish(new Error(error.message.startsWith("Spotify ") ? error.message : "Could not complete the connection. Check network access and .env.local permissions, then retry."));
        }
      });
      const timer = setTimeout(() => finish(new Error("Spotify connection timed out. Re-run the command to start again.")), 10 * 60 * 1000);
      const finish = error => { clearTimeout(timer); server.close(() => error ? reject(error) : done()); };
      server.once("error", () => { clearTimeout(timer); reject(new Error("Could not open the private callback on 127.0.0.1:43821. Close another connection helper and retry.")); });
      server.listen(Number(redirect.port), redirect.hostname, () => {
        console.log(`Open this link in a browser on this computer and authorize your own Spotify account:\n\n${authorization.url}\n\nWaiting for the private callback at ${SPOTIFY_REDIRECT_URI} …`);
      });
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
