import { effect, signal } from '@preact/signals';
import { gameTimeOf } from '@poputnogo-vetra/core';
import type { SaveFile } from '@poputnogo-vetra/core';
import { t } from '../i18n/t';
import {
  BrowserSaveStorage,
  type SaveSlot,
  type SlotSummary,
} from './BrowserSaveStorage';
import { ClientStore } from './ClientStore';

function fileName(save: SaveFile): string {
  const name = String((save.state as { player: { name: string } }).player.name)
    .trim()
    .replace(/[<>:"/\\|?*]/g, '_');
  return `poputnogo-vetra-${name}-${save.savedAt.slice(0, 10)}.json`;
}

/** Coordinates browser saves, import/export, and automatic save triggers. */
export class BrowserSaves {
  readonly slots = signal<readonly SlotSummary[]>([]);
  readonly error = signal<string | null>(null);

  private readonly stopWatching: () => void;
  private autoSaveRunning = false;
  private autoSaveQueued = false;

  constructor(
    private readonly client: ClientStore,
    private readonly storage = new BrowserSaveStorage(),
  ) {
    let last: { tick: number; location: 'port' | 'sea' } | null = null;
    this.stopWatching = effect(() => {
      const snapshot = client.snapshot.value;
      if (!snapshot) {
        last = null;
        return;
      }
      const location = snapshot.state.player.location.kind;
      const enteredPort = last?.location === 'sea' && location === 'port';
      const newSeaDay =
        location === 'sea' &&
        last !== null &&
        gameTimeOf(snapshot.tick).day > gameTimeOf(last.tick).day;
      last = { tick: snapshot.tick, location };
      if (enteredPort || newSeaDay) this.scheduleAutoSave();
    });
  }

  async refreshSlots(): Promise<void> {
    this.slots.value = await this.storage.list();
  }

  async saveSlot(slot: SaveSlot): Promise<void> {
    try {
      const save = await this.currentSave();
      await this.storage.put(slot, save);
      await this.refreshSlots();
      this.error.value = null;
    } catch {
      this.error.value = t('ui.save.writeError');
      throw new Error(this.error.value);
    }
  }

  async loadSlot(slot: SaveSlot): Promise<void> {
    try {
      const save = await this.storage.get(slot);
      if (!save) throw new Error('Empty slot');
      await this.client.loadSave(save);
      this.error.value = null;
    } catch {
      this.error.value = t('ui.save.loadError');
      throw new Error(this.error.value);
    }
  }

  async importFile(file: File, slot: SaveSlot): Promise<void> {
    try {
      const parsed: unknown = JSON.parse(await file.text());
      await this.client.loadSave(parsed);
    } catch {
      this.error.value = t('ui.save.invalidFile');
      throw new Error(this.error.value);
    }
    await this.saveSlot(slot);
  }

  async exportFile(): Promise<{ name: string; blob: Blob }> {
    const save = await this.currentSave();
    return {
      name: fileName(save),
      blob: new Blob([JSON.stringify(save)], { type: 'application/json' }),
    };
  }

  async downloadFile(): Promise<void> {
    const { name, blob } = await this.exportFile();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async dispose(): Promise<void> {
    this.stopWatching();
    await this.storage.close();
  }

  private async currentSave(): Promise<SaveFile> {
    const save = await this.client.requestSave();
    return { ...save, savedAt: new Date().toISOString() };
  }

  private scheduleAutoSave(): void {
    if (this.autoSaveRunning) {
      this.autoSaveQueued = true;
      return;
    }
    this.autoSaveRunning = true;
    void this.saveSlot('auto')
      .catch(() => undefined)
      .finally(() => {
        this.autoSaveRunning = false;
        if (this.autoSaveQueued) {
          this.autoSaveQueued = false;
          this.scheduleAutoSave();
        }
      });
  }
}
