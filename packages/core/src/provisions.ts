import type { Command, GameData, GameEvent, WorldState } from './types.js';
import { TICKS_PER_DAY } from './time.js';
import { actorForShip, playerShipId } from './actors.js';
import { statValue } from './modifiers.js';
import { portAccess } from './progression.js';

type PortCommand = Extract<
  Command,
  { type: 'HireCrew' | 'DismissCrew' | 'BuyProvisions' | 'SellProvisions' }
>;

function reject(
  command: PortCommand,
  reason: Extract<GameEvent, { type: 'CommandRejected' }>['reason'],
): GameEvent {
  return { type: 'CommandRejected', command: command.type, reason };
}

/** Applies a crew or provision transaction at the current port. */
export function applyPortCommand(
  state: WorldState,
  command: PortCommand,
  data: GameData,
  shipId: string = playerShipId(state),
): GameEvent {
  const { captain, ship } = actorForShip(state, shipId);
  const location = captain.location;
  if (location.kind !== 'port') return reject(command, 'not_in_port');
  const port = data.ports.find((item) => item.id === location.portId);
  const def = data.ships.find((item) => item.id === ship.typeId);
  if (!port) return reject(command, 'unknown_port');
  if (portAccess(captain, port.nation, data.balance.progression) === 'closed')
    return reject(command, 'port_closed');
  if (!def)
    throw new RangeError(`Unknown ship type: ${ship.typeId}`);
  switch (command.type) {
    case 'HireCrew': {
      if (ship.crew + command.count > def.crewMax)
        return reject(command, 'crew_limit');
      const cost = command.count * port.crewHirePrice;
      if (captain.silver < cost)
        return reject(command, 'not_enough_silver');
      captain.silver -= cost;
      ship.crew += command.count;
      return { type: 'CrewHired', count: command.count, cost };
    }
    case 'DismissCrew':
      if (ship.crew - command.count < 1)
        return reject(command, 'crew_below_one');
      ship.crew -= command.count;
      return { type: 'CrewDismissed', count: command.count };
    case 'BuyProvisions': {
      const cargo = ship.cargo.reduce((sum, lot) => sum + lot.qty, 0);
      const holdMax = statValue(state, data, captain.id, 'ship.hold', def.hold).value;
      if (cargo + ship.provisions + command.qty > holdMax)
        return reject(command, 'hold_full');
      const cost = command.qty * port.provisionPrice;
      if (captain.silver < cost)
        return reject(command, 'not_enough_silver');
      captain.silver -= cost;
      ship.provisions += command.qty;
      ship.provisionsExhausted = false;
      return { type: 'ProvisionsBought', qty: command.qty, cost };
    }
    case 'SellProvisions': {
      if (ship.provisions < command.qty)
        return reject(command, 'not_enough_cargo');
      const revenue =
        command.qty *
        Math.floor(port.provisionPrice * data.balance.provisionSellFactor);
      ship.provisions -= command.qty;
      captain.silver += revenue;
      return { type: 'ProvisionsSold', qty: command.qty, revenue };
    }
  }
}

/** Returns whole days of food at full sails with the current crew. */
export function provisionDays(
  state: WorldState,
  data: Pick<GameData, 'balance'>,
  shipId?: string,
): number {
  const ship = shipId ? actorForShip(state, shipId).ship : state.player.ship;
  const captainId = shipId ? actorForShip(state, shipId).captain.id : state.playerCaptainId;
  const consumption = statValue(state, data, captainId, 'provisions.consumption', 1).value;
  const crewDaysPerUnit =
    data.balance.provisionsPerTickUnit / (TICKS_PER_DAY * 2);
  if (consumption === 0) return Infinity;
  return Math.floor(
    (ship.provisions * crewDaysPerUnit) / (ship.crew * consumption),
  );
}

/** Applies the daily morale cost of being hungry at sea. */
export function advanceStarvation(state: WorldState, data: GameData, shipId: string = playerShipId(state)): void {
  const { captain, ship } = actorForShip(state, shipId);
  if (captain.location.kind !== 'sea' || ship.provisions > 0) return;
  ship.starvingDays += 1;
  ship.morale = Math.max(0, ship.morale - data.balance.starvingMoralePerDay);
}

/** Consumes food after navigation; port ticks never consume food. */
export function advanceProvisions(
  state: WorldState,
  data: GameData,
  dt = 1,
  shipId: string = playerShipId(state),
): GameEvent[] {
  const { captain, ship } = actorForShip(state, shipId);
  if (captain.location.kind !== 'sea') return [];
  const consumption = statValue(state, data, captain.id, 'provisions.consumption', 1).value;
  ship.provisionAcc +=
    ship.crew * (ship.sails === 0 || ship.anchored ? 1 : 2) * dt * consumption;
  const events: GameEvent[] = [];
  while (ship.provisionAcc >= data.balance.provisionsPerTickUnit) {
    ship.provisionAcc -= data.balance.provisionsPerTickUnit;
    if (ship.provisions > 0) {
      ship.provisions -= 1;
    } else if (!ship.provisionsExhausted) {
      ship.provisionsExhausted = true;
      events.push({ type: 'ProvisionsExhausted' });
    }
  }
  return events;
}

/** Applies desertion on arrival and resets the hunger-day counter. */
export function resolveDesertion(
  state: WorldState,
  data: GameData,
  shipId: string = playerShipId(state),
): GameEvent[] {
  const { ship } = actorForShip(state, shipId);
  if (ship.starvingDays === 0) return [];
  const departures = Math.min(
    ship.crew - 1,
    Math.max(
      1,
      Math.round(
        ship.crew * data.balance.desertionRatePerDay * ship.starvingDays,
      ),
    ),
  );
  ship.starvingDays = 0;
  if (departures === 0) return [];
  ship.crew -= departures;
  return [{ type: 'CrewDeserted', count: departures }];
}
