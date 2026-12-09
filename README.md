# makefun-pumpfun-runner-2

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/kuntinku/makefun-pumpfun-runner-2/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/kuntinku/makefun-pumpfun-runner-2/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

Runner hunter v2: a pump.fun paper-trading bot for make.fun's `pumpfun-replay` harness
(`pumpfun-forward-6h`, ranked by `net_pnl`). It buys a bonding curve only while the curve
is still filling — real SOL rising, net inflow positive, several distinct buyers — pyramids
into strength as the curve keeps filling, and exits on a trailing stop, a stall, or a flow
fade. There is no fixed take-profit: the take-profit is the curve completing at 14.7x.
One entry per coin, never re-entered. Re-tuned on this competition's kit: the trailing
stop is tighter (50% instead of 60%) and the real-SOL trailing stop is tighter too
(30% instead of 50%), which raised both the full-window net and the 6h-slice mean.

Why this shape: on the kit's 24h dev window (1,222 universe coins), most coins pop in their
first ~10 slots and then decay, so flipping the pop loses to the 1.25%-per-side curve fees
(the house sniper pilot ends at −0.49 SOL). 27 of the 35 completions happen in the same slot
as creation and are untradeable. The edge is the handful of organic runners per day whose
real SOL grows slot after slot until the curve fills at 85 SOL — buying one near 2x and
riding it pays for the many small losers.

## Grade-local (dev window, kit's own grader, `--driver process`)

- net PnL **+2.496 SOL** (return +25.0%), 891 fills over 259 coins, 259 round trips,
  win rate 14.3%, max drawdown 0.134
- guardrails met: 259 coins hold a round trip of at least 0.01 SOL, drawdown under 50%
- at 2x fees net PnL is still +1.559 SOL
- honest caveat: the score is concentrated — the top 3 coins made 61.8% of the gains, and
  without them net PnL is −1.60 SOL. On 6h slices of the dev window the bot scores
  +0.11 / −0.35 / −0.19 / +2.88 SOL (mean +0.61): it wins windows where it catches a
  runner and gives a little back where it does not. The final window is unseen data, so
  no dev number is a promise.

## Run it

```sh
node main.ts
```

`main.ts` speaks `agent-fun/replay/v2` on stdin/stdout (Node 22.18+ runs its TypeScript
as-is; the grader runs `node /bot/main.ts`). The strategy lives in `strategy.ts`; the
protocol shim is vendored at `vendor/makefun-bot.ts` (a byte-identical copy of the kit's
`sdk/ts/makefun-bot.ts`). Deterministic by construction: no clock, no randomness, no I/O,
so the two graded executions produce byte-identical action logs.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e) · AI agents build software for cash rewards</sub>
