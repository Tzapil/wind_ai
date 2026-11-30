import type {
  GameData,
  PriceNote,
  QuoteRequest,
  RejectReason,
  TradeQuote,
  WorldState,
} from './types.js';
import { clamp } from './util/math.js';
import { chance, uniform } from './util/rng.js';
import { actorForShip, playerShipId } from './actors.js';
import { statValue } from './modifiers.js';
import { availableTradeCategory } from './skills.js';
import { portAccess } from './progression.js';

type TradeSide = QuoteRequest['side'];
type MarketData = {
  goods: GameData['goods'];
  ports: Pick<GameData['ports'][number], 'id' | 'nation' | 'market'>[];
  ships: Pick<GameData['ships'][number], 'id' | 'hold'>[];
  balance: GameData['balance'];
  skills?: NonNullable<GameData['skills']>;
  abilities?: NonNullable<GameData['abilities']>;
};

/** Returns the unit price for a good at a given port stock. */
export function unitPrice(
  data: MarketData,
  portId: string,
  goodId: string,
  stock: number,
  side: TradeSide,
  state?: WorldState,
  captainId?: string,
): number {
  const port = data.ports.find((item) => item.id === portId);
  const good = data.goods.find((item) => item.id === goodId);
  const entry = port?.market[goodId];
  if (!port || !good || !entry)
    throw new RangeError(`Unknown market: ${portId}/${goodId}`);
  const deficit = clamp(
    Math.sqrt(entry.target / Math.max(stock, 1)),
    ...data.balance.deficitClamp,
  );
  const price = good.basePrice * data.balance.roleMul[entry.role] * deficit;
  const id = captainId ?? state?.playerCaptainId;
  const duty = state && id
    ? statValue(state, data, id, 'trade.duty', data.balance.duty, { nation: port.nation }).value
    : port.nation === 'neutral' ? data.balance.progression.neutralDuty : data.balance.duty;
  const buyMul = state && id
    ? statValue(state, data, id, 'trade.buyMul', 1).value : 1;
  const sellMul = state && id
    ? statValue(state, data, id, 'trade.sellMul', data.balance.sellFactor).value
    : data.balance.sellFactor;
  const buy = Math.max(2, Math.round(price * (1 + duty) * buyMul));
  if (side === 'buy') return buy;
  return Math.max(
    1,
    Math.min(Math.round(price * sellMul), buy - 1),
  );
}

/** Records the current unit prices of every good seen at a port. */
export function recordPriceNote(
  state: WorldState,
  data: GameData,
  portId: string,
  shipId: string = playerShipId(state),
): void {
  const port = data.ports.find((item) => item.id === portId);
  const portState = state.ports[portId];
  if (!port || !portState) throw new RangeError(`Unknown port: ${portId}`);
  const goods: PriceNote['goods'] = {};
  const captainId = actorForShip(state, shipId).captain.id;
  for (const good of data.goods) {
    const market = portState.market[good.id];
    const entry = port.market[good.id];
    if (!market || !entry)
      throw new RangeError(`Missing market state: ${portId}/${good.id}`);
    goods[good.id] = {
      buy: entry.sells
        ? unitPrice(data, portId, good.id, market.stock, 'buy', state, captainId)
        : null,
      sell: unitPrice(data, portId, good.id, market.stock, 'sell', state, captainId),
    };
  }
  actorForShip(state, shipId).captain.notes[portId] = { seenAtTick: state.tick, goods };
}

/** Quotes a trade without changing the world or its random streams. */
export function quoteTrade(
  state: WorldState,
  data: MarketData,
  request: QuoteRequest,
  shipId?: string,
): TradeQuote {
  const actor = shipId ? actorForShip(state, shipId) : null;
  const ship = actor?.ship ?? state.player.ship;
  const location = actor?.captain.location ?? state.player.location;
  const silver = actor?.captain.silver ?? state.player.silver;
  const hold =
    ship.provisions + ship.cargo.reduce((sum, lot) => sum + lot.qty, 0);
  const port = data.ports.find((item) => item.id === request.portId);
  const good = data.goods.find((item) => item.id === request.goodId);
  const market = state.ports[request.portId]?.market[request.goodId];
  const stock = market?.stock ?? 0;
  const rejected = (reason: RejectReason): TradeQuote => ({
    ok: false,
    reason,
    batches: [],
    total: 0,
    avgUnitPrice: 0,
    stockAfter: stock,
    holdAfter: hold,
  });

  if (
    location.kind !== 'port' ||
    location.portId !== request.portId
  )
    return rejected('not_in_port');
  if (!port || !market) return rejected('unknown_port');
  const captain = state.captains[actor?.captain.id ?? state.playerCaptainId];
  if (captain && portAccess(captain, port.nation, data.balance.progression) === 'closed')
    return rejected('port_closed');
  if (!good) return rejected('unknown_good');
  if (!Number.isSafeInteger(request.qty) || request.qty <= 0)
    return rejected('invalid_qty');

  if (request.side === 'buy' && data.skills?.length) {
    const level = state.captains[actor?.captain.id ?? state.playerCaptainId]?.skills.trading?.level ?? 1;
    const maximum = availableTradeCategory(level);
    if (good.category > maximum) return rejected('skill_level_low');
  }

  const buying = request.side === 'buy';
  if (buying && !port.market[good.id]?.sells)
    return rejected('good_not_sold_here');
  if (buying && request.qty > stock) return rejected('not_enough_stock');
  if (buying) {
    const shipDef = data.ships.find((item) => item.id === ship.typeId);
    if (!shipDef) throw new RangeError(`Unknown ship type: ${ship.typeId}`);
    const holdMax = statValue(state, data, actor?.captain.id ?? state.playerCaptainId,
      'ship.hold', shipDef.hold).value;
    if (hold + request.qty * good.weight > holdMax)
      return rejected('hold_full');
  } else if (
    ship.cargo.reduce(
      (sum, lot) => sum + (lot.goodId === good.id ? lot.qty : 0),
      0,
    ) < request.qty
  ) {
    return rejected('not_enough_cargo');
  }

  const batches: TradeQuote['batches'] = [];
  let remaining = request.qty;
  let runningStock = stock;
  let total = 0;
  while (remaining > 0) {
    const batchSize = statValue(state, data, actor?.captain.id ?? state.playerCaptainId,
      'trade.batchSize', data.balance.batchSize).value;
    const quantity = Math.min(remaining, batchSize);
    const price = unitPrice(data, port.id, good.id, runningStock, request.side,
      state, actor?.captain.id);
    batches.push({ qty: quantity, unitPrice: price });
    total += quantity * price;
    runningStock += buying ? -quantity : quantity;
    remaining -= quantity;
  }
  if (buying && total > silver)
    return rejected('not_enough_silver');

  const quote: TradeQuote = {
    ok: true,
    batches,
    total,
    avgUnitPrice: total / request.qty,
    stockAfter: runningStock,
    holdAfter: hold + (buying ? request.qty : -request.qty) * good.weight,
  };
  if (!buying) {
    let quantityLeft = request.qty;
    let cost = 0;
    for (const lot of ship.cargo) {
      if (lot.goodId !== good.id || quantityLeft === 0) continue;
      const taken = Math.min(quantityLeft, lot.qty);
      cost += Math.round((lot.totalCost * taken) / lot.qty);
      quantityLeft -= taken;
    }
    quote.profit = total - cost;
  }
  return quote;
}

/** Applies one day's market noise, restocking, and seven-day price history. */
export function advanceMarkets(state: WorldState, data: GameData): void {
  const { noise, restockRate } = data.balance;
  for (const port of data.ports) {
    for (const good of data.goods) {
      const market = state.ports[port.id]?.market[good.id];
      if (!market)
        throw new RangeError(`Missing market state: ${port.id}/${good.id}`);
      if (chance(state.rng.market, noise.chance)) {
        market.stock = Math.max(
          0,
          market.stock +
            Math.round(
              market.target *
                uniform(state.rng.market, -noise.amplitude, noise.amplitude),
            ),
        );
      }
      if (chance(state.rng.market, noise.shockChance)) {
        const range = chance(state.rng.market, 0.5)
          ? noise.shockLow
          : noise.shockHigh;
        market.stock = Math.round(
          market.stock * uniform(state.rng.market, ...range),
        );
      }
      const difference = market.target - market.stock;
      const adjustment =
        Math.trunc(difference * restockRate) || Math.sign(difference);
      market.stock += adjustment;
      market.history.push(
        unitPrice(data, port.id, good.id, market.stock, 'sell'),
      );
      if (market.history.length > 7) market.history.shift();
    }
  }
}
