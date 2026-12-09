// Runner hunter v2 for the pump.fun bonding-curve replay (pumpfun-replay/v2).
//
// What the dev window shows (24h of Nov 2-3, 1,222 universe coins, re-derived
// on this kit's own dataset):
// - Most coins spike in their first ~10 slots after creation, then bleed back
//   toward 1.0x and die. Chasing the spike and flipping it fast loses to the
//   1.25%-per-side curve fees: the house sniper pilot ends at -0.49 SOL.
// - 27 of 35 "completions" happen in the SAME slot as creation (the curve fills
//   instantly): untradeable, gone before any bot can buy.
// - The edge is the handful of organic runners per day: coins whose real SOL
//   keeps climbing slot after slot (real SOL 7-25 by age 10, still rising) until
//   the curve fills at 85 SOL real, i.e. a 14.7x price multiple from creation.
//   Buying one near ~2x and riding it to completion pays ~+0.5 SOL on a small
//   stake; most other coins that reach real SOL 7 early just die.
// - So: enter only while a coin is still filling (real SOL rising, net inflow
//   positive, several distinct buyers), pyramid as it keeps filling, and exit
//   on a trailing stop, a stall, or a flow fade. No fixed take-profit: the
//   take-profit is the completion itself. One entry per coin, never re-enter a
//   coin that was exited (its run is over).
//
// Deterministic by construction: no clock, no randomness, no I/O; iteration only
// over insertion-ordered maps fed by the batch stream. Two graded executions
// therefore produce byte-identical action logs.
//
// Local sim on this kit's dev window (kit's own sim port): net PnL +2.390 SOL
// over 259 coins / 259 round trips, win rate 14.7%, max drawdown 0.135,
// guardrails met. Kit grade-local (process driver) on the same code: +2.496
// SOL, result_sha256 c8a94aa18b985f263c69d1a5f99479673921d00a13ccb692ae7f19c4fcc69e4e,
// action_log_sha256 43d0b1862df90f6517a187bec2f8e615a1db7aa99824b320674351ce84bd530c,
// L1 regrade reproduced byte for byte.
// Re-tuned on this kit in this session: trailing stop 60% ->
// 50% and real-SOL trailing stop 50% -> 30% (each step raised full-window net
// and the 6h-slice mean). Honest caveat: the top 3 coins still made most of
// the gains, and 6h slices of the dev window score +0.11 / -0.35 / -0.19 /
// +2.88 SOL (mean +0.61) — the bot wins windows where it catches a runner and
// gives a little back where it does not. The final window is unseen data.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface RunnerParams {
  /** Entry age window (slots since the CreateEvent). */
  minAge: number;
  maxAge: number;
  /** Real SOL reserve window at entry. */
  minRealSol: number;
  maxRealSol: number;
  /** Price multiple vs the creation price at entry. */
  minMult: number;
  maxMult: number;
  /** Real SOL must be at least this multiple of real SOL `growSlots` ago. */
  growSlots: number;
  growFactor: number;
  /** Net SOL inflow over `flowSlots` slots at entry, and distinct buyers. */
  flowSlots: number;
  minInflowSol: number;
  minBuyers: number;
  /** SOL per position: first buy, each pyramid add, most in total. */
  firstBuySol: number;
  addBuySol: number;
  maxStakeSol: number;
  /** Add only while price is this far above the last buy's decision price. */
  addStep: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlippageBps: number;
  /** Exits. */
  stopLoss: number;
  trailDrop: number;
  /** Trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Exit when no trade has hit the coin for this many slots. */
  stallSlots: number;
  /** Exit when net SOL over `fadeSlots` slots falls below -`fadeSol`. */
  fadeSlots: number;
  fadeSol: number;
  /** Exit when real SOL falls this far below its peak since entry (0 = off). */
  realSolTrail: number;
  /** The real-SOL trailing stop arms once real SOL reached entry * (1 + arm). */
  realSolTrailArm: number;
  /** Exit after holding this many slots regardless. */
  maxHoldSlots: number;
  /** Most runner positions open at once. */
  maxPositions: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;
}

export const DEFAULT_PARAMS: RunnerParams = {
  minAge: 5,
  maxAge: 400,
  minRealSol: 3,
  maxRealSol: 60,
  minMult: 1.3,
  maxMult: 3,
  growSlots: 10,
  growFactor: 1,
  flowSlots: 25,
  minInflowSol: 1,
  minBuyers: 8,
  firstBuySol: 0.05,
  addBuySol: 0.05,
  maxStakeSol: 1.2,
  addStep: 0.05,
  minBuySol: 0.01,
  buySlippageBps: 500,
  stopLoss: 0.15,
  trailDrop: 0.5,
  trailArm: 0.1,
  stallSlots: 75,
  fadeSlots: 25,
  fadeSol: 20,
  realSolTrail: 0.3,
  realSolTrailArm: 2,
  maxHoldSlots: 500,
  maxPositions: 5,
  maxExposureSol: 2,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface RealSolPoint {
  slot: number;
  sol: number;
}

interface TradePoint {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
}

interface CoinBook {
  createdSlot: number | null;
  createPrice: number;
  realSol: RealSolPoint[];
  trades: TradePoint[];
  lastTradeSlot: number;
  tried: boolean;
}

interface OpenPosition {
  openedSlot: number;
  peakValueSol: number;
  investedSol: number;
  exiting: boolean;
  filled: boolean;
  lastBuyPrice: number;
  entryRealSol: number;
  peakRealSol: number;
}

export function createRunner(p: RunnerParams = DEFAULT_PARAMS): Bot {
  const books = new Map<Pubkey, CoinBook>();
  const open = new Map<Pubkey, OpenPosition>();
  // Keep enough history for the longest lookback window, plus a margin.
  const keepSlots = Math.max(p.growSlots, p.flowSlots, p.fadeSlots) + 5;

  const bookOf = (mint: Pubkey): CoinBook => {
    let b = books.get(mint);
    if (b === undefined) {
      b = { createdSlot: null, createPrice: 0, realSol: [], trades: [], lastTradeSlot: -1e12, tried: false };
      books.set(mint, b);
    }
    return b;
  };

  /** Net SOL (buys minus sells) and distinct buyers over the last `w` slots. */
  const inflow = (b: CoinBook, now: number, w: number): { netSol: number; buyers: number } => {
    let netSol = 0;
    const buyers = new Set<string>();
    for (let i = b.trades.length - 1; i >= 0; i--) {
      const tr = b.trades[i]!;
      if (tr.slot <= now - w) break;
      if (tr.buy) {
        netSol += tr.sol;
        buyers.add(tr.user);
      } else {
        netSol -= tr.sol;
      }
    }
    return { netSol, buyers: buyers.size };
  };

  /** Real SOL `w` slots ago (latest sample at or before now - w, else oldest kept). */
  const realSolAgo = (b: CoinBook, now: number, w: number): number => {
    const from = now - w;
    let found = -1;
    for (const s of b.realSol) {
      if (s.slot <= from) found = s.sol;
      else break;
    }
    if (found < 0) return b.realSol.length > 0 ? b.realSol[0]!.sol : 0;
    return found;
  };

  /** Net value of a position after the curve fee and one tx fee, in SOL. */
  const positionValue = (tokens: bigint, vq: bigint, vt: bigint, txSol: number): number =>
    ((Number(tokens) * Number(vq)) / (Number(vt) + Number(tokens)) / LAMPORTS) * (1 - CURVE_FEE) - txSol;

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const b = bookOf(e.mint);
          b.createdSlot = e.slot;
          b.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const b = bookOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          b.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user });
          b.realSol.push({ slot: e.slot, sol: Number(e.real_quote_reserves) / LAMPORTS });
          b.lastTradeSlot = e.slot;
          traded.add(e.mint);
        }
      }
      // Prune history older than the longest lookback, coin by coin.
      for (const mint of traded) {
        const b = books.get(mint)!;
        let cut = 0;
        while (cut < b.trades.length && b.trades[cut]!.slot <= now - keepSlots) cut++;
        if (cut > 0) {
          b.trades.splice(0, cut);
          b.realSol.splice(0, Math.min(cut, b.realSol.length));
        }
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;

      // --- Exits first: stop-loss, trailing stops, stall, flow fade, max hold.
      for (const [mint, pos] of open) {
        const held = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (held === undefined) {
          if (!pendingByMint.has(mint)) open.delete(mint);
          continue;
        }
        pos.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const realSol = (mk ? Number(mk.real_quote_reserves) : Number(curve.real_quote_reserves)) / LAMPORTS;
        const value = positionValue(held.token_amount, BigInt(vq), BigInt(vt), txSol);
        const cost = Number(held.cost_lamports) / LAMPORTS;
        if (value > pos.peakValueSol) pos.peakValueSol = value;
        if (realSol > pos.peakRealSol) pos.peakRealSol = realSol;
        const book = bookOf(mint);
        let exit = pos.exiting;
        if (!exit && value < cost * (1 - p.stopLoss)) exit = true;
        if (!exit && pos.peakValueSol >= cost * (1 + p.trailArm) && value < pos.peakValueSol * (1 - p.trailDrop)) exit = true;
        if (!exit && p.realSolTrail > 0 && pos.peakRealSol >= pos.entryRealSol * (1 + p.realSolTrailArm) && realSol < pos.peakRealSol * (1 - p.realSolTrail)) exit = true;
        if (!exit && now - book.lastTradeSlot > p.stallSlots) exit = true;
        if (!exit && inflow(book, now, p.fadeSlots).netSol < -p.fadeSol) exit = true;
        if (!exit && now - pos.openedSlot > p.maxHoldSlots) exit = true;
        if (!exit) continue;
        pos.exiting = true;
        if (pendingByMint.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) {
            if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          }
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: held.token_amount, max_slippage_bps: 10_000 });
      }

      // --- Entries and pyramid adds, only on coins that traded this batch.
      let freeSol = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let runnerSlots = p.maxPositions - open.size;
      let exposureSol = 0;
      for (const [mint, pos] of open) {
        exposureSol += Math.max(pos.investedSol, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      }
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint)) continue;
        const book = books.get(mint)!;
        if (book.createdSlot === null || book.createPrice <= 0) continue;
        const pos = open.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const realSol = Number(curve.real_quote_reserves) / LAMPORTS;
        const mult = price / book.createPrice;
        const age = now - book.createdSlot;
        let wantSol: number;
        if (pos === undefined) {
          // Fresh entry: only a curve that is still filling, with real buyers.
          if (slotsLeft <= 0 || runnerSlots <= 0) continue;
          if (book.tried) continue;
          if (age < p.minAge || age > p.maxAge) continue;
          if (realSol < p.minRealSol || realSol > p.maxRealSol) continue;
          if (mult < p.minMult || mult > p.maxMult) continue;
          if (realSol < realSolAgo(book, now, p.growSlots) * p.growFactor) continue;
          const flow = inflow(book, now, p.flowSlots);
          if (flow.netSol < p.minInflowSol || flow.buyers < p.minBuyers) continue;
          wantSol = Math.min(p.firstBuySol, p.maxStakeSol);
        } else {
          // Pyramid while the curve keeps filling: price stepped up from the
          // last buy and real SOL still growing.
          if (pos.exiting || !pos.filled || pos.investedSol >= p.maxStakeSol - p.minBuySol) continue;
          if (state.positions.get(mint) === undefined) continue;
          if (price < pos.lastBuyPrice * (1 + p.addStep)) continue;
          if (realSol < realSolAgo(book, now, p.growSlots) * p.growFactor) continue;
          wantSol = Math.min(p.addBuySol, p.maxStakeSol - pos.investedSol);
        }
        const maxBuySol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(maxBuySol, wantSol, p.maxExposureSol - exposureSol);
        if (amount > freeSol - txSol) amount = freeSol - txSol;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlippageBps });
        freeSol -= amount + txSol;
        exposureSol += amount;
        if (pos === undefined) {
          open.set(mint, {
            openedSlot: now,
            peakValueSol: 0,
            investedSol: amount,
            exiting: false,
            filled: false,
            lastBuyPrice: price,
            entryRealSol: realSol,
            peakRealSol: realSol,
          });
          book.tried = true;
          slotsLeft--;
          runnerSlots--;
        } else {
          pos.investedSol += amount;
          pos.lastBuyPrice = price;
        }
      }
      return orders;
    },
  };
}
