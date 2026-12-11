# Bahi

**What did your Solana wallet really make, in your own currency?**

Paste a Solana wallet address, or connect a wallet. Bahi prices every swap at the hour it happened, converts it at that hour's exchange rate, and shows what you made on sales and what is still on paper. For India it adds a tax worksheet and a row-by-row export in the layout of Schedule VDA.

*Bahi* (बही) is the cloth-bound ledger Indian shopkeepers keep their accounts in.

- Live app: https://getbahi.vercel.app
- One click to try it: [open the sample wallet](https://getbahi.vercel.app/?wallet=HKWsQL1VTaTyZjWFZrty2EPJiWzXekYRrjt8nbuqcnMV)
- Demo video: https://youtu.be/bm-2fvy8VEQ

Built for the Long Tail hackathon (Coingecko API x Superteam), Consumer Apps track. All of it was written between 1 and 15 December 2026.

![Report for a wallet](docs/screens/report.png)

| India tax worksheet | On a phone | Checking a signed report |
| --- | --- | --- |
| ![Worksheet](docs/screens/worksheet.png) | ![Phone](docs/screens/phone.png) | ![Verify](docs/screens/verify.png) |

## Who it is for

Someone in India who trades on Solana and has to answer two questions once a year: did I actually make money, and what do I owe. A wallet shows today's dollar value. It does not show what a coin cost in rupees on the day it was bought, and Indian tax works on exactly that, one transfer at a time. Doing it by hand means looking up a price and an exchange rate for every swap.

Bahi gives the answer in one screen with no account and no setup. The rupee is the default, and 16 other currencies are in the menu.

## What you get

- **One number**: profit or loss on closed trades for the period, plus the paper gain on what is still held and the wallet's value now.
- **The rows behind it**: one row per lot sold, with the date bought, date sold, cost, amount received and gain or loss.
- **Month by month**: a small chart of gain or loss by the month of sale.
- **India tax worksheet**: consideration, cost of acquisition, gains, losses (shown as nil), tax at 30%, 4% cess, and 1% TDS on consideration for reference. If you lost money overall but still owe tax, it says so and says why.
- **Export**: a CSV in the column order of Schedule VDA, and a print view that saves as PDF.
- **Money in and out**: plain transfers are listed apart from sales. Tick one to count it as a sale, payment or gift, and the report updates.
- **Signed report**: the wallet holder can sign the report with their wallet (free, no transaction). Anyone can check the signature at `/verify`, so an accountant knows who produced the file and that it was not edited.

## How Coingecko API is used

Coingecko data is the whole ledger: the trades, the prices at the time, the exchange rates and today's prices all come from it. The key stays on the server (`app/api/*`), and the browser only calls this app's own routes.

| What Bahi needs | Coingecko endpoint | Where |
| --- | --- | --- |
| Every DEX trade of the wallet, with the USD price of both tokens at the trade | `GET /onchain/networks/solana/wallets/{address}/trades` | `app/api/ledger` |
| Plain transfers in and out (deposits, withdrawals, payments) | `GET /onchain/networks/solana/wallets/{address}/transfers` | `app/api/ledger` |
| The exchange rate for each hour, for any of 17 currencies | `GET /coins/bitcoin/market_chart/range` in the currency and in USD; the ratio of the two is the rate | `app/api/fx` |
| Price of a listed coin at the hour of a transfer | `GET /coins/{id}/market_chart/range` | `app/api/series` |
| Price of an unlisted, long-tail token at the hour of a transfer | `GET /onchain/networks/solana/tokens/{address}/ohlcv/hour` | `app/api/series` |
| Names, logos, live prices, and which tokens are listed coins | `GET /onchain/networks/solana/tokens/multi/{addresses}` | `app/api/tokens`, `app/api/series` |

How the data is used:

- **Trades** are read in 30-day windows going back 270 days. Each trade carries Coingecko's USD price for both sides at that block, so a swap is valued at the moment it happened. A routed swap (SOL to USDC to a token in one transaction) is netted into one swap.
- **Exchange rates** are hourly. Every cost and every amount received is converted at the rate of its own hour, which is what makes the rupee figure real: a coin bought when the dollar was at 88 and sold when it was at 95 has a rupee gain even if its dollar price never moved.
- **Transfers** carry no price, so Bahi prices them from hourly history: coin history for listed coins, onchain OHLCV for everything else. This is where the long tail matters, since most tokens in a Solana wallet are not listed coins.
- **Caching**: windows that are in the past never change, so they are cached on the CDN for days and in memory on the server. A second visit to the same wallet costs almost no API calls.

Coingecko is credited on the report itself, next to the figures, and in the footer of every page.

## How Solana is used

- **Onchain data.** The ledger is the wallet's Solana trades and transfers (through Coingecko's Solana network data).
- **Live balances from the chain.** `app/api/balances` calls a Solana RPC directly (`getBalance` and `getTokenAccountsByOwner` for both the Token and Token-2022 programs). Bahi reconciles its ledger with these balances. If the chain holds more than the history explains, the rest was bought before the history starts and becomes an opening balance. If it holds less, the report follows the chain.
- **Wallet connection.** Any wallet that supports the Wallet Standard (Phantom, Solflare, Backpack and others) can connect. Connecting only shares the public address.
- **Signing.** The holder signs a plain-text statement with `solana:signMessage`. The statement names the wallet, the period, the totals and the SHA-256 of the exported CSV. `/verify` checks the ed25519 signature against the wallet address in the browser, and checks a CSV against the signed hash. No transaction is sent and nothing is paid.

## How the figures are worked out

- **Cost** uses first in, first out. Indian law does not prescribe a method.
- **A swap** is a transfer of the token given up. Its value is the market value at that moment, taken from the SOL or stablecoin side when there is one.
- **A plain transfer in** becomes a lot whose cost is its market value when received. **A plain transfer out** is treated as moving your own coins and is not a sale unless you tick it.
- **Opening balances.** Coingecko's wallet history starts in 2026. Anything already held when the history begins is costed at the market price on that day and every row that rests on it is marked `est.`
- **Fees.** Network fees are not deducted, and native SOL movements under 0.01 SOL are treated as fees.

### India worksheet

- Gains on transfers of virtual digital assets: flat 30%, plus 4% health and education cess. Surcharge depends on total income and is left out.
- Only the cost of acquisition is deducted.
- A loss on one transfer is not set off against a gain on another, or against other income, and is not carried forward. The worksheet therefore taxes the sum of the rows that made a gain.
- 1% TDS on consideration is shown for reference only. Bahi cannot know whether it was deducted.
- The tax year runs 1 April to 31 March on India time. Income up to 31 March 2026 falls under the Income-tax Act, 1961 (AY 2026-27); from 1 April 2026 the Income-tax Act, 2025 applies (Tax Year 2026-27).
- The export follows the layout of Schedule VDA in the AY 2026-27 return. The forms for Tax Year 2026-27 were not notified when this was written.

**Bahi gives estimates. It is not tax advice.** Check the result with a chartered accountant before filing.

## Run it yourself

You need Node 20 or newer and a Coingecko API key. The wallet endpoints need the Analyst plan or above.

```bash
git clone https://github.com/satanrayshe/bahi.git
cd bahi
npm install
cp .env.example .env.local   # then put your key in COINGECKO_API_KEY
npm run dev                  # http://localhost:3000
```

Open http://localhost:3000 and choose "See a sample wallet", or paste any Solana address.

```bash
npm test          # ledger, tax, CSV and signature tests
npm run typecheck
npm run build
```

To deploy, import the repo into Vercel and set `COINGECKO_API_KEY` as an environment variable. Nothing else is needed.

### Environment

| Variable | Needed | What it is |
| --- | --- | --- |
| `COINGECKO_API_KEY` | yes | Server-side only. Never sent to the browser. |
| `SOLANA_RPC_URLS` | no | Comma-separated RPC URLs for live balances. Public endpoints are used when empty. |

## Layout

```
app/page.tsx            home, loading, empty state
app/verify/page.tsx     check a signed report
app/api/ledger          one 30-day window of trades and transfers (Coingecko)
app/api/fx              hourly exchange rates (Coingecko)
app/api/series          hourly token prices (Coingecko)
app/api/tokens          names, logos, live prices (Coingecko)
app/api/balances        live balances (Solana RPC)
components/Report.tsx   the report
lib/engine.ts           events, opening balances, first-in-first-out ledger
lib/tax.ts              periods, totals, India worksheet
lib/export.ts           CSV, signed statement, verification
lib/wallet.ts           Wallet Standard connection and message signing
test/                   unit tests
```

## Limits

- History goes back 270 days, and no further than Coingecko's wallet data for the address.
- A very busy wallet (more than 1,200 trades or transfers in 30 days) is cut short, and the report says so.
- Staking, lending, liquidity positions and NFTs are not understood as such. When a transaction sends one token and receives another, Bahi treats it as an exchange at market value and marks the row `est.`
- Solana only.

## Data

Prices, wallet trades and exchange rates by [Coingecko API](https://www.coingecko.com/en/api). Balances from Solana.

## Licence

MIT
