# btc-ledger-trend-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/ive830/btc-ledger-trend-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/ive830/btc-ledger-trend-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A paper-trading bot for make.fun's BTC Ledger: it starts with 1 BTC and trades ETH, SOL and RAY against BTC on 15-minute candles, answering each candle line on stdin with one decision line on stdout. It is a Donchian breakout trend follower — buy 40% of total holdings when a close breaks its 28-candle channel — with a failed-breakout stop (out after 20 steps if still 2% under the fill) and a wide 6% trailing stop, built to keep the most BTC while giving back the least. See STRATEGY.md for the full account, its practice-window numbers and its risks.

## Run it

```sh
node main.ts < candles.ndjson > decisions.ndjson
```

`main.ts` runs on Node 22.18 or later with nothing to install: it reads one BTC-quoted candle JSON per line (`{"asset":"ETH","t":…,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`) and writes exactly one decision per line (`{"action":"hold"}`, `{"action":"buy","pct":40}` or `{"action":"sell","pct":100}`), then exits at end of input.

---
<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
