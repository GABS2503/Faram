import type {
  EventBus,
  GameEvents,
  InventorySlotData,
  StorageChestData,
} from '../core/EventBus';
import { getItemDef, ITEM_REGISTRY } from '../data/ItemRegistry';

export class InventorySystem {
  public static readonly HOTBAR_SIZE = 10;
  public static readonly TOTAL_SLOTS = 30;
  public static readonly CHEST_SLOTS = 20;

  private readonly slots: Array<InventorySlotData | null> = new Array(
    InventorySystem.TOTAL_SLOTS
  ).fill(null);

  private selectedHotbarIndex = 0;
  private gold = 650;

  private readonly chests = new Map<string, StorageChestData>();
  private readonly shippingBin: InventorySlotData[] = [];

  constructor(private readonly events: EventBus<GameEvents>) {
    this.seedStarterItems();

    this.events.on('time:newDay', () => {
      this.liquidateShippingBinOvernight();
    });
  }

  private seedStarterItems(): void {
    this.addItem('tool_hoe', 1);
    this.addItem('tool_watering_can', 1);
    this.addItem('tool_sickle', 1);
    this.addItem('tool_axe', 1);
    this.addItem('tool_pickaxe', 1);
    this.addItem('seed_turnip', 12);
    this.addItem('seed_strawberry', 6);
    this.addItem('meal_apple', 5);
    this.addItem('mat_hay', 15);
    this.addItem('place_sprinkler', 2);
    this.addItem('place_chest', 2);
    this.addItem('place_fence', 16);
    this.addItem('place_path', 16);
    this.addItem('place_table', 2);
    this.addItem('place_lamp', 2);
    this.addItem('place_plant', 2);
    this.addItem('place_dish', 2);
    this.addItem('mat_wood', 30);
    this.addItem('mat_stone', 20);
  }

  public getGold(): number {
    return this.gold;
  }

  public spendGold(amount: number, reason: string): boolean {
    if (this.gold < amount) return false;
    this.gold -= amount;
    this.events.emit('economy:goldChanged', { gold: this.gold, delta: -amount, reason });
    return true;
  }

  public getSlots(): Array<InventorySlotData | null> {
    return this.slots;
  }

  public getSelectedHotbarIndex(): number {
    return this.selectedHotbarIndex;
  }

  public getSelectedItem(): InventorySlotData | null {
    return this.slots[this.selectedHotbarIndex] ?? null;
  }

  public selectHotbarSlot(index: number): void {
    const clamped = ((index % InventorySystem.HOTBAR_SIZE) + InventorySystem.HOTBAR_SIZE) % InventorySystem.HOTBAR_SIZE;
    this.selectedHotbarIndex = clamped;
    this.emitInventory();
  }

  public countItem(itemId: string): number {
    let total = 0;
    for (const slot of this.slots) {
      if (slot?.itemId === itemId) total += slot.count;
    }
    return total;
  }

  public consumeItem(itemId: string, amount = 1): boolean {
    if (this.countItem(itemId) < amount) return false;
    let remaining = amount;

    // Prefer consuming from active hotbar slot first
    const active = this.slots[this.selectedHotbarIndex];
    if (active && active.itemId === itemId) {
      const take = Math.min(active.count, remaining);
      active.count -= take;
      remaining -= take;
      if (active.count <= 0) this.slots[this.selectedHotbarIndex] = null;
    }

    for (let i = 0; i < this.slots.length && remaining > 0; i++) {
      const s = this.slots[i];
      if (!s || s.itemId !== itemId) continue;
      const take = Math.min(s.count, remaining);
      s.count -= take;
      remaining -= take;
      if (s.count <= 0) this.slots[i] = null;
    }

    this.emitInventory();
    return true;
  }

  public addItem(itemId: string, count = 1): number {
    const def = getItemDef(itemId);
    let remaining = count;

    // 1. Merge into existing partial stacks
    for (let i = 0; i < this.slots.length && remaining > 0; i++) {
      const s = this.slots[i];
      if (s && s.itemId === itemId && s.count < def.maxStack) {
        const add = Math.min(def.maxStack - s.count, remaining);
        s.count += add;
        remaining -= add;
      }
    }

    // 2. Fill empty slots
    for (let i = 0; i < this.slots.length && remaining > 0; i++) {
      if (!this.slots[i]) {
        const add = Math.min(def.maxStack, remaining);
        this.slots[i] = { itemId, count: add };
        remaining -= add;
      }
    }

    this.emitInventory();
    return count - remaining;
  }

  public moveOrSwapSlots(
    fromContainer: 'player' | string,
    fromIdx: number,
    toContainer: 'player' | string,
    toIdx: number
  ): void {
    const srcArr = this.resolveContainerSlots(fromContainer);
    const dstArr = this.resolveContainerSlots(toContainer);
    if (!srcArr || !dstArr) return;
    if (fromContainer === toContainer && fromIdx === toIdx) return;

    const src = srcArr[fromIdx];
    const dst = dstArr[toIdx];
    if (!src) return;

    if (dst && dst.itemId === src.itemId) {
      const maxStack = getItemDef(src.itemId).maxStack;
      const space = maxStack - dst.count;
      if (space > 0) {
        const transfer = Math.min(space, src.count);
        dst.count += transfer;
        src.count -= transfer;
        if (src.count <= 0) srcArr[fromIdx] = null;
        this.emitInventory();
        return;
      }
    }

    srcArr[fromIdx] = dst;
    dstArr[toIdx] = src;
    this.emitInventory();
  }

  /** Right-click splits half a stack into the first empty slot */
  public splitStack(container: 'player' | string, slotIdx: number): void {
    const arr = this.resolveContainerSlots(container);
    if (!arr) return;
    const slot = arr[slotIdx];
    if (!slot || slot.count < 2) return;

    const emptyIdx = arr.findIndex((s) => s === null);
    if (emptyIdx === -1) return;

    const half = Math.floor(slot.count / 2);
    slot.count -= half;
    arr[emptyIdx] = { itemId: slot.itemId, count: half };
    this.emitInventory();
  }

  public autoSort(container: 'player' | string): void {
    const arr = this.resolveContainerSlots(container);
    if (!arr) return;

    const startOffset = container === 'player' ? InventorySystem.HOTBAR_SIZE : 0;
    const items = arr.slice(startOffset).filter((s): s is InventorySlotData => s !== null);

    items.sort((a, b) => {
      const defA = getItemDef(a.itemId);
      const defB = getItemDef(b.itemId);
      if (defA.category !== defB.category) {
        return defA.category.localeCompare(defB.category);
      }
      return defA.name.localeCompare(defB.name);
    });

    for (let i = startOffset; i < arr.length; i++) {
      arr[i] = items[i - startOffset] ?? null;
    }
    this.emitInventory();
  }

  // Storage Chests
  public getOrCreateChest(id: string, name = 'Wooden Chest', color = '#9c6234'): StorageChestData {
    let chest = this.chests.get(id);
    if (!chest) {
      chest = {
        id,
        name,
        color,
        slots: new Array(InventorySystem.CHEST_SLOTS).fill(null),
      };
      this.chests.set(id, chest);
    }
    return chest;
  }

  public updateChestMeta(id: string, name: string, color: string): void {
    const chest = this.chests.get(id);
    if (chest) {
      chest.name = name.trim() || 'Storage Chest';
      chest.color = color;
    }
  }

  // Shipping Bin
  public depositSlotToShippingBin(playerSlotIdx: number): boolean {
    const slot = this.slots[playerSlotIdx];
    if (!slot) return false;
    const def = ITEM_REGISTRY[slot.itemId];
    if (!def || def.sellPrice <= 0) {
      this.events.emit('toast:show', {
        message: 'Tools and unsellable items cannot be shipped.',
        accent: 'coral',
      });
      return false;
    }

    const existing = this.shippingBin.find((s) => s.itemId === slot.itemId);
    if (existing) {
      existing.count += slot.count;
    } else {
      this.shippingBin.push({ itemId: slot.itemId, count: slot.count });
    }

    this.slots[playerSlotIdx] = null;
    this.emitInventory();
    this.events.emit('shipping:opened', {
      pendingItems: [...this.shippingBin],
      estimatedTotal: this.getShippingEstimate(),
    });
    return true;
  }

  public getShippingEstimate(): number {
    return this.shippingBin.reduce(
      (sum, entry) => sum + getItemDef(entry.itemId).sellPrice * entry.count,
      0
    );
  }

  private liquidateShippingBinOvernight(): void {
    if (this.shippingBin.length === 0) return;
    const earned = this.getShippingEstimate();
    this.shippingBin.length = 0;
    this.gold += earned;
    this.events.emit('economy:goldChanged', {
      gold: this.gold,
      delta: earned,
      reason: 'Overnight Shipping Bin Payout',
    });
    this.events.emit('toast:show', {
      message: `Shipping Bin sold overnight for +${earned}g!`,
      accent: 'gold',
    });
  }

  private resolveContainerSlots(container: 'player' | string): Array<InventorySlotData | null> | null {
    if (container === 'player') return this.slots;
    return this.chests.get(container)?.slots ?? null;
  }

  public emitInventory(): void {
    this.events.emit('inventory:updated', {
      slots: this.slots,
      selectedHotbarIndex: this.selectedHotbarIndex,
      selectedItem: this.getSelectedItem(),
    });
  }
}