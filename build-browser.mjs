import { writeFile } from "node:fs/promises";
import { validMatches, ownScores, liveView } from "./live-view.mjs";
const bundle = "(function(){\n" + validMatches.toString() + ";\n" + ownScores.toString() + ";\n" + liveView.toString() + ";\nwindow.livinusLiveView=liveView;\n})();\n";
await writeFile(new URL("./browser-live.js", import.meta.url), bundle, "utf8");

