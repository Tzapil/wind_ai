import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  BalanceSchema,
  SkillDefSchema,
  AbilityDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
  estimateVoyage,
  overloadMultiplier,
  parseNavGrid,
  provisionDays,
  statValue,
} from '@poputnogo-vetra/core';
import type { GameData } from '@poputnogo-vetra/core';
import balanceJson from '../../../../data/balance.json';
import skillsJson from '../../../../data/skills.json';
import abilitiesJson from '../../../../data/abilities.json';
import portsJson from '../../../../data/ports.json';
import shipsJson from '../../../../data/ships.json';
import { formatNumber, formatSilver } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';

const ports = portsJson;
const ships = ShipDefSchema.array().parse(shipsJson);
const balance = BalanceSchema.parse(balanceJson);
let dataRequest: Promise<GameData> | null = null;

function loadData(): Promise<GameData> {
  dataRequest ??= Promise.all([
    fetch('/data/ports.json'),
    fetch('/data/wind.json'),
    fetch('/data/navgrid.bin'),
  ])
    .then(async ([portsResponse, windResponse, gridResponse]) => {
      if (!portsResponse!.ok || !windResponse!.ok || !gridResponse!.ok)
        throw new Error('Voyage data unavailable');
      const [portsData, windData, gridData] = await Promise.all([
        portsResponse!.json() as Promise<unknown>,
        windResponse!.json() as Promise<unknown>,
        gridResponse!.arrayBuffer(),
      ]);
      return {
        goods: [],
        ports: PortDefSchema.array().parse(portsData),
        ships,
        wind: WindDefSchema.parse(windData),
        balance,
        skills: skillsJson.map((item) => SkillDefSchema.parse(item)),
        abilities: abilitiesJson.map((item) => AbilityDefSchema.parse(item)),
        nav: parseNavGrid(new Uint8Array(gridData)),
      };
    })
    .catch((error: unknown) => {
      dataRequest = null;
      throw error;
    });
  return dataRequest;
}

function amount(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}

export function PierScreen({
  portId,
  store,
  mode = 'pier',
}: {
  portId: string;
  store: ClientStore;
  mode?: 'pier' | 'voyage';
}) {
  const state = store.snapshot.value?.state;
  const [data, setData] = useState<GameData | null>(null);
  const [navFailed, setNavFailed] = useState(false);
  const [destination, setDestination] = useState(
    ports.find((port) => port.id !== portId)?.id ?? '',
  );
  const [crewCount, setCrewCount] = useState(1);
  const [provisionQty, setProvisionQty] = useState(1);

  useEffect(() => {
    if (mode !== 'voyage') return;
    let active = true;
    void loadData().then(
      (loaded) => {
        if (active) setData(loaded);
      },
      () => {
        if (active) setNavFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [mode]);

  const estimateShip = state?.player.ship;
  const estimateCargo = estimateShip?.cargo.reduce(
    (sum, lot) => sum + lot.qty,
    0,
  );
  const windSignature = JSON.stringify(state?.wind.regions);
  const estimate = useMemo(
    () => (state && data ? estimateVoyage(state, data, destination) : null),
    [
      data,
      destination,
      portId,
      estimateShip?.crew,
      estimateShip?.provisions,
      estimateCargo,
      windSignature,
    ],
  );
  if (!state) return null;
  const ship = state.player.ship;
  const shipDef = ships.find((item) => item.id === ship.typeId)!;
  const port = ports.find((candidate) => candidate.id === portId)!;
  const cargo = ship.cargo.reduce((sum, lot) => sum + lot.qty, 0);
  const holdMax = statValue(state, { balance }, state.playerCaptainId,
    'ship.hold', shipDef.hold).value;
  const consumption = statValue(state, { balance }, state.playerCaptainId,
    'provisions.consumption', 1).value;
  const freeHold = holdMax - cargo - ship.provisions;
  const buyQty = amount(provisionQty);
  const crewQty = amount(crewCount);
  const maxProvisions = holdMax - cargo;
  let targetProvisions = estimate?.reachable ? estimate.provisionsNeeded : 0;
  if (estimate?.reachable) {
    const currentLoadFactor = overloadMultiplier(ship, shipDef, balance, holdMax);
    for (
      let candidate = ship.provisions;
      candidate <= maxProvisions;
      candidate += 1
    ) {
      const projectedLoadFactor = overloadMultiplier(
        { ...ship, provisions: candidate },
        shipDef,
        balance,
        holdMax,
      );
      const needed = Math.ceil(
        (estimate.days *
          currentLoadFactor *
          ship.crew *
          (1 + balance.voyageProvisionReserve) * consumption) /
          (projectedLoadFactor * 10),
      );
      targetProvisions = needed;
      if (candidate >= needed) break;
    }
  }
  const shortfall = Math.max(0, targetProvisions - ship.provisions);
  const buyable = Math.min(
    shortfall,
    freeHold,
    Math.floor(state.player.silver / port.provisionPrice),
  );
  const provisionSellPrice = Math.floor(
    port.provisionPrice * balance.provisionSellFactor,
  );
  const affordableCrew = Math.floor(state.player.silver / port.crewHirePrice);
  const fullCrewShortfall = shipDef.crewMax - ship.crew;
  const leanCrewShortfall = Math.max(
    0,
    Math.ceil((shipDef.crewMax * 2) / 3) - ship.crew,
  );
  const fiveDayTarget = Math.ceil(
    (5 * 600 * 2 * ship.crew * consumption) / balance.provisionsPerTickUnit,
  );
  const fiveDayShortfall = Math.max(0, fiveDayTarget - ship.provisions);
  const fiveDayBuyable = Math.min(
    fiveDayShortfall,
    freeHold,
    Math.floor(state.player.silver / port.provisionPrice),
  );

  return (
    <section
      class={
        mode === 'voyage' ? 'pier-screen pier-screen-voyage' : 'pier-screen'
      }
      aria-label={t(mode === 'voyage' ? 'ui.pier.readiness' : 'ui.pier.title')}
    >
      {mode === 'pier' && (
        <>
          <div class="pier-panel">
            <h2>{t('ui.pier.crew')}</h2>
            <p>
              {t('ui.pier.crewCount', {
                current: ship.crew,
                maximum: shipDef.crewMax,
              })}
            </p>
            <p>
              {t('ui.pier.hirePrice', {
                price: formatSilver(port.crewHirePrice),
              })}
            </p>
            <p class="pier-hint">{t('ui.pier.crewHint')}</p>
            <label>
              {t('ui.pier.quantity')}
              <input
                type="number"
                min="1"
                step="1"
                value={crewCount}
                onInput={(event) =>
                  setCrewCount(Number(event.currentTarget.value))
                }
              />
            </label>
            <div class="pier-buttons">
              <button
                type="button"
                disabled={
                  ship.crew + crewQty > shipDef.crewMax ||
                  state.player.silver < crewQty * port.crewHirePrice
                }
                onClick={() =>
                  store.dispatch({ type: 'HireCrew', count: crewQty })
                }
              >
                {t('ui.pier.hire')}
              </button>
              <button
                type="button"
                disabled={ship.crew - crewQty < 1}
                onClick={() =>
                  store.dispatch({ type: 'DismissCrew', count: crewQty })
                }
              >
                {t('ui.pier.dismiss')}
              </button>
            </div>
            <div class="pier-buttons pier-quick-actions">
              <button
                type="button"
                disabled={
                  fullCrewShortfall <= 0 || fullCrewShortfall > affordableCrew
                }
                onClick={() =>
                  store.dispatch({ type: 'HireCrew', count: fullCrewShortfall })
                }
              >
                {t('ui.pier.hireFull')}
              </button>
              <button
                type="button"
                disabled={
                  leanCrewShortfall <= 0 || leanCrewShortfall > affordableCrew
                }
                onClick={() =>
                  store.dispatch({ type: 'HireCrew', count: leanCrewShortfall })
                }
              >
                {t('ui.pier.hireTwoThirds')}
              </button>
            </div>
          </div>
          <div class="pier-panel">
            <h2>{t('ui.pier.provisions')}</h2>
            <p>
              {t('ui.pier.provisionCount', {
                count: ship.provisions,
                days: provisionDays(state, { balance }),
              })}
            </p>
            <p>
              {t('ui.pier.provisionPrice', {
                buy: formatSilver(port.provisionPrice),
                sell: formatSilver(provisionSellPrice),
              })}
            </p>
            <p>
              {t('ui.pier.hold', {
                used: cargo + ship.provisions,
                maximum: holdMax,
              })}
            </p>
            <label>
              {t('ui.pier.quantity')}
              <input
                type="number"
                min="1"
                step="1"
                value={provisionQty}
                onInput={(event) =>
                  setProvisionQty(Number(event.currentTarget.value))
                }
              />
            </label>
            <div class="pier-buttons">
              <button
                type="button"
                disabled={
                  buyQty > freeHold ||
                  state.player.silver < buyQty * port.provisionPrice
                }
                onClick={() =>
                  store.dispatch({ type: 'BuyProvisions', qty: buyQty })
                }
              >
                {t('ui.pier.buy')}
              </button>
              <button
                type="button"
                disabled={buyQty > ship.provisions}
                onClick={() =>
                  store.dispatch({ type: 'SellProvisions', qty: buyQty })
                }
              >
                {t('ui.pier.sell')}
              </button>
            </div>
            <div class="pier-buttons pier-quick-actions">
              <button
                type="button"
                disabled={fiveDayShortfall === 0 || fiveDayBuyable === 0}
                onClick={() =>
                  store.dispatch({ type: 'BuyProvisions', qty: fiveDayBuyable })
                }
              >
                {t('ui.pier.buyFiveDays')}
              </button>
            </div>
          </div>
        </>
      )}
      {mode === 'voyage' && (
        <div class="pier-panel pier-readiness">
          <h2>{t('ui.pier.readiness')}</h2>
          <label>
            {t('ui.pier.destination')}
            <select
              value={destination}
              onChange={(event) => setDestination(event.currentTarget.value)}
            >
              {ports
                .filter((item) => item.id !== portId)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {t(`ports.${item.id}.name` as TranslationKey)}
                  </option>
                ))}
            </select>
          </label>
          {navFailed ? (
            <p role="alert">{t('ui.pier.routeError')}</p>
          ) : !estimate ? (
            <p>{t('ui.pier.calculating')}</p>
          ) : !estimate.reachable ? (
            <p>{t('ui.pier.unreachable')}</p>
          ) : (
            <>
              <p>
                {t('ui.pier.distance', {
                  distance: formatNumber(Math.round(estimate.distanceKm)),
                })}
              </p>
              <p>
                {t('ui.pier.days', {
                  days: formatNumber(Math.ceil(estimate.days)),
                })}
              </p>
              <p>
                {t('ui.pier.needed', {
                  needed: targetProvisions,
                  current: ship.provisions,
                })}
              </p>
              <button
                type="button"
                disabled={shortfall === 0 || buyable === 0}
                onClick={() =>
                  store.dispatch({ type: 'BuyProvisions', qty: buyable })
                }
              >
                {t('ui.pier.topUp')}
              </button>
              {shortfall > buyable && (
                <p class="pier-warning">
                  {t('ui.pier.topUpLimited', { count: buyable })}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
