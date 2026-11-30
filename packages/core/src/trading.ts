import { quoteTrade, recordPriceNote } from './market.js';
import type { Command, GameData, GameEvent, WorldState } from './types.js';
import { actorForShip, playerShipId } from './actors.js';

type TradeCommand = Extract<Command, { type: 'BuyGoods' | 'SellGoods' }>;

/** Executes a quoted trade and returns its transaction and profit events. */
export function applyTrade(
  state: WorldState,
  command: TradeCommand,
  data: GameData,
  shipId: string = playerShipId(state),
): GameEvent[] {
  const { captain, ship } = actorForShip(state, shipId);
  const location = captain.location;
  const portId = location.kind === 'port' ? location.portId : '';
  const side = command.type === 'BuyGoods' ? 'buy' : 'sell';
  const quote = quoteTrade(state, data, {
    portId,
    goodId: command.goodId,
    side,
    qty: command.qty,
  }, shipId);
  if (!quote.ok)
    return [
      {
        type: 'CommandRejected',
        command: command.type,
        reason: quote.reason!,
      },
    ];

  const market = state.ports[portId]!.market[command.goodId]!;
  const events: GameEvent[] = [];
  if (side === 'buy') {
    captain.silver -= quote.total;
    const lot = ship.cargo.find(
      (item) => item.goodId === command.goodId && item.originPortId === portId,
    );
    if (lot) {
      lot.qty += command.qty;
      lot.totalCost += quote.total;
    } else {
      ship.cargo.push({
        goodId: command.goodId,
        qty: command.qty,
        originPortId: portId,
        totalCost: quote.total,
      });
    }
  } else {
    captain.silver += quote.total;
    let batchIndex = 0;
    let batchLeft = quote.batches[0]!.qty;
    let quantityLeft = command.qty;
    for (let lotIndex = 0; quantityLeft > 0;) {
      const lot = ship.cargo[lotIndex]!;
      if (lot.goodId !== command.goodId) {
        lotIndex += 1;
        continue;
      }
      const taken = Math.min(quantityLeft, lot.qty);
      const cost = Math.round((lot.totalCost * taken) / lot.qty);
      let revenue = 0;
      let revenueLeft = taken;
      while (revenueLeft > 0) {
        const fromBatch = Math.min(revenueLeft, batchLeft);
        revenue += fromBatch * quote.batches[batchIndex]!.unitPrice;
        revenueLeft -= fromBatch;
        batchLeft -= fromBatch;
        if (batchLeft === 0 && batchIndex + 1 < quote.batches.length) {
          batchIndex += 1;
          batchLeft = quote.batches[batchIndex]!.qty;
        }
      }
      if (lot.originPortId !== portId) {
        events.push({
          type: 'TradeProfit',
          portId,
          goodId: command.goodId,
          qty: taken,
          profit: revenue - cost,
          originPortId: lot.originPortId,
          tags: ['trade'],
        });
      }
      lot.qty -= taken;
      lot.totalCost -= cost;
      quantityLeft -= taken;
      if (lot.qty === 0) ship.cargo.splice(lotIndex, 1);
      else lotIndex += 1;
    }
  }
  market.stock = quote.stockAfter;
  recordPriceNote(state, data, portId, shipId);
  events.unshift({
    type: 'TradeExecuted',
    portId,
    goodId: command.goodId,
    side,
    qty: command.qty,
    total: quote.total,
  });
  if (
    !state.goals.pinnaceSavingsReached &&
    captain.id === state.playerCaptainId && captain.silver >= data.balance.goalSilver
  ) {
    state.goals.pinnaceSavingsReached = true;
    events.push({ type: 'GoalReached', goalId: 'pinnace_savings' });
  }
  return events;
}
