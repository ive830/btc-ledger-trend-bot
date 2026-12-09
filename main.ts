// BTC Ledger bot: Donchian breakout trend following with a failed-breakout stop and a trailing stop.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way, nothing else on either stream:
//   - In: one closed 15-minute candle per line, quoted in BTC:
//       {"asset":"ETH","t":<close, ms since the epoch>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit; volume is always "0". Each step
//     sends one line per asset in the order ETH, SOL, RAY; an asset with no candle at a step gets no line then.
//   - Out: exactly one decision per input line, for that line's asset:
//       {"action":"hold"}  |  {"action":"buy","pct":N}  |  {"action":"sell","pct":N}   (N a whole number 20..100,
//     a percent of total holdings). Anything else counts as a hold. Nothing comes after the last line: stdin ends.
//
// The strategy (STRATEGY.md has the full account):
//   - Entry: an asset's close breaks above the highest of its previous 28 closes (a 7-hour Donchian channel):
//     buy 40% of total holdings. At most one position per asset; two positions fit in the 40% sizing, so the
//     book holds the two earliest confirmed trends and keeps a cash buffer.
//   - Failed-breakout stop: a position still 2% or more under its fill price 20 steps (5 hours) after the fill
//     is sold in full. A breakout that does not follow through is cut while it is cheap.
//   - Trailing stop: a position whose close falls 6% under the highest close since its fill is sold in full.
//   - No other exits: a working trend is held to the end of the window, where the replay closes it itself.
//
// The bot mirrors the ledger exactly (BigInt everywhere, the same floor arithmetic as the harness) so its
// sizing decisions are made against the same balances the replay will use: orders fill at the open of the
// asset's next candle, a buy's spend is reserved while it waits, sells are sized at the latest close, and the
// 0.3% fee is taken inside the fill. Decisions are a pure function of the lines read: no clock, no randomness,
// no floats in any amount, so two runs over the same candles answer identically, line for line.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const QTY_PER_UNIT = 10n ** 12n;
const ENTRY_CHANNEL = 28;      // closes
const SIZE_PCT = 40;           // percent of total holdings per entry
const TRAIL_NUM = 94n;         // trailing stop: sell when close < peak close since fill * 94/100
const FAIL_STEPS = 20;         // failed-breakout stop: this many steps after the fill ...
const FAIL_NUM = 98n;          // ... sell when close < fill price * 98/100
const HOLD_LINE = '{"action":"hold"}\n';

const value = (qty: bigint, price: bigint): bigint => (qty * price) / QTY_PER_UNIT;
const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;

interface Pending {
  side: 'buy' | 'sell';
  /** A buy's spend in pBTC, or a sell's quantity in 10^-12 units. */
  amount: bigint;
  /** The close time of the candle the order was decided on. */
  t: number;
}

interface AssetState {
  closes: bigint[];
  qty: bigint;
  pending: Pending | null;
  /** Highest close since the current position filled (0 when flat). */
  peakClose: bigint;
  /** The open the current position filled at (0 when flat). */
  fillPrice: bigint;
  /** The step index at which the current position filled (-1 when flat). */
  fillStep: number;
}

class Bot {
  private btc = PBTC;
  private latest = new Map<string, bigint>();
  private assets = new Map<string, AssetState>();
  private tLast: number | null = null;
  private stepIndex = -1;

  private state(asset: string): AssetState {
    let s = this.assets.get(asset);
    if (s === undefined) {
      s = { closes: [], qty: 0n, pending: null, peakClose: 0n, fillPrice: 0n, fillStep: -1 };
      this.assets.set(asset, s);
    }
    return s;
  }

  /** Total holdings: the BTC balance plus every position at its latest close, no fee. */
  private equity(): bigint {
    let e = this.btc;
    for (const [asset, s] of this.assets) {
      if (s.qty > 0n) e += value(s.qty, this.latest.get(asset)!);
    }
    return e;
  }

  /** Apply this asset's waiting order at this candle's open, exactly as the replay's fill does. */
  private applyPending(s: AssetState, open: bigint, t: number): void {
    const p = s.pending;
    if (p === null) return;
    s.pending = null;
    if (t !== p.t + STEP_MS) return; // no candle at the next step: the order was rejected, nothing changed
    if (p.side === 'buy') {
      const q = (afterFee(p.amount) * QTY_PER_UNIT) / open;
      if (q > 0n) {
        this.btc -= p.amount;
        s.qty += q;
        s.peakClose = open;
        s.fillPrice = open;
        s.fillStep = this.stepIndex;
      }
    } else {
      const gross = value(p.amount, open);
      this.btc += afterFee(gross);
      s.qty -= p.amount;
      if (s.qty === 0n) {
        s.peakClose = 0n;
        s.fillPrice = 0n;
        s.fillStep = -1;
      }
    }
  }

  /** Record a buy order the way the replay does; false when the replay would reject it (then answer hold). */
  private orderBuy(s: AssetState, pct: number, t: number): boolean {
    const want = (this.equity() * BigInt(pct)) / 100n;
    let waiting = 0n;
    for (const other of this.assets.values()) {
      if (other.pending !== null && other.pending.side === 'buy') waiting += other.pending.amount;
    }
    if (want === 0n || want > this.btc - waiting) return false;
    s.pending = { side: 'buy', amount: want, t };
    return true;
  }

  /** Record a sell order the way the replay does; false when there is nothing to sell (then answer hold). */
  private orderSell(s: AssetState, pct: number, close: bigint, t: number): boolean {
    if (s.qty <= 0n) return false;
    const want = (this.equity() * BigInt(pct)) / 100n;
    const q = (want * QTY_PER_UNIT) / close;
    if (q === 0n) return false;
    s.pending = { side: 'sell', amount: q >= s.qty ? s.qty : q, t };
    return true;
  }

  /** The decision for one candle line, as a line to write (with its newline). */
  decide(line: string): string {
    let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
    try {
      c = JSON.parse(line);
    } catch {
      return HOLD_LINE;
    }
    if (c === null || typeof c !== 'object') return HOLD_LINE;
    const { asset, t, open, close } = c;
    if (
      typeof asset !== 'string' || !Number.isSafeInteger(t) ||
      typeof open !== 'string' || typeof close !== 'string' ||
      !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)
    ) return HOLD_LINE;
    const s = this.state(asset);
    const closePrice = BigInt(close);
    if (this.tLast === null || (t as number) !== this.tLast) {
      this.tLast = t as number;
      this.stepIndex += 1;
    }
    this.applyPending(s, BigInt(open), t as number);
    this.latest.set(asset, closePrice);
    s.closes.push(closePrice);
    // Only the entry channel reads history, and only the ENTRY_CHANNEL closes before the current one:
    // drop anything older, so a long window costs no memory.
    if (s.closes.length > ENTRY_CHANNEL + 1) s.closes.splice(0, s.closes.length - ENTRY_CHANNEL - 1);

    if (s.qty > 0n) {
      // Trailing stop: the close fell 6% under the highest close since the fill.
      if (closePrice > s.peakClose) s.peakClose = closePrice;
      if (closePrice * 100n < s.peakClose * TRAIL_NUM) {
        return this.orderSell(s, 100, closePrice, t as number) ? '{"action":"sell","pct":100}\n' : HOLD_LINE;
      }
      // Failed-breakout stop: 20 steps after the fill the position is still 2% or more under its fill price.
      if (this.stepIndex - s.fillStep >= FAIL_STEPS && closePrice * 100n < s.fillPrice * FAIL_NUM) {
        return this.orderSell(s, 100, closePrice, t as number) ? '{"action":"sell","pct":100}\n' : HOLD_LINE;
      }
      return HOLD_LINE;
    }

    // Entry: the close breaks above the highest of the previous ENTRY_CHANNEL closes.
    const h = s.closes;
    if (h.length > ENTRY_CHANNEL) {
      let channel = 0n;
      for (let i = h.length - 1 - ENTRY_CHANNEL; i < h.length - 1; i++) {
        if (h[i]! > channel) channel = h[i]!;
      }
      if (closePrice > channel) {
        return this.orderBuy(s, SIZE_PCT, t as number) ? `{"action":"buy","pct":${SIZE_PCT}}\n` : HOLD_LINE;
      }
    }
    return HOLD_LINE;
  }
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside its line (the replay never
 * sends one), an empty line is a line, and a last line with no newline is yielded too. Each is answered before
 * the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

const bot = new Bot();
for await (const line of stdinLines()) {
  const answer = bot.decide(line);
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(answer)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
