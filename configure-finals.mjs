import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CATEGORIES, validMatches } from "./live-view.mjs";

const EXPIRES = Date.parse("2026-12-26T21:00:00Z");
const BASE = "https://app.yodeck.com/api/v2/";
const PLAYLIST = 40371241;
const SCREEN = 725950;
const token = process.env.YODECK_API_TOKEN;
let phase = "voorcontrole";
assert(Date.now() < EXPIRES, "De tijdelijke toegang is afgelopen.");
assert(token && token.startsWith("yodeck:"), "Tijdelijke sleutel ontbreekt.");

async function request(path, method = "GET", body) {
  assert(Date.now() < EXPIRES, "De tijdelijke toegang is afgelopen.");
  const url = path.startsWith(BASE) ? path : BASE + path;
  assert(url.startsWith(BASE), "Onverwachte API-bestemming.");
  const response = await fetch(url, {
    method,
    headers: { Authorization: "Token " + token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
    redirect: "error"
  });
  if (!response.ok) {
    let fields = [];
    let codes = [];
    try {
      const error = await response.json();
      fields = Object.keys(error).filter(k => /^[a-z_]+$/.test(k));
      const text = JSON.stringify(error);
      codes = [...new Set(text.match(/err_[0-9]+/g) || [])];
      fields.push(...["media_origin", "source", "format", "play_from_url", "media_fallback", "refresh_rate", "script_code", "workspace"].filter(k => text.includes(k)));
    } catch {}
    throw new Error("Yodeck-verzoek " + method + " mislukt: HTTP " + response.status + (fields.length ? "; velden: " + fields.join(", ") : "") + (codes.length ? "; codes: " + codes.join(", ") : ""));
  }
  if (response.status === 204) return null;
  return response.json();
}

async function listMedia(query) {
  const media = [];
  let path = "media?limit=500&" + query;
  for (let page = 0; path && page < 20; page++) {
    const data = await request(path);
    const rows = Array.isArray(data) ? data : data.results || data.items || data.data;
    assert(Array.isArray(rows), "Onbekende paginering in Yodeck.");
    media.push(...rows);
    path = Array.isArray(data) ? null : data.next;
    if (path) assert(typeof path === "string" && path.startsWith(BASE), "Onverwachte vervolgpagina.");
  }
  return media;
}

async function main() {
  phase = "publicatie van de livecode";
  const expectedCode = (await readFile(new URL("./browser-live.js", import.meta.url), "utf8")).replaceAll("\r", "").trim();
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await fetch("https://livinusplanet.github.io/kersttornooi-tv/browser-live.js?v=" + process.env.GITHUB_SHA, { cache: "no-store", signal: AbortSignal.timeout(10000), redirect: "error" });
      if (response.ok && (await response.text()).replaceAll("\r", "").trim() === expectedCode) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  assert(ready, "LIVE_CODE_NOT_READY");
  phase = "broncontrole";
  const sourceResponse = await fetch("https://kersttornooi.livinus-planet.be/api/schedule", { cache: "no-store", signal: AbortSignal.timeout(20000), redirect: "error" });
  assert(sourceResponse.ok, "SOURCE_UNAVAILABLE");
  const source = await sourceResponse.json();
  for (const category of CATEGORIES) assert(validMatches(source, category).filter(m => m.stage === "semi").length === 2, "SEMIFINALS_NOT_PUBLISHED");
  phase = "bestaande instellingen controleren";
  const playlist = await request("playlists/" + PLAYLIST);
  const screen = await request("screens/" + SCREEN);
  assert(playlist.name === "Content Scherm Bar - rechtstreeks" && screen.name === "Bar", "TARGET_MISMATCH");
  assert(Array.isArray(playlist.items) && playlist.items.length >= 28, "PLAYLIST_CHANGED");
  const mainIds = { "Mannen A": 39631677, "Mannen B": 39631731, "Vrouwen A": 39631742, "Vrouwen B": 39631748 };
  const existingFinals = await listMedia("q=" + encodeURIComponent("Kerst Funtornooi 2026 - ") + "&media_type=webpage");
  const finalsName = category => "Kerst Funtornooi 2026 - " + category + " - EINDRONDE LIVE";
  const targets = CATEGORIES.map((category, i) => ({ category, index: 18 + i }));
  for (const [i, category] of CATEGORIES.entries()) assert(Number(playlist.items[4 + i].id) === mainIds[category] && playlist.items[4 + i].type === "media", "MAIN_SCHEDULE_CHANGED");
  for (const target of targets) {
    const current = playlist.items[target.index];
    const finals = existingFinals.filter(m => m.name === finalsName(target.category));
    assert(finals.length <= 1, "DUPLICATE_FINALS_PAGE");
    assert(current.type === "media" && [mainIds[target.category], ...(finals.length ? [Number(finals[0].id)] : [])].includes(Number(current.id)), "SECOND_GROUP_CHANGED");
  }
  const template = await request("media/" + mainIds["Mannen A"]);
  assert(template.media_origin && template.media_origin.type === "webpage", "WEBPAGE_TEMPLATE_MISMATCH");
  const replacements = new Map();
  for (const target of targets) {
    phase = target.category + ": eindrondepagina voorbereiden";
    const name = finalsName(target.category);
    const url = "https://livinusplanet.github.io/kersttornooi-tv/tv.html?category=" + encodeURIComponent(target.category) + "&view=eindronde&v=20261226-finals-1";
    const matches = existingFinals.filter(m => m.name === name);
    let live;
    if (matches.length) {
      live = await request("media/" + matches[0].id);
      assert(live.media_origin && live.media_origin.type === "webpage", "FINAL_ASSET_TYPE_MISMATCH");
      assert(live.arguments && [url, url.replace("20261226-finals-1", "20261226-style-1"), url.replace("20261226-finals-1", "20261226-style-2")].includes(live.arguments.play_from_url) && !live.arguments.run_script && !live.arguments.media_fallback, "FINAL_ASSET_SETTINGS_MISMATCH");
    } else {
      live = await request("media", "POST", {
        name, media_origin: template.media_origin, default_duration: 15,
        description: "Halve finales en finale; liveuitslagen worden elke 3 seconden opgehaald.",
        arguments: { play_from_url: url, run_script: false, media_fallback: null, zoom_factor: 100, auto_zoom_enable: false },
        ...(template.workspace && template.workspace.id ? { workspace: Number(template.workspace.id) } : {})
      });
    }
    const saved = await request("media/" + live.id);
    assert(saved.name === name && saved.media_origin.type === "webpage" && [url, url.replace("20261226-finals-1", "20261226-style-1"), url.replace("20261226-finals-1", "20261226-style-2")].includes(saved.arguments.play_from_url), "FINAL_ASSET_VERIFICATION_FAILED");
    assert(!saved.arguments.run_script && !saved.arguments.media_fallback, "FINAL_ASSET_HAS_STATIC_FALLBACK");
    replacements.set(target.index, Number(saved.id));
  }
  phase = "controle op gelijktijdige wijzigingen";
  const latest = await request("playlists/" + PLAYLIST);
  assert.deepEqual(latest.items, playlist.items, "PLAYLIST_CHANGED_DURING_SETUP");
  const items = playlist.items.map((item, index) => ({ id: replacements.has(index) ? replacements.get(index) : item.id, type: item.type, priority: item.priority, duration: item.duration }));
  const normalized = value => value.map(i => [Number(i.id), i.type, i.priority, i.duration]);
  if (JSON.stringify(normalized(items)) !== JSON.stringify(normalized(playlist.items))) {
    phase = "vier dubbele schemaposities vervangen door de eindronde";
    await request("playlists/" + PLAYLIST, "PATCH", { items });
  }
  phase = "afspeellijst na vervanging controleren";
  const verified = await request("playlists/" + PLAYLIST);
  assert.deepEqual(normalized(verified.items), normalized(items), "PLAYLIST_VERIFICATION_FAILED");
  console.log("OK: vier live-eindrondepagina’s op de tweede schemagroep; overige inhoud, volgorde en alle afspeeltijden behouden.");
  phase = "schermpublicatie aanvragen";
  await request("screens/" + SCREEN + "/push", "POST", { use_download_timeslots: false });
  console.log("OK: publicatie naar het barscherm aangevraagd.");
  try { await request("screens/" + SCREEN + "/refresh-screenshot", "POST"); } catch {}
}
main().catch(error => {
  const safe = typeof error.message === "string" && (/^[A-Z_]{4,80}$/.test(error.message) || error.message.startsWith("Yodeck-verzoek ")) ? ": " + error.message : "";
  console.error("Eindronde instellen gestopt bij " + phase + safe + ". Accountgegevens worden niet gelogd.");
  process.exitCode = 1;
});
