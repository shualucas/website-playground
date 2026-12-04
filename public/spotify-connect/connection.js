import { authorization, exchange, FLOW_KEY, validCallback } from "./oauth.js";

const element = id => document.getElementById(id);
const redirectUri = `${location.origin}/spotify-connect.html`;
const parameters = new URLSearchParams(location.search);
const notice = (text, error = false) => {
  element("notice").textContent = text;
  element("notice").dataset.error = String(error);
};
const suppliedId = parameters.get("client_id");
if (/^[a-f0-9]{32}$/i.test(suppliedId || "")) element("client-id").value = suppliedId;
element("redirect").textContent = redirectUri;

const copy = async (value, fallback) => {
  try { await navigator.clipboard.writeText(value); notice("Copied. Paste directly into the matching setting."); }
  catch { fallback?.focus(); fallback?.select(); notice("Clipboard access was blocked. Select the value and copy it manually.", true); }
};
element("copy-redirect").addEventListener("click", () => copy(redirectUri));
element("copy-client").addEventListener("click", () => copy(element("saved-client-id").value, element("saved-client-id")));
element("copy-token").addEventListener("click", () => copy(element("refresh-token").value, element("refresh-token")));

element("connect-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!event.currentTarget.reportValidity()) return;
  const button = element("connect"); button.disabled = true;
  try {
    const flow = await authorization(element("client-id").value.trim(), redirectUri);
    sessionStorage.setItem(FLOW_KEY, JSON.stringify(flow));
    location.assign(flow.url);
  } catch {
    notice("The connection needs secure browser storage. Allow storage for this site, then try again.", true);
    button.disabled = false;
  }
});

const clear = () => {
  element("refresh-token").value = "";
  element("saved-client-id").value = "";
  sessionStorage.removeItem(FLOW_KEY);
};
element("clear").addEventListener("click", () => {
  clear(); element("connected").hidden = true; element("start").hidden = false;
  notice("Connection values cleared from this tab."); element("client-id").focus();
});
window.addEventListener("pagehide", () => { element("refresh-token").value = ""; });

if (parameters.has("code") || parameters.has("error")) {
  // Remove one-time authorization data before any network call or user action.
  history.replaceState(null, "", redirectUri);
  element("start").hidden = true;
  notice("Finishing your Spotify connection…");
  let flow;
  try { flow = JSON.parse(sessionStorage.getItem(FLOW_KEY)); } catch { /* Fail closed below. */ }
  if (!validCallback(flow, parameters.get("state"), redirectUri)) {
    notice("This connection expired or was opened in a different tab. Start a new connection in this tab.", true);
    element("start").hidden = false;
  } else {
    sessionStorage.removeItem(FLOW_KEY);
    element("client-id").value = flow.clientId;
    if (parameters.has("error") || !parameters.get("code")) {
      notice("Spotify authorization was cancelled. You can connect again when ready.", true);
      element("start").hidden = false;
    } else {
      try {
        const token = await exchange(flow, parameters.get("code"));
        element("saved-client-id").value = flow.clientId;
        element("refresh-token").value = token;
        element("connected").hidden = false;
        notice("Connected. Copy the two values directly into Vercel’s private environment settings.");
        element("connected-title").tabIndex = -1; element("connected-title").focus();
      } catch (error) {
        notice(error.name === "TimeoutError" || error.name === "TypeError" ? "Spotify could not be reached. Please start a new connection." : error.message, true);
        element("start").hidden = false;
      }
    }
  }
}
