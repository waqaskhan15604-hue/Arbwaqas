
const EXCHANGES = ["Binance", "Bitget", "MEXC", "WEEX"];
const TIMEOUT = 5500;
const MAX_CANDIDATES = 24;
const STABLE_QUOTES = ["USDT"];

async function getJSON(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function cleanSymbol(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[_-]/g, "")
    .replace(/SPBL$/, "");
}

function normalizeRows(exchange, data) {
  return (Array.isArray(data) ? data : []).map(x => ({
    exchange,
    symbol: cleanSymbol(x.symbol),
    bid: Number(x.bid ?? x.bidPrice ?? x.bidprice ?? x.bid1Price),
    bidQty: Number(x.bidQty ?? x.bidQuantity ?? x.bidquantity ?? x.bid1Size),
    ask: Number(x.ask ?? x.askPrice ?? x.askprice ?? x.ask1Price),
    askQty: Number(x.askQty ?? x.askQuantity ?? x.askquantity ?? x.ask1Size)
  })).filter(x =>
    x.symbol &&
    x.bid > 0 &&
    x.ask >= x.bid &&
    x.askQty > 0 &&
    x.bidQty > 0
  );
}

async function tickerBinance() {
  const data = await getJSON("https://data-api.binance.vision/api/v3/ticker/bookTicker");
  return normalizeRows("Binance", data);
}

async function tickerMEXC() {
  const data = await getJSON("https://api.mexc.com/api/v3/ticker/bookTicker");
  return normalizeRows("MEXC", data);
}

async function tickerBitget() {
  const json = await getJSON("https://api.bitget.com/api/v3/market/tickers?category=SPOT");
  if (json.code && json.code !== "00000") throw new Error(json.msg || json.code);
  return normalizeRows("Bitget", json.data);
}

async function tickerWEEX() {
  const json = await getJSON("https://api-spot.weex.com/api/v3/market/ticker/bookTicker");
  const data = Array.isArray(json) ? json : (json.data || [json]);
  return normalizeRows("WEEX", data);
}

const TICKERS = {
  Binance: tickerBinance,
  Bitget: tickerBitget,
  MEXC: tickerMEXC,
  WEEX: tickerWEEX
};

function isUSDT(symbol) {
  return symbol.endsWith("USDT") && symbol.length > 4;
}

function parseLevels(levels) {
  if (!Array.isArray(levels)) return [];
  return levels.map(level => ({
    price: Number(Array.isArray(level) ? level[0] : level.price),
    qty: Number(Array.isArray(level) ? level[1] : level.quantity ?? level.qty)
  })).filter(x => x.price > 0 && x.qty > 0);
}

async function getDepth(exchange, symbol) {
  let json;

  if (exchange === "Binance") {
    json = await getJSON(
      `https://api.binance.com/api/v3/depth?symbol=${symbol}&limit=100`
    );
    return {
      asks: parseLevels(json.asks),
      bids: parseLevels(json.bids)
    };
  }

  if (exchange === "MEXC") {
    json = await getJSON(
      `https://api.mexc.com/api/v3/depth?symbol=${symbol}&limit=100`
    );
    return {
      asks: parseLevels(json.asks),
      bids: parseLevels(json.bids)
    };
  }

  if (exchange === "Bitget") {
    json = await getJSON(
      `https://api.bitget.com/api/v3/market/orderbook?category=SPOT&symbol=${symbol}&limit=100`
    );
    if (json.code && json.code !== "00000") {
      throw new Error(json.msg || json.code);
    }
    const book = json.data || {};
    return {
      asks: parseLevels(book.asks || book.a),
      bids: parseLevels(book.bids || book.b)
    };
  }

  if (exchange === "WEEX") {
    const weexSymbol = `${symbol}_SPBL`;

    try {
      json = await getJSON(
        `https://api-spot.weex.com/api/v3/market/depth?symbol=${weexSymbol}&limit=200`
      );
      const book = json.data || json;
      const asks = parseLevels(book.asks || book.a);
      const bids = parseLevels(book.bids || book.b);
      if (asks.length && bids.length) return { asks, bids };
    } catch (_) {}

    json = await getJSON(
      `https://api-spot.weex.com/api/v2/market/depth?symbol=${weexSymbol}&type=step0&limit=200`
    );
    const book = json.data || json;
    return {
      asks: parseLevels(book.asks || book.a),
      bids: parseLevels(book.bids || book.b)
    };
  }

  throw new Error("Unsupported exchange");
}

// Spend an exact quote-currency amount across ask levels.
function simulateBuy(asks, quoteAmount) {
  let remaining = quoteAmount;
  let baseReceived = 0;
  let quoteSpent = 0;

  for (const level of asks) {
    if (remaining <= 0) break;
    const availableQuote = level.price * level.qty;
    const spend = Math.min(remaining, availableQuote);
    const qty = spend / level.price;
    baseReceived += qty;
    quoteSpent += spend;
    remaining -= spend;
  }

  return {
    complete: remaining <= Math.max(1e-8, quoteAmount * 1e-8),
    base: baseReceived,
    quote: quoteSpent,
    average: baseReceived ? quoteSpent / baseReceived : 0,
    remaining
  };
}

// Sell exactly the base quantity received from the buy.
function simulateSell(bids, baseAmount) {
  let remaining = baseAmount;
  let quoteReceived = 0;
  let baseSold = 0;

  for (const level of bids) {
    if (remaining <= 0) break;
    const qty = Math.min(remaining, level.qty);
    quoteReceived += qty * level.price;
    baseSold += qty;
    remaining -= qty;
  }

  return {
    complete: remaining <= Math.max(1e-12, baseAmount * 1e-8),
    base: baseSold,
    quote: quoteReceived,
    average: baseSold ? quoteReceived / baseSold : 0,
    remaining
  };
}

async function mapLimit(items, limit, worker) {
  const output = new Array(items.length);
  let next = 0;

  async function run() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try {
        output[index] = await worker(items[index]);
      } catch (error) {
        output[index] = { error: String(error.message || error) };
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, run)
  );
  return output;
}

function numberParam(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const amount = numberParam(req.query.amount, 100, 1, 100000);
  const feePercent = numberParam(req.query.fee, 0.10, 0, 2);
  const minSpreadBps = numberParam(req.query.minSpread, 0, 0, 5000);
  const feeRate = feePercent / 100;

  const started = Date.now();

  const tickerResults = await Promise.all(EXCHANGES.map(async exchange => {
    const t = Date.now();
    try {
      const data = await TICKERS[exchange]();
      return {
        exchange, ok: true, latency: Date.now() - t,
        count: data.length, data, error: null
      };
    } catch (error) {
      return {
        exchange, ok: false, latency: Date.now() - t,
        count: 0, data: [], error: String(error.message || error)
      };
    }
  }));

  const allRows = tickerResults.flatMap(x => x.data);
  const grouped = new Map();

  for (const row of allRows) {
    if (!isUSDT(row.symbol)) continue;
    if (!grouped.has(row.symbol)) grouped.set(row.symbol, []);
    grouped.get(row.symbol).push(row);
  }

  const candidates = [];

  for (const [symbol, rows] of grouped) {
    if (rows.length < 2) continue;

    for (const buy of rows) {
      for (const sell of rows) {
        if (buy.exchange === sell.exchange) continue;
        const gross = (sell.bid / buy.ask - 1) * 100;
        if (!Number.isFinite(gross) || gross <= 0 || gross > 15) continue;

        candidates.push({ symbol, buy, sell, gross });
      }
    }
  }

  candidates.sort((a, b) => b.gross - a.gross);
  const selected = candidates.slice(0, MAX_CANDIDATES);

  const checked = await mapLimit(selected, 3, async candidate => {
    const [buyBook, sellBook] = await Promise.all([
      getDepth(candidate.buy.exchange, candidate.symbol),
      getDepth(candidate.sell.exchange, candidate.symbol)
    ]);

    const buy = simulateBuy(buyBook.asks, amount);
    if (!buy.complete || buy.base <= 0) return null;

    const sell = simulateSell(sellBook.bids, buy.base);
    if (!sell.complete) return null;

    const netSpent = amount * (1 + feeRate);
    const netReceived = sell.quote * (1 - feeRate);
    const profit = netReceived - netSpent;
    const netPercent = (profit / netSpent) * 100;
    const grossPercent = (sell.quote / amount - 1) * 100;

    if (!Number.isFinite(netPercent) || netPercent < minSpreadBps / 100) {
      return null;
    }

    return {
      symbol: candidate.symbol,
      buyExchange: candidate.buy.exchange,
      sellExchange: candidate.sell.exchange,
      tradeSize: amount,
      baseQuantity: buy.base,
      buyAverage: buy.average,
      sellAverage: sell.average,
      buyQuoteDepth: amount,
      sellQuoteDepth: sell.quote,
      grossPercent,
      netPercent,
      estimatedProfit: profit,
      feePercent,
      buyLevelsUsed: buyBook.asks.length,
      sellLevelsUsed: sellBook.bids.length,
      depthVerified: true
    };
  });

  const opportunities = checked
    .filter(Boolean)
    .sort((a, b) => b.netPercent - a.netPercent);

  const commonPairs = [...grouped.entries()]
    .filter(([, rows]) => rows.length >= 2)
    .length;

  return res.status(200).json({
    updatedAt: Date.now(),
    scanMs: Date.now() - started,
    amount,
    feePercent,
    minSpreadBps,
    exchanges: tickerResults,
    opportunities,
    stats: {
      commonPairs,
      candidateCount: candidates.length,
      depthChecked: selected.length,
      verifiedCount: opportunities.length
    },
    note: "Order-book depth is a live snapshot, not a guarantee of execution. Prices and available quantities can change before an order is placed."
  });
}
