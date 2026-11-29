import { t } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';

export function App({ store, onReturnToShip }: { store: ClientStore; onReturnToShip: () => void }) {
  return (
    <>
      <main class="panel">{t('ui.placeholder')}</main>
      {store.notice.value && <div class="notice" role="status">{store.notice.value}</div>}
      <button class="return-to-ship" onClick={onReturnToShip} type="button">
        {t('ui.camera.returnToShip')}
      </button>
    </>
  );
}
