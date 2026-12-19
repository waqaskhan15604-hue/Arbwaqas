const SOURCES = {
  Binance: async () => {
    const r = await fetch("https://api.binance.com/api/v3/ticker/bookTicker");
    if (!r.ok) throw new Error(`Binance HTTP ${r.status}`);
    const a = await r.json();
    return a.map(x => ({ exchange:"Binance", symbol:x.symbol, bid:+x.bidPrice, bidQty:+x.bidQty, ask:+x.askPrice, askQty:+x.askQty }));
  },
  MEXC: async () => {
    const r = await fetch("https://api.mexc.com/api/v3/ticker/bookTicker");
    if (!r.ok) throw new Error(`MEXC HTTP ${r.status}`);
    const a = await r.json();
    return a.map(x => ({ exchange:"MEXC", symbol:x.symbol, bid:+x.bidPrice, bidQty:+x.bidQty, ask:+x.askPrice, askQty:+x.askQty }));
  },
  Bitget: async () => {
    const r = await fetch("https://api.bitget.com/api/v3/market/tickers?category=SPOT");
    if (!r.ok) throw new Error(`Bitget HTTP ${r.status}`);
    const j = await r.json();
    if (j.code && j.code !== "00000") throw new Error(`Bitget ${j.msg || j.code}`);
    return (j.data || []).map(x => ({ exchange:"Bitget", symbol:x.symbol, bid:+x.bid1Price, bidQty:+x.bid1Size, ask:+x.ask1Price, askQty:+x.ask1Size }));
  },
  WEEX: async () => {
    const r = await fetch("https://api-spot.weex.com/api/v3/market/ticker/bookTicker");
    if (!r.ok) throw new Error(`WEEX HTTP ${r.status}`);
    const j = await r.json();
    const a = Array.isArray(j) ? j : (j.data || [j]);
    return a.map(x => ({ exchange:"WEEX", symbol:x.symbol, bid:+(x.bidPrice ?? x.bidprice), bidQty:+(x.bidQty ?? x.bidQuantity ?? x.bidquantity), ask:+(x.askPrice ?? x.askprice), askQty:+(x.askQty ?? x.askQuantity ?? x.askquantity) }));
  }
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method === "OPTIONS") return res.status(204).end();
  const requested = String(req.query.exchanges || "Binance,MEXC,Bitget,WEEX").split(",").filter(x => SOURCES[x]);
  const results = await Promise.all(requested.map(async name => {
    const started = Date.now();
    try {
      const rows = await SOURCES[name]();
      const valid = rows.filter(x => x.symbol && x.bid > 0 && x.ask > 0 && x.bidQty >= 0 && x.askQty >= 0);
      return { exchange:name, ok:true, latency:Date.now()-started, count:valid.length, data:valid, error:null };
    } catch (e) {
      return { exchange:name, ok:false, latency:Date.now()-started, count:0, data:[], error:String(e.message || e) };
    }
  }));
  return res.status(200).json({ updatedAt:Date.now(), exchanges:results });
}
