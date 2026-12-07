import type { ccc } from "@ckb-ccc/core";
import type { State } from "../../../src/conversion/types.ts";
import { internalsOf } from "../../../src/internal.ts";
import { isCollectable } from "../../../src/order/fill.ts";
import { readState } from "../../../src/state.ts";
import { spendableCkb } from "../shared/reserve.ts";
import type { Budgets } from "./draw.ts";

/** The state read once per turn; its collectable orders are melted this turn. */
export interface StimulusState extends State {
  /** Counts on the book before the melt: `refused` are live orders this turn collects. */
  orders: { live: number; fulfilled: number; refused: number };
  budgets: Budgets;
}

/** Testnet hygiene, not safety: with this many own orders live, the turn stops minting. */
export const MAX_LIVE_ORDERS = 500;

/** Reads the state of the account `signer` holds the keys of. */
export async function readStimulusState(signer: ccc.Signer): Promise<StimulusState> {
  const state = await readState(signer);
  const internals = internalsOf(state);
  const userOrders = [...internals.availableOrders, ...internals.pendingOrders];
  const live = userOrders.filter((group) => group.order.isMatchable());
  return {
    ...state,
    orders: {
      live: live.length,
      fulfilled: userOrders.length - live.length,
      // The SDK's collect rule, the one the bot and the interface share: a second
      // profitability rule here could disagree with the bot.
      refused: live.filter((group) => isCollectable(group, internals)).length,
    },
    budgets: {
      // One transaction's draw: what it can convert from the cells it is offered.
      ckb: spendableCkb(state.ckbConvertible),
      ickb: state.ickbConvertible,
      ratio: state.exchangeRatio,
    },
  };
}
