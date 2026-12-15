"use strict";
const el=id=>document.getElementById(id);
const money=n=>n==null || !Number.isFinite(Number(n))?"—":Number(n).toLocaleString("en-US",{style:"currency",currency:"USD"});
const time=t=>new Date(t).toLocaleString("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
function node(tag,text){const x=document.createElement(tag);x.textContent=text;return x;}
function table(id,head,rows,empty){
  const box=el(id);box.replaceChildren();
  if(!rows.length){box.append(node("p",empty));return;}
  const t=document.createElement("table");box.append(t);
  const top=t.createTHead().insertRow();head.forEach(s=>top.append(node("th",s)));
  const body=t.createTBody();rows.forEach(row=>{const tr=body.insertRow();row.forEach(s=>tr.append(node("td",s)));});
}
let series=[];
function chart(){
  const cvs=el("chart"),w=cvs.clientWidth,h=170,dpr=window.devicePixelRatio||1;
  cvs.width=w*dpr;cvs.height=h*dpr;const c=cvs.getContext("2d");c.scale(dpr,dpr);
  if(!series.length){el("range").textContent="No equity history available.";return;}
  const values=series.map(p=>p.v),low=Math.min(...values),high=Math.max(...values),pad=Math.max((high-low)*.1,.01);
  c.font="12px monospace";c.strokeStyle="#34423a";c.fillStyle="#b3c0b7";
  for(let i=0;i<3;i++){const y=12+i*72;c.fillText(money(high+pad-(high-low+2*pad)*i/2),2,y+4);c.beginPath();c.moveTo(83,y);c.lineTo(w,y);c.stroke();}
  c.strokeStyle=c.fillStyle="#bfea85";c.lineWidth=2.5;c.beginPath();
  const first=series[0].t,last=series.at(-1).t;
  series.forEach(({t,v},i)=>{const x=84+(w-90)*(t-first)/Math.max(1,last-first),y=12+144*(high+pad-v)/(high-low+2*pad);
    if(series.length===1)c.fillRect(x-2,y-2,4,4);else if(i)c.lineTo(x,y);else c.moveTo(x,y);});
  c.stroke();el("range").textContent=time(first*1000)+" — "+time(last*1000);
}
async function refresh(){
  try{
    const response=await fetch("/api/status");
    if(response.status===401){
      el("mode").textContent="Locked";el("notice").hidden=false;
      const link=node("a","Sign in to view your account");link.href="/api/status?login=1";link.style.color="inherit";
      el("notice").replaceChildren(link);return;
    }
    if(!response.ok)throw Error();
    const d=await response.json(), a=d.a;
    el("mode").textContent=d.issue?(a?"Saved snapshot":"Disconnected"):"Live · 10 sec";
    el("notice").hidden=!d.issue;el("notice").textContent=d.issue;
    const pnl=a?.equity!=null && a.last_equity!=null?Number(a.equity)-Number(a.last_equity):null;
    const cards=[["Daily account P/L",pnl],["Account equity",a?.equity],["Open position P/L",d.p?.reduce((s,p)=>s+Number(p.unrealized_pl),0)],["Buying power",a?.buying_power]];
    el("metrics").replaceChildren(...cards.map(([name,value])=>{const card=node("article",""),b=node("b",money(value));if(name.includes("P/L")&&value!=null)b.className=value<0?"loss":"gain";card.append(node("span",name),b);return card;}));
    el("runner").textContent=d.running==null?"Local status unavailable":d.running?"Active":"Idle";el("market").textContent=d.c?(d.c.is_open?"Open":"Closed"):"—";
    table("positions",["Symbol","Shares","Value","Open P/L"],(d.p||[]).map(p=>[p.symbol,p.qty,money(p.market_value),money(p.unrealized_pl)]),a?"No open positions.":"Awaiting account data.");
    table("orders",["Submitted","Symbol","Source","Side","Shares","Status"],(d.o||[]).map(o=>[time(o.submitted_at),o.symbol,/^orb-/.test(o.client_order_id)?"ORB bot":"Other",o.side,o.qty,o.status]),a?"No recent orders.":"Awaiting account data.");
    series=(d.h?.timestamp||[]).map((t,i)=>({t,v:d.h.equity?.[i]})).filter(p=>Number.isFinite(p.v)&&Number.isFinite(p.t));chart();
    el("stamp").textContent=d.at?"Account data as of "+time(d.at):"Awaiting first account update.";
  }catch{el("mode").textContent="Disconnected";el("notice").hidden=false;el("notice").textContent="Dashboard connection lost. Retrying in 10 seconds.";}
  finally{setTimeout(refresh,10000);}
}
window.addEventListener("resize",chart);refresh();
