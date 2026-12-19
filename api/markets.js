const SOURCES = {
  Binance: async () => {
    const r = await fetchWithTimeout(
      "https://data-api.binance.vision/api/v3/ticker/bookTicker"
    );

    if (!r.ok) throw new Error(`Binance HTTP ${r.status}`);

    const a = await r.json();

    return a.map(x => ({
      exchange: "Binance",
      symbol: x.symbol,
      bid: Number(x.bidPrice),
      bidQty: Number(x.bidQty),
      ask: Number(x.askPrice),
      askQty: Number(x.askQty)
    }));
  },

  MEXC: async () => {
    const r = await fetchWithTimeout(
      "https://api.mexc.com/api/v3/ticker/bookTicker"
    );

    if (!r.ok) throw new Error(`MEXC HTTP ${r.status}`);

    const a = await r.json();

    if (!Array.isArray(a)) {
      throw new Error("Unexpected MEXC response");
    }

    return a.map(x => ({
      exchange: "MEXC",
      symbol: x.symbol,
      bid: Number(x.bidPrice),
      bidQty: Number(x.bidQty),
      ask: Number(x.askPrice),
      askQty: Number(x.askQty)
    }));
  },

  Bitget: async () => {
    const r = await fetchWithTimeout(
      "https://api.bitget.com/api/v3/market/tickers?category=SPOT"
    );

    if (!r.ok) throw new Error(`Bitget HTTP ${r.status}`);

    const j = await r.json();

    if (j.code && j.code !== "00000") {
      throw new Error(`Bitget ${j.msg || j.code}`);
    }

    return (j.data || []).map(x => ({
      exchange: "Bitget",
      symbol: x.symbol,
      bid: Number(x.bid1Price),
      bidQty: Number(x.bid1Size),
      ask: Number(x.ask1Price),
      askQty: Number(x.ask1Size)
    }));
  },

  WEEX: async () => {
    const r = await fetchWithTimeout(
      "https://api-spot.weex.com/api/v3/market/ticker/bookTicker"
    );

    if (!r.ok) throw new Error(`WEEX HTTP ${r.status}`);

    const j = await r.json();

    const a = Array.isArray(j)
      ? j
      : (j.data || [j]);

    return a.map(x => ({
      exchange: "WEEX",
      symbol: x.symbol,
      bid: Number(x.bidPrice ?? x.bidprice),
      bidQty: Number(
        x.bidQty ?? x.bidQuantity ?? x.bidquantity
      ),
      ask: Number(x.askPrice ?? x.askprice),
      askQty: Number(
        x.askQty ?? x.askQuantity ?? x.askquantity
      )
    }));
  }
};


async function fetchWithTimeout(url, ms = 9000) {
  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    ms
  );

  try {
    return await fetch(url, {
      signal: controller.signal
    });

  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("Request timed out");
    }

    throw error;

  } finally {
    clearTimeout(timer);
  }
}


export default async function handler(req, res) {
  res.setHeader(
    "Cache-Control",
    "no-store, max-age=0"
  );

  res.setHeader(
    "Access-Control-Allow-Origin",
    "*"
  );

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const allowed = [
    "Binance",
    "MEXC",
    "Bitget",
    "WEEX"
  ];

  const requested = String(
    req.query.exchanges || allowed.join(",")
  )
    .split(",")
    .map(x => x.trim())
    .filter(x => allowed.includes(x));

  const results = await Promise.all(
    requested.map(async name => {
      const started = Date.now();

      try {
        const rows = await SOURCES[name]();

        const valid = rows.filter(x =>
          x.symbol &&
          Number.isFinite(x.bid) &&
          Number.isFinite(x.ask) &&
          Number.isFinite(x.bidQty) &&
          Number.isFinite(x.askQty) &&
          x.bid > 0 &&
          x.ask >= x.bid &&
          x.bidQty >= 0 &&
          x.askQty >= 0
        );

        return {
          exchange: name,
          ok: true,
          latency: Date.now() - started,
          count: valid.length,
          data: valid,
          error: null
        };

      } catch (error) {
        return {
          exchange: name,
          ok: false,
          latency: Date.now() - started,
          count: 0,
          data: [],
          error: String(error.message || error)
        };
      }
    })
  );

  return res.status(200).json({
    updatedAt: Date.now(),
    exchanges: results
  });
}
