export const CATEGORIES = ["Mannen A", "Mannen B", "Vrouwen A", "Vrouwen B"];

export function validMatches(data, category) {
  const expected = { "Mannen A": true, "Mannen B": true, "Vrouwen A": true, "Vrouwen B": true };
  if (!data || data.date !== "2026-12-26" || !Array.isArray(data.matches)) throw new Error("Onvolledige bron");
  if (!Object.prototype.hasOwnProperty.call(expected, category)) throw new Error("Onbekende reeks");
  if (data.matches.length < 4 || data.matches.length > 400 || !Array.isArray(data.standings) || data.standings.length !== 4) throw new Error("Onvolledig schema");
  const counts = new Map();
  for (const standing of data.standings) {
    if (!Object.prototype.hasOwnProperty.call(expected, standing.category) || counts.has(standing.category) || !Number.isInteger(standing.poolMatches) || standing.poolMatches < 1 || standing.poolMatches > 100) throw new Error("Onvolledige voorronde");
    counts.set(standing.category, standing.poolMatches);
  }
  const ids = new Set();
  const clock = value => {
    if (typeof value !== "string" || value.length !== 5 || value[2] !== ":") return false;
    const parts = value.split(":");
    return parts.every(p => /^[0-9]{2}$/.test(p)) && Number(parts[0]) < 24 && Number(parts[1]) < 60;
  };
  for (const match of data.matches) {
    if (!match || typeof match.id !== "string" || ids.has(match.id)) throw new Error("Dubbele wedstrijd");
    ids.add(match.id);
    if (!Object.prototype.hasOwnProperty.call(expected, match.category) || !["pool", "semi", "final"].includes(match.stage)) throw new Error("Onbekende wedstrijd");
    if (!clock(match.time) || !clock(match.end) || match.end <= match.time) throw new Error("Ongeldig uur");
    if (!Number.isInteger(match.court) || match.court < 1 || match.court > 6) throw new Error("Ongeldig terrein");
    for (const pair of [match.home, match.away]) {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(n => typeof n === "string" && n.trim())) throw new Error("Onvolledig duo");
    }
    if (new Set([...match.home, ...match.away]).size !== 4) throw new Error("Speler staat aan beide zijden");
    if (match.score !== null && (!Array.isArray(match.score) || match.score.length !== 2 || !match.score.every(n => Number.isInteger(n) && n >= 0 && n <= 99))) throw new Error("Ongeldige score");
  }
  for (const name of Object.keys(expected)) {
    if (data.matches.filter(m => m.category === name && m.stage === "pool").length !== counts.get(name)) throw new Error("Onvolledige voorronde");
    if (data.matches.filter(m => m.category === name && m.stage === "semi").length > 2 || data.matches.filter(m => m.category === name && m.stage === "final").length > 1) throw new Error("Onbekende wedstrijd");
  }
  return data.matches.filter(m => m.category === category).sort((a, b) => a.time.localeCompare(b.time) || a.court - b.court || a.id.localeCompare(b.id));
}

export function ownScores(match) {
  return match.score === null ? ["", ""] : [String(match.score[0]), String(match.score[1])];
}

export function bracketFor(matches) {
  const semis = matches.filter(m => m.stage === "semi").sort((a, b) => a.id.localeCompare(b.id));
  const published = matches.find(m => m.stage === "final");
  const winner = match => {
    if (!match || !Array.isArray(match.score) || match.score[0] === match.score[1]) return null;
    return match.score[0] > match.score[1] ? match.home : match.away;
  };
  return {
    semis,
    finalPublished: Boolean(published),
    final: published || {
      stage: "final", score: null,
      home: winner(semis[0]) || ["Winnaar halve finale 1"],
      away: winner(semis[1]) || ["Winnaar halve finale 2"]
    }
  };
}

export function liveView(category, brandImage, sourceUrl = "/api/schedule", view = "all") {
  if (window.__livinusLiveStop) window.__livinusLiveStop();
  let running = true;
  let timer;
  let previous = "";
  let currentBoard;
  let host = document.getElementById("livinus-live");
  if (host) host.remove();
  host = document.createElement("section");
  host.id = "livinus-live";
  host.style.cssText = "position:fixed;left:0;top:0;right:0;bottom:0;background:#081e32;z-index:2147483646;overflow:hidden";
  document.body.appendChild(host);
  const css = document.createElement("style");
  css.textContent = `
    html,body{margin:0!important;overflow:hidden!important;background:#081e32!important}
    body>:not(#livinus-live){visibility:hidden!important}
    #livinus-live *{box-sizing:border-box;font-family:Arial,Helvetica,sans-serif}
    #livinus-live .board{position:absolute;left:50%;top:50%;width:1920px;height:1080px;padding:34px 54px 28px;background:#081e32;color:#fff;transform-origin:center center;overflow:hidden}
    #livinus-live .header{height:150px;position:relative;text-align:center;padding-right:390px}
    #livinus-live .event{font-size:38px;line-height:44px;font-weight:800;margin:0}
    #livinus-live .category{font-size:62px;line-height:70px;color:#ff6500;font-weight:800;margin:0}
    #livinus-live .details{font-size:20px;line-height:28px;color:#d9e3ed;margin:0}
    #livinus-live .brand{position:absolute;right:4px;top:6px;width:350px;height:126px;overflow:hidden}
    #livinus-live .brand img{position:absolute;width:1920px;height:1080px;max-width:none;left:-1540px;top:-30px}
    #livinus-live .columns{display:grid;grid-template-columns:1fr 1fr;gap:28px;height:790px}
    #livinus-live .column{min-width:0}
    #livinus-live .row{display:grid;grid-template-columns:103px 44px minmax(0,1fr) 58px 14px minmax(0,1fr) 58px;align-items:center;padding:0 10px;color:#10273a;background:#fff;border-bottom:2px solid #163349;min-width:0}
    #livinus-live .row.alt{background:#e8eff5}
    #livinus-live .row.final{border-left:6px solid #ff6500;padding-left:4px}
    #livinus-live .labels{height:38px;background:#193b54;color:#fff;font-size:20px;font-weight:800;border:0}
    #livinus-live .clock{text-align:center;line-height:1.04;font-weight:800}
    #livinus-live .not-before{display:block;font-size:18px}
    #livinus-live .time{display:block;font-size:27px;color:#e95a00;margin-top:3px}
    #livinus-live .stage{display:block;font-size:14px;color:#193b54;margin-top:3px}
    #livinus-live .court{text-align:center;font-size:24px;font-weight:800}
    #livinus-live .pair{display:flex;flex-direction:column;justify-content:center;min-width:0;gap:2px;padding:2px 6px;font-size:26px;line-height:1.15;font-weight:750}
    #livinus-live .name{display:block;white-space:nowrap;letter-spacing:-.3px}
    #livinus-live .score{font-size:30px;font-weight:800;text-align:right;font-variant-numeric:tabular-nums;padding-right:4px;white-space:nowrap}
    #livinus-live .score.winner{color:#e95a00}
    #livinus-live .check{font-size:20px;margin-right:3px}
    #livinus-live .versus{text-align:center;font-size:19px;color:#546a7a}
    #livinus-live .courts{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px 24px;margin-top:13px;font-size:20px;line-height:23px;font-weight:650;color:#e8eef4}
    #livinus-live .fallback{position:absolute;inset:0;width:1920px;height:1080px;object-fit:fill}
    #livinus-live .loading{position:absolute;left:100px;right:100px;top:380px;text-align:center}
    #livinus-live .loading-message{font-size:32px;line-height:1.4;color:#d9e3ed}
    #livinus-live .knockout{height:790px;display:grid;grid-template-columns:1fr 1fr;gap:60px}
    #livinus-live .ko-semis{display:grid;grid-template-rows:1fr 1fr;gap:24px;min-width:0}
    #livinus-live .ko-final-column{display:flex;align-items:center;min-width:0}
    #livinus-live .ko-card{background:#fff;color:#10273a;padding:20px 28px;border-left:7px solid #ff6500;min-width:0;display:flex;flex-direction:column;justify-content:center}
    #livinus-live .ko-card.ko-final{width:100%;min-height:440px;border:7px solid #ff6500;padding:24px 28px}
    #livinus-live .ko-title{font-size:30px;font-weight:800;line-height:36px;color:#df5400;margin:0 0 5px}
    #livinus-live .ko-meta{font-size:24px;line-height:30px;font-weight:700;color:#24475f;margin:0 0 12px}
    #livinus-live .ko-team{display:grid;grid-template-columns:minmax(0,1fr) 116px;align-items:center;min-height:90px;padding:10px 0;gap:14px}
    #livinus-live .ko-team+.ko-team{border-top:2px solid #d5e0e8}
    #livinus-live .ko-name{display:block;font-size:32px;line-height:39px;font-weight:750;white-space:nowrap}
    #livinus-live .ko-score{font-size:46px;font-weight:800;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
    #livinus-live .ko-score.winner{color:#df5400}
  `;
  host.appendChild(css);
  const element = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const scale = () => {
    if (currentBoard) currentBoard.style.transform = "translate(-50%,-50%) scale(" + Math.min(innerWidth / 1920, innerHeight / 1080) + ")";
  };
  currentBoard = element("div", "board");
  const fallback = element("div", "loading");
  fallback.appendChild(element("h1", "event", "KERST FUNTORNOOI"));
  fallback.appendChild(element("h2", "category", category.toUpperCase()));
  fallback.appendChild(element("p", "loading-message", "Live-uitslagen worden geladen…"));
  currentBoard.appendChild(fallback);
  host.appendChild(currentBoard);
  scale();
  window.addEventListener("resize", scale);
  const draw = (data, matches) => {
    const board = element("div", "board");
    board.style.visibility = "hidden";
    const header = element("header", "header");
    header.appendChild(element("h1", "event", view === "eindronde" ? "KERST FUNTORNOOI · EINDRONDE" : "KERST FUNTORNOOI"));
    header.appendChild(element("h2", "category", category.toUpperCase()));
    const players = Array.isArray(data.players) ? data.players.filter(p => p.category === category).length : 0;
    header.appendChild(element("p", "details", view === "eindronde" ? "26 DECEMBER 2026 · HALVE FINALES EN FINALE" : "26 DECEMBER 2026" + (players ? " · " + players + " SPELERS" : "") + " · " + matches.length + " WEDSTRIJDEN"));
    const brand = element("div", "brand");
    const logo = element("img");
    logo.src = brandImage;
    logo.alt = "Livinus Planet";
    brand.appendChild(logo);
    header.appendChild(brand);
    board.appendChild(header);
    let rowHeight = 104;
    if (view === "eindronde") {
      const bracket = bracketFor(matches);
      const card = (match, label, isFinal) => {
        const box = element("section", "ko-card" + (isFinal ? " ko-final" : ""));
        box.dataset.stage = isFinal ? "final" : "semi";
        if (match && match.id) box.dataset.matchId = match.id;
        box.appendChild(element("h3", "ko-title", label));
        box.appendChild(element("p", "ko-meta", match && match.time && match.court ? "NOT BEFORE " + match.time + " · TERREIN " + match.court : "Tijd en terrein volgen na bevestiging"));
        const pairs = match ? [match.home, match.away] : [["Deelnemers volgen"], ["Deelnemers volgen"]];
        const scores = match ? ownScores(match) : ["", ""];
        for (let side = 0; side < 2; side++) {
          const team = element("div", "ko-team");
          const names = element("div", "ko-names");
          for (const name of pairs[side]) names.appendChild(element("span", "ko-name", name));
          team.appendChild(names);
          const won = match && match.score !== null && match.score[side] > match.score[1 - side];
          team.appendChild(element("div", "ko-score" + (won ? " winner" : ""), (won ? "✓ " : "") + scores[side]));
          box.appendChild(team);
        }
        return box;
      };
      const knockout = element("main", "knockout");
      const semis = element("div", "ko-semis");
      for (let i = 0; i < 2; i++) semis.appendChild(card(bracket.semis[i], "HALVE FINALE " + (i + 1), false));
      knockout.appendChild(semis);
      const finalColumn = element("div", "ko-final-column");
      finalColumn.appendChild(card(bracket.final, "FINALE", true));
      knockout.appendChild(finalColumn);
      board.appendChild(knockout);
    } else {
    const columns = element("main", "columns");
    const split = Math.ceil(matches.length / 2);
    rowHeight = Math.min(104, Math.floor(752 / split));
    for (let columnIndex = 0; columnIndex < 2; columnIndex++) {
      const column = element("div", "column");
      const labels = element("div", "row labels");
      for (const text of ["TIJD", "VELD", "DUO 1", "", "", "DUO 2", ""]) labels.appendChild(element("span", "", text));
      column.appendChild(labels);
      for (const [rowIndex, match] of matches.slice(columnIndex * split, (columnIndex + 1) * split).entries()) {
        const row = element("div", "row" + (rowIndex % 2 ? " alt" : "") + (match.stage !== "pool" ? " final" : ""));
        row.style.height = rowHeight + "px";
        row.dataset.matchId = match.id;
        const clock = element("div", "clock");
        clock.appendChild(element("span", "not-before", "NOT BEFORE"));
        clock.appendChild(element("span", "time", match.time));
        row.appendChild(clock);
        const court = element("div", "court", match.court);
        if (match.stage !== "pool") court.appendChild(element("span", "stage", match.stage === "semi" ? "HF" : "FIN"));
        row.appendChild(court);
        const scores = ownScores(match);
        for (let pairIndex = 0; pairIndex < 2; pairIndex++) {
          if (pairIndex) row.appendChild(element("span", "versus", "–"));
          const pair = element("div", "pair");
          for (const name of (pairIndex ? match.away : match.home)) pair.appendChild(element("span", "name", name));
          row.appendChild(pair);
          const won = match.score !== null && match.score[pairIndex] > match.score[1 - pairIndex];
          const score = element("div", "score" + (won ? " winner" : ""));
          if (won) score.appendChild(element("span", "check", "✓"));
          score.appendChild(element("span", "", scores[pairIndex]));
          row.appendChild(score);
        }
        column.appendChild(row);
      }
      columns.appendChild(column);
    }
    board.appendChild(columns);
    }
    const courts = element("footer", "courts");
    const courtNames = new Map(data.matches.map(m => [m.court, m.courtName]));
    for (const court of [1, 2, 3, 4, 5, 6]) courts.appendChild(element("div", "", court + (courtNames.get(court) ? " · " + courtNames.get(court) : "")));
    board.appendChild(courts);
    host.appendChild(board);
    let fits = true;
    for (const name of board.querySelectorAll(".name")) {
      let size = Math.min(26, Math.floor((rowHeight - 8) / 2.3));
      name.style.fontSize = size + "px";
      while (name.scrollWidth > name.clientWidth + 1 && size > 19) {
        size -= 0.5;
        name.style.fontSize = size + "px";
      }
      if (name.scrollWidth > name.clientWidth + 1) fits = false;
    }
    for (const name of board.querySelectorAll(".ko-name")) {
      let size = 32;
      while (name.scrollWidth > name.clientWidth + 1 && size > 24) { size -= 0.5; name.style.fontSize = size + "px"; }
      if (name.scrollWidth > name.clientWidth + 1) fits = false;
    }
    if (!fits) { board.remove(); throw new Error("Naam past niet"); }
    const old = currentBoard;
    currentBoard = board;
    scale();
    board.style.visibility = "visible";
    old.remove();
  };
  const update = async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(sourceUrl + "?tv=" + Date.now(), { cache: "no-store", headers: { Accept: "application/json" }, signal: controller.signal });
      if (!response.ok) throw new Error("Bron tijdelijk niet beschikbaar");
      const data = await response.json();
      const matches = validMatches(data, category);
      const signature = JSON.stringify({ matches, players: data.players });
      if (running && signature !== previous) { draw(data, matches); previous = signature; }
      if (running) host.dataset.successfulPolls = String(Number(host.dataset.successfulPolls || 0) + 1);
    } catch { /* Behoud het laatste geldige beeld. */ }
    finally { clearTimeout(timeout); if (running) timer = setTimeout(update, 3000); }
  };
  window.__livinusLiveStop = () => { running = false; clearTimeout(timer); window.removeEventListener("resize", scale); };
  update();
}

export function createYodeckScript(category, brandImage) {
  if (!CATEGORIES.includes(category)) throw new Error("Onbekende reeks");
  if (typeof brandImage !== "string" || !brandImage.startsWith("https://")) throw new Error("Logo-asset ontbreekt");
  const code = "(function(){" + validMatches.toString() + ";" + ownScores.toString() + ";" + bracketFor.toString() + ";" + liveView.toString() + ";liveView(" + JSON.stringify(category) + "," + JSON.stringify(brandImage) + ");})();";
  if (code.includes("'") || code.includes("\\") || code.includes('"""')) throw new Error("Niet-ondersteund teken in Yodeck-script");
  return 'runScript("""' + code + '""")';
}
