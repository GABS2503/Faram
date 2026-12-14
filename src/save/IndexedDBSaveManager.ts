import type { EventBus, GameEvents } from '../core/EventBus';
import type { FullGameSaveState, Milestone56Events } from '../core/Milestone56Events';

type CombinedEvents = GameEvents & Milestone56Events;

export interface SaveSystemBridge {
  captureState(slotId: string, slotName: string): FullGameSaveState;
  applyState(state: FullGameSaveState): Promise<void> | void;
  setPlayerInputEnabled(enabled: boolean): void;
}

export class IndexedDBSaveManager {
  private readonly dbName = 'CozyValleySaveDB';
  private readonly storeName = 'saveSlots';
  private dbPromise: Promise<IDBDatabase> | null = null;
  private modalEl: HTMLDivElement | null = null;

  constructor(
    private readonly bridge: SaveSystemBridge,
    private readonly events: EventBus<CombinedEvents>
  ) {}

  private openDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: 'slotId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    return this.dbPromise;
  }

  public async saveToSlot(slotId: string, slotName: string): Promise<FullGameSaveState> {
    const state = this.bridge.captureState(slotId, slotName);
    const db = await this.openDB();

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(state);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    this.events.emit('save:completed', { slotId, savedAt: state.savedAt });
    return state;
  }

  public async loadFromSlot(slotId: string): Promise<boolean> {
    const db = await this.openDB();
    const record = await new Promise<FullGameSaveState | undefined>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).get(slotId);
      req.onsuccess = () => resolve(req.result as FullGameSaveState | undefined);
      req.onerror = () => reject(req.error);
    });

    if (!record) return false;
    await this.bridge.applyState(record);
    this.events.emit('save:loaded', { slotId });
    return true;
  }

  public async listSlots(): Promise<FullGameSaveState[]> {
    const db = await this.openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).getAll();
      req.onsuccess = () => resolve((req.result as FullGameSaveState[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  public async deleteSlot(slotId: string): Promise<void> {
    const db = await this.openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).delete(slotId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public exportSaveAsJson(slotId = 'slot_1'): void {
    const state = this.bridge.captureState(slotId, `Backup ${slotId}`);
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `cozy-valley-${slotId}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  public async importSaveFromFile(file: File): Promise<boolean> {
    const raw = await file.text();
    const parsed = JSON.parse(raw) as FullGameSaveState;
    if (!parsed || parsed.version !== 1 || !parsed.player || !parsed.worldTime) {
      return false;
    }
    const db = await this.openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(parsed);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    await this.bridge.applyState(parsed);
    this.events.emit('save:loaded', { slotId: parsed.slotId });
    return true;
  }

  public async openSaveManagerModal(): Promise<void> {
    this.closeModal();
    this.bridge.setPlayerInputEnabled(false);

    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;background:rgba(10,15,26,0.75);display:flex;align-items:center;justify-content:center;z-index:1400;font-family:system-ui,sans-serif;color:#f8fafc;';

    const render = async (): Promise<void> => {
      const existing = await this.listSlots();
      const byId = new Map(existing.map((s) => [s.slotId, s]));
      const slotConfigs = [
        { id: 'autosave', name: 'Autosave Slot' },
        { id: 'slot_1', name: 'Homestead Slot 1' },
        { id: 'slot_2', name: 'Homestead Slot 2' },
        { id: 'slot_3', name: 'Homestead Slot 3' },
      ];

      const rowsHtml = slotConfigs
        .map((cfg) => {
          const data = byId.get(cfg.id);
          const meta = data
            ? `${data.worldTime.season} Day ${data.worldTime.day} • Gold: ${data.player.gold}G • Saved ${new Date(
                data.savedAt
              ).toLocaleTimeString()}`
            : 'Empty Slot';
          return `
            <div style="display:flex;align-items:center;justify-content:space-between;background:#0f172a;border:1px solid #334155;border-radius:10px;padding:12px;">
              <div>
                <div style="font-weight:700;color:#7dd3fc;font-size:14px;">${cfg.name}</div>
                <div style="font-size:12px;color:#94a3b8;margin-top:2px;">${meta}</div>
              </div>
              <div style="display:flex;gap:6px;">
                <button data-save="${cfg.id}" data-name="${cfg.name}" style="padding:6px 10px;border-radius:6px;border:none;background:#10b981;color:white;cursor:pointer;font-size:12px;">Save</button>
                <button data-load="${cfg.id}" ${
                  data ? '' : 'disabled'
                } style="padding:6px 10px;border-radius:6px;border:none;background:${
                  data ? '#0ea5e9' : '#334155'
                };color:white;cursor:pointer;font-size:12px;">Load</button>
                <button data-del="${cfg.id}" ${
                  data ? '' : 'disabled'
                } style="padding:6px 8px;border-radius:6px;border:none;background:${
                  data ? '#ef4444' : '#1e293b'
                };color:white;cursor:pointer;font-size:12px;">✕</button>
              </div>
            </div>
          `;
        })
        .join('');

      overlay.innerHTML = `
        <div style="width:560px;max-width:94vw;background:#1e293b;border:1px solid #38bdf8;border-radius:14px;padding:22px;box-shadow:0 24px 50px rgba(0,0,0,0.55);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <h2 style="margin:0;font-size:18px;color:#7dd3fc;">Journal & IndexedDB Save Manager</h2>
            <button id="save-close" style="background:#334155;border:none;color:white;border-radius:6px;padding:6px 12px;cursor:pointer;">Close [ESC]</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">
            ${rowsHtml}
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid #334155;padding-top:12px;">
            <button id="save-export" style="padding:8px 12px;border-radius:8px;border:1px solid #38bdf8;background:#0f172a;color:#7dd3fc;cursor:pointer;font-size:12px;">
              ⬇ Download .JSON Backup
            </button>
            <label style="padding:8px 12px;border-radius:8px;border:1px solid #38bdf8;background:#0f172a;color:#7dd3fc;cursor:pointer;font-size:12px;">
              ⬆ Import .JSON Backup
              <input id="save-import" type="file" accept=".json,application/json" style="display:none;" />
            </label>
          </div>
        </div>
      `;

      overlay.querySelector('#save-close')?.addEventListener('click', () => this.closeModal());
      overlay.querySelector('#save-export')?.addEventListener('click', () => this.exportSaveAsJson('slot_1'));
      overlay.querySelector('#save-import')?.addEventListener('change', async (ev) => {
        const file = (ev.target as HTMLInputElement).files?.[0];
        if (file) {
          await this.importSaveFromFile(file);
          await render();
        }
      });

      overlay.querySelectorAll<HTMLButtonElement>('button[data-save]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await this.saveToSlot(btn.dataset.save!, btn.dataset.name!);
          await render();
        });
      });

      overlay.querySelectorAll<HTMLButtonElement>('button[data-load]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const ok = await this.loadFromSlot(btn.dataset.load!);
          if (ok) this.closeModal();
        });
      });

      overlay.querySelectorAll<HTMLButtonElement>('button[data-del]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await this.deleteSlot(btn.dataset.del!);
          await render();
        });
      });
    };

    await render();
    document.body.appendChild(overlay);
    this.modalEl = overlay;
  }

  public closeModal(): void {
    if (this.modalEl) {
      this.modalEl.remove();
      this.modalEl = null;
      this.bridge.setPlayerInputEnabled(true);
    }
  }
}