import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createYodeckScript, CATEGORIES, validMatches } from "./live-view.mjs";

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
const nativeTemplate = ownLiveMedia.find(m => m.name === liveName("Mannen A"));
assert(nativeTemplate, "De native liveweergave ontbreekt.");
const nativeDetail = await request("media/" + nativeTemplate.id);
assert.equal(nativeDetail.media_origin?.type, "webpage", "Ongeldig native webpaginatype.");
const webpageOrigin = nativeDetail.media_origin;
phase = "controle van het native scriptformaat";
const nativeScript = nativeDetail.arguments?.script_code;
assert(nativeScript, "Het geverifieerde native script ontbreekt.");
const sampleInner = 'document.body.style.backgroundColor = "#081e32";';
function nativeEncoding(generated) {
  if (typeof nativeScript === "string" && nativeScript.trimStart().startsWith("runScript(")) return generated;
  let base64 = false;
  let model = nativeScript;
  if (typeof model === "string" && !["{", "["].includes(model.trimStart()[0])) {
    model = Buffer.from(model, "base64").toString("utf8");
    base64 = true;
    if (model.trimStart().startsWith("runScript(")) return Buffer.from(generated, "utf8").toString("base64");
  }
  if (typeof model === "string") model = JSON.parse(model);
  const inner = generated.slice(13, -4);
  let substitutions = 0;
  const replace = value => {
    if (typeof value === "string" && value.trimStart().startsWith("runScript(")) { substitutions++; return generated; }
    if (typeof value === "string" && value.includes(sampleInner)) { substitutions++; return value.replace(sampleInner, inner); }
    if (typeof value === "string" && (value.includes("function liveView(") || value.includes("window.livinusLiveView("))) { substitutions++; return value.trimStart().startsWith("runScript(") ? generated : inner; }
    if (typeof value === "string" && value.includes("eval(atob(")) { substitutions++; return inner; }
    if (Array.isArray(value)) return value.map(replace);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, val]) => [key, replace(val)]));
    return value;
  };
  const changed = replace(model);
  assert(substitutions > 0, "Native scriptopdracht niet herkend.");
  const serialized = typeof nativeScript === "string" ? JSON.stringify(changed) : changed;
  return base64 ? Buffer.from(serialized, "utf8").toString("base64") : serialized;
}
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

for (const [category, target] of replacements) {
  phase = "voorbereiding van de vier liveweergaven";
  const oldDetail = await request("media/" + target.old.id);
  let fallback = oldDetail;
  if (oldDetail.media_origin?.type === "webpage") {
    const fallbackId = oldDetail.arguments?.media_fallback?.id || oldDetail.arguments?.media_fallback;
    assert(Number.isInteger(Number(fallbackId)), "Bestaande liveweergave heeft geen statisch reservebeeld.");
    fallback = await request("media/" + fallbackId);
  }
  assert.equal(fallback.media_origin?.type, "image", "Reservebeeld is geen afbeelding.");
  assert(typeof fallback.thumbnail_url === "string" && fallback.thumbnail_url.startsWith("https://"), "Oorspronkelijke logo-asset ontbreekt.");
  let brandImage = fallback.thumbnail_url;
  if (brandImage.endsWith("/resized.jpg") && ["png", ".png"].includes(String(fallback.file_extension).toLowerCase())) brandImage = brandImage.slice(0, -11) + "original.png";
  phase = category + ": scriptopdracht samenstellen";
  const bootstrap = "(function(){var p=document.createElement(\"img\");p.src=" + JSON.stringify(brandImage) + ";p.style.cssText=\"position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;background:#081e32;z-index:2147483645\";document.body.appendChild(p);var s=document.createElement(\"script\");s.src=" + JSON.stringify(codeUrl) + ";s.onload=function(){window.livinusLiveView(" + JSON.stringify(category) + "," + JSON.stringify(brandImage) + ");};document.head.appendChild(s);})();";
  const generatedScript = 'runScript("""' + bootstrap + '""")';
  const argumentsValue = {
    play_from_url: "https://kersttornooi.livinus-planet.be/speelschema?tv=" + encodeURIComponent(category),
    media_fallback: Number(fallback.id),
    refresh_rate: 3600,
    zoom_factor: 100,
    auto_zoom_enable: false,
    disable_private_browsing: false,
    run_script: true,
    script_code: nativeEncoding(generatedScript)
  };
  const matches = existingMedia.filter(m => m.name === liveName(category));
  assert(matches.length <= 1, "Dubbele liveweergave; controle nodig.");
  let live;
  phase = category + ": liveweergave opslaan";
  if (matches.length) {
    assert.equal(matches[0].media_origin?.type, "webpage");
    live = await request("media/" + matches[0].id, "PATCH", { arguments: argumentsValue, default_duration: 15 });
  } else {
    live = await request("media", "POST", {
      name: liveName(category),
      media_origin: webpageOrigin,
      description: "Rechtstreekse uitslagen, elke 3 seconden bijgewerkt; zonder bron of controletijdstip.",
      default_duration: 15,
      arguments: argumentsValue,
      ...(playlist.workspace?.id ? { workspace: Number(playlist.workspace.id) } : {})
    });
  }
  assert(Number.isInteger(Number(live.id)), "Liveweergave niet aangemaakt.");
  target.liveId = Number(live.id);
  phase = category + ": opgeslagen liveweergave controleren";
  const verified = await request("media/" + target.liveId);
  const contains = value => {
    if (typeof value === "string") {
      if (value.includes("window.livinusLiveView(") && value.includes(codeUrl) && value.includes(category) && value.includes(brandImage)) return true;
      try { return contains(JSON.parse(value)); } catch { return false; }
    }
    return value && typeof value === "object" && Object.values(value).some(contains);
  };
  assert(contains(verified.arguments?.script_code), "Live-script niet correct opgeslagen.");
  assert([true, "true", 1].includes(verified.arguments?.run_script), "Live-script is uitgeschakeld.");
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
phase = "veilige vervanging van de acht schemaposities";
try {
  await request("playlists/" + PLAYLIST, "PATCH", { items });
  changed = true;
  const check = await request("playlists/" + PLAYLIST);
  assert.equal(check.items.length, playlist.items.length, "Aantal posities is gewijzigd.");
  assert.deepEqual(check.items.map(i => [Number(i.id), i.type, i.priority, i.duration]), items.map(i => [Number(i.id), i.type, i.priority, i.duration]), "Afspeellijstcontrole mislukt.");
} catch (error) {
  if (changed) await request("playlists/" + PLAYLIST, "PATCH", { items: playlist.items.map(i => ({ id: i.id, type: i.type, priority: i.priority, duration: i.duration })) });
  throw error;
}
phase = "publicatie naar het barscherm";
const push = await request("screens/" + SCREEN + "/push", "POST", { use_download_timeslots: false });
assert.equal(push.status, "successful", "Afspeellijst opgeslagen; publicatie nog niet bevestigd.");
console.log("OK: vier liveweergaven op acht bestaande posities; verversing elke 3 seconden; volgorde en afspeeltijden behouden; publicatie bevestigd.");
}

main().catch(error => {
  const publicValidationErrors = new Set(["Onvolledige bron", "Onbekende reeks", "Onvolledig schema", "Dubbele wedstrijd", "Onbekende wedstrijd", "Ongeldig uur", "Ongeldig terrein", "Onvolledig duo", "Speler staat aan beide zijden", "Ongeldige score", "Onvolledige voorronde"]);
  const safeDetail = typeof error?.message === "string" && (error.message.startsWith("Yodeck-verzoek ") || publicValidationErrors.has(error.message)) ? ": " + error.message : "";
  console.error("Live instellen gestopt bij " + phase + safeDetail + ". Accountgegevens en API-antwoorden worden niet gelogd.");
  process.exitCode = 1;
});

