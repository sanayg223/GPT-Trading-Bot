"use strict";
const fs=require("node:fs");
fs.mkdirSync("dist",{recursive:true});
for(const [src,dst] of [["dashboard.html","index.html"],["ui.js","ui.js"],["ui.css","ui.css"]]){
  fs.copyFileSync(src,"dist/"+dst);
}
