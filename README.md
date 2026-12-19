# ArbScope Pro — Spot Arbitrage Scanner

## Included
- Binance, MEXC, Bitget and WEEX public spot quote feeds
- Cross-exchange scanner: buys at best ask and sells at best bid
- Triangular route scanner within each exchange
- Level-1 bid/ask prices and quantities
- Editable minimum net spread, estimated per-side fee, quote trade size
- Scanner-only: no keys, account access or order placement

## Deploy to Vercel
1. Extract this ZIP.
2. Upload the contents (package.json, vercel.json, api folder, public folder) to the root of a new GitHub repository.
3. Import that repository in Vercel and deploy. Framework preset: Other.
4. Open the deployed URL. The frontend calls `/api/markets`.

## Important limitations
- Cross-exchange arbitrage assumes assets can be moved or already funded on both exchanges. Transfer time, network fees, deposit/withdrawal status, balance constraints and regional restrictions are not modeled.
- The scanner uses top-of-book prices and quantities. It does not yet simulate multiple depth levels or guarantee fills.
- Fees are an editable estimate, not fetched from your account. Enter your actual maker/taker fee.
- Triangular routes use the best bid/ask at each leg; estimated size is not depth-constrained across all three legs.
- Exchange public APIs, symbol formats, availability and rate limits can change. If one exchange feed errors, the other feeds continue.
- For serious execution, compare synchronized WebSocket order books and simulate depth/VWAP for the full order size. This project never places trades.
