import assert from "node:assert/strict";
const BASE = "https://app.yodeck.com/api/v2/";
const PLAYLIST = 40371241;
const SCREEN = 725950;
const MEDIA = 39634210;
const NAME = "Valentijnstornooi_Eerste_Inschrijvers";
const token = process.env.YODECK_API_TOKEN;
let phase = "voorcontrole";
let lastRequest = 0;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const normalized = items => items.map(i => [Number(i.id),i.type,i.priority,i.duration]);
const content = items => items.map(i => [Number(i.id),i.type,i.duration]);
function access() {
  assert(Date.now() < Date.parse("2026-12-26T21:00:00Z"), "ACCESS_EXPIRED");
  assert(token && token.startsWith("yodeck:"), "TOKEN_MISSING");
}
async function request(path, method="GET", body) {
  assert(!path.includes("://") && !path.includes(".."), "UNEXPECTED_DESTINATION");
  for(let attempt=0;attempt<4;attempt++) {
    await pause(Math.max(0,lastRequest+1500-Date.now()));
    access();
    lastRequest=Date.now();
    const response=await fetch(BASE+path,{
      method,redirect:"error",signal:AbortSignal.timeout(30000),
      headers:{Authorization:"Token "+token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    if(response.status===429) {
      const header=response.headers.get("retry-after");
      const seconds=Number(header);
      const delay=header&&Number.isFinite(seconds)?seconds*1000:header?Date.parse(header)-Date.now():30000;
      assert(Number.isFinite(delay)&&delay<=60000,"HTTP_429");
      console.log("Yodeck vraagt een korte pauze; de wijziging wordt veilig hervat.");
      await pause(Math.max(5000,delay));
      continue;
    }
    assert(response.ok,"HTTP_"+response.status);
    return response.status===204?null:response.json();
  }
  throw new Error("HTTP_429");
}

const order = items => [...items].sort((a,b)=>Number(a.priority)-Number(b.priority));
const payload = items => items.map(({id,type,priority,duration})=>({id,type,priority,duration}));
async function main() {
  access();
  phase="doelen controleren";
  const media=await request("media/"+MEDIA);
  const screen=await request("screens/"+SCREEN);
  const playlist=await request("playlists/"+PLAYLIST);
  assert(media.name===NAME&&media.media_origin?.type==="image","MEDIA_MISMATCH");
  assert(screen.name==="Bar"&&playlist.name==="Content Scherm Bar - rechtstreeks","TARGET_MISMATCH");
  assert(Array.isArray(playlist.items)&&playlist.items.length>0,"UNKNOWN_PLAYLIST_FORMAT");
  assert(playlist.items.every(i=>Number.isInteger(Number(i.priority))),"INVALID_PRIORITIES");
  assert(new Set(playlist.items.map(i=>Number(i.priority))).size===playlist.items.length,"DUPLICATE_PRIORITIES");
  const original=payload(order(playlist.items));
  const kept=original.filter(i=>Number(i.id)!==MEDIA);
  const anchors=kept.filter(i=>Number(i.id)===39633877);
  assert(anchors.length===3,"ANCHOR_COUNT_CHANGED");
  const official=kept.find(i=>Number(i.id)===39631590);
  assert(official&&Number(official.duration)===1200,"OFFICIAL_APP_CHANGED");
  const planned=kept.flatMap(i=>Number(i.id)===39633877?[{...i},{id:MEDIA,type:"media",duration:15}]:[{...i}]);
  const firstPriority=Math.min(...original.map(i=>Number(i.priority)));
  planned.forEach((i,n)=>{i.priority=firstPriority+n;});
  assert.deepEqual(content(planned.filter(i=>Number(i.id)!==MEDIA)),content(kept),"OTHER_CONTENT_CHANGED");
  assert(planned.filter(i=>Number(i.id)===MEDIA).length===3,"INVALID_MEDIA_COUNT");
  assert(planned.filter(i=>Number(i.id)===MEDIA).every(i=>i.duration===15),"INVALID_MEDIA_DURATION");
  phase="gelijktijdige wijzigingen controleren";
  const latest=await request("playlists/"+PLAYLIST);
  assert.deepEqual(latest.items,playlist.items,"CONCURRENT_PLAYLIST_CHANGE");
  if(JSON.stringify(normalized(original))!==JSON.stringify(normalized(planned))) {
    phase="drie gespreide vertoningen opslaan";
    await request("playlists/"+PLAYLIST,"PATCH",{items:planned});
  }
  phase="opgeslagen lijst controleren";
  const saved=await request("playlists/"+PLAYLIST);
  const actual=order(saved.items);
  assert.deepEqual(normalized(actual),normalized(planned),"SAVED_PLAYLIST_MISMATCH");
  assert.deepEqual(content(actual.filter(i=>Number(i.id)!==MEDIA)),content(kept),"PRESERVED_ITEMS_MISMATCH");
  const positions=actual.flatMap((i,n)=>Number(i.id)===MEDIA?[n+1]:[]);
  assert(positions.length===3,"FINAL_COUNT_MISMATCH");
  console.log("OK: Valentijnsbeeld exact drie keer, telkens 15 seconden, op posities "+positions.join(", ")+".");
  console.log("OK: alle "+kept.length+" bestaande items en hun onderlinge volgorde en afspeeltijden zijn behouden.");
  phase="bar-tv bijwerken";
  const push=await request("screens/"+SCREEN+"/push","POST",{use_download_timeslots:false});
  console.log("OK: bijgewerkte afspeellijst naar de bar-tv gestuurd.");
  if(/iot|connectivity|connection.*error/i.test(JSON.stringify(push)))console.log("TV_CONNECTION_PENDING");
}
main().catch(error=>{
 const safe=typeof error.message==="string"&&/^[A-Z_0-9]{4,80}$/.test(error.message)?": "+error.message:"";
 console.error("Valentijnsbeeld publiceren gestopt bij "+phase+safe+". Accountgegevens worden niet gelogd.");
 process.exitCode=1;
});
