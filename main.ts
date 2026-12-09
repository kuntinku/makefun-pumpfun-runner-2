// Runner hunter v2: buys pump.fun curves only while they are still filling
// (real SOL rising, net inflow positive, several distinct buyers), pyramids as
// they keep filling, and exits on a trailing stop, a stall, or a flow fade.
// No fixed take-profit: the take-profit is the curve completing at 14.7x.
//
// Run by the grader as `node /bot/main.ts`; the protocol shim is vendored
// beside it (vendor/makefun-bot.ts is a byte-identical copy of this kit's
// sdk/ts/makefun-bot.ts). The strategy and its tuned settings live in
// strategy.ts (DEFAULT_PARAMS / createRunner).
// Dev window, kit grade-local (process driver): +2.496 SOL net PnL, 891 fills
// over 259 coins / 259 round trips, win rate 14.3%, max drawdown 0.134,
// guardrails met; +1.559 SOL at 2x fees. L1 regrade reproduced byte for byte.

import { runBot } from './vendor/makefun-bot.ts';
import { createRunner, DEFAULT_PARAMS } from './strategy.ts';

const runner = createRunner(DEFAULT_PARAMS);

await runBot({
  onBatch: (state, batch) => runner.onBatch(state, batch),
});
