# Token Radar — 178 pre-token protocols ranked by implied value

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/bjc2006429-oss/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/bjc2006429-oss/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed snapshot of every protocol DefiLlama tracks, works out which ones still record no token and are not a wrapped or staked product of one that trades, and ranks them by what their launch would be worth — then shows the board, a detail view for each protocol, and the steps to farm it.

## What it finds

- **758 protocols** in the snapshot (DefiLlama, 2026-11-14), **342** of which record no token.
- **40 on the watchlist**: TVL at or above the $50M floor, no token recorded, not a wrapped, staked or bridged product. The board covers all 40.
- **138 early rows** below the floor: pre-token protocols that pass the same exclusion rule as far as the snapshot's fields can show it. The starter's looser rule would have admitted 48 more — bridges, liquid-staking and wrapped products the radar exists to filter out.
- **20 protocols above the floor pass the observable rule but are not on the watchlist** (Sentora Curator at $2.76B among them): DefiLlama records a parent protocol for them, a field the snapshot does not carry. The board does not re-derive the watchlist — above the floor, the house's list is authoritative.

## The value model (radar-2)

Implied value follows only from the snapshot's own figures, through a **category-comparable multiple**:

```
multiple  = median(mcap_usd / tvl_usd) over live-token protocols in the same category (n >= 3),
            else the overall live median 0.1691x; winsorized to [0.02, 2.5]
implied   = round(tvl_usd x multiple x growthMult x maturityMult)
growthMult   = 1 + clamp(change_7d, -50, 100) / 100 x 0.5
maturityMult = 0.6 + min(age_days, 1095) / 1095 x 0.4   (unknown age: 365 days)
```

The multiple is the market's own pricing of the category: a DEX token trades at a different share of TVL than a lending token, and the snapshot's 144 live-token protocols price that difference. A flat multiple would overvalue yield aggregators fivefold and undervalue DEXs; the comparables table on the dashboard shows every category's live count, median and multiple used, so the ranking can be checked. No protocol name is special-cased: one function scores every row.

Top of the board: Steakhouse Financial ($368M implied), Gauntlet ($219M), USDD ($145M), Bittensor dTAO ($77M), OnRe ($66M). Implied value is the entry's own claim, never make.fun's — and a protocol records no token, which is not proof it has none.

## The dashboard

A static page, no network, no framework. The board is sortable and filterable (search, category, pre-token / live-token tabs); every row opens a detail view with the implied-value breakdown — the page recomputes the row from the snapshot inputs and says whether it matches the board — and a six-step farm plan with what each step costs and how long it takes. The live-token protocols are set aside in their own view with their market caps shown, never mixed into the ranking.

- Board: `dashboard/index.html` + `app.css` + `app.js`, reading `data.js` written beside it.
- Views by URL hash: `#p=<slug>` opens a protocol's detail view, `#category=<name>` filters, `#q=<text>` searches.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

`main.ts` (Node 22, standard library only) reads the snapshot, writes `board.json` (178 rows) and `data.js`, copies `dashboard/` and `screenshots/`, and writes `dossier.json` with the vendored `vendor/makefun-board.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=wjabc6q2&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
