# Portfolio security review

Reviewed November 30, 2026. This is a code/configuration review and limited public HTTP verification, not a penetration test or an account-access audit.

## Findings

- The GitHub repository `shualucas/website-playground` is public. Anyone can download its authored source and history. `private: true` in package.json prevents npm publication; it does not make GitHub private. Repository visibility was not changed.
- Browsers must download the site's JavaScript, HTML, CSS, photographs, video and models to display them. Minification and withholding source maps reduce exposure of development structure; they cannot prevent copying. Inspect Element changes only the visitor's local document and does not grant repository/deployment access.
- The two server endpoints are read-only GET handlers, with no upload, editor, database-writing or command execution route found. Their upstream destinations are fixed; request parameters do not select an arbitrary host. They have timeouts and bounded caches.
- Last.fm configuration remains server-side. The current-source/build scan found no obvious embedded credential patterns or private keys. `.env` files are ignored and no real environment file was tracked. This is not exhaustive credential detection or a historical-secret audit.
- No authored HTML-injection or eval paths were found in the current application sources. React renders the music feed as text; external song URLs/artwork require HTTPS. External target=_blank links include noopener/noreferrer.
- The production output contained zero source maps and no Vite development client. Source maps are now explicitly disabled in Vite.
- `npm audit` reported zero known advisories for the installed dependency tree at review time; this does not prove the absence of vulnerabilities.
- Live HTTPS included HSTS. Additional browser headers were absent at inspection time; new deployment configuration adds anti-framing, nosniff, referrer policy, restrictive browser-device permissions, and a baseline CSP protecting frame ancestry, base URLs, objects and form destinations. This CSP intentionally does not restrict scripts/styles/media, preserving the existing inline startup scripts, WebGL/worker code, generated masks and media. It is not a comprehensive XSS policy.
- Content-hashed Vite assets now receive browser immutable caching. This reduces repeat cache revalidation for normal browsers. It does not prevent scraping or denial-of-service traffic.

## Protections that require the owner's account access

1. If source privacy is desired, make the GitHub repository private under Settings → General → Danger Zone → Change repository visibility. Confirm Vercel's GitHub integration still has access. Compiled browser assets remain public.
2. Enable passkeys or two-factor authentication on GitHub, Vercel and the domain account. Review collaborators, connected apps, active sessions, deploy hooks and API tokens; remove access no longer needed.
3. Restrict production deployments to trusted contributors. Configure main-branch protection and protect preview deployments in Vercel. These settings were not available for verification here.
4. Given the previous single-IP traffic incident, retain the targeted firewall rule if appropriate, enable Vercel's available bot/DDoS controls, and configure usage alerts. Current firewall state and quota/billing controls were not verified. Caching does not replace traffic protection.
5. Keep dependencies patched and secrets in Vercel's server environment. If a credential was ever published, rotate it even after deleting it from Git.
6. Treat published photos/media as downloadable. Copyright notices or licensing clarify permitted reuse but do not technically prevent copying. Preserve third-party notices and artwork licenses.

## Authorship and inspection

There is no reliable browser inspection signal that establishes whether code was AI-assisted. The production output is a normal minified React/Vite application. Obfuscating it to disguise authorship would not provide meaningful security; attribution and third-party license notices remain intact.
