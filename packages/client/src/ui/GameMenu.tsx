import { useRef, useState } from 'preact/hooks';
import { formatGameDate, formatNumber, formatSilver } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';
import type { BrowserSaves } from '../store/BrowserSaves';
import { SAVE_SLOTS, type SaveSlot } from '../store/BrowserSaveStorage';
import type { ClientStore } from '../store/ClientStore';
import type { PlaytestTelemetry } from '../store/PlaytestTelemetry';

type View = 'home' | 'new' | 'save' | 'load' | 'confirm' | 'telemetry';
type Pending =
  { kind: 'save'; slot: SaveSlot } | { kind: 'import'; file: File };

function slotName(slot: SaveSlot): string {
  return t(`ui.save.${slot}`);
}

function duration(ms: number): string {
  return t('ui.telemetry.duration', {
    minutes: formatNumber(Math.floor(ms / 60000)),
    seconds: String(Math.floor(ms / 1000) % 60).padStart(2, '0'),
  });
}

export function GameMenu({
  kind,
  store,
  saves,
  telemetry,
  onPlay,
  onResume,
  onMain,
}: {
  kind: 'main' | 'game';
  store: ClientStore;
  saves: BrowserSaves;
  telemetry: PlaytestTelemetry;
  onPlay: () => void;
  onResume: () => void;
  onMain: () => void;
}) {
  const [view, setView] = useState<View>('home');
  const [name, setName] = useState('');
  const [shipName, setShipName] = useState(t('ui.shipyard.type.tartane'));
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const slots = saves.slots.value;
  const latest = [...slots].sort((a, b) =>
    b.savedAt.localeCompare(a.savedAt),
  )[0];
  const report = telemetry.report.value;

  async function run(action: () => Promise<void>, after?: () => void) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      after?.();
    } catch {
      setMessage(saves.error.value ?? t('ui.save.loadError'));
    } finally {
      setBusy(false);
    }
  }

  function startNew() {
    const playerName = name.trim();
    if (!playerName) {
      setMessage(t('ui.menu.nameRequired'));
      return;
    }
    if (!shipName.trim()) {
      setMessage(t('ui.menu.shipNameRequired'));
      return;
    }
    telemetry.startNewGame();
    store.newGame(Math.floor(Math.random() * 0x100000000), playerName, shipName.trim());
    onPlay();
  }

  function requestSave(slot: SaveSlot) {
    if (slots.some((entry) => entry.slot === slot)) {
      setPending({ kind: 'save', slot });
      setView('confirm');
    } else {
      void run(
        () => saves.saveSlot(slot),
        () => setView('home'),
      );
    }
  }

  function requestImport(file: File) {
    if (slots.some((entry) => entry.slot === 'auto')) {
      setPending({ kind: 'import', file });
      setView('confirm');
    } else {
      void run(() => saves.importFile(file, 'auto'), onPlay);
    }
  }

  function confirm() {
    if (!pending) return;
    if (pending.kind === 'save') {
      void run(
        () => saves.saveSlot(pending.slot),
        () => setView('home'),
      );
    } else {
      void run(() => saves.importFile(pending.file, 'auto'), onPlay);
    }
    setPending(null);
  }

  return (
    <div class="hud-menu-backdrop">
      <section
        class="hud-menu hud-surface"
        role="dialog"
        aria-modal="true"
        aria-label={t('ui.hud.menu')}
      >
        <h2>{view === 'home' ? t('ui.title') : view === 'telemetry' ? t('ui.telemetry.title') : t(`ui.menu.${view}`)}</h2>
        {message && (
          <p class="menu-error" role="alert">
            {message}
          </p>
        )}
        {view === 'home' && (
          <div class="menu-actions">
            {kind === 'main' ? (
              <>
                <button
                  disabled={busy}
                  onClick={() => setView('new')}
                  type="button"
                >
                  {t('ui.menu.new')}
                </button>
                <button
                  disabled={!latest || busy}
                  onClick={() =>
                    latest &&
                    void run(() => saves.loadSlot(latest.slot), onPlay)
                  }
                  type="button"
                >
                  {t('ui.menu.continue')}
                </button>
                <button
                  disabled={busy}
                  onClick={() => setView('load')}
                  type="button"
                >
                  {t('ui.menu.load')}
                </button>
                <button
                  disabled={busy}
                  onClick={() => fileInput.current?.click()}
                  type="button"
                >
                  {t('ui.menu.import')}
                </button>
                <button disabled={!report} onClick={() => setView('telemetry')} type="button">
                  {t('ui.telemetry.title')}
                </button>
              </>
            ) : (
              <>
                <button disabled={busy} onClick={onResume} type="button">
                  {t('ui.hud.continueVoyage')}
                </button>
                <button
                  disabled={busy}
                  onClick={() => setView('save')}
                  type="button"
                >
                  {t('ui.menu.save')}
                </button>
                <button
                  disabled={busy}
                  onClick={() => setView('load')}
                  type="button"
                >
                  {t('ui.menu.load')}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => saves.downloadFile(),
                      () => setMessage(t('ui.menu.exported')),
                    )
                  }
                  type="button"
                >
                  {t('ui.menu.export')}
                </button>
                <button disabled={busy} onClick={onMain} type="button">
                  {t('ui.menu.exit')}
                </button>
                <button disabled={!report} onClick={() => setView('telemetry')} type="button">
                  {t('ui.telemetry.title')}
                </button>
              </>
            )}
          </div>
        )}
        {view === 'new' && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              startNew();
            }}
          >
            <label for="captain-name">{t('ui.menu.captainName')}</label>
            <input
              id="captain-name"
              autoFocus
              maxLength={60}
              value={name}
              onInput={(event) => setName(event.currentTarget.value)}
            />
            <label for="ship-name">{t('ui.menu.shipName')}</label>
            <input id="ship-name" maxLength={60} value={shipName}
              onInput={(event) => setShipName(event.currentTarget.value)} />
            <button disabled={busy} type="submit">
              {t('ui.menu.start')}
            </button>
          </form>
        )}
        {(view === 'save' || view === 'load') && (
          <div class="menu-slots">
            {(view === 'save'
              ? SAVE_SLOTS.filter((slot) => slot !== 'auto')
              : SAVE_SLOTS
            ).map((slot) => {
              const summary = slots.find((entry) => entry.slot === slot);
              return (
                <button
                  key={slot}
                  disabled={busy || (view === 'load' && !summary)}
                  onClick={() =>
                    view === 'save'
                      ? requestSave(slot)
                      : void run(() => saves.loadSlot(slot), onPlay)
                  }
                  type="button"
                >
                  <strong>{slotName(slot)}</strong>
                  <span>
                    {summary
                      ? t('ui.menu.slotSummary', {
                          name: summary.playerName,
                          date: formatGameDate(summary.gameDate),
                          silver: formatSilver(summary.silver),
                        })
                      : t('ui.menu.empty')}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {view === 'confirm' && (
          <div class="menu-actions">
            <p>
              {t('ui.menu.overwrite', {
                slot: slotName(
                  pending?.kind === 'save' ? pending.slot : 'auto',
                ),
              })}
            </p>
            <button disabled={busy} onClick={confirm} type="button">
              {t('ui.menu.confirm')}
            </button>
          </div>
        )}
        {view === 'telemetry' && report && (
          <div class="telemetry-summary">
            <dl>
              <dt>{t('ui.telemetry.realTime')}</dt><dd>{duration(report.realTimeMs)}</dd>
              <dt>{t('ui.telemetry.pause')}</dt><dd>{duration(report.pausedMs)}</dd>
              <dt>{t('ui.telemetry.port')}</dt><dd>{duration(report.portMs)}</dd>
              <dt>{t('ui.telemetry.sea')}</dt><dd>{duration(report.seaMs)}</dd>
              <dt>{t('ui.telemetry.voyages')}</dt><dd>{formatNumber(report.voyages.filter((voyage) => voyage.realDurationMs !== null).length)}</dd>
              <dt>{t('ui.telemetry.trades')}</dt><dd>{formatNumber(report.tradesCount)}</dd>
              <dt>{t('ui.telemetry.goal')}</dt><dd>{report.goalAfterActiveMs === null ? t('ui.telemetry.notReached') : duration(report.goalAfterActiveMs)}</dd>
            </dl>
            <h3>{t('ui.telemetry.voyageDetails')}</h3>
            {report.voyages.length === 0 && <p>{t('ui.telemetry.noVoyages')}</p>}
            <ol>
              {report.voyages.map((voyage) => (
                <li key={voyage.index}>
                  <span>{t(`ports.${voyage.fromPortId}.name` as TranslationKey)} → {voyage.toPortId ? t(`ports.${voyage.toPortId}.name` as TranslationKey) : t('ui.telemetry.atSea')}</span>
                  <span>{voyage.realDurationMs === null ? t('ui.telemetry.inProgress') : duration(voyage.realDurationMs)} · {formatSilver(voyage.profit)}</span>
                </li>
              ))}
            </ol>
            {telemetry.error.value && <p role="alert">{t('ui.telemetry.storageError')}</p>}
            <button onClick={() => telemetry.download()} type="button">{t('ui.telemetry.export')}</button>
          </div>
        )}
        {view !== 'home' && (
          <button
            class="menu-back"
            disabled={busy}
            onClick={() => {
              setView('home');
              setPending(null);
              setMessage(null);
            }}
            type="button"
          >
            {t('ui.menu.back')}
          </button>
        )}
        <input
          ref={fileInput}
          class="menu-file"
          type="file"
          accept=".json,application/json"
          aria-label={t('ui.menu.import')}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) requestImport(file);
            event.currentTarget.value = '';
          }}
        />
      </section>
    </div>
  );
}
