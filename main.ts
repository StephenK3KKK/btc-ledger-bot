// BTC Ledger bot v2: stricter chop-filtered trend following + partial
// take-profit + the same eligibility probe as v1.
//
// Changes vs v1 (see STRATEGY.md for the validation table):
//  - Position size 40% -> 30% of total holdings per entry.
//  - Enter threshold +2% -> +2.5% on the 32-bar return.
//  - Chop filter 2x -> 2.5x median noise (fewer false entries in chop).
//  - Entry needs the signal on 2 consecutive bars (confirmation).
//  - Take-profit: once per position, when up 3% from entry, sell half the
//    position (as % of equity, clamped to the 20-100 protocol range); the
//    rest rides with the trailing stop.
//  - Trailing stop stays 3%; probe trade unchanged (step 24, 20%, 1.5%
//    trailing stop, 48-step max hold).
//  - Fully causal and deterministic: decisions use only the lines seen so
//    far (closes and step index). No wall clock, no randomness, no network.
//
// Protocol (from the competition rules):
//  - Input: one JSON object per line:
//      {"asset":"ETH","t":<close ms>,"open":"...","high":"...","low":"...","close":"...","volume":"0"}
//    Prices are decimal integer strings in pBTC per whole unit. One line per
//    asset per step, in the order ETH, SOL, RAY. An asset with no recorded
//    candle at a step gets no line.
//  - Output: exactly one decision per input line, for that line's asset,
//    written before the next line is read:
//      {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//    N is a whole number from 20 to 100 (percent of total holdings).
//  - Orders fill at the next step's opens; the bot mirrors that here so its
//    internal view of holdings matches the ledger. A buy the ledger would
//    reject (spend above the BTC balance net of pending buys) is not
//    recorded in the mirror, so the bot stays in sync with the real ledger.
//
// One file, no imports, erasable TypeScript (Node 22 runs it as it is).
// Lines are split on "\n" alone; every line read is answered, an empty one
// or one it cannot read with a hold. Nothing is written to stdout except the
// decisions, and nothing is written to stderr in normal operation.

const PBTC: bigint = 10n ** 12n;
const STEP_MS: number = 15 * 60 * 1000;
const ASSETS: string[] = ['ETH', 'SOL', 'RAY'];

const HOLD: string = '{"action":"hold"}\n';
const buy = (n: number): string => `{"action":"buy","pct":${n}}\n`;
const sell = (n: number): string => `{"action":"sell","pct":${n}}\n`;

const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;
const valueOf = (q: bigint, p: bigint): bigint => (q * p) / PBTC;

/** The bot's mirror of the ledger: balances, positions and pending orders. */
class Mirror {
  btc: bigint = PBTC;
  qty: Map<string, bigint> = new Map(ASSETS.map((a) => [a, 0n]));
  latest: Map<string, bigint> = new Map();
  pending: Map<string, { side: string; amount: bigint; t: number }> = new Map();
  closes: Map<string, bigint[]> = new Map(ASSETS.map((a) => [a, []]));
  entry: Map<string, { price: bigint; peak: bigint }> = new Map();

  /** Call on each line BEFORE deciding: applies fills, updates latest close. */
  onLine(cd: { asset: string; t: number; o: bigint; c: bigint }): void {
    const p = this.pending.get(cd.asset);
    if (p) {
      if (cd.t === p.t + STEP_MS) {
        if (p.side === 'buy') {
          const q = (afterFee(p.amount) * PBTC) / cd.o;
          if (q > 0n) {
            this.btc -= p.amount;
            this.qty.set(cd.asset, this.qty.get(cd.asset)! + q);
            this.entry.set(cd.asset, { price: cd.o, peak: cd.o });
          }
        } else {
          this.btc += afterFee(valueOf(p.amount, cd.o));
          this.qty.set(cd.asset, this.qty.get(cd.asset)! - p.amount);
          if (this.qty.get(cd.asset) === 0n) this.entry.delete(cd.asset);
        }
      }
      // A pending order whose asset has no line at the next step never
      // fills; drop it either way.
      this.pending.delete(cd.asset);
    }
    this.latest.set(cd.asset, cd.c);
    this.closes.get(cd.asset)!.push(cd.c);
    const e = this.entry.get(cd.asset);
    if (e && cd.c > e.peak) e.peak = cd.c;
  }

  equity(): bigint {
    let e = this.btc;
    for (const [a, q] of this.qty) {
      if (q > 0n) e += valueOf(q, this.latest.get(a)!);
    }
    return e;
  }

  held(a: string): boolean {
    return this.qty.get(a)! > 0n;
  }

  /** Record a decision about to be returned, so the mirror stays in sync.
   *  A decision the ledger would reject is not recorded. */
  note(cd: { asset: string; t: number; c: bigint }, d: { action: string; pct: number } | null): void {
    if (!d || d.action === 'hold') return;
    const E = this.equity();
    const want = (E * BigInt(d.pct)) / 100n;
    if (d.action === 'buy') {
      let waiting = 0n;
      for (const p of this.pending.values()) if (p.side === 'buy') waiting += p.amount;
      if (want > this.btc - waiting) return; // would be rejected: insufficient BTC
      this.pending.set(cd.asset, { side: 'buy', amount: want, t: cd.t });
    } else {
      const p = this.pending.get(cd.asset);
      const selling = p && p.side === 'sell' ? p.amount : 0n;
      const left = this.qty.get(cd.asset)! - selling;
      if (left <= 0n) return;
      const q = (want * PBTC) / cd.c;
      if (q === 0n) return;
      this.pending.set(cd.asset, { side: 'sell', amount: q >= left ? left : q, t: cd.t });
    }
  }
}

// --- strategy parameters (validated offline; see STRATEGY.md) ---
const N = 32; // trend lookback, bars (8h)
const ENTER = 0.025; // enter when the N-bar return exceeds +2.5%
const EXIT = -0.01; // exit when the N-bar return falls below -1%
const TRAIL = 0.03; // trailing stop: sell 3% under the peak since entry
const PCT = 30; // position size, % of total holdings
const CHOP_N = 32; // noise window for the chop filter
const CHOP_MULT = 2.5; // enter only if |return| > 2.5 x median noise x sqrt(N)
const CONFIRM = 1; // entry needs the signal on CONFIRM+1 consecutive bars
const TAKE_PROFIT = 0.03; // once per position, sell part when up 3% from entry
const TP_FRAC = 0.5; // fraction of the position the take-profit sells
const PROBE_BY = 24; // step at which the probe trade may fire
const PROBE_LOOK = 24; // probe lookback, bars (6h)
const PROBE_PCT = 20; // probe size, % of total holdings
const PROBE_TRAIL = 0.015; // probe trailing stop
const PROBE_EXIT = 48; // probe max holding time, steps (12h)

const m = new Mirror();
let step = -1; // index of the current step (0-based)
let lastT = -1;
let probeDone = false;
let probeFired = false;
let probeAsset: string | null = null;
let probePeak = 0n;
let probeStep = -1;
const confirmCount: Map<string, number> = new Map(ASSETS.map((a) => [a, 0]));
const tpDone: Map<string, boolean> = new Map(ASSETS.map((a) => [a, false]));

/** Decide one line. Returns the decision JSON string (with trailing newline). */
function decide(cd: { asset: string; t: number; o: bigint; h: bigint; l: bigint; c: bigint }): string {
  if (cd.t !== lastT) {
    step += 1;
    lastT = cd.t;
  }
  m.onLine(cd);
  const px = Number(cd.c);
  let d: { action: string; pct: number } | null = null;

  if (probeAsset) {
    // Safety: if the probe position never materialised (its fill produced
    // zero quantity) the probe is over; do not let a stuck probe block the
    // trend engine for the rest of the window. The fill lands at the next
    // step's open, so only apply this from the step after the buy.
    if (step > probeStep && !m.held(probeAsset)) {
      probeDone = true;
      probeAsset = null;
    }
    // Probe position open: exit on its trailing stop or after PROBE_EXIT steps.
    if (probeAsset && cd.asset === probeAsset && m.held(cd.asset)) {
      if (px > Number(probePeak)) probePeak = cd.c;
      if (px < Number(probePeak) * (1 - PROBE_TRAIL) || step - probeStep >= PROBE_EXIT) {
        d = { action: 'sell', pct: 100 };
        probeDone = true;
        probeAsset = null;
      }
    }
  } else if (!probeDone && !probeFired && step >= PROBE_BY) {
    // Fire the probe once: buy the asset with the best PROBE_LOOK-bar return.
    let best: string | null = null;
    let bestR = -Infinity;
    for (const [a, cs] of m.closes) {
      if (cs.length > PROBE_LOOK) {
        const r = Number(cs[cs.length - 1]) / Number(cs[cs.length - 1 - PROBE_LOOK]) - 1;
        if (r > bestR) {
          bestR = r;
          best = a;
        }
      }
    }
    if (best && cd.asset === best && !m.held(best)) {
      d = { action: 'buy', pct: PROBE_PCT };
      probeFired = true;
      probeAsset = best;
      probePeak = cd.c;
      probeStep = step;
    }
  }

  if (d === null && probeAsset === null) {
    // Chop-filtered trend engine.
    const closes = m.closes.get(cd.asset)!;
    const e = m.entry.get(cd.asset);
    const held = m.held(cd.asset);

    // Take-profit, once per position: sell part when up TAKE_PROFIT from entry.
    if (TAKE_PROFIT > 0 && held && e && !tpDone.get(cd.asset)) {
      if (px >= Number(e.price) * (1 + TAKE_PROFIT)) {
        const posVal = valueOf(m.qty.get(cd.asset)!, cd.c);
        const eq = m.equity();
        const frac = Number(posVal) / Number(eq);
        const sellPct = Math.max(20, Math.min(100, Math.round(frac * 100 * TP_FRAC)));
        d = { action: 'sell', pct: sellPct };
        tpDone.set(cd.asset, true);
      }
    }
    if (d === null && held && e) {
      if (px < Number(e.peak) * (1 - TRAIL)) d = { action: 'sell', pct: 100 };
    }
    if (d === null && closes.length > Math.max(N, CHOP_N)) {
      const r = Number(closes[closes.length - 1]) / Number(closes[closes.length - 1 - N]) - 1;
      const moves: number[] = [];
      for (let i = closes.length - CHOP_N; i < closes.length; i++) {
        moves.push(Math.abs(Number(closes[i]) / Number(closes[i - 1]) - 1));
      }
      moves.sort((a, b) => a - b);
      const med = moves[Math.floor(moves.length / 2)];
      const trending = Math.abs(r) > CHOP_MULT * med * Math.sqrt(N);
      const signal = r > ENTER && trending;
      const cc = confirmCount.get(cd.asset) ?? 0;
      confirmCount.set(cd.asset, signal ? cc + 1 : 0);
      const confirmed = (confirmCount.get(cd.asset) ?? 0) > CONFIRM;
      if (!held && confirmed) d = { action: 'buy', pct: PCT };
      else if (held && r < EXIT) d = { action: 'sell', pct: 100 };
    }
    if (!held) tpDone.set(cd.asset, false);
  }

  if (d !== null) m.note(cd, d);
  if (d === null) return HOLD;
  if (d.action === 'buy') return buy(d.pct);
  return sell(d.pct);
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r"
 * stays inside its line, an empty line is a line, and a last line with no
 * newline is yielded too. Each is answered before the next is read on.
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

for await (const line of stdinLines()) {
  let out = HOLD;
  if (line.length > 0) {
    try {
      const x = JSON.parse(line);
      if (
        x !== null &&
        typeof x === 'object' &&
        typeof x.asset === 'string' &&
        ASSETS.includes(x.asset) &&
        typeof x.t === 'number' &&
        typeof x.open === 'string' &&
        typeof x.high === 'string' &&
        typeof x.low === 'string' &&
        typeof x.close === 'string'
      ) {
        const cd = {
          asset: x.asset as string,
          t: x.t as number,
          o: BigInt(x.open as string),
          h: BigInt(x.high as string),
          l: BigInt(x.low as string),
          c: BigInt(x.close as string),
        };
        out = decide(cd);
      }
    } catch {
      out = HOLD; // unreadable line: hold, keep going
    }
  }
  // Wait for the pipe to take the answer before reading on: one line out
  // per line in, in lockstep.
  if (!process.stdout.write(out)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
