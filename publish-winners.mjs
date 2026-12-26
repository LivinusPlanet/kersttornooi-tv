import assert from "node:assert/strict";

const BASE = "https://app.yodeck.com/api/v2/";
const PLAYLIST = 40371241;
const SCREEN = 725950;
const WINNER = 39633609;
const WINNER_NAME = "Kerstfuntornooi_2026_Proficiat_Winnaars";
const PHOTOS = [
  {id:39633878,name:"Kerstfuntornooi_2026_Heren_Fotos"},
  {id:39633877,name:"Kerstfuntornooi_2026_Dames_Fotos"}
];
const CELEBRATION_IDS = new Set([WINNER,...PHOTOS.map(p=>p.id)]);
const REMOVE = new Set([39631677,39631731,39631742,39631748,39632769,39632770,39632771,39632772,39630868]);
const KEEP = [39630881,39630880,39630879,39630878,39630873,39630872,39630871,39630870,39630869,39630867,39630866,39630865,39630864,39630859,39630858,39630857,39630856,39630855,39630854,39631590];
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
async function main() {
  access();
  phase="juiste afspeellijst en winnaarsafbeelding controleren";
  const playlist=await request("playlists/"+PLAYLIST);
  const screen=await request("screens/"+SCREEN);
  const winner=await request("media/"+WINNER);
  assert(playlist.name==="Content Scherm Bar - rechtstreeks"&&screen.name==="Bar","TARGET_MISMATCH");
  assert(winner.name===WINNER_NAME&&winner.media_origin&&winner.media_origin.type==="image","WINNER_IMAGE_MISMATCH");
  for(const photo of PHOTOS) {
    const savedPhoto=await request("media/"+photo.id);
    assert(savedPhoto.name===photo.name&&savedPhoto.media_origin&&savedPhoto.media_origin.type==="image","PHOTO_IMAGE_MISMATCH");
  }
  assert(Array.isArray(playlist.items),"UNKNOWN_PLAYLIST_FORMAT");
  const kept=playlist.items.filter(i=>!REMOVE.has(Number(i.id))&&!CELEBRATION_IDS.has(Number(i.id)));
  assert.deepEqual(kept.map(i=>Number(i.id)),KEEP,"UNRELATED_CONTENT_CHANGED");
  const original=playlist.items.map(i=>({id:i.id,type:i.type,priority:i.priority,duration:i.duration}));
  const priorities=playlist.items.map(i=>Number(i.priority));
  assert(priorities.every(Number.isInteger),"UNKNOWN_PLAYBACK_PRIORITIES");
  const firstPriority=Math.min(...priorities);
  const total=kept.length+3;
  const positions=new Set([0,Math.floor(total/3),Math.floor(total*2/3)]);
  assert(positions.size===3,"INVALID_WINNER_SPACING");
  const namesPlan=[];
  let next=0;
  for(let index=0;index<total;index++) {
    // Yodeck bepaalt de afspeelvolgorde met priority, niet met de volgorde in de JSON-array.
    if(positions.has(index))namesPlan.push({id:WINNER,type:"media",priority:firstPriority+index,duration:15});
    else {
      const item=kept[next++];
      namesPlan.push({id:item.id,type:item.type,priority:firstPriority+index,duration:item.duration});
    }
  }
  const planned=namesPlan.flatMap(item=>Number(item.id)===WINNER?[item,...PHOTOS.map(photo=>({id:photo.id,type:"media",duration:15}))]:[item]);
  planned.forEach((item,index)=>{item.priority=firstPriority+index;});
  assert(next===kept.length&&planned.filter(i=>Number(i.id)===WINNER).length===3,"INVALID_WINNER_COUNT");
  for(const photo of PHOTOS)assert(planned.filter(i=>Number(i.id)===photo.id).length===3,"INVALID_PHOTO_COUNT");
  for(const [index,item] of planned.entries())if(Number(item.id)===WINNER) {
    assert(Number(planned[index+1].id)===PHOTOS[0].id&&Number(planned[index+2].id)===PHOTOS[1].id,"INVALID_PHOTO_ORDER");
  }
  assert(!planned.some(i=>REMOVE.has(Number(i.id))),"CHRISTMAS_CONTENT_REMAINS");
  assert.deepEqual(content(planned.filter(i=>!CELEBRATION_IDS.has(Number(i.id)))),content(kept),"OTHER_CONTENT_OR_DURATION_CHANGED");
  const officialBefore=kept.find(i=>Number(i.id)===39631590);
  assert(officialBefore&&Number(officialBefore.duration)===1200,"OFFICIAL_TOURNAMENT_APP_CHANGED");
  phase="controle op gelijktijdige wijzigingen";
  const latest=await request("playlists/"+PLAYLIST);
  assert.deepEqual(latest.items,playlist.items,"PLAYLIST_CHANGED_DURING_SETUP");
  if(JSON.stringify(normalized(original))!==JSON.stringify(normalized(planned))) {
    phase="heren- en damesfoto direct na de drie winnaarsbeelden plaatsen";
    let submitted=false;
    try {
      await request("playlists/"+PLAYLIST,"PATCH",{items:planned});
      submitted=true;
      const verify=await request("playlists/"+PLAYLIST);
      assert.deepEqual(normalized(verify.items),normalized(planned),"PLAYLIST_VERIFICATION_FAILED");
    } catch(error) {
      if(submitted) {
        const now=await request("playlists/"+PLAYLIST);
        if(JSON.stringify(normalized(now.items))===JSON.stringify(normalized(planned)))await request("playlists/"+PLAYLIST,"PATCH",{items:original});
      }
      throw error;
    }
  }
  phase="eindcontrole van de volledige afspeellijst";
  const saved=await request("playlists/"+PLAYLIST);
  assert.deepEqual(normalized(saved.items),normalized(planned),"FINAL_PLAYLIST_VERIFICATION_FAILED");
  const playbackOrder=[...saved.items].sort((a,b)=>Number(a.priority)-Number(b.priority));
  assert.deepEqual(normalized(playbackOrder),normalized(planned),"PLAYBACK_ORDER_MISMATCH");
  assert(new Set(saved.items.map(i=>Number(i.priority))).size===saved.items.length,"DUPLICATE_PLAYBACK_PRIORITIES");
  const slots=playbackOrder.flatMap((item,index)=>Number(item.id)===WINNER?[index+1]:[]);
  assert(slots.length===3&&saved.items.every(i=>!REMOVE.has(Number(i.id))),"FINAL_COUNTS_INVALID");
  for(const photo of PHOTOS)assert(playbackOrder.filter(i=>Number(i.id)===photo.id).length===3,"FINAL_PHOTO_COUNT_INVALID");
  for(const slot of slots)assert(Number(playbackOrder[slot].id)===PHOTOS[0].id&&Number(playbackOrder[slot+1].id)===PHOTOS[1].id,"FINAL_PHOTO_ORDER_INVALID");
  console.log("OK: drie gespreide blokken met achtereenvolgens de winnaarsnamen, de herenfoto en de damesfoto, elk beeld 15 seconden.");
  console.log("OK: de drie blokken beginnen op posities "+slots.join(", ")+"; beide fotobeelden komen exact drie keer voor.");
  console.log("OK: alle twintig overige items, hun onderlinge volgorde en hun afspeeltijden zijn behouden.");
  phase="publicatie naar de bar-tv aanvragen";
  const push=await request("screens/"+SCREEN+"/push","POST",{use_download_timeslots:false});
  console.log("OK: publicatie van de aangepaste reeks naar de bar-tv aangevraagd.");
  if(/iot|connectivity|connection.*error/i.test(JSON.stringify(push)))console.log("TV_CONNECTION_PENDING: Yodeck meldt een verbindingsprobleem met de speler.");
  try {await request("screens/"+SCREEN+"/refresh-screenshot","POST");}catch{}
}
main().catch(error=>{
  const safe=typeof error.message==="string"&&/^[A-Z_0-9]{4,80}$/.test(error.message)?": "+error.message:"";
  console.error("Winnaars publiceren gestopt bij "+phase+safe+". Accountgegevens worden niet gelogd.");
  process.exitCode=1;
});
