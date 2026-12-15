"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {candidates, buyTicket, stopPrice, FIRST_SESSION, LAST_SESSION} = require("./orb.cjs");
const paper = "https://paper-api.alpaca.markets/v2";
const data = "https://data.alpaca.markets/v2";
const headers = {"APCA-API-KEY-ID": process.env.APCA_API_KEY_ID,
  "APCA-API-SECRET-KEY": process.env.APCA_API_SECRET_KEY, "Content-Type": "application/json"};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function api(base, route, params = {}, method = "GET", body, allowMissing = false) {
  const url = new URL(base + route);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {headers, method, body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000), redirect: "error"});
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) throw Error(method + " " + route + " HTTP " + response.status + " " + (await response.text()).slice(0, 250));
  return response.status === 204 ? null : response.json();
}
async function bars(symbols, timeframe, start, end) {
  const result = {};
  for (let i = 0; i < symbols.length; i += 100) {
    let token;
    do {
      const query = {symbols: symbols.slice(i, i+100).join(","), timeframe, start, end,
        adjustment: "split", feed: "sip", limit: "10000"};
      if (token) query.page_token = token;
      const page = await api(data, "/stocks/bars", query);
      for (const [symbol, rows] of Object.entries(page.bars || {}))
        result[symbol] = (result[symbol] || []).concat(rows);
      token = page.next_page_token;
    } while (token);
  }
  return result;
}
const day = timestamp => timestamp.slice(0, 10);
// All four authorized sessions occur in Eastern Standard Time.
const openAt = d => d + "T14:30:00Z";
async function screen(session) {
  const calendar = await api(paper, "/calendar", {start:"2026-11-01", end:session});
  const days = calendar.map(d => d.date).filter(d => d < session).slice(-15);
  if (days.length !== 15) throw Error("Incomplete calendar");
  const assets = await api(paper, "/assets", {status:"active", asset_class:"us_equity"});
  const symbols = assets.filter(a => a.tradable && ["NYSE","NASDAQ","AMEX"].includes(a.exchange) &&
    !/\b(ETF|ETN|warrants?|units?|preferred|depositary shares|fund|acquisition corp)\b/i.test(a.name)).map(a => a.symbol);
  const history = await bars(symbols, "1Day", days[0]+"T05:00:00Z", session+"T04:59:59Z");
  const stocks = [];
  for (const [symbol, daily] of Object.entries(history)) {
    if (daily.length === 15 && daily.every((b,i) => day(b.t) === days[i]) &&
      daily.slice(1).reduce((s,b) => s+b.v,0) >= 14e6)
      stocks.push({symbol,daily,openings:[]});
  }
  for (const d of [...days.slice(1), session]) {
    const opening = await bars(stocks.map(s=>s.symbol),"5Min",openAt(d),d+"T14:34:59Z");
    for (const s of stocks) {
      const b = opening[s.symbol]?.[0];
      if (!b || Date.parse(b.t) !== Date.parse(openAt(d))) continue;
      if (d === session) s.today = b;
      else s.openings.push(b.v);
    }
  }
  return candidates(session, stocks);
}
const lookup = id => api(paper,"/orders:by_client_order_id",{client_order_id:id},"GET",undefined,true);
const submit = ticket => api(paper,"/orders",{},"POST",ticket);
const done = order => ["filled","canceled","expired","rejected"].includes(order.status);
async function cancel(order) {
  if (order && !done(order) && order.status !== "pending_cancel")
    await api(paper,"/orders/"+order.id,{},"DELETE");
}
async function manage(s, session, closing) {
  const id = "orb-"+session+"-"+s.symbol;
  const entry = await lookup(id);
  if (!entry) return false;
  if (!done(entry)) { if (closing) await cancel(entry); return true; }
  if (!Number(entry.filled_qty)) return true;
  const stop = await lookup(id+"-s");
  const remaining = Number(entry.filled_qty) - Number(stop?.filled_qty || 0);
  if (remaining <= 0) return true;
  if (!closing && !stop) {
    await submit({client_order_id:id+"-s",symbol:s.symbol,side:"sell",qty:String(remaining),
      type:"stop",time_in_force:"day",stop_price:stopPrice(Number(entry.filled_avg_price),s.atr)});
  } else if (closing || (stop && done(stop))) {
    if (stop && !done(stop)) { await cancel(stop); return true; }
    let left = remaining;
    for (let i=0; left>0 && i<20; i++) {
      const exitId = id+"-x"+i;
      const exit = await lookup(exitId);
      if (!exit) {
        const position = await api(paper,"/positions/"+encodeURIComponent(s.symbol),{},"GET",undefined,true);
        const qty = Math.min(left, Number(position?.qty_available || 0));
        if (qty>0) await submit({client_order_id:exitId,symbol:s.symbol,side:"sell",qty:String(qty),type:"market",time_in_force:"day"});
        break;
      }
      if (!done(exit)) break;
      left -= Number(exit.filled_qty);
    }
  }
  return true;
}
async function run() {
  if (!headers["APCA-API-KEY-ID"] || !headers["APCA-API-SECRET-KEY"]) throw Error("Local Alpaca paper credentials are required");
  const clock = await api(paper,"/clock");
  const session = day(clock.timestamp);
  if (!clock.is_open || session<FIRST_SESSION || session>LAST_SESSION || Date.now()<Date.parse(session+"T14:35:00Z")) return;
  const close = Date.parse(clock.next_close);
  const file = path.join(__dirname,"orb-"+session+".json");
  let state;
  const save = () => {fs.writeFileSync(file+".tmp",JSON.stringify(state));fs.renameSync(file+".tmp",file);};
  if (fs.existsSync(file)) state=JSON.parse(fs.readFileSync(file,"utf8"));
  else {
    const list=await screen(session);
    state={list,attempted:[],missed:[]}; save();
  }
  const symbols=state.list.map(s=>s.symbol).filter(s=>s!=="CELH");
  if (!symbols.length) return;
  const previous={};
  while (Date.now()<close) {
    try {
      const closing=Date.now()>=close-120000;
      for (const s of state.list.filter(s=>state.attempted.includes(s.symbol))) await manage(s,session,closing);
      if (!closing) {
        const unseen=symbols.filter(s=>!state.attempted.includes(s) && !state.missed.includes(s));
        if (unseen.length) {
          const snapshots=await api(data,"/stocks/snapshots",{symbols:unseen.join(","),feed:"sip"});
          const fresh=unseen.filter(s=>previous[s]===undefined);
          if (fresh.length) {
            const past=await bars(fresh,"1Min",session+"T14:35:00Z",new Date().toISOString());
            for (const s of state.list.filter(s=>fresh.includes(s.symbol))) {
              if ((past[s.symbol]||[]).some(b=>b.h>=s.trigger) || snapshots[s.symbol]?.latestTrade?.p>=s.trigger)
                state.missed.push(s.symbol);
            }
            save();
          }
          for (const s of state.list.filter(s=>unseen.includes(s.symbol) && !state.missed.includes(s.symbol))) {
            const snap=snapshots[s.symbol], trade=snap?.latestTrade, quote=snap?.latestQuote;
            if (!trade || !quote || Date.now()-Date.parse(trade.t)>10000 || Date.now()-Date.parse(quote.t)>10000) continue;
            const last=previous[s.symbol]; previous[s.symbol]=trade.p;
            if (!(last<s.trigger && trade.p>=s.trigger)) continue;
            const [acct,orders,holding]=await Promise.all([api(paper,"/account"),api(paper,"/orders",{status:"open",symbols:s.symbol}),
              api(paper,"/positions/"+encodeURIComponent(s.symbol),{},"GET",undefined,true)]);
            const ticket=buyTicket(s,{session,cash:Number(acct.cash),buyingPower:Number(acct.buying_power),
              ask:quote.ap,trade:trade.p,previousTrade:last,marketOpen:Date.now()<close-120000});
            if (!ticket || orders.length || holding) {state.missed.push(s.symbol);save();continue;}
            state.attempted.push(s.symbol);save();
            await submit(ticket);
            await manage(s,session,false);
          }
        }
      }
    } catch (err) {console.error(new Date().toISOString(),err.message);}
    await sleep(1500);
  }
}
if (require.main===module) {
  // An exclusive local listener releases automatically if the worker crashes.
  const lock=require("node:net").createServer(socket=>socket.destroy());
  lock.on("error",err=>{console.error(err.message);process.exitCode=1;});
  lock.listen(47625,"127.0.0.1",async ()=>{
    try {await run();}
    catch (err) {console.error(err.message);process.exitCode=1;}
    finally {lock.close();}
  });
}
