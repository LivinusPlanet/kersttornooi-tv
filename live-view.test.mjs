import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { CATEGORIES, validMatches, ownScores, bracketFor, createYodeckScript } from "./live-view.mjs";

function fixture() {
  const data = { date: "2026-12-26", matches: [], standings: [] };
  for (const [i, count] of [14, 19, 23, 23].entries()) {
    data.standings.push({ category: CATEGORIES[i], poolMatches: count });
    for (let n = 0; n < count; n++) data.matches.push({ id: i + "-" + n, category: CATEGORIES[i], stage: "pool", time: "13:00", end: "13:20", court: 1 + n % 6, home: ["Jelle", "Mila"], away: ["Karin", "Lynn D’hoe"], score: n ? null : [18, 24] });
  }
  return data;
}

test("volledig schema voor alle vier reeksen", () => {
  const data = fixture();
  assert.deepEqual(CATEGORIES.map(c => validMatches(data, c).length), [14, 19, 23, 23]);
});
test("officieel gewijzigd aantal wedstrijden wordt live overgenomen", () => {
  const data = fixture();
  data.matches = data.matches.filter(m => m.id !== "1-18");
  data.standings[1].poolMatches = 18;
  assert.equal(validMatches(data, "Mannen B").length, 18);
});
test("score blijft op de eigen duozijde, ook bij onderste winnaar", () => {
  assert.deepEqual(ownScores({ score: [18, 24] }), ["18", "24"]);
  assert.deepEqual(ownScores({ score: [33, 12] }), ["33", "12"]);
  assert.deepEqual(ownScores({ score: [25, 25] }), ["25", "25"]);
  assert.deepEqual(ownScores({ score: null }), ["", ""]);
});
test("ongeldige en onvolledige bron wordt geweigerd", () => {
  for (const corrupt of [d => d.matches.pop(), d => d.date = "2026-12-25", d => d.matches[1].id = d.matches[0].id, d => d.matches[0].score = [9], d => d.matches[0].score = [-1, 4], d => d.matches[0].score = [1.5, 4], d => d.matches[0].time = "25:00", d => d.matches[0].court = 0, d => d.matches[0].away[0] = "Jelle"]) {
    const data = fixture(); corrupt(data); assert.throws(() => validMatches(data, "Mannen A"));
  }
});
test("bevestigde eindrondes worden zonder verzonnen deelnemers meegenomen", () => {
  const data = fixture();
  data.matches.push({ ...data.matches[0], id: "HF-1", stage: "semi", time: "16:00", end: "16:20", score: null });
  assert.equal(validMatches(data, "Mannen A").at(-1).id, "HF-1");
});
test("eindronde neemt winnaars over zonder een onbekende finale-uitslag in te vullen", () => {
  const a = { id: "S-1-1", stage: "semi", home: ["A", "B"], away: ["C", "D"], score: [9, 7] };
  const b = { id: "S-1-2", stage: "semi", home: ["E", "F"], away: ["G", "H"], score: null };
  const bracket = bracketFor([b, a]);
  assert.deepEqual(bracket.final.home, ["A", "B"]);
  assert.deepEqual(bracket.final.away, ["Winnaar halve finale 2"]);
  assert.equal(bracket.final.score, null);
  assert.equal(bracket.final.time, undefined);
  assert.equal(bracket.finalPublished, false);
  b.score = [6, 9];
  assert.deepEqual(bracketFor([a, b]).final.away, ["G", "H"]);
  a.score = [7, 7];
  assert.deepEqual(bracketFor([a, b]).final.home, ["Winnaar halve finale 1"]);
});
test("gepubliceerde finale bepaalt de deelnemersvolgorde en de echte finalestand", () => {
  const final = { id: "F-1", stage: "final", home: ["G", "H"], away: ["A", "B"], score: [6, 9], time: "16:30", court: 1 };
  const bracket = bracketFor([final]);
  assert.equal(bracket.final, final);
  assert.equal(bracket.finalPublished, true);
  assert.deepEqual(ownScores(bracket.final), ["6", "9"]);
});
test("Yodeck-compatibele JavaScript voor iedere reeks", () => {
  for (const category of CATEGORIES) {
    const script = createYodeckScript(category, "https://example.com/brand.png");
    assert(script.startsWith('runScript("""') && script.endsWith('""")'));
    const js = script.slice(13, -4);
    assert(!js.includes("'") && !js.includes("\\"));
    new vm.Script(js);
    assert(js.includes("setTimeout(update, 3000)"));
    assert(!js.includes("Gecontroleerd"));
    assert(js.includes("NOT BEFORE"));
    assert(js.includes(".textContent = text"));
  }
});
// Functional polling test using a small DOM stand-in.

test("livebeeld blijft vernieuwen zonder de laatste geldige uitslag te verliezen", async () => {
  class Element {
    constructor(tag) { this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.value = ""; }
    appendChild(child) { if (child.parentElement) child.remove(); this.children.push(child); child.parentElement = this; return child; }
    remove() { if (this.parentElement) { const siblings = this.parentElement.children; siblings.splice(siblings.indexOf(this), 1); this.parentElement = null; } }
    set textContent(value) { this.value = String(value); this.children = []; }
    get textContent() { return this.value + this.children.map(c => c.textContent).join(""); }
    get clientWidth() { return 240; }
    get scrollWidth() { return this.value.length * (parseFloat(this.style.fontSize) || 26) * 0.5; }
    querySelectorAll(selector) { return this.children.flatMap(c => [...(c.className.split(" ").includes(selector.slice(1)) ? [c] : []), ...c.querySelectorAll(selector)]); }
  }
  const body = new Element("body");
  const document = { body, createElement: tag => new Element(tag), getElementById: id => {
    const find = node => node.id === id ? node : node.children.map(find).find(Boolean);
    return find(body);
  }};
  let data = fixture();
  let requests = 0;
  let nextTimer = 0;
  const timers = new Map();
  const context = vm.createContext({
    document, window: { addEventListener() {}, removeEventListener() {} }, innerWidth: 1920, innerHeight: 1080,
    AbortController, setTimeout: (callback, ms) => { timers.set(++nextTimer, { callback, ms }); return nextTimer; },
    clearTimeout: id => timers.delete(id),
    fetch: async () => { requests++; return { ok: true, json: async () => structuredClone(data) }; }
  });
  // This simulates the older TV browser without Object.hasOwn.
  vm.runInContext("Object.hasOwn = undefined;", context);
  const script = createYodeckScript("Mannen A", "https://example.com/brand.png");
  vm.runInContext(script.slice(13, -4), context);
  const initialHost = document.getElementById("livinus-live");
  assert(initialHost.textContent.includes("Live-uitslagen worden geladen"));
  assert.equal(initialHost.querySelectorAll(".fallback").length, 0);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  const host = document.getElementById("livinus-live");
  const board = () => host.querySelectorAll(".board")[0];
  const row = () => board().querySelectorAll(".row").find(r => r.dataset.matchId === "0-0");
  assert.equal(requests, 1);
  assert.deepEqual(row().querySelectorAll(".score").map(e => e.textContent), ["18", "\u271324"]);
  const poll = async () => {
    const pending = [...timers.entries()];
    assert.equal(pending.length, 1);
    assert.equal(pending[0][1].ms, 3000);
    timers.delete(pending[0][0]);
    pending[0][1].callback();
    await settle();
  };
  const unchanged = board();
  await poll();
  assert.equal(board(), unchanged);
  data.matches[0].score = [31, 25];
  await poll();
  assert.deepEqual(row().querySelectorAll(".score").map(e => e.textContent), ["\u271331", "25"]);
  const lastValid = board();
  data.matches[0].score = [-1, 25];
  await poll();
  assert.equal(board(), lastValid);
  assert.equal(requests, 4);
  context.window.__livinusLiveStop();
  assert.equal(timers.size, 0);
});
