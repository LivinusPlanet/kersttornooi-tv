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
phase = "publicatie van de openbare livecode";
const codeUrl = "https://livinusplanet.github.io/kersttornooi-tv/browser-live.js?v=" + (process.env.GITHUB_SHA || "20261226");
const expectedCode = (await readFile(new URL("./browser-live.js", import.meta.url), "utf8")).replaceAll("\r", "").trim();
let hosted = false;
for (let attempt = 0; attempt < 30; attempt++) {
  try {
    const response = await fetch(codeUrl, { cache: "no-store", signal: AbortSignal.timeout(10000), redirect: "error" });
    if (response.ok && (await response.text()).replaceAll("\r", "").trim() === expectedCode) { hosted = true; break; }
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 3000));
}
assert(hosted, "Openbare livecode is nog niet gepubliceerd.");
phase = "openbare broncontrole";
const sourceResponse = await fetch("https://kersttornooi.livinus-planet.be/api/schedule", { headers: { Accept: "application/json", "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(25000), redirect: "error" });
phase = "openbare broncontrole (HTTP " + sourceResponse.status + ")";
assert(sourceResponse.ok, "Openbare uitslagenbron tijdelijk onbereikbaar.");
const source = await sourceResponse.json();
const originCheck = await fetch("https://kersttornooi.livinus-planet.be/api/schedule", { headers: { Accept: "application/json", Origin: "https://livinusplanet.github.io" }, signal: AbortSignal.timeout(15000), redirect: "error" });
const cors = originCheck.headers.get("access-control-allow-origin");
console.log("Openbare browsercompatibiliteit: " + JSON.stringify({ corsAllowed: cors === "*" || cors === "https://livinusplanet.github.io", corsPresent: Boolean(cors) }));

for (const category of CATEGORIES) validMatches(source, category);

phase = "afspeellijstcontrole";
const playlist = await request("playlists/" + PLAYLIST);
assert.equal(playlist.name, "Content Scherm Bar - rechtstreeks");
assert(Array.isArray(playlist.items) && playlist.items.length >= 28);
const screen = await request("screens/" + SCREEN);
assert.equal(screen.name, "Bar");

const targets = [
  { index: 4, name: "05_5", category: "Mannen A" },
  { index: 5, name: "06_6", category: "Mannen B" },
  { index: 6, name: "07_7", category: "Vrouwen A" },
  { index: 7, name: "08_8", category: "Vrouwen B" },
  { index: 18, name: "19_25", category: "Mannen A" },
  { index: 19, name: "20_26", category: "Mannen B" },
  { index: 20, name: "21_27", category: "Vrouwen A" },
  { index: 21, name: "22_28", category: "Vrouwen B" }
];
phase = "controle van de acht bestaande schemaposities";
const targetIds = targets.map(t => Number(playlist.items[t.index].id));
assert(targetIds.every(Number.isInteger), "Ongeldige schemapositie.");
const selectedMedia = await listMedia("ids=" + targetIds.join(","));
const ownLiveMedia = await listMedia("q=" + encodeURIComponent("Kerst Funtornooi 2026 - ") + "&media_type=webpage");
const existingMedia = [...new Map([...selectedMedia, ...ownLiveMedia].map(m => [Number(m.id), m])).values()];
const byId = new Map(existingMedia.map(m => [Number(m.id), m]));
const liveName = c => "Kerst Funtornooi 2026 - " + c + " - LIVE";
const replacements = new Map();
for (const target of targets) {
  const item = playlist.items[target.index];
  assert.equal(item.type, "media", "Verwachte schemapositie bevat een ander type.");
  const old = byId.get(Number(item.id));
  assert(old, "Bestaande schema-asset niet gevonden.");
  assert([target.name, liveName(target.category)].includes(old.name), "De afspeellijstvolgorde is gewijzigd; niet overschrijven.");
  if (!replacements.has(target.category)) replacements.set(target.category, { old, indices: [] });
  replacements.get(target.category).indices.push(target.index);
}

const knownLiveIds = { "Mannen A": 39631677, "Mannen B": 39631731, "Vrouwen A": 39631742, "Vrouwen B": 39631748 };
function scriptText(value, depth = 0) {
  if (depth > 8 || value == null) return "";
  if (Array.isArray(value)) return value.map(v => scriptText(v, depth + 1)).join("\n");
  if (typeof value === "object") return Object.values(value).map(v => scriptText(v, depth + 1)).join("\n");
  if (typeof value !== "string") return "";
  try { return value + "\n" + scriptText(JSON.parse(value), depth + 1); } catch {}
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(value) && value.length > 40) {
    return value + "\n" + scriptText(Buffer.from(value, "base64").toString("utf8"), depth + 1);
  }
  return value;
}
for (const [category, target] of replacements) {
  phase = category + ": controle van de native liveweergave";
  const liveId = knownLiveIds[category];
  const matches = ownLiveMedia.filter(m => m.name === liveName(category));
  assert(matches.length === 1 && Number(matches[0].id) === liveId, "LIVE_ASSET_MISMATCH");
  const verified = await request("media/" + liveId);
  assert(verified.name === liveName(category), "LIVE_NAME_MISMATCH");
  assert(verified.media_origin?.type === "webpage", "LIVE_TYPE_MISMATCH");
  const nativeUrl = "https://livinusplanet.github.io/kersttornooi-tv/tv.html?category=" + encodeURIComponent(category);
  const oldUrl = "https://kersttornooi.livinus-planet.be/speelschema?tv=" + encodeURIComponent(category);
  if (verified.arguments?.play_from_url === nativeUrl) {
    assert([false, "false", 0].includes(verified.arguments?.run_script), "NATIVE_PAGE_USES_EXTRA_SCRIPT");
  } else {
    assert(verified.arguments?.play_from_url === oldUrl, "LIVE_URL_MISMATCH");
    assert([true, "true", 1].includes(verified.arguments?.run_script), "LIVE_SCRIPT_DISABLED");
    const code = scriptText(verified.arguments?.script_code);
    assert(code.includes("https://livinusplanet.github.io/kersttornooi-tv/browser-live.js"), "LIVE_LOADER_MISSING");
    assert(code.includes("window.livinusLiveView(" + JSON.stringify(category) + ","), "LIVE_CATEGORY_MISMATCH");
  }
  target.liveId = liveId;
}

phase = "controle op gelijktijdige wijzigingen";
const unchanged = await request("playlists/" + PLAYLIST);
assert.deepEqual(unchanged.items, playlist.items, "De afspeellijst is ondertussen gewijzigd; niets overschreven.");
const updates = new Map();
for (const target of replacements.values()) for (const index of target.indices) updates.set(index, target.liveId);
const items = playlist.items.map((item, index) => ({
  id: updates.has(index) ? updates.get(index) : item.id,
  type: item.type,
  priority: item.priority,
  duration: item.duration
}));
assert.equal(updates.size, 8);
let changed = false;
const normalized = list => list.map(i => [Number(i.id), i.type, i.priority, i.duration]);
const alreadyConfigured = JSON.stringify(normalized(playlist.items)) === JSON.stringify(normalized(items));
if (!alreadyConfigured) assert(process.env.YODECK_APPLY_LIVE === "1", "Afspeellijst wijkt af; alleen controle uitgevoerd.");
phase = "veilige vervanging van de acht schemaposities";
if (!alreadyConfigured) try {
  await request("playlists/" + PLAYLIST, "PATCH", { items });
  changed = true;
  const check = await request("playlists/" + PLAYLIST);
  assert.equal(check.items.length, playlist.items.length, "Aantal posities is gewijzigd.");
  assert.deepEqual(check.items.map(i => [Number(i.id), i.type, i.priority, i.duration]), items.map(i => [Number(i.id), i.type, i.priority, i.duration]), "Afspeellijstcontrole mislukt.");
} catch (error) {
  if (changed) await request("playlists/" + PLAYLIST, "PATCH", { items: playlist.items.map(i => ({ id: i.id, type: i.type, priority: i.priority, duration: i.duration })) });
  throw error;
}
if (changed) {
  phase = "publicatie naar het barscherm";
  const push = await request("screens/" + SCREEN + "/push", "POST", { use_download_timeslots: false });
  const statuses = [];
  const inspect = value => {
    if (Array.isArray(value)) { value.forEach(inspect); return; }
    if (!value || typeof value !== "object") return;
    for (const [key, val] of Object.entries(value)) {
      if (key === "status" && typeof val === "string") {
        const status = val.toLowerCase();
        if (/(successful|succeeded|success|pushed)/.test(status) && !/(fail|error|cannot|unable|not )/.test(status)) statuses.push(true);
        else statuses.push(false);
      }
      inspect(val);
    }
  };
  inspect(push);
  assert(statuses.length > 0 && statuses.every(Boolean), "Publicatie nog niet bevestigd.");
} else {
  console.log("OK: de acht schemaposities bevatten de geverifieerde livepagina's al; geen afspeellijst of schermpublicatie gewijzigd.");
}
phase = "nieuwe schermopname";
try { await request("screens/" + SCREEN + "/refresh-screenshot", "POST"); console.log("OK: nieuwe schermopname aangevraagd."); }
catch { console.log("Schermopname niet automatisch aangevraagd; controleer het barscherm in Yodeck."); }
console.log("OK: vier liveweergaven en acht bestaande posities gecontroleerd; verversing elke 3 seconden; volgorde en afspeeltijden behouden.");
}

main().catch(error => {
  const publicValidationErrors = new Set(["Onvolledige bron", "Onbekende reeks", "Onvolledig schema", "Dubbele wedstrijd", "Onbekende wedstrijd", "Ongeldig uur", "Ongeldig terrein", "Onvolledig duo", "Speler staat aan beide zijden", "Ongeldige score", "Onvolledige voorronde"]);
  const safeDetail = typeof error?.message === "string" && (error.message.startsWith("Yodeck-verzoek ") || publicValidationErrors.has(error.message)) ? ": " + error.message : "";
  console.error("Live instellen gestopt bij " + phase + safeDetail + ". Accountgegevens en API-antwoorden worden niet gelogd.");
  process.exitCode = 1;
});
