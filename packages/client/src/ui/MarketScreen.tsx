import { useState } from 'preact/hooks';
import {
  BalanceSchema,
  SkillDefSchema,
  AbilityDefSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  quoteTrade,
  statValue,
  unitPrice,
} from '@poputnogo-vetra/core';
import type { RejectReason, WorldState } from '@poputnogo-vetra/core';
import goodsJson from '../../../../data/goods.json';
import portsJson from '../../../../data/ports.json';
import shipsJson from '../../../../data/ships.json';
import balanceJson from '../../../../data/balance.json';
import skillsJson from '../../../../data/skills.json';
import abilitiesJson from '../../../../data/abilities.json';
import { formatNumber, formatSilver } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';

const data = {
  goods: goodsJson.map((good) => GoodDefSchema.parse(good)),
  ports: portsJson.map((port) =>
    PortDefSchema.pick({ id: true, nation: true, market: true }).parse({
      id: port.id,
      nation: port.nation,
      market: port.market,
    }),
  ),
  ships: ShipDefSchema.array().parse(shipsJson),
  balance: BalanceSchema.parse(balanceJson),
  skills: skillsJson.map((item) => SkillDefSchema.parse(item)),
  abilities: abilitiesJson.map((item) => AbilityDefSchema.parse(item)),
};
const TICKS_PER_DAY = 600;

const goodName = (id: string) => t(`goods.${id}.name` as TranslationKey);
const portName = (id: string) => t(`ports.${id}.name` as TranslationKey);
const reasonText = (reason?: RejectReason) =>
  t(`ui.market.reject.${reason ?? 'invalid_qty'}` as TranslationKey);

function PriceHistory({ values }: { values: number[] }) {
  if (values.length === 0) return <span>{t('ui.market.noHistory')}</span>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(1, max - min);
  const points = values
    .map(
      (value, index) =>
        `${(index / Math.max(1, values.length - 1)) * 120},${32 - ((value - min) / range) * 28}`,
    )
    .join(' ');
  return (
    <svg viewBox="0 0 120 36" role="img" aria-label={t('ui.market.history')}>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        stroke-width="2"
      />
    </svg>
  );
}

export function TradeDialog({
  state,
  portId,
  goodId,
  side,
  onClose,
  onTrade,
}: {
  state: WorldState;
  portId: string;
  goodId: string;
  side: 'buy' | 'sell';
  onClose: () => void;
  onTrade: (qty: number) => void;
}) {
  const [qty, setQty] = useState(5);
  const good = data.goods.find((item) => item.id === goodId)!;
  const market = state.ports[portId]!.market[goodId]!;
  const cargoQty = state.player.ship.cargo
    .filter((lot) => lot.goodId === goodId)
    .reduce((sum, lot) => sum + lot.qty, 0);
  const used =
    state.player.ship.provisions +
    state.player.ship.cargo.reduce((sum, lot) => sum + lot.qty, 0);
  const holdMax = statValue(state, data, state.playerCaptainId,
    'ship.hold', data.ships[0]!.hold).value;
  const physicalMax =
    side === 'buy'
      ? Math.max(
          0,
          Math.min(
            market.stock,
            Math.floor((holdMax - used) / good.weight),
          ),
        )
      : cargoQty;
  let max = physicalMax;
  if (side === 'buy') {
    let low = 0;
    let high = physicalMax;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (quoteTrade(state, data, { portId, goodId, side, qty: middle }).ok)
        low = middle;
      else high = middle - 1;
    }
    max = low;
  }
  const selectedQty = Math.max(
    1,
    Math.min(Number.isFinite(qty) ? Math.floor(qty) : 1, Math.max(1, max)),
  );
  const quote = quoteTrade(state, data, {
    portId,
    goodId,
    side,
    qty: selectedQty,
  });
  const holdAfter = quote.ok
    ? quote.holdAfter
    : used + (side === 'buy' ? selectedQty : -selectedQty) * good.weight;
  const holdPercent = Math.min(100, (holdAfter / holdMax) * 100);
  const unavailable = max === 0 || !quote.ok;
  const notes = Object.entries(state.player.notes)
    .filter(([id, note]) => id !== portId && note.goods[goodId])
    .map(([id, note]) => ({
      id,
      days: Math.floor((state.tick - note.seenAtTick) / TICKS_PER_DAY),
      price: note.goods[goodId]!.sell,
    }));
  return (
    <div class="market-dialog-backdrop" onClick={onClose}>
      <section
        class="market-dialog hud-surface"
        role="dialog"
        aria-modal="true"
        aria-label={t('ui.market.tradeTitle', { good: goodName(goodId) })}
        onClick={(event) => event.stopPropagation()}
      >
        <div class="market-dialog-heading">
          <h2>{t('ui.market.tradeTitle', { good: goodName(goodId) })}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('ui.market.close')}
          >
            ×
          </button>
        </div>
        <div class="market-dialog-sides">
          <strong>
            {t(side === 'buy' ? 'ui.market.buy' : 'ui.market.sell')}
          </strong>
          <span>{t('ui.market.available', { count: max })}</span>
        </div>
        <label class="market-qty-label" for="trade-qty">
          {t('ui.market.quantity')}
        </label>
        <div class="market-qty-controls">
          <button
            type="button"
            disabled={max === 0}
            onClick={() => setQty(Math.max(1, selectedQty - 1))}
          >
            {t('ui.market.minusOne')}
          </button>
          <button
            type="button"
            onClick={() =>
              setQty(Math.max(1, selectedQty - data.balance.batchSize))
            }
          >
            −{data.balance.batchSize}
          </button>
          <input
            id="trade-qty"
            aria-label={t('ui.market.quantity')}
            type="number"
            min={1}
            max={Math.max(1, max)}
            value={selectedQty}
            onInput={(event) => setQty(Number(event.currentTarget.value))}
          />
          <button
            type="button"
            disabled={max === 0}
            onClick={() => setQty(Math.min(max, selectedQty + 1))}
          >
            {t('ui.market.plusOne')}
          </button>
          <button
            type="button"
            onClick={() =>
              setQty(Math.min(max, selectedQty + data.balance.batchSize))
            }
          >
            +{data.balance.batchSize}
          </button>
          <button
            type="button"
            disabled={max === 0}
            onClick={() => setQty(max)}
          >
            {t('ui.market.maximum')}
          </button>
        </div>
        <input
          aria-label={t('ui.market.quantitySlider')}
          type="range"
          min={1}
          max={Math.max(1, max)}
          value={selectedQty}
          disabled={max === 0}
          onInput={(event) => setQty(Number(event.currentTarget.value))}
        />
        {quote.ok && (
          <div class="market-quote-batches">
            <table>
              <thead>
                <tr>
                  <th>{t('ui.market.batch')}</th>
                  <th>{t('ui.market.unitPrice')}</th>
                  <th>{t('ui.market.subtotal')}</th>
                </tr>
              </thead>
              <tbody>
                {quote.batches.map((batch, index) => (
                  <tr key={index}>
                    <td>{formatNumber(batch.qty)}</td>
                    <td>{formatSilver(batch.unitPrice)}</td>
                    <td>{formatSilver(batch.qty * batch.unitPrice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div class="market-quote-summary">
          <span>
            {t('ui.market.average')}: {formatSilver(quote.avgUnitPrice)}
          </span>
          <strong data-testid="trade-total">
            {t('ui.market.total')}: {formatSilver(quote.total)}
          </strong>
          {side === 'sell' && quote.ok && (
            <strong
              class={quote.profit! >= 0 ? 'profit-positive' : 'profit-negative'}
            >
              {t('ui.market.profit')}: {formatSilver(quote.profit!)}
            </strong>
          )}
        </div>
        <div class="market-hold">
          <span>
            {t('ui.market.holdAfter')}: {formatNumber(holdAfter)} /{' '}
            {formatNumber(holdMax)}
          </span>
          <div class="market-hold-track">
            <div style={{ width: `${holdPercent}%` }} />
          </div>
          {holdAfter / holdMax >
            data.balance.overload.freeUntil && (
            <strong>{t('ui.market.overload')}</strong>
          )}
        </div>
        <div class="market-notes">
          <strong>{t('ui.market.notes')}</strong>
          {notes.length ? (
            notes.map((note) => (
              <span key={note.id}>
                {t('ui.market.note', {
                  port: portName(note.id),
                  days: note.days,
                  price: formatSilver(note.price),
                })}
              </span>
            ))
          ) : (
            <span>{t('ui.market.noNotes')}</span>
          )}
        </div>
        {unavailable && (
          <p class="market-reject" role="alert">
            {reasonText(
              max === 0
                ? side === 'sell'
                  ? 'not_enough_cargo'
                  : market.stock === 0
                    ? 'not_enough_stock'
                    : physicalMax === 0
                      ? 'hold_full'
                      : 'not_enough_silver'
                : quote.reason,
            )}
          </p>
        )}
        <button
          class="market-submit"
          type="button"
          disabled={unavailable}
          onClick={() => onTrade(selectedQty)}
        >
          {t(side === 'buy' ? 'ui.market.buy' : 'ui.market.sell')}
        </button>
      </section>
    </div>
  );
}

export function MarketScreen({
  portId,
  store,
}: {
  portId: string;
  store: ClientStore;
}) {
  const state = store.snapshot.value?.state;
  const [trade, setTrade] = useState<{
    goodId: string;
    side: 'buy' | 'sell';
  } | null>(null);
  const [hideUnavailable, setHideUnavailable] = useState(false);
  if (!state) return null;
  const port = data.ports.find((item) => item.id === portId)!;
  const lots = state.player.ship.cargo;
  const grouped = data.goods
    .map((good) => ({
      good,
      lots: lots.filter((lot) => lot.goodId === good.id),
    }))
    .filter((entry) => entry.lots.length > 0);
  return (
    <div class="market-screen">
      <section class="market-column" aria-label={t('ui.market.title')}>
        <h2>{t('ui.market.title')}</h2>
        <label class="market-filter">
          <input
            type="checkbox"
            checked={hideUnavailable}
            onChange={(event) =>
              setHideUnavailable(event.currentTarget.checked)
            }
          />
          {t('ui.market.hideUnavailable')}
        </label>
        <div class="market-list">
          {data.goods
            .filter((good) => !hideUnavailable || port.market[good.id]!.sells)
            .map((good) => {
              const entry = port.market[good.id]!;
              const stock = state.ports[portId]!.market[good.id]!;
              const buy = entry.sells
                ? unitPrice(data, portId, good.id, stock.stock, 'buy', state)
                : null;
              const sell = unitPrice(
                data,
                portId,
                good.id,
                stock.stock,
                'sell',
                state,
              );
              return (
                <div class="market-row" key={good.id}>
                  <div class="market-row-name">
                    <strong>{goodName(good.id)}</strong>
                    <span class={`market-role ${entry.role}`}>
                      {t(`ui.market.role.${entry.role}`)}
                    </span>
                  </div>
                  <div class="market-prices">
                    <span>
                      {t('ui.market.buy')}:{' '}
                      {buy === null
                        ? t('ui.market.notSold')
                        : formatSilver(buy)}
                    </span>
                    <span>
                      {t('ui.market.sell')}: {formatSilver(sell)}
                    </span>
                    <span>
                      {t('ui.market.stock')}: {formatNumber(stock.stock)}
                    </span>
                  </div>
                  <PriceHistory values={stock.history} />
                  {entry.sells && (
                    <button
                      type="button"
                      onClick={() => setTrade({ goodId: good.id, side: 'buy' })}
                    >
                      {t('ui.market.buy')}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!lots.some((lot) => lot.goodId === good.id)}
                    onClick={() => setTrade({ goodId: good.id, side: 'sell' })}
                  >
                    {t('ui.market.sell')}
                  </button>
                </div>
              );
            })}
        </div>
      </section>
      <section class="market-column" aria-label={t('ui.market.cargo')}>
        <h2>{t('ui.market.cargo')}</h2>
        <div class="market-list">
          {grouped.length === 0 && <p>{t('ui.market.emptyCargo')}</p>}
          {grouped.map(({ good, lots: goodLots }) => (
            <div class="market-cargo-row" key={good.id}>
              <strong>
                {goodName(good.id)} ·{' '}
                {formatNumber(goodLots.reduce((sum, lot) => sum + lot.qty, 0))}
              </strong>
              {goodLots.map((lot) => (
                <span key={lot.originPortId}>
                  {t('ui.market.cargoLot', {
                    port: portName(lot.originPortId),
                    qty: lot.qty,
                    price: formatSilver(lot.totalCost / lot.qty),
                  })}
                </span>
              ))}
              <button
                type="button"
                onClick={() => setTrade({ goodId: good.id, side: 'sell' })}
              >
                {t('ui.market.sell')}
              </button>
            </div>
          ))}
        </div>
      </section>
      {trade && (
        <TradeDialog
          key={`${trade.goodId}-${trade.side}`}
          state={state}
          portId={portId}
          goodId={trade.goodId}
          side={trade.side}
          onClose={() => setTrade(null)}
          onTrade={(qty) => {
            store.dispatch({
              type: trade.side === 'buy' ? 'BuyGoods' : 'SellGoods',
              goodId: trade.goodId,
              qty,
            });
            setTrade(null);
          }}
        />
      )}
    </div>
  );
}
