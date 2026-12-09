# Strategy

## What the bot does

The bot trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC of paper
money. It is a Donchian breakout trend follower with two exits, sized so that fees and false
breakouts stay cheap:

- **Entry.** When an asset's close breaks above the highest of its previous 28 closes (a 7-hour
  channel), the bot buys **40% of total holdings** of that asset. The order fills at the open of
  the asset's next candle. At most one position per asset; at 40% sizing the book can hold two
  positions and still keep a cash buffer, so it ends up holding the two earliest confirmed
  trends rather than chasing the third.
- **Failed-breakout stop.** A position that is still 2% or more below its fill price 20 steps
  (5 hours) after the fill is sold in full. A breakout that does not follow through is cut while
  the loss is a fraction of a percent of equity.
- **Trailing stop.** A position whose close falls 6% below the highest close since its fill is
  sold in full. This is the only trend exit, and it is deliberately wide: it exists to cap a
  genuine reversal, not to trade ordinary noise.
- **No other exits.** A working trend is held until the window ends and the replay closes the
  position itself.

The bot mirrors the ledger exactly — BigInt arithmetic with the same floors as the harness —
tracking its BTC balance, quantities, waiting orders and latest closes, so every sizing decision
is made against the same balances the replay will use. Its decisions are a pure function of the
candle lines it has read: no clock, no randomness, no floating point in any amount, so two runs
over the same candles answer identically, line for line.

## Why it is built this way

Every trade pays 0.3% of the traded amount, and a decision fills one candle late, at the next
open. On 15-minute crypto candles (per-step volatility here is roughly 0.3–0.5%), a strategy
that trades often donates its edge to fees and slippage: the kit's own one-candle momentum
baseline filled 440 trades on the practice window, paid 0.2324 BTC in fees, and finished at
0.6209. This bot trades only on confirmed breakouts and then mostly leaves the position alone:
2 filled trades and 0.0050 BTC of fees on the same window.

The score — final BTC × (1 − worst drawdown) — punishes drawdown as hard as it rewards gains,
and the drawdown is read off equity marked at every step's close. That is why the two exits are
asymmetric: the failed-breakout stop is tight and early (it defends the peak while a position is
unproven), and the trailing stop is wide (it defends the final balance only against a real
reversal, and never manufactures drawdown by whipsawing out of a trend that later resumes).

## Practice-window numbers (2026-12-01 to 2026-12-04, graded with the kit's own grader)

| entry | final BTC | worst drawdown | score (pBTC) | trades | fees (BTC) |
| --- | --- | --- | --- | --- | --- |
| this bot | 1.075025 | 1.97% | 1,053,806,098,084 | 2 | 0.005033 |
| kit baseline: hold | 1.000000 | 0% | 1,000,000,000,000 | 0 | 0 |
| kit baseline: momentum | 0.787967 | 21.20% | 620,892,344,722 | 440 | 0.232408 |

The hold baseline keeps exactly 1 BTC but, with no filled trade of its own, ranks below every
entry that traded. On the practice window the bot bought RAY and ETH on their breakouts and
held both to the end.

Parameters were chosen on a plateau, not a peak: around the chosen point (channel 28, size 40%,
fail stop 20 steps / 2%, trailing stop 6%), moving any one parameter to a neighbour value moves
the practice score by less than ~0.02 BTC and the stressed scores by less than ~0.03.

## Robustness checks (synthetic regimes)

The final window is recorded after entries close, so its regime is unknown. The strategy was
also run on synthetic windows derived from the practice window's candles — a reciprocal
(mirror-downtrend) window, block-shuffled windows that destroy trend persistence, a
block-shuffled window with half its blocks sign-flipped, and a window with an injected −18%
slide in the middle:

| window | score |
| --- | --- |
| practice | 1.0538 |
| mirror downtrend | 0.9521 |
| shuffled (chop), seed A | 1.0250 |
| shuffled (chop), seed B | 1.0410 |
| shuffled + sign flips | 1.0121 |
| injected −18% slide | 1.0113 |

The drawdown defences are what these numbers buy: in hostile regimes the bot gives back a few
percent to failed breakouts and fees instead of riding a position down.

## Risks

- **Regime risk remains.** In a strong, persistent downtrend the bot will still take some
  counter-trend breakouts on bear rallies; the fail stop caps each at roughly 2% of the
  position plus fees, but several in a row add up (the mirror-downtrend score above, 0.9521,
  is exactly that cost).
- **Lag.** Entries fill one candle after the signal and the channel needs 28 closes of history,
  so the first ~7 hours of any trend are never traded, and a sharp V-shaped reversal is ridden
  down to the 6% trailing stop before the exit fills a candle later still.
- **Concentration.** Two positions at 40% each is a deliberate choice, but it means one asset's
  idiosyncratic crash is a ~2.4%-of-equity event before the trailing stop can act.
- **Practice-window fit.** All tuning used the single practice window plus the synthetic
  regimes above; the final window may behave differently from all of them.
