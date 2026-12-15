/* Section 4 five-minute ORB. Feed adapters supply split-adjusted, chronological
 * bars and match sessions against the exchange calendar before calling rank. */
"use strict";

const LAST_SESSION = "2026-12-18";
const FIRST_SESSION = "2026-12-15";
const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;
const positive = x => Number.isFinite(x) && x > 0;

function candidates(session, stocks) {
  if (session < FIRST_SESSION || session > LAST_SESSION) return [];
  const eligible = [];
  for (const {symbol, daily, openings, today} of stocks) {
    if (!today || !daily || !openings || daily.length !== 15 || openings.length !== 14) continue;
    if (![today.o, today.h, today.c, today.v].every(positive) || today.o <= 5) continue;
    if (daily.some(b => ![b.c, b.h, b.l, b.v].every(positive) || b.h < b.l)) continue;
    if (!openings.every(positive)) continue;
    const prior = daily.slice(1);
    if (mean(prior.map(b => b.v)) < 1e6) continue;
    const atr = mean(prior.map((b, i) => Math.max(b.h - b.l,
      Math.abs(b.h - daily[i].c), Math.abs(b.l - daily[i].c))));
    const relativeVolume = today.v / mean(openings);
    if (atr > 0.5 && relativeVolume >= 1) {
      eligible.push({symbol, atr, relativeVolume, trigger: today.h, bullish: today.c > today.o});
    }
  }
  return eligible.sort((a, b) => b.relativeVolume - a.relativeVolume ||
    a.symbol.localeCompare(b.symbol)).slice(0, 20).filter(x => x.bullish);
}

// Use an immediate-or-cancel limit at the current ask to cap the cost per share.
function buyTicket(candidate, {session, cash, buyingPower, ask, previousTrade, trade, marketOpen}) {
  if (!marketOpen || session < FIRST_SESSION || session > LAST_SESSION ||
      ![cash, buyingPower, ask, trade, previousTrade, candidate.trigger].every(positive)) return null;
  if (previousTrade >= candidate.trigger || trade < candidate.trigger) return null;
  const cents = Math.ceil(ask * 100 - 1e-8);
  const qty = Math.floor(Math.floor(Math.min(cash, buyingPower) * 100 + 1e-8) / cents);
  if (!qty) return null;
  return {symbol: candidate.symbol, qty: String(qty), side: "buy", type: "limit",
    limit_price: (cents / 100).toFixed(2), time_in_force: "ioc",
    client_order_id: "orb-" + session + "-" + candidate.symbol};
}

function stopPrice(fillPrice, atr) {
  return (Math.round((fillPrice - 0.1 * atr) * 100) / 100).toFixed(2);
}

module.exports = {candidates, buyTicket, stopPrice, FIRST_SESSION, LAST_SESSION};
