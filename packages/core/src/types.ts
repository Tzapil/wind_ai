import type {
  Balance,
  GoodDef,
  PortDef,
  ShipDef,
  WindDef,
  SkillDef,
  AbilityDef,
  XpRule,
  PopulationDef,
} from './data/schemas.js';

export type GoodId = string;
export type PortId = string;
export type CaptainId = string;
export type ShipId = string;
export type NationId = string;
export type SkillId = string;
export type AbilityId = string;
export type ItemId = string;
export type CaptainSlot = string;
export type ShipSlot = string;
export type AmmoId = string;
export type RngState = [number, number, number, number];
export type AgentId = string;

export interface NavGrid {
  cellKm: number;
  width: number;
  height: number;
  originX: number;
  originY: number;
  bits: Uint8Array;
  pathGrid?: NavGrid;
}

export interface GameData {
  goods: GoodDef[];
  ports: PortDef[];
  ships: ShipDef[];
  wind: WindDef;
  balance: Balance;
  nav: NavGrid;
  skills?: SkillDef[];
  abilities?: AbilityDef[];
  xpRules?: XpRule[];
  population?: PopulationDef;
}

export interface Agent {
  id: AgentId;
  role: 'trader';
  captainId: CaptainId;
  shipId: ShipId;
  homePortId: PortId;
  lod: 'far' | 'near';
  far: { path: { x: number; y: number }[]; seg: number; segProgressKm: number; avgSpeedKn: number } | null;
  plan: { kind: 'idle' } | { kind: 'trade'; destinationPortId: PortId };
  behavior: 'sail';
  spawnedAtTick: number;
  lastLodTick: number;
}

export interface WorldState {
  schemaVersion: 6 | 7 | 8 | 9 | 10 | 11;
  seed: number;
  tick: number;
  rng: { wind: RngState; market: RngState; misc: RngState; agents: RngState };
  wind: {
    regions: Record<
      string,
      {
        fromDeg: number;
        targetFromDeg: number;
        transitionLeft: number;
        nextChangeDay: number;
      }
    >;
  };
  ports: Record<
    PortId,
    {
      market: Record<
        GoodId,
        { stock: number; target: number; history: number[] }
      >;
    }
  >;
  player: PlayerState;
  captains: Record<CaptainId, Captain>;
  ships: Record<ShipId, Ship>;
  agents: Record<AgentId, Agent>;
  traffic: Record<string, number>;
  playerCaptainId: CaptainId;
  nextId: number;
  goals: { pinnaceSavingsReached: boolean };
  stats: Stats;
}

export interface PlayerState {
  name: string;
  silver: number;
  location: { kind: 'port'; portId: PortId } | { kind: 'sea' };
  ship: ShipState;
  notes: Record<PortId, PriceNote>;
}

/** Shared identity and progression for player and non-player captains. */
export interface Captain {
  id: CaptainId;
  kind: 'player' | 'named' | 'generic';
  nameKey: string | null;
  name: string;
  portrait: null | Record<string, string>;
  nationId: NationId;
  silver: number;
  shipId: ShipId | null;
  skills: Record<SkillId, { level: number; xp: number; master: boolean; maxLevel: number }>;
  sailedKm: number;
  abilities: AbilityId[];
  abilityPoints: number;
  fame: number;
  infamy: number;
  pirateFame: number;
  titleLevel: number;
  friendship: Record<NationId, number>;
  turnoverRemainder: Record<NationId, number>;
  tradeFameVoyageIndex: number;
  tradeFameAwarded: number;
  donationWeek: number;
  donationPoints: number;
  health: number;
  energy: number;
  equipment: Partial<Record<CaptainSlot, ItemId>>;
  inventory: ItemId[];
  location: PlayerState['location'];
  notes: Record<PortId, PriceNote>;
  stats: Stats;
  modVersion: number;
}

/** Physical vessel, independently owned and addressed by its stable ID. */
export interface Ship extends ShipState {
  id: ShipId;
  name: string;
  xp: { maneuverability: number; armament: number; construction: number };
  ownerId: CaptainId;
  refitLevel: number;
  nav: ShipNav;
  slots: Partial<Record<ShipSlot, ItemId>>;
  ammo: Record<AmmoId, number>;
  combatZoneId: string | null;
  timeScale: number;
  paint: { hull: string; sails: string } | null;
  modVersion: number;
}

export type ShipNav = Pick<
  ShipState,
  | 'x' | 'y' | 'heading' | 'speedKn' | 'sails' | 'anchored'
  | 'steer' | 'route' | 'routePortId' | 'routeLegStart' | 'tackSide' | 'aground'
>;

export interface ShipState {
  typeId: string;
  x: number;
  y: number;
  heading: number;
  speedKn: number;
  sails: 0 | 1 | 2;
  anchored: boolean;
  steer: -1 | 0 | 1;
  route: { x: number; y: number }[];
  routePortId: PortId | null;
  routeLegStart: { x: number; y: number } | null;
  tackSide: -1 | 0 | 1;
  aground: boolean;
  crew: number;
  morale: number;
  provisions: number;
  provisionAcc: number;
  provisionsExhausted: boolean;
  starvingDays: number;
  cargo: CargoLot[];
  hull: number;
  sailHp: number;
}

export interface CargoLot {
  goodId: GoodId;
  qty: number;
  originPortId: PortId;
  totalCost: number;
}

export interface PriceNote {
  seenAtTick: number;
  goods: Record<GoodId, { buy: number | null; sell: number }>;
}

export interface Stats {
  voyages: {
    fromPortId: PortId;
    toPortId: PortId | null;
    tradeGoodId?: GoodId | undefined;
    startTick: number;
    endTick: number | null;
    profit: number;
  }[];
  totalProfit: number;
  tradesCount: number;
}

export type Command =
  | { type: 'SetCourseToPoint'; x: number; y: number }
  | { type: 'SetCourseToPort'; portId: PortId }
  | { type: 'ClearCourse' }
  | { type: 'SetSails'; level: 0 | 1 | 2 }
  | { type: 'Steer'; dir: -1 | 0 | 1 }
  | { type: 'ToggleAnchor' }
  | { type: 'LeavePort' }
  | { type: 'BuyGoods'; goodId: GoodId; qty: number }
  | { type: 'SellGoods'; goodId: GoodId; qty: number }
  | { type: 'HireCrew'; count: number }
  | { type: 'DismissCrew'; count: number }
  | { type: 'BuyProvisions'; qty: number }
  | { type: 'SellProvisions'; qty: number }
  | { type: 'BuyAbility'; abilityId: AbilityId }
  | { type: 'BecomeMaster'; skillId: SkillId }
  | { type: 'RenounceMaster'; skillId: SkillId }
  | { type: 'ChooseNation'; nationId: NationId }
  | { type: 'ClaimTitle' }
  | { type: 'DonateToTreasury'; points: number }
  | { type: 'BuyShip'; shipTypeId: string; name: string }
  | { type: 'RenameShip'; name: string }
  | { type: 'DevTeleport'; portId: PortId }
  | { type: 'DevAddSilver'; amount: number }
  | { type: 'DevSetWind'; regionId: string; fromDeg: number }
  | { type: 'DevSetSpeedBonus'; enabled: boolean };

export type RejectReason =
  | 'not_in_port'
  | 'in_port'
  | 'not_enough_silver'
  | 'not_enough_stock'
  | 'not_enough_cargo'
  | 'hold_full'
  | 'good_not_sold_here'
  | 'crew_limit'
  | 'crew_below_one'
  | 'invalid_qty'
  | 'unreachable'
  | 'unknown_port'
  | 'unknown_good'
  | 'skill_locked'
  | 'skill_level_low'
  | 'ability_owned'
  | 'not_enough_ability_points'
  | 'no_teacher'
  | 'master_limit'
  | 'not_master'
  | 'nation_already_chosen'
  | 'invalid_nation'
  | 'wrong_capital'
  | 'fame_too_low'
  | 'max_title'
  | 'port_closed'
  | 'service_unavailable'
  | 'donation_limit'
  | 'unknown_ship_type'
  | 'ship_not_sold_here'
  | 'navigation_too_low'
  | 'title_too_low'
  | 'sell_excess_cargo'
  | 'crew_too_large'
  | 'dev_disabled'
  | 'invalid_command'
  | 'not_implemented';

export type Tag =
  | 'trade'
  | 'navigation'
  | 'exploration'
  | 'gunnery'
  | 'melee'
  | 'defense'
  | 'piracy';

export type GameEvent =
  | { type: 'DayStarted'; day: number }
  | { type: 'WindChanged'; regionId: string; fromDeg: number }
  | { type: 'PortEntered'; portId: PortId }
  | { type: 'PortLeft'; portId: PortId }
  | { type: 'PortDenied'; portId: PortId }
  | { type: 'CourseSet'; waypoints: number; distanceKm: number }
  | { type: 'CourseUnreachable' }
  | { type: 'Arrived' }
  | { type: 'RanAground' }
  | {
      type: 'TradeExecuted';
      portId: PortId;
      goodId: GoodId;
      side: 'buy' | 'sell';
      qty: number;
      total: number;
    }
  | {
      type: 'TradeProfit';
      portId: PortId;
      goodId: GoodId;
      qty: number;
      profit: number;
      originPortId: PortId;
      tags: Tag[];
    }
  | { type: 'CrewHired'; count: number; cost: number }
  | { type: 'CrewDismissed'; count: number }
  | { type: 'CrewDeserted'; count: number }
  | { type: 'ProvisionsBought'; qty: number; cost: number }
  | { type: 'ProvisionsSold'; qty: number; revenue: number }
  | { type: 'ProvisionsExhausted' }
  | { type: 'DistanceSailed'; km: number; inStorm: boolean }
  | { type: 'LandingCompleted' }
  | { type: 'CannonHit' }
  | { type: 'ShipSunk' }
  | { type: 'BoardedShip' }
  | { type: 'SkillLeveled'; skillId: SkillId; level: number }
  | { type: 'AbilityBought'; abilityId: AbilityId; cost: number }
  | { type: 'MasteryChanged'; skillId: SkillId; master: boolean }
  | { type: 'NationChosen'; nationId: NationId }
  | { type: 'TitleClaimed'; level: number; fee: number }
  | { type: 'TreasuryDonated'; nationId: NationId; points: number; cost: number }
  | { type: 'ShipBought'; shipTypeId: string; name: string; price: number; tradeIn: number }
  | { type: 'ShipRenamed'; name: string }
  | { type: 'FameChanged'; amount: number; total: number }
  | { type: 'FriendshipChanged'; nationId: NationId; amount: number; total: number }
  | { type: 'QuestCompleted'; fame: number; nationId: NationId | null; friendship: number }
  | { type: 'GoalReached'; goalId: 'pinnace_savings' }
  | { type: 'CommandRejected'; command: Command['type']; reason: RejectReason };

export interface QuoteRequest {
  portId: PortId;
  goodId: GoodId;
  side: 'buy' | 'sell';
  qty: number;
}
export interface TradeQuote {
  ok: boolean;
  reason?: RejectReason;
  batches: { qty: number; unitPrice: number }[];
  total: number;
  avgUnitPrice: number;
  stockAfter: number;
  holdAfter: number;
  profit?: number;
}
export interface VoyageEstimate {
  reachable: boolean;
  distanceKm: number;
  days: number;
  provisionsNeeded: number;
}
export interface SaveFile {
  format: 'poputnogo-vetra-save';
  schemaVersion: number;
  gameVersion: string;
  savedAt: string;
  seed: number;
  state: unknown;
}
