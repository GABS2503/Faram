import type { EventBus, GameEvents } from '../core/EventBus';
import { FLOORING_OPTIONS, WALLPAPER_OPTIONS } from '../data/HouseCatalog';
import { getItemDef } from '../data/ItemRegistry';
import type { BuildModeSystem } from '../systems/BuildModeSystem';
import type { HouseUpgradeSystem } from '../systems/HouseUpgradeSystem';
import type { InventorySystem } from '../systems/InventorySystem';

const BUILDABLE_ITEM_IDS = [
  'place_fence',
  'place_path',
  'place_sprinkler',
  'place_scarecrow',
  'place_chest',
  'place_table',
  'place_lamp',
  'place_plant',
  'place_dish',
];

export class BuildModeUI {
  private readonly panel: HTMLDivElement;
  private readonly carpenterModal: HTMLDivElement;

  constructor(
    root: HTMLElement,
    private readonly buildSystem: BuildModeSystem,
    private readonly houseSystem: HouseUpgradeSystem,
    private readonly inventory: InventorySystem,
    private readonly events: EventBus<GameEvents>
  ) {
    this.panel = document.createElement('div');
    this.panel.className = 'build-dock hidden';

    this.carpenterModal = document.createElement('div');
    this.carpenterModal.className = 'board-modal hidden';

    root.append(this.panel, this.carpenterModal);

    this.events.on('build:toggled', ({ active }) => {
      this.panel.classList.toggle('hidden', !active);
      if (active) this.renderBuildPanel();
    });

    this.events.on('inventory:updated', () => {
      if (this.buildSystem.isActive()) this.renderBuildPanel();
    });

    this.events.on('house:upgraded', () => {
      if (this.buildSystem.isActive()) this.renderBuildPanel();
    });
  }

  public openCarpenterModal(onClose: () => void): void {
    this.carpenterModal.classList.remove('hidden');
    this.carpenterModal.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'board-card';

    const check = this.houseSystem.canPurchaseNextTier();
    const tier = this.houseSystem.getCurrentTier();

    card.innerHTML = `
      <h3>Rowan's Carpenter Workshop</h3>
      <p>Current Home Tier: <strong>Tier ${tier}</strong></p>
      ${
        check.nextTier
          ? `<p><strong>Next Upgrade:</strong> ${check.nextTier.name}</p>
             <p>${check.nextTier.description}</p>
             <p>Cost: <strong>${check.nextTier.goldCost}g</strong> • <strong>${check.nextTier.woodCost} Timber</strong> • <strong>${check.nextTier.stoneCost} Stone</strong></p>`
          : `<p>Your Two-Story Farmhouse is completely upgraded!</p>`
      }
    `;

    const actions = document.createElement('div');
    actions.className = 'creator-actions';

    if (check.nextTier) {
      const buyBtn = document.createElement('button');
      buyBtn.className = 'primary-btn';
      buyBtn.textContent = check.available ? 'Build Upgrade' : check.reason ?? 'Insufficient';
      buyBtn.disabled = !check.available;
      buyBtn.addEventListener('click', () => {
        if (this.houseSystem.purchaseNextUpgrade()) {
          this.carpenterModal.classList.add('hidden');
          onClose();
        }
      });
      actions.appendChild(buyBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.className = 'secondary-btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => {
      this.carpenterModal.classList.add('hidden');
      onClose();
    });
    actions.appendChild(closeBtn);

    card.appendChild(actions);
    this.carpenterModal.appendChild(card);
  }

  private renderBuildPanel(): void {
    this.panel.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'build-header';
    header.innerHTML = `
      <strong>Build & Decorate Mode</strong>
      <span>Left-Click: Place • R: Rotate 45° • X: Pick Up • B: Exit</span>
    `;
    this.panel.appendChild(header);

    // 1. Placeable Objects Row
    const itemsRow = document.createElement('div');
    itemsRow.className = 'build-items-row';

    for (const id of BUILDABLE_ITEM_IDS) {
      const def = getItemDef(id);
      const count = this.inventory.countItem(id);
      const btn = document.createElement('button');
      btn.className = 'build-item-btn';
      btn.innerHTML = `<span>${def.icon} ${def.name}</span> <b>x${count}</b>`;
      btn.addEventListener('click', () => {
        this.buildSystem.setSelectedBuildItem(id);
      });
      itemsRow.appendChild(btn);
    }
    this.panel.appendChild(itemsRow);

    // 2. Interior Room Wallpaper & Flooring Customizer
    const roomRow = document.createElement('div');
    roomRow.className = 'build-room-row';

    for (const room of this.houseSystem.getRooms()) {
      const roomCard = document.createElement('div');
      roomCard.className = 'room-style-card';
      roomCard.innerHTML = `<div class="room-title">${room.name}</div>`;

      const wallSelect = document.createElement('select');
      wallSelect.className = 'style-select';
      for (const w of WALLPAPER_OPTIONS) {
        const opt = document.createElement('option');
        opt.value = w.id;
        opt.textContent = `Wall: ${w.name}`;
        opt.selected = w.id === room.wallpaperId;
        wallSelect.appendChild(opt);
      }
      wallSelect.addEventListener('change', () => {
        this.houseSystem.setRoomWallpaper(room.id, wallSelect.value);
      });

      const floorSelect = document.createElement('select');
      floorSelect.className = 'style-select';
      for (const f of FLOORING_OPTIONS) {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = `Floor: ${f.name}`;
        opt.selected = f.id === room.flooringId;
        floorSelect.appendChild(opt);
      }
      floorSelect.addEventListener('change', () => {
        this.houseSystem.setRoomFlooring(room.id, floorSelect.value);
      });

      roomCard.append(wallSelect, floorSelect);
      roomRow.appendChild(roomCard);
    }
    this.panel.appendChild(roomRow);
  }
}