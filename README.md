# btc-ledger-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/StephenK3KKK/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/StephenK3KKK/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC"
bounty. It trades ETH, SOL and RAY quoted in BTC with 1 BTC of paper money,
aiming to finish with the most BTC after drawdown adjustment. The strategy is
chop-filtered trend following (32-bar trend + noise filter + trailing stop)
plus a small probe trade that guarantees at least one filled trade. Fully
causal and deterministic — decisions use only the candle lines seen so far.
See [STRATEGY.md](STRATEGY.md) for the full write-up and validation numbers.

## Run it

```sh
node main.ts
```

The bot reads candle lines on stdin (one JSON object per line) and writes
exactly one decision per line to stdout (`{"action":"hold"}`,
`{"action":"buy","pct":N}` or `{"action":"sell","pct":N}`), in lockstep.
Node 22 or later, no dependencies, no network.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
