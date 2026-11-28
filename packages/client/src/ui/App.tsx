import { t } from '../i18n/t';

export function App({ onReturnToShip }: { onReturnToShip: () => void }) {
  return (
    <>
      <main class="panel">{t('ui.placeholder')}</main>
      <button class="return-to-ship" onClick={onReturnToShip} type="button">
        {t('ui.camera.returnToShip')}
      </button>
    </>
  );
}
