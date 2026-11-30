import { useState } from 'preact/hooks';
import ports from '../../../../data/ports.json';
import { asset, manifestReady } from '../assets/manifest';
import { t, type TranslationKey } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';
import { MarketScreen } from './MarketScreen';
import { PierScreen } from './PierScreen';
import { TradeNotes } from './TradeNotes';
import { SkillMasterScreen } from './SkillMasterScreen';
import { TownHallScreen } from './TownHallScreen';
import { ShipyardScreen } from './ShipyardScreen';

const BACKGROUND_KEYS: Record<string, string> = Object.fromEntries(
  ports.map((port) => [port.id, `port.${port.id}.bg`]),
);

const OPEN_BUILDINGS = ['market', 'pier', 'voyage', 'notes', 'master', 'townHall', 'shipyard'] as const;

const FUTURE_BUILDINGS = ['tavern'] as const;

type OpenBuilding = (typeof OPEN_BUILDINGS)[number];

export function PortScreen({
  portId,
  store,
}: {
  portId: string;
  store: ClientStore;
}) {
  const [selected, setSelected] = useState<OpenBuilding | null>(null);
  const port = ports.find((candidate) => candidate.id === portId);
  const backgroundKey = BACKGROUND_KEYS[portId];
  if (!port || !backgroundKey) return null;

  const portName = t(`ports.${portId}.name` as TranslationKey);
  const nation = t(`ui.port.nation.${port.nation}` as TranslationKey);
  const background = manifestReady.value ? asset(backgroundKey).url : undefined;

  return (
    <section
      class={`port-screen hud-surface${selected !== null ? ' port-screen-market' : ''}`}
      aria-label={t('ui.port.screen')}
    >
      <div class="port-scene">
        {background && <img src={background} alt="" />}
        <div class="port-heading">
          <span>{t('ui.port.arrived')}</span>
          <h1>{portName}</h1>
          <p>{nation}</p>
        </div>
      </div>
      <div class="port-actions">
        <div class="port-buildings" aria-label={t('ui.port.buildings')}>
          {OPEN_BUILDINGS.map((building) => (
            <button
              key={building}
              type="button"
              class={selected === building ? 'selected' : ''}
              aria-pressed={selected === building}
              onClick={() => setSelected(building)}
            >
              {t(`ui.port.${building}`)}
            </button>
          ))}
          {FUTURE_BUILDINGS.map((building) => (
            <button
              key={building}
              type="button"
              disabled
              title={t('ui.port.comingSoon')}
            >
              {t(`ui.port.${building}`)}
            </button>
          ))}
        </div>
        <button
          class="port-leave"
          type="button"
          onClick={() => store.dispatch({ type: 'LeavePort' })}
        >
          {t('ui.port.leave')}
        </button>
      </div>
      {selected === 'market' && <MarketScreen portId={portId} store={store} />}
      {selected === 'pier' && <PierScreen portId={portId} store={store} />}
      {selected === 'voyage' && (
        <PierScreen portId={portId} store={store} mode="voyage" />
      )}
      {selected === 'notes' && store.snapshot.value && (
        <TradeNotes state={store.snapshot.value.state} />
      )}
      {selected === 'master' && <SkillMasterScreen store={store} portId={portId} />}
      {selected === 'townHall' && <TownHallScreen store={store} portId={portId} />}
      {selected === 'shipyard' && <ShipyardScreen store={store} portId={portId} />}
    </section>
  );
}
