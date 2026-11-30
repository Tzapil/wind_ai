import { useEffect, useState } from 'preact/hooks';
import ports from '../../../../data/ports.json';
import wind from '../../../../data/wind.json';
import { formatNumber } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';

const milliseconds = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

export function DevPanel({
  store,
  getFps,
  onClose,
}: {
  store: ClientStore;
  getFps: () => number;
  onClose: () => void;
}) {
  const [portId, setPortId] = useState(ports[0]?.id ?? 'athens');
  const [regionId, setRegionId] = useState(wind.regions[0]?.id ?? '');
  const [silver, setSilver] = useState('1000');
  const [fromDeg, setFromDeg] = useState('90');
  const [fps, setFps] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const info = store.debugInfo.value;

  useEffect(() => {
    store.setDebugView();
    const timer = window.setInterval(() => setFps(getFps()), 500);
    return () => window.clearInterval(timer);
  }, [store, getFps]);

  const addSilver = () => {
    const amount = Number(silver);
    if (Number.isSafeInteger(amount) && amount > 0)
      store.dispatch({ type: 'DevAddSilver', amount });
  };
  const setWind = () => {
    const angle = Number(fromDeg);
    if (regionId && Number.isFinite(angle) && angle >= 0 && angle < 360)
      store.dispatch({ type: 'DevSetWind', regionId, fromDeg: angle });
  };
  const exportReplay = async () => {
    try {
      setError(null);
      const bundle = await store.requestReplayPackage();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `replay-${bundle.seed}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      setError(t('ui.dev.exportError'));
    }
  };

  return (
    <aside class="dev-panel hud-surface" aria-label={t('ui.dev.title')}>
      <header class="dev-panel-header">
        <strong>{t('ui.dev.title')}</strong>
        <button type="button" onClick={onClose} aria-label={t('ui.dev.close')}>
          {t('ui.dev.close')}
        </button>
      </header>
      <div class="dev-panel-grid">
        <label>
          {t('ui.dev.port')}
          <select value={portId} onChange={(event) => setPortId(event.currentTarget.value)}>
            {ports.map((port) => <option key={port.id} value={port.id}>{t(`ports.${port.id}.name` as TranslationKey)}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => store.dispatch({ type: 'DevTeleport', portId })}>
          {t('ui.dev.teleport')}
        </button>
        <label>
          {t('ui.dev.silver')}
          <input type="number" min="1" step="1" value={silver} onInput={(event) => setSilver(event.currentTarget.value)} />
        </label>
        <button type="button" onClick={addSilver} disabled={!Number.isSafeInteger(Number(silver)) || Number(silver) <= 0}>
          {t('ui.dev.addSilver')}
        </button>
        <label>
          {t('ui.dev.region')}
          <select value={regionId} onChange={(event) => setRegionId(event.currentTarget.value)}>
            {wind.regions.map((region) => <option key={region.id} value={region.id}>{region.id}</option>)}
          </select>
        </label>
        <label>
          {t('ui.dev.windAngle')}
          <input type="number" min="0" max="359" value={fromDeg} onInput={(event) => setFromDeg(event.currentTarget.value)} />
        </label>
        <button type="button" onClick={setWind} disabled={!regionId || !Number.isFinite(Number(fromDeg)) || Number(fromDeg) < 0 || Number(fromDeg) >= 360}>
          {t('ui.dev.setWind')}
        </button>
      </div>
      <div class="dev-panel-row">
        {([16, 64] as const).map((scale) => <button key={scale} type="button" onClick={() => store.setTimeScale(scale)} disabled={!import.meta.env.DEV}>{t(`ui.dev.speed${scale}`)}</button>)}
      </div>
      <div class="dev-panel-row">
        <label><input type="checkbox" checked={info?.navgrid ?? false} onChange={(event) => store.setDebugView({ navgrid: event.currentTarget.checked })} />{t('ui.dev.navgrid')}</label>
        <label><input type="checkbox" checked={info?.paths ?? false} onChange={(event) => store.setDebugView({ paths: event.currentTarget.checked })} />{t('ui.dev.paths')}</label>
      </div>
      <div class="dev-panel-row">
        <label><input type="checkbox" checked={info?.speedStat?.breakdown.some((item) => item.source.id === 'speed-20') ?? false} onChange={(event) => store.dispatch({ type: 'DevSetSpeedBonus', enabled: event.currentTarget.checked })} />{t('ui.dev.speedBonus')}</label>
      </div>
      <dl class="dev-panel-stats">
        <dt>{t('ui.dev.speedBase')}</dt><dd>{formatNumber(info?.speedStat?.base ?? 0)}</dd>
        {info?.speedStat?.breakdown.map((item, index) => <><dt key={`source-${index}`}>{item.source.kind}: {item.source.id}</dt><dd key={`value-${index}`}>{item.op === 'mul' ? `${formatNumber(item.value * 100)}%` : formatNumber(item.value)}</dd></>)}
        <dt>{t('ui.dev.speedResult')}</dt><dd>{formatNumber(info?.speedStat?.value ?? 0)}</dd>
      </dl>
      <dl class="dev-panel-stats">
        <dt>{t('ui.dev.fps')}</dt><dd>{formatNumber(Math.round(fps))}</dd>
        <dt>{t('ui.dev.stepAvg')}</dt><dd>{milliseconds.format(info?.stepAvgMs ?? 0)}</dd>
        <dt>{t('ui.dev.stepMax')}</dt><dd>{milliseconds.format(info?.stepMaxMs ?? 0)}</dd>
        <dt>{t('ui.dev.pathTime')}</dt><dd>{milliseconds.format(info?.pathMs ?? 0)}</dd>
        <dt>{t('ui.dev.hash')}</dt><dd><code>{info?.hash ?? '—'}</code></dd>
      </dl>
      <button type="button" onClick={() => void exportReplay()}>{t('ui.dev.export')}</button>
      {error && <p role="alert">{error}</p>}
    </aside>
  );
}
