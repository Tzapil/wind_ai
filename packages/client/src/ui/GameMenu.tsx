import { useRef, useState } from 'preact/hooks';
import { formatGameDate, formatSilver } from '../i18n/format';
import { t } from '../i18n/t';
import type { BrowserSaves } from '../store/BrowserSaves';
import { SAVE_SLOTS, type SaveSlot } from '../store/BrowserSaveStorage';
import type { ClientStore } from '../store/ClientStore';

type View = 'home' | 'new' | 'save' | 'load' | 'confirm';
type Pending =
  { kind: 'save'; slot: SaveSlot } | { kind: 'import'; file: File };

function slotName(slot: SaveSlot): string {
  return t(`ui.save.${slot}`);
}

export function GameMenu({
  kind,
  store,
  saves,
  onPlay,
  onResume,
  onMain,
}: {
  kind: 'main' | 'game';
  store: ClientStore;
  saves: BrowserSaves;
  onPlay: () => void;
  onResume: () => void;
  onMain: () => void;
}) {
  const [view, setView] = useState<View>('home');
  const [name, setName] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const slots = saves.slots.value;
  const latest = [...slots].sort((a, b) =>
    b.savedAt.localeCompare(a.savedAt),
  )[0];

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
    store.newGame(Math.floor(Math.random() * 0x100000000), playerName);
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
        <h2>{view === 'home' ? t('ui.title') : t(`ui.menu.${view}`)}</h2>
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
