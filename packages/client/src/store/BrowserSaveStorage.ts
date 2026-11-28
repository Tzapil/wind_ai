import { openDB, type DBSchema } from 'idb';
import { gameTimeOf, WorldStateSchema } from '@poputnogo-vetra/core';
import type { SaveFile } from '@poputnogo-vetra/core';

export type SaveSlot = 'auto' | 'slot1' | 'slot2' | 'slot3';
export const SAVE_SLOTS: readonly SaveSlot[] = [
  'auto',
  'slot1',
  'slot2',
  'slot3',
];

export interface SlotSummary {
  slot: SaveSlot;
  savedAt: string;
  gameDate: ReturnType<typeof gameTimeOf>;
  silver: number;
  playerName: string;
}

interface SaveDatabase extends DBSchema {
  saves: {
    key: SaveSlot;
    value: { slot: SaveSlot; save: SaveFile };
  };
}

const DATABASE_NAME = 'poputnogo-vetra-saves';

/** Stores the four local save slots in IndexedDB. */
export class BrowserSaveStorage {
  private readonly database = openDB<SaveDatabase>(DATABASE_NAME, 1, {
    upgrade(database) {
      database.createObjectStore('saves', { keyPath: 'slot' });
    },
  });

  async put(slot: SaveSlot, save: SaveFile): Promise<void> {
    await (await this.database).put('saves', { slot, save });
  }

  async get(slot: SaveSlot): Promise<SaveFile | null> {
    return (await (await this.database).get('saves', slot))?.save ?? null;
  }

  async list(): Promise<SlotSummary[]> {
    const rows = await (await this.database).getAll('saves');
    return rows.map(({ slot, save }) => {
      const state = WorldStateSchema.parse(save.state);
      return {
        slot,
        savedAt: save.savedAt,
        gameDate: gameTimeOf(state.tick),
        silver: state.player.silver,
        playerName: state.player.name,
      };
    });
  }

  async close(): Promise<void> {
    (await this.database).close();
  }
}
