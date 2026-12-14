import type {
  EventBus,
  GameEvents,
  InventorySlotData,
  StorageChestData,
} from '../core/EventBus';
import { getItemDef } from '../data/ItemRegistry';
import type { InventorySystem } from '../systems/InventorySystem';

const CHEST_COLORS = ['#9c6234', '#5c8a62', '#4c729b', '#b85448', '#d4a338', '#6b5b7b'];

export class InventoryUI {
  private readonly hotbarEl: HTMLDivElement;
  private readonly backpackModal: HTMLDivElement;
  private readonly tooltipEl: HTMLDivElement;
  private readonly goldReadout: HTMLSpanElement;

  private activeChest: StorageChestData | null = null;
  private shippingOpen = false;
  private backpackOpen = false;

  private dragSource: { container: 'player' | string; index: number } | null = null;

  constructor(
    root: HTMLElement,
    private readonly inventory: InventorySystem,
    private readonly events: EventBus<GameEvents>
  ) {
    // 1. Bottom Hotbar + Gold Pill
    this.hotbarEl = document.createElement('div');
    this.hotbarEl.className = 'hotbar-dock';

    // 2. Expandable Backpack / Chest / Shipping Modal
    this.backpackModal = document.createElement('div');
    this.backpackModal.className = 'inv-modal hidden';

    // 3. Hover Tooltip
    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'item-tooltip hidden';

    // 4. Gold Counter Pill
    const goldBadge = document.createElement('div');
    goldBadge.className = 'gold-pill';
    goldBadge.innerHTML = `<span>🪙</span> <span id="hud-gold-val">${this.inventory.getGold()}g</span>`;
    this.goldReadout = goldBadge.querySelector('#hud-gold-val') as HTMLSpanElement;

    root.append(goldBadge, this.hotbarEl, this.backpackModal, this.tooltipEl);

    this.bindEvents();
    this.renderHotbar();
  }

  public isModalOpen(): boolean {
    return this.backpackOpen || this.activeChest !== null || this.shippingOpen;
  }

  public toggleBackpack(force?: boolean): boolean {
    this.backpackOpen = force ?? !this.backpackOpen;
    if (!this.backpackOpen) {
      this.activeChest = null;
      this.shippingOpen = false;
    }
    this.renderModal();
    return this.isModalOpen();
  }

  private bindEvents(): void {
    this.events.on('inventory:updated', () => {
      this.renderHotbar();
      if (this.isModalOpen()) this.renderModal();
    });

    this.events.on('economy:goldChanged', ({ gold }) => {
      this.goldReadout.textContent = `${gold}g`;
    });

    this.events.on('chest:opened', ({ chest }) => {
      this.activeChest = chest;
      this.backpackOpen = true;
      this.shippingOpen = false;
      this.renderModal();
    });

    this.events.on('shipping:opened', () => {
      this.shippingOpen = true;
      this.backpackOpen = true;
      this.activeChest = null;
      this.renderModal();
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.tooltipEl.classList.contains('hidden')) {
        this.tooltipEl.style.left = `${Math.min(window.innerWidth - 250, e.clientX + 14)}px`;
        this.tooltipEl.style.top = `${Math.max(12, e.clientY - 24)}px`;
      }
    });
  }

  private renderHotbar(): void {
    this.hotbarEl.innerHTML = '';
    const slots = this.inventory.getSlots();
    const selectedIdx = this.inventory.getSelectedHotbarIndex();

    for (let i = 0; i < 10; i++) {
      const slotEl = this.createSlotElement('player', i, slots[i], i === selectedIdx, `${(i + 1) % 10}`);
      slotEl.addEventListener('click', () => this.inventory.selectHotbarSlot(i));
      this.hotbarEl.appendChild(slotEl);
    }
  }

  private renderModal(): void {
    if (!this.isModalOpen()) {
      this.backpackModal.classList.add('hidden');
      this.tooltipEl.classList.add('hidden');
      return;
    }

    this.backpackModal.classList.remove('hidden');
    this.backpackModal.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'inv-card';

    // Top Storage Chest or Shipping Bin pane if active
    if (this.activeChest) {
      const chest = this.activeChest;
      const chestHeader = document.createElement('div');
      chestHeader.className = 'inv-header-row';

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'chest-name-input';
      nameInput.value = chest.name;
      nameInput.addEventListener('change', () => {
        this.inventory.updateChestMeta(chest.id, nameInput.value, chest.color);
      });

      const swatches = document.createElement('div');
      swatches.className = 'swatch-row';
      for (const hex of CHEST_COLORS) {
        const sw = document.createElement('button');
        sw.className = 'swatch-btn';
        sw.style.backgroundColor = hex;
        if (chest.color === hex) sw.classList.add('active');
        sw.addEventListener('click', () => {
          this.inventory.updateChestMeta(chest.id, nameInput.value, hex);
          this.renderModal();
        });
        swatches.appendChild(sw);
      }

      const sortChestBtn = document.createElement('button');
      sortChestBtn.className = 'cycle-btn';
      sortChestBtn.textContent = 'Sort Chest';
      sortChestBtn.addEventListener('click', () => this.inventory.autoSort(chest.id));

      chestHeader.append(nameInput, swatches, sortChestBtn);
      card.appendChild(chestHeader);

      const chestGrid = document.createElement('div');
      chestGrid.className = 'inv-grid-10';
      chest.slots.forEach((slot, idx) => {
        chestGrid.appendChild(this.createSlotElement(chest.id, idx, slot, false));
      });
      card.appendChild(chestGrid);
    } else if (this.shippingOpen) {
      const shipBox = document.createElement('div');
      shipBox.className = 'shipping-banner';
      shipBox.innerHTML = `
        <strong>Shipping Bin (Payout at 06:30 AM Tomorrow)</strong>
        <span>Estimated Overnight Payout: <b>${this.inventory.getShippingEstimate()}g</b> • Click any sellable item below to deposit</span>
      `;
      card.appendChild(shipBox);
    }

    // Player Backpack Header
    const header = document.createElement('div');
    header.className = 'inv-header-row';
    header.innerHTML = `<h3>Farmer Backpack <small>(Drag to move • Right-Click to split stack)</small></h3>`;

    const controls = document.createElement('div');
    controls.style.display = 'flex';
    controls.style.gap = '8px';

    const sortBtn = document.createElement('button');
    sortBtn.className = 'cycle-btn';
    sortBtn.textContent = 'Auto-Sort';
    sortBtn.addEventListener('click', () => this.inventory.autoSort('player'));

    const closeBtn = document.createElement('button');
    closeBtn.className = 'cycle-btn';
    closeBtn.textContent = 'Close [I]';
    closeBtn.addEventListener('click', () => {
      this.toggleBackpack(false);
      this.events.emit('ui:closeCreator', undefined);
    });

    controls.append(sortBtn, closeBtn);
    header.appendChild(controls);
    card.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'inv-grid-10';
    const slots = this.inventory.getSlots();
    const selectedIdx = this.inventory.getSelectedHotbarIndex();

    for (let i = 0; i < slots.length; i++) {
      const el = this.createSlotElement(
        'player',
        i,
        slots[i],
        i === selectedIdx,
        i < 10 ? `${(i + 1) % 10}` : undefined
      );
      if (this.shippingOpen && slots[i]) {
        el.addEventListener('click', () => {
          this.inventory.depositSlotToShippingBin(i);
        });
      }
      grid.appendChild(el);
    }

    card.appendChild(grid);
    this.backpackModal.appendChild(card);
  }

  private createSlotElement(
    container: 'player' | string,
    index: number,
    data: InventorySlotData | null,
    isSelected: boolean,
    hotkeyLabel?: string
  ): HTMLDivElement {
    const el = document.createElement('div');
    el.className = `inv-slot ${isSelected ? 'selected' : ''}`;
    el.draggable = data !== null;

    if (hotkeyLabel) {
      const keySpan = document.createElement('span');
      keySpan.className = 'slot-hotkey';
      keySpan.textContent = hotkeyLabel;
      el.appendChild(keySpan);
    }

    if (data) {
      const def = getItemDef(data.itemId);
      const icon = document.createElement('span');
      icon.className = 'slot-icon';
      icon.textContent = def.icon;
      el.appendChild(icon);

      if (data.count > 1) {
        const qty = document.createElement('span');
        qty.className = 'slot-qty';
        qty.textContent = String(data.count);
        el.appendChild(qty);
      }

      el.addEventListener('mouseenter', () => {
        this.tooltipEl.classList.remove('hidden');
        this.tooltipEl.innerHTML = `
          <div class="tt-title">${def.icon} ${def.name}</div>
          <div class="tt-cat">${def.category.toUpperCase()}</div>
          <div class="tt-desc">${def.description}</div>
          ${def.sellPrice > 0 ? `<div class="tt-meta">Sell Value: ${def.sellPrice}g</div>` : ''}
          ${
            def.staminaRestore
              ? `<div class="tt-meta">+${def.staminaRestore} Stamina • +${def.hungerRestore ?? 0} Hunger</div>`
              : ''
          }
        `;
      });

      el.addEventListener('mouseleave', () => {
        this.tooltipEl.classList.add('hidden');
      });
    }

    el.addEventListener('dragstart', () => {
      this.dragSource = { container, index };
    });

    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.classList.add('drag-over');
    });

    el.addEventListener('dragleave', () => {
      el.classList.remove('drag-over');
    });

    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('drag-over');
      if (this.dragSource) {
        this.inventory.moveOrSwapSlots(
          this.dragSource.container,
          this.dragSource.index,
          container,
          index
        );
        this.dragSource = null;
      }
    });

    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.inventory.splitStack(container, index);
    });

    return el;
  }
}