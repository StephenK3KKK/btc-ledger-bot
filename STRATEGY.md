# BTC Ledger — Strategy

Entry for make.fun's **BTC Ledger: Trade 3 Assets, Keep the Most BTC**
($50, paper trading, 1 BTC starting capital, ETH / SOL / RAY quoted in BTC).

## The problem in one paragraph

The score is `final BTC × (1 − worst drawdown)`. The house momentum baseline
— buy the asset whose 15-minute return is highest, sell the weakest — scores
about **0.58–0.62** on every window I tested: it trades ~440 times in 3 days
and bleeds 0.3% per trade in fees while whipsawing. The practice window
(Dec 1–4) is a strong altcoin uptrend (ETH/BTC +9.5%, SOL/BTC +7.1%,
RAY/BTC +9.9%), so any slow trend strategy looks great on it — but the six
other 3-day windows I tested (Nov 17 – Dec 11, Binance data) are mostly flat
or down, and the same strategies score 0.95–0.99 there. The final window
(Dec 11–14) is one unknown draw from that distribution, so the strategy is
chosen for **robustness across windows**, not for the best practice-window
score.

## The strategy

One file, `main.ts`, no dependencies, no network, no clock, no randomness.
Decisions use only the candle lines seen so far, so the bot is fully causal
and deterministic (two runs give identical decisions).

### 1. Chop-filtered trend following (the main engine)

Per asset, independently:

- **Enter** — buy 40% of total holdings when the 32-bar (8h) return exceeds
  **+2%** *and* the move is large compared with recent noise:
  `|32-bar return| > 2 × median |1-bar move| over the last 32 bars × √32`.
  The second condition is a chop filter: in a flat market the 32-bar return
  is mostly noise, so the bot stays out instead of whipsawing.
- **Exit** — sell 100% when the 32-bar return falls below **−1%**, or when
  the close drops **3%** below the highest close since entry (trailing stop).

Why 32 bars: shorter lookbacks (16–24 bars) trade more and lose more to fees
in flat windows; longer ones (48 bars, EMA 144) are too slow to catch a 3-day
move and sometimes never trade at all. 32 bars is the sweet spot in the sweep.

### 2. Probe trade (eligibility insurance)

The rules require at least one filled trade to be prize-eligible; a bot that
only holds ranks below every trader and takes no prize. A slow trend engine
can legitimately see no signal in a flat final window, so:

- At step 24 (6h in), if nothing has traded yet, buy **20%** of the asset
  with the best 24-bar return.
- Exit on a **1.5% trailing stop** or after **48 steps** (12h), whichever
  comes first.

This is a real probe position with real risk, not a formality: in the
out-of-sample windows it cost at most ~0.8% of equity and in one window it
gained ~1.5%. While the probe is open the trend engine is paused, so the two
never fight over the same capital.

### 3. Ledger mirror

The bot mirrors the ledger exactly: orders fill at the next step's opens, a
0.3% fee is charged per fill, and a buy is rejected when its spend exceeds
the BTC balance net of pending buys. The mirror applies the same rules, so
the bot's internal view of its holdings never diverges from the real ledger
— in particular it never issues a buy the ledger would reject, and never
tries to sell a position it does not hold.

## Validation

Exact local simulator built from the rules (integer pBTC arithmetic,
next-open fills, 0.3% fee, closing sale, score = floor(F × min(e/peak))).
Tested on the practice window plus six 3-day out-of-sample windows from
Binance (Nov 17 – Dec 11, 2026), converted to BTC-quoted candles exactly as
the ledger does. `main.ts` was verified to reproduce the tested strategy
decision-for-decision on all seven windows (0 mismatches).

| window | dates | score | trades |
|---|---|---|---|
| practice (dev) | Dec 1–4 | **1.024940** | 6 |
| w1 | Nov 17–20 | 0.962870 | 8 |
| w2 | Nov 24–27 | 0.986960 | 5 |
| w3 | Nov 27–30 | 0.994379 | 2 |
| w4 | Dec 4–7 | 0.998020 | 16 |
| w5 | Dec 7–10 | 0.974037 | 4 |
| w6 (partial, 97 steps) | Dec 10–11 | 1.000533 | 2 |
| **mean** | | **0.9917** | |
| **worst** | | **0.9629** | |

For comparison on the same windows: house momentum baseline 0.57–0.62
(425–458 trades); hold-only 1.000000 but **prize-ineligible** (0 trades);
best slow-EMA variant 0.9917 mean but 0 trades in the two most recent
windows (also ineligible there). This entry trades at least twice in every
window tested.

## What it deliberately does not do

- No dynamic-programming schedule fitted to the practice window: the final
  window is recorded after entries close, so a memorised schedule cannot
  help there, and the hindsight check re-runs top entries on perturbed
  windows.
- No mean reversion: it lost badly in the down windows (0.86–0.94) by
  catching falling knives.
- No leverage, no shorting, no lookahead, no wall clock, no external data.
  The only inputs are the candle lines the harness sends.

## Recent market context (for the record, not an input to the bot)

Dec 7–10 altcoins fell hard against BTC (ETH −2.6%, SOL −5.9%, RAY −9.1%)
while BTC rose in USD; Dec 10–11 saw a bounce (ETH +2.9%, RAY +2.1%).
The bot does not use any of this — it reacts to the final window itself,
starting from the probe at step 24.
