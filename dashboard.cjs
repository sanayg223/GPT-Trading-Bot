"use strict";
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const net = require("node:net");
const port = Number(process.env.DASHBOARD_PORT || 4173);
const root = "https://paper-api.alpaca.markets/v2";
const headers = {"APCA-API-KEY-ID":process.env.APCA_API_KEY_ID, "APCA-API-SECRET-KEY":process.env.APCA_API_SECRET_KEY};
const local = name => path.join(__dirname,name);
async function read(route) {
  const response = await fetch(root+route,{headers,redirect:"error",signal:AbortSignal.timeout(7000)});
  if (!response.ok) throw Error("Alpaca returned HTTP "+response.status);
  return response.json();
}
function runner() {
  return new Promise(resolve=>{
    const socket=net.connect(47625,"127.0.0.1");
    const finish=value=>{socket.destroy();resolve(value);};
    socket.once("connect",()=>finish(true)).once("error",()=>finish(false)).setTimeout(500,()=>finish(false));
  });
}
let recent, pending;
async function snapshot(hosted=false) {
  let issue="Set APCA_API_KEY_ID and APCA_API_SECRET_KEY for live updates.";
  if (Object.values(headers).every(Boolean)) {
    try {
      const [a,p,o,h,c]=await Promise.all(["/account","/positions","/orders?status=all&limit=30",
        "/account/portfolio/history?period=1D&timeframe=5Min","/clock"].map(read));
      recent={at:new Date().toISOString(),a:{equity:a.equity,last_equity:a.last_equity,cash:a.cash,buying_power:a.buying_power},
        p:p.map(({symbol,qty,market_value,unrealized_pl})=>({symbol,qty,market_value,unrealized_pl})),
        o:o.map(({symbol,qty,status,side,submitted_at,client_order_id})=>({symbol,qty,status,side,submitted_at,client_order_id})),h,c};
      issue="";
    } catch (error) {issue=error.message;}
  }
  if (!hosted && !recent) {try {recent=JSON.parse(await fs.readFile(local(".dashboard-snapshot.json"),"utf8"));} catch {}}
  return {...recent, issue, running:hosted ? null : await runner()};
}
const routes={"/":["dashboard.html","text/html"],"/ui.js":["ui.js","text/javascript"],"/ui.css":["ui.css","text/css"]};
module.exports = {snapshot};
if (require.main === module) http.createServer(async(req,res)=>{
  if (!["localhost:"+port,"127.0.0.1:"+port].includes(req.headers.host) || req.method!=="GET") {res.writeHead(403).end();return;}
  res.setHeader("Cache-Control","no-store");
  try {
    if(req.url==="/api/status"){
      pending ||= snapshot().finally(()=>{pending=null;});
      const result=await pending;
      res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(result));return;
    }
    const file=Object.hasOwn(routes,req.url) && routes[req.url];
    if(!file){res.writeHead(404).end();return;}
    res.writeHead(200,{"Content-Type":file[1]+"; charset=utf-8"}).end(await fs.readFile(local(file[0])));
  } catch {res.end();}
}).listen(port,"127.0.0.1",()=>console.log("Dashboard http://127.0.0.1:"+port));
