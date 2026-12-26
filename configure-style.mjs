import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CATEGORIES, validMatches } from "./live-view.mjs";

const BASE = "https://app.yodeck.com/api/v2/";
const SITE = "https://livinusplanet.github.io/kersttornooi-tv/";
const VERSION = "20261226-style-2";
const PLAYLIST = 40371241;
const SCREEN = 725950;
const token = process.env.YODECK_API_TOKEN;
let phase = "voorcontrole";
let lastApiRequest = 0;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const access = () => {
  assert(Date.now() < Date.parse("2026-12-26T21:00:00Z"), "ACCESS_EXPIRED");
  assert(token && token.startsWith("yodeck:"), "TOKEN_MISSING");
};
async function request(path, method = "GET", body) {
  access();
  assert(!path.includes("://") && !path.includes(".."), "UNEXPECTED_DESTINATION");
  for (let attempt = 0; attempt < 4; attempt++) {
  await pause(Math.max(0, lastApiRequest + 1500 - Date.now()));
  access();
  lastApiRequest = Date.now();
  const response = await fetch(BASE + path, {
    method, redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { Authorization: "Token " + token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (response.status === 429) {
    const header = response.headers.get("retry-after");
    const seconds = Number(header);
    const retryMs = header && Number.isFinite(seconds) ? seconds * 1000 : header ? Date.parse(header) - Date.now() : 30000;
    assert(Number.isFinite(retryMs) && retryMs <= 60000, "HTTP_429");
    console.log("Yodeck vraagt een korte pauze; de update wordt veilig hervat.");
    await pause(Math.max(5000, retryMs));
    continue;
  }
  assert(response.ok, "HTTP_" + response.status);
  return response.status === 204 ? null : response.json();
  }
  throw new Error("HTTP_429");
}
const normalize = items => items.map(i => [Number(i.id), i.type, i.priority, i.duration]);
async function main() {
  access();
  phase = "gepubliceerde vormgeving controleren";
  const expected = (await readFile(new URL("./browser-live.js", import.meta.url), "utf8")).replaceAll("\r", "").trim();
  let published = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const code = await fetch(SITE + "browser-live.js?v=" + (process.env.GITHUB_SHA || VERSION), { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (code.ok && (await code.text()).replaceAll("\r", "").trim() === expected) { published = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  assert(published, "STYLE_NOT_PUBLISHED");
  const background = await fetch(SITE + "assets/padel-background.png", { method: "HEAD", signal: AbortSignal.timeout(10000) });
  assert(background.ok && (background.headers.get("content-type") || "").includes("image/png"), "BACKGROUND_NOT_PUBLISHED");
  const html = await fetch(SITE + "tv.html?v=" + VERSION, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  assert(html.ok && (await html.text()).includes("browser-live.js?v=" + VERSION), "HTML_NOT_PUBLISHED");
  phase = "actuele uitslagenbron controleren";
  const sourceResponse = await fetch("https://kersttornooi.livinus-planet.be/api/schedule", { cache: "no-store", signal: AbortSignal.timeout(15000) });
  assert(sourceResponse.ok, "SOURCE_UNAVAILABLE");
  const source = await sourceResponse.json();
  for (const category of CATEGORIES) validMatches(source, category);
  phase = "bestaande acht livepagina’s controleren";
  const playlist = await request("playlists/" + PLAYLIST);
  const screen = await request("screens/" + SCREEN);
  assert(playlist.name === "Content Scherm Bar - rechtstreeks" && screen.name === "Bar", "TARGET_MISMATCH");
  assert(Array.isArray(playlist.items) && playlist.items.length === 29, "PLAYLIST_CHANGED");
  const ids = [39631677, 39631731, 39631742, 39631748];
  const targets = [];
  for (const [i, category] of CATEGORIES.entries()) {
    for (const finals of [false, true]) {
      const index = (finals ? 18 : 4) + i;
      const item = playlist.items[index];
      assert(item.type === "media" && (finals || Number(item.id) === ids[i]), "SCHEDULE_POSITION_CHANGED");
      const media = await request("media/" + item.id);
      const name = "Kerst Funtornooi 2026 - " + category + (finals ? " - EINDRONDE LIVE" : " - LIVE");
      assert(media.name === name && media.media_origin.type === "webpage", "LIVE_ASSET_MISMATCH");
      const prefix = SITE + "tv.html?category=" + encodeURIComponent(category) + (finals ? "&view=eindronde" : "") + "&v=";
      const accepted = [prefix + VERSION, prefix + "20261226-style-1", prefix + (finals ? "20261226-finals-1" : "20261226-native-2")];
      assert(media.arguments && accepted.includes(media.arguments.play_from_url), "UNEXPECTED_LIVE_URL");
      assert([false, "false", 0].includes(media.arguments.run_script) && !media.arguments.media_fallback, "LIVE_SETTINGS_CHANGED");
      targets.push({ media, url: prefix + VERSION });
    }
  }
  let changes = 0;
  for (const target of targets) {
    if (target.media.arguments.play_from_url === target.url) continue;
    phase = "bestaande livepagina’s naar de nieuwe vormgeving verwijzen";
    const fresh = await request("media/" + target.media.id);
    assert.deepEqual(fresh.arguments, target.media.arguments, "LIVE_ASSET_CHANGED_DURING_SETUP");
    const args = { ...fresh.arguments, play_from_url: target.url, run_script: false, media_fallback: null };
    delete args.script_code;
    await request("media/" + fresh.id, "PATCH", { arguments: args });
    changes++;
  }
  phase = "opgeslagen livepagina’s controleren";
  for (const target of targets) {
    const saved = await request("media/" + target.media.id);
    assert(saved.name === target.media.name && saved.arguments.play_from_url === target.url, "LIVE_STYLE_VERIFICATION_FAILED");
    assert([false, "false", 0].includes(saved.arguments.run_script) && !saved.arguments.media_fallback, "LIVE_SCRIPT_OR_FALLBACK_ENABLED");
  }
  const verified = await request("playlists/" + PLAYLIST);
  assert.deepEqual(normalize(verified.items), normalize(playlist.items), "PLAYLIST_CHANGED_DURING_STYLE_UPDATE");
  console.log("OK: alle acht bestaande livepagina’s gebruiken de nieuwe huisstijl; namen, scores en geplande tijden blijven uit de livebron komen.");
  console.log("OK: alle afspeellijstposities en afspeeltijden zijn behouden.");
  if (changes) {
    phase = "publicatie naar de bar-tv aanvragen";
    await request("screens/" + SCREEN + "/push", "POST", { use_download_timeslots: false });
    console.log("OK: de nieuwe vormgeving is naar de bar-tv verstuurd.");
  }
  try { await request("screens/" + SCREEN + "/refresh-screenshot", "POST"); } catch {}
}
main().catch(error => {
  const safe = typeof error.message === "string" && /^[A-Z_0-9]{4,80}$/.test(error.message) ? ": " + error.message : "";
  console.error("Huisstijl instellen gestopt bij " + phase + safe + ". Accountgegevens worden niet gelogd.");
  process.exitCode = 1;
});
