import { z } from 'zod';

const id = z.string().min(1);
const whole = z.number().int().nonnegative();
const positive = z.number().int().positive();
const fraction = z.number().finite().min(0).max(1);
const pair = z.tuple([z.number().finite(), z.number().finite()]);
const latitude = z.number().finite().min(-90).max(90);
const longitude = z.number().finite().min(-180).max(180);

export const GoodDefSchema = z.strictObject({
  id,
  category: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  basePrice: positive,
  weight: z.literal(1),
});

export const PopulationDefSchema = z.strictObject({
  traderPerPort: z.number().int().nonnegative(),
  minTradeMarginRatio: fraction,
  tradeQtyPerVoyage: positive,
  names: z.strictObject({
    given: z.array(z.string().min(1)).min(1),
    family: z.array(z.string().min(1)).min(1),
  }),
});
export type PopulationDef = z.infer<typeof PopulationDefSchema>;

const marketEntry = z.strictObject({
  role: z.enum(['producer', 'neutral', 'consumer']),
  target: positive,
  sells: z.boolean(),
});

export const SourcePortDefSchema = z.strictObject({
  id,
  lat: latitude,
  lon: longitude,
  anchorage: z
    .strictObject({ x: z.number().finite(), y: z.number().finite() })
    .optional(),
  exitHeading: z.number().finite().min(0).lt(360).optional(),
  nation: z.enum([
    'neutral',
    'italian',
    'spanish',
    'french',
    'portuguese',
    'ottoman',
  ]),
  provisionPrice: positive,
  crewHirePrice: positive,
  market: z.record(id, marketEntry),
});

export const PortDefSchema = SourcePortDefSchema.safeExtend({
  anchorage: z.strictObject({ x: z.number().finite(), y: z.number().finite() }),
  exitHeading: z.number().finite().min(0).lt(360),
});

export const ShipDefSchema = z
  .strictObject({
    id,
    vmaxKn: z.number().finite().positive(),
    hold: positive,
    crewMin: positive,
    crewMax: positive,
    turnDegPerTick: z.number().finite().positive(),
    hull: positive,
    sailHp: positive,
    gunsPerSide: whole,
    armor: whole,
    tier: whole,
    price: whole,
    navigation: positive,
    shipyards: z.array(id),
  })
  .refine((ship) => ship.crewMax >= ship.crewMin, {
    message: 'crewMax must be at least crewMin',
    path: ['crewMax'],
  });

const sourceRegion = z.strictObject({
  id,
  lat: latitude,
  lon: longitude,
  prevailingFromDeg: z.number().finite().min(0).lt(360),
  spreadDeg: z.number().finite().min(0).max(180),
});

export const SourceWindDefSchema = z.strictObject({
  regions: z.array(sourceRegion).min(1),
  changeEveryDays: z.tuple([positive, positive]),
  transitionTicks: positive,
});

export const WindDefSchema = SourceWindDefSchema.safeExtend({
  regions: z
    .array(
      sourceRegion.extend({
        x: z.number().finite(),
        y: z.number().finite(),
      }),
    )
    .min(1),
});

export const BalanceSchema = z.strictObject({
  startPortId: id,
  startSilver: whole,
  startCrew: positive,
  startProvisions: whole,
  startMorale: whole,
  goalSilver: positive,
  pinnacePrice: positive,
  duty: fraction,
  sellFactor: fraction,
  modifierLimits: z.record(z.string(), z.strictObject({
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
  })),
  batchSize: positive,
  marketTargets: z.strictObject({ producer: positive, consumer: positive, neutral: positive }),
  roleMul: z.strictObject({
    producer: z.number().finite().positive(),
    neutral: z.number().finite().positive(),
    consumer: z.number().finite().positive(),
  }),
  deficitClamp: pair,
  restockRate: fraction,
  noise: z.strictObject({
    chance: fraction,
    amplitude: fraction,
    shockChance: fraction,
    shockLow: pair,
    shockHigh: pair,
  }),
  initialStockSpread: pair,
  windCurve: z.array(pair).min(2),
  crewCurveExponent: z.number().finite().positive(),
  crewBelowMinFactor: fraction,
  overload: z.strictObject({ freeUntil: fraction, minFactor: fraction }),
  starvingSpeedFactor: fraction,
  inertia: fraction,
  portEnterRadiusKm: z.number().finite().positive(),
  waypointRadiusKm: z.number().finite().positive(),
  tacking: z.strictObject({
    triggerDeg: z.number().finite().positive(),
    tackDeg: z.number().finite().positive(),
    maxOffsetKm: z.number().finite().positive(),
    coastLookaheadKm: z.number().finite().positive(),
  }),
  provisionsPerTickUnit: positive,
  starvingMoralePerDay: positive,
  desertionRatePerDay: fraction,
  provisionSellFactor: fraction,
  voyageProvisionReserve: fraction,
  skills: z.strictObject({ masterLimit: positive, renounceCost: positive }),
  progression: z.strictObject({
    famePerVoyageProfit: positive,
    friendshipPerTurnover: positive,
    friendshipMin: z.number().int(),
    friendshipMax: z.number().int(),
    neutralDuty: fraction,
    titleFeeFactor: positive,
    stageMaxTitle: positive,
    firstShipTierTitle: positive,
    titleShipyardDiscount: fraction,
    titles: z.array(whole).length(10),
    donationCost: positive,
    donationHighFriendship: z.number().int(),
    donationHighMultiplier: positive,
    donationWeeklyLimit: positive,
    friendshipBands: z.array(z.strictObject({
      min: z.number().int(), max: z.number().int(), duty: fraction.nullable(),
      service: z.enum(['closed', 'limited', 'normal', 'nation', 'ally']),
      shipyardDiscount: fraction,
    })).length(5),
    capitals: z.record(id, id),
  }),
});

const statEffect = z.strictObject({
  stat: id,
  op: z.enum(['add', 'mul']),
  value: z.number().finite(),
});

export const SkillDefSchema = z.strictObject({
  id,
  startsUnlocked: z.boolean(),
  teachers: z.array(id),
  apprenticeCap: z.literal(30),
  masterCap: z.literal(100),
  perLevel: z.array(statEffect),
  abilities: z.array(id),
});

export const AbilityDefSchema = z.strictObject({
  id,
  skillId: id,
  requiredLevel: positive,
  cost: positive,
  tags: z.array(id),
  passive: z.array(statEffect).optional(),
});

const xpFormula = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('field'), field: id, div: z.number().finite().positive(), min: z.number().finite().optional() }),
  z.strictObject({ kind: z.literal('const'), value: z.number().finite().nonnegative() }),
  z.strictObject({ kind: z.literal('table'), field: id, values: z.record(z.string(), z.number().finite().nonnegative()) }),
]);

export const XpRuleSchema = z.strictObject({
  event: id,
  skill: id.optional(),
  shipBranch: z.enum(['maneuverability', 'armament', 'construction']).optional(),
  formula: xpFormula,
  mulIf: z.array(z.strictObject({ cond: z.record(z.string(), z.unknown()), mul: z.number().finite().nonnegative() })).optional(),
});

export const SourceGameDataSchema = z
  .strictObject({
    goods: z.array(GoodDefSchema).min(1),
    ports: z.array(SourcePortDefSchema).min(1),
    ship: ShipDefSchema,
    ships: z.array(ShipDefSchema).length(4),
    wind: SourceWindDefSchema,
    balance: BalanceSchema,
    skills: z.array(SkillDefSchema).length(18),
    abilities: z.array(AbilityDefSchema),
    xpRules: z.array(XpRuleSchema),
    population: PopulationDefSchema.optional(),
  })
  .superRefine((data, ctx) => {
    const goodIds = new Set<string>();
    for (const [index, good] of data.goods.entries()) {
      if (goodIds.has(good.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['goods', index, 'id'],
          message: 'duplicate good id',
        });
      }
      goodIds.add(good.id);
    }
    const portIds = new Set<string>();
    for (const [index, port] of data.ports.entries()) {
      if (portIds.has(port.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['ports', index, 'id'],
          message: 'duplicate port id',
        });
      }
      portIds.add(port.id);
      for (const goodId of goodIds) {
        if (!(goodId in port.market)) {
          ctx.addIssue({
            code: 'custom',
            path: ['ports', index, 'market', goodId],
            message: 'missing good',
          });
        }
      }
      for (const marketGoodId of Object.keys(port.market)) {
        if (!goodIds.has(marketGoodId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['ports', index, 'market', marketGoodId],
            message: 'unknown good',
          });
        }
      }
    }
    for (const goodId of goodIds) {
      if (!data.ports.some((port) => port.market[goodId]?.sells)) {
        ctx.addIssue({
          code: 'custom',
          path: ['goods', goodId],
          message: 'no port sells this good',
        });
      }
    }
    const shipIds = new Set<string>();
    if (data.ships[0]?.id !== data.ship.id)
      ctx.addIssue({ code: 'custom', path: ['ships', 0], message: 'starting ship mismatch' });
    for (const [index, ship] of data.ships.entries()) {
      if (shipIds.has(ship.id)) ctx.addIssue({ code: 'custom', path: ['ships', index, 'id'], message: 'duplicate ship id' });
      shipIds.add(ship.id);
      for (const yard of ship.shipyards) if (!portIds.has(yard))
        ctx.addIssue({ code: 'custom', path: ['ships', index, 'shipyards'], message: 'unknown shipyard port' });
    }
    if (!portIds.has(data.balance.startPortId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['balance', 'startPortId'],
        message: 'unknown start port',
      });
    }
    if (
      data.balance.startCrew > data.ship.crewMax ||
      data.balance.startCrew < data.ship.crewMin
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['balance', 'startCrew'],
        message: 'starting crew outside ship limits',
      });
    }
    if (data.balance.startProvisions > data.ship.hold) {
      ctx.addIssue({
        code: 'custom',
        path: ['balance', 'startProvisions'],
        message: 'starting provisions exceed hold',
      });
    }
    const skillIds = new Set(data.skills.map((skill) => skill.id));
    const abilityIds = new Set(data.abilities.map((ability) => ability.id));
    if (skillIds.size !== data.skills.length)
      ctx.addIssue({ code: 'custom', path: ['skills'], message: 'duplicate skill id' });
    if (abilityIds.size !== data.abilities.length)
      ctx.addIssue({ code: 'custom', path: ['abilities'], message: 'duplicate ability id' });
    for (const [index, skill] of data.skills.entries()) {
      for (const teacher of skill.teachers) if (!portIds.has(teacher))
        ctx.addIssue({ code: 'custom', path: ['skills', index, 'teachers'], message: 'unknown teacher port' });
      for (const ability of skill.abilities) if (!abilityIds.has(ability))
        ctx.addIssue({ code: 'custom', path: ['skills', index, 'abilities'], message: 'unknown ability' });
    }
    for (const [index, ability] of data.abilities.entries()) {
      if (!skillIds.has(ability.skillId) ||
        !data.skills.find((skill) => skill.id === ability.skillId)?.abilities.includes(ability.id))
        ctx.addIssue({ code: 'custom', path: ['abilities', index, 'skillId'], message: 'ability skill mismatch' });
    }
    for (const [index, rule] of data.xpRules.entries()) if (rule.skill && !skillIds.has(rule.skill))
      ctx.addIssue({ code: 'custom', path: ['xpRules', index, 'skill'], message: 'unknown skill' });
  });

export type GoodDef = z.infer<typeof GoodDefSchema>;
export type SourcePortDef = z.infer<typeof SourcePortDefSchema>;
export type PortDef = z.infer<typeof PortDefSchema>;
export type ShipDef = z.infer<typeof ShipDefSchema>;
export type SourceWindDef = z.infer<typeof SourceWindDefSchema>;
export type WindDef = z.infer<typeof WindDefSchema>;
export type Balance = z.infer<typeof BalanceSchema>;
export type SkillDef = z.infer<typeof SkillDefSchema>;
export type AbilityDef = z.infer<typeof AbilityDefSchema>;
export type XpRule = z.infer<typeof XpRuleSchema>;
