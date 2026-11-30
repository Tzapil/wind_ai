import { useEffect, useRef, useState } from 'preact/hooks';
import { BalanceSchema, gameTimeOf, provisionDays as calculateProvisionDays, statValue } from '@poputnogo-vetra/core';
import type { GameEvent } from '@poputnogo-vetra/core';
import balance from '../../../../data/balance.json';
import shipsJson from '../../../../data/ships.json';
import { formatGameDate, formatNumber, formatSilver } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';
import type { BrowserSaves } from '../store/BrowserSaves';
import type { PlaytestTelemetry } from '../store/PlaytestTelemetry';
import { Compass } from './Compass';
import { DevPanel } from './DevPanel';
import { GameMenu } from './GameMenu';
import { PortScreen } from './PortScreen';
import { TradeNotes } from './TradeNotes';

const TOAST_DURATION_MS = 4000;
const MAX_TOASTS = 5;
const gameBalance = BalanceSchema.parse(balance);
type Toast = { id: number; message: string };

function eventMessage(event: GameEvent): string | null {
  switch (event.type) {
    case 'PortEntered':
      return t('ui.toast.portEntered', {
        port: t(`ports.${event.portId}.name` as TranslationKey),
      });
    case 'RanAground':
      return t('ui.toast.aground');
    case 'ProvisionsExhausted':
      return t('ui.toast.provisionsExhausted');
    case 'CrewDeserted':
      return t('ui.toast.crewDeserted', { count: event.count });
    case 'TradeProfit':
      return t('ui.toast.tradeProfit', { amount: formatSilver(event.profit) });
    default:
      return null;
  }
}

export function App({
  store,
  saves,
  telemetry,
  onReturnToShip,
  getFps,
}: {
  store: ClientStore;
  saves: BrowserSaves;
  telemetry: PlaytestTelemetry;
  onReturnToShip: () => void;
  getFps: () => number;
}) {
  const snapshot = store.snapshot.value;
  const [mode, setMode] = useState<'main' | 'game' | 'play'>('main');
  const modeRef = useRef(mode);
  const snapshotRef = useRef(snapshot);
  modeRef.current = mode;
  snapshotRef.current = snapshot;
  const wasPaused = useRef(false);
  const [bookOpen, setBookOpen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(
    new URLSearchParams(window.location.search).get('debug') === '1',
  );
  const [goalDismissed, setGoalDismissed] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextToastId = useRef(0);
  const toastTimers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const toggleDebug = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.code !== 'Backquote' ||
        modeRef.current !== 'play' ||
        event.repeat ||
        (target instanceof HTMLElement &&
          (target.isContentEditable ||
            /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
      )
        return;
      event.preventDefault();
      setDebugOpen((open) => !open);
    };
    window.addEventListener('keydown', toggleDebug);
    return () => window.removeEventListener('keydown', toggleDebug);
  }, []);

  useEffect(() => {
    if (!snapshot) {
      setToasts([]);
      for (const timer of toastTimers.current) clearTimeout(timer);
      toastTimers.current.clear();
      return;
    }
    for (const event of snapshot.events) {
      const message = eventMessage(event);
      if (!message) continue;
      const id = nextToastId.current++;
      setToasts((current) => [...current, { id, message }].slice(-MAX_TOASTS));
      const timer = setTimeout(() => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
        toastTimers.current.delete(timer);
      }, TOAST_DURATION_MS);
      toastTimers.current.add(timer);
    }
  }, [snapshot]);

  useEffect(
    () => () => {
      for (const timer of toastTimers.current) clearTimeout(timer);
    },
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (modeRef.current === 'game') {
        event.preventDefault();
        store.setPaused(wasPaused.current);
        store.menuActive.value = false;
        setMode('play');
      } else if (
        modeRef.current === 'play' &&
        snapshotRef.current?.state.player.location.kind === 'port'
      ) {
        event.preventDefault();
        wasPaused.current = store.paused.value;
        store.setPaused(true);
        store.menuActive.value = true;
        setMode('game');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store]);

  const menu =
    mode !== 'play' ? (
      <GameMenu
        key={mode}
        kind={mode}
        store={store}
        saves={saves}
        telemetry={telemetry}
        onPlay={() => {
          telemetry.setActive(true);
          store.menuActive.value = false;
          setMode('play');
        }}
        onResume={() => {
          telemetry.setActive(true);
          store.setPaused(wasPaused.current);
          store.menuActive.value = false;
          setMode('play');
        }}
        onMain={() => {
          telemetry.setActive(false);
          store.setPaused(true);
          store.menuActive.value = true;
          void saves.refreshSlots();
          setMode('main');
        }}
      />
    ) : null;

  if (mode === 'main' || !snapshot)
    return <main class="hud hud-loading">{menu ?? t('ui.placeholder')}</main>;

  const { state } = snapshot;
  const ship = state.player.ship;
  const shipDef = shipsJson.find((item) => item.id === ship.typeId)!;
  const ownedShip = state.ships[state.captains[state.playerCaptainId]?.shipId ?? ''];
  const atSea = state.player.location.kind === 'sea';
  const portId =
    state.player.location.kind === 'port' ? state.player.location.portId : null;
  const holdUsed =
    ship.provisions + ship.cargo.reduce((sum, lot) => sum + lot.qty, 0);
  const holdMax = statValue(state, { balance: gameBalance }, state.playerCaptainId,
    'ship.hold', shipDef.hold).value;
  const provisionDays = calculateProvisionDays(state, { balance: gameBalance });
  const goalReached = state.goals.pinnaceSavingsReached;
  const gameTime = gameTimeOf(state.tick);

  return (
    <main class="hud">
      <header class="hud-top hud-surface">
        <span class="hud-brand">{t('ui.title')}</span>
        <div class="hud-date-group">
          <time class="hud-date">{formatGameDate(gameTime)}</time>
          <span
            class="hud-day-phase"
            role="img"
            aria-label={t(gameTime.isNight ? 'ui.hud.night' : 'ui.hud.day')}
            title={t(gameTime.isNight ? 'ui.hud.night' : 'ui.hud.day')}
          >
            {gameTime.isNight ? '☾' : '☀'}
          </span>
        </div>
        <strong class="hud-silver">{formatSilver(state.player.silver)}</strong>
        <div class="hud-clock" aria-label={t('ui.hud.timeControls')}>
          <button
            class={store.paused.value ? 'selected' : ''}
            aria-pressed={store.paused.value}
            onClick={() => store.setPaused(!store.paused.value)}
            type="button"
          >
            {t('ui.hud.pause')}
          </button>
          {([1, 2, 4] as const).map((scale) => (
            <button
              key={scale}
              class={store.timeScale.value === scale ? 'selected' : ''}
              aria-pressed={store.timeScale.value === scale}
              disabled={!atSea && scale > 1}
              title={
                !atSea && scale > 1 ? t('ui.hud.speedPortHint') : undefined
              }
              onClick={() => store.setTimeScale(scale)}
              type="button"
            >
              {t(`ui.hud.speed${scale}`)}
            </button>
          ))}
        </div>
        {atSea && (
          <button onClick={() => setBookOpen(true)} type="button">
            {t('ui.notes.book')}
          </button>
        )}
        <button
          class="hud-menu-button"
          onClick={() => {
            wasPaused.current = store.paused.value;
            store.setPaused(true);
            store.menuActive.value = true;
            setMode('game');
          }}
          type="button"
        >
          {t('ui.hud.menu')}
        </button>
      </header>

      {atSea ? (
        <>
          <aside
            class="hud-goal hud-surface"
            aria-label={t('ui.hud.goalLabel')}
          >
            <div class="hud-section-title">{t('ui.hud.goalLabel')}</div>
            <p>
              {t('ui.hud.goalDescription', {
                amount: formatSilver(balance.goalSilver),
                price: formatNumber(balance.pinnacePrice),
              })}
            </p>
            <div class="hud-goal-values">
              <strong>{formatSilver(state.player.silver)}</strong>
              <span>{formatSilver(balance.goalSilver)}</span>
            </div>
            <div
              class="hud-meter"
              role="progressbar"
              aria-label={t('ui.hud.goalLabel')}
              aria-valuemin={0}
              aria-valuemax={balance.goalSilver}
              aria-valuenow={Math.min(state.player.silver, balance.goalSilver)}
            >
              <div
                class="hud-meter-fill"
                style={{
                  width: `${Math.min(100, (state.player.silver / balance.goalSilver) * 100)}%`,
                }}
              />
            </div>
            {goalReached && !goalDismissed && (
              <div class="hud-goal-complete" role="status">
                <strong>{t('ui.hud.goalReached')}</strong>
                <button onClick={() => setGoalDismissed(true)} type="button">
                  {t('ui.hud.continueVoyage')}
                </button>
              </div>
            )}
          </aside>

          <section class="hud-ship hud-surface" aria-label={t('ui.hud.ship')}>
            <div class="hud-section-title">{ownedShip?.name || t(`ui.shipyard.type.${ship.typeId}` as TranslationKey)}</div>
            <div class="hud-ship-grid">
              <div class="hud-stat">
                <span>{t('ui.hud.speed')}</span>
                <strong>
                  {t('ui.hud.knots', { value: ship.speedKn.toFixed(1) })}
                </strong>
              </div>
              <div class="hud-stat">
                <span>{t('ui.hud.crew')}</span>
                <strong>
                  {t('ui.hud.ratio', {
                    current: ship.crew,
                    maximum: shipDef.crewMax,
                  })}
                </strong>
              </div>
              <div class="hud-stat">
                <span>{t('ui.hud.morale')}</span>
                <strong>{t('ui.hud.percent', { value: ship.morale })}</strong>
              </div>
              <div class="hud-stat">
                <span>{t('ui.hud.hull')}</span>
                <strong>
                  {t('ui.hud.ratio', {
                    current: ship.hull,
                    maximum: shipDef.hull,
                  })}
                </strong>
              </div>
            </div>
            <div class="hud-sails">
              <span>{t('ui.hud.sails')}</span>
              <div class="hud-button-group">
                {([0, 1, 2] as const).map((level) => (
                  <button
                    key={level}
                    class={ship.sails === level ? 'selected' : ''}
                    aria-pressed={ship.sails === level}
                    disabled={!atSea}
                    onClick={() => store.dispatch({ type: 'SetSails', level })}
                    type="button"
                  >
                    {t(`ui.hud.sails${level}`)}
                  </button>
                ))}
              </div>
            </div>
            <div class="hud-hold-heading">
              <span>{t('ui.hud.hold')}</span>
              <strong>
                {t('ui.hud.ratio', {
                  current: holdUsed,
                  maximum: holdMax,
                })}
              </strong>
            </div>
            <div
              class="hud-meter hud-hold-meter"
              role="progressbar"
              aria-label={t('ui.hud.hold')}
              aria-valuemin={0}
              aria-valuemax={holdMax}
              aria-valuenow={holdUsed}
            >
              <div
                class="hud-meter-fill"
                style={{
                  width: `${Math.min(100, (holdUsed / holdMax) * 100)}%`,
                }}
              />
              <div
                class="hud-hold-mark"
                style={{ left: `${balance.overload.freeUntil * 100}%` }}
                title={t('ui.hud.holdThreshold')}
              />
            </div>
            <div
              class={
                provisionDays <= 2
                  ? 'hud-provisions critical'
                  : 'hud-provisions'
              }
            >
              <span>{t('ui.hud.provisions')}</span>
              <strong>
                {t('ui.hud.provisionDays', { count: provisionDays })}
              </strong>
            </div>
          </section>

          <Compass state={state} />
        </>
      ) : portId ? (
        <PortScreen key={portId} portId={portId} store={store} />
      ) : null}

      <div class="hud-toasts" aria-live="polite" aria-atomic="false">
        {store.notice.value && (
          <div class="hud-toast" role="status">
            {store.notice.value}
          </div>
        )}
        {toasts.map((toast) => (
          <div class="hud-toast" key={toast.id} role="status">
            {toast.message}
          </div>
        ))}
      </div>
      {atSea && (
        <button class="return-to-ship" onClick={onReturnToShip} type="button">
          {t('ui.camera.returnToShip')}
        </button>
      )}
      {debugOpen && mode === 'play' && (
        <DevPanel
          store={store}
          getFps={getFps}
          onClose={() => setDebugOpen(false)}
        />
      )}
      {menu}
      {atSea && bookOpen && (
        <div class="trade-notes-backdrop" onClick={() => setBookOpen(false)}>
          <div
            class="trade-notes-dialog hud-surface"
            role="dialog"
            aria-modal="true"
            aria-label={t('ui.notes.book')}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              class="trade-notes-close"
              onClick={() => setBookOpen(false)}
              type="button"
            >
              {t('ui.market.close')}
            </button>
            <TradeNotes state={state} />
          </div>
        </div>
      )}
    </main>
  );
}
