import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { CATEGORIES, validMatches, ownScores, createYodeckScript } from "./live-view.mjs";

function fixture() {
  const data = { date: "2026-12-26", matches: [], standings: [] };
  for (const [i, count] of [14, 19, 23, 23].entries()) {
    data.standings.push({ category: CATEGORIES[i], poolMatches: count });
    for (let n = 0; n < count; n++) data.matches.push({ id: i + "-" + n, category: CATEGORIES[i], stage: "pool", time: "13:00", end: "13:20", court: 1 + n % 6, home: ["Jelle", "Mila"], away: ["Karin", "Lynn D'hoe"], score: n ? null : [18, 24] });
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

