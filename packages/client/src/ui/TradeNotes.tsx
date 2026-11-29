import { useState } from 'preact/hooks';
import type { WorldState } from '@poputnogo-vetra/core';
import goods from '../../../../data/goods.json';
import ports from '../../../../data/ports.json';
import { formatNumber } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';

const TICKS_PER_DAY = 600;

const goodName = (id: string) => t(`goods.${id}.name` as TranslationKey);
const portName = (id: string) => t(`ports.${id}.name` as TranslationKey);

export function TradeNotes({ state }: { state: WorldState }) {
  const notes = state.player.notes;
  const currentPortId =
    state.player.location.kind === 'port' ? state.player.location.portId : null;
  const [fromCurrentPort, setFromCurrentPort] = useState(false);

  return (
    <section class="trade-notes" aria-label={t('ui.notes.title')}>
      <h2>{t('ui.notes.title')}</h2>
      <p class="trade-notes-hint">{t('ui.notes.hint')}</p>
      {currentPortId && (
        <label class="trade-notes-filter">
          <input
            type="checkbox"
            checked={fromCurrentPort}
            onChange={(event) =>
              setFromCurrentPort(event.currentTarget.checked)
            }
          />
          {t('ui.notes.fromCurrentPort', { port: portName(currentPortId) })}
        </label>
      )}
      <div class="trade-notes-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('ui.notes.good')}</th>
              {ports.map((port) => (
                <th scope="col" key={port.id}>
                  {portName(port.id)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {goods.map((good) => {
              const known = ports.flatMap((port) => {
                const price = notes[port.id]?.goods[good.id];
                return price ? [{ portId: port.id, ...price }] : [];
              });
              const cheapest = known
                .filter((entry) => entry.buy !== null)
                .reduce<(typeof known)[number] | null>(
                  (best, entry) =>
                    !best || (entry.buy !== null && entry.buy < best.buy!)
                      ? entry
                      : best,
                  null,
                );
              const highest = known.reduce<(typeof known)[number] | null>(
                (best, entry) =>
                  !best || entry.sell > best.sell ? entry : best,
                null,
              );
              const routes = known.flatMap((from) =>
                from.buy === null ||
                (fromCurrentPort &&
                  currentPortId !== null &&
                  from.portId !== currentPortId)
                  ? []
                  : known
                      .filter((to) => to.portId !== from.portId)
                      .map((to) => ({
                        from: from.portId,
                        to: to.portId,
                        margin: to.sell - from.buy!,
                      })),
              );
              const bestRoute = routes.reduce<(typeof routes)[number] | null>(
                (best, route) =>
                  !best || route.margin > best.margin ? route : best,
                null,
              );

              return (
                <tr key={good.id}>
                  <th scope="row">
                    <strong>{goodName(good.id)}</strong>
                    <small>
                      {bestRoute && bestRoute.margin > 0
                        ? t('ui.notes.route', {
                            from: portName(bestRoute.from),
                            to: portName(bestRoute.to),
                            margin: formatNumber(bestRoute.margin),
                          })
                        : t('ui.notes.noRoute')}
                    </small>
                  </th>
                  {ports.map((port) => {
                    const note = notes[port.id];
                    const price = note?.goods[good.id];
                    if (!note || !price)
                      return (
                        <td class="trade-notes-unknown" key={port.id}>
                          {t('ui.notes.unknown')}
                        </td>
                      );
                    const days = Math.max(
                      0,
                      Math.floor(
                        (state.tick - note.seenAtTick) / TICKS_PER_DAY,
                      ),
                    );
                    return (
                      <td key={port.id}>
                        <span
                          class={
                            cheapest?.portId === port.id
                              ? 'trade-notes-best'
                              : undefined
                          }
                        >
                          {t('ui.notes.buy')}:{' '}
                          {price.buy === null
                            ? t('ui.market.notSold')
                            : formatNumber(price.buy)}
                        </span>
                        <span
                          class={
                            highest?.portId === port.id
                              ? 'trade-notes-best'
                              : undefined
                          }
                        >
                          {t('ui.notes.sell')}: {formatNumber(price.sell)}
                        </span>
                        <small>
                          {days === 0
                            ? t('ui.notes.today')
                            : t('ui.notes.daysAgo', { count: days })}
                        </small>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
