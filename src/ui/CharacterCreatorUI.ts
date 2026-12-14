import type { EventBus, GameEvents } from '../core/EventBus';
import {
  SLOT_SWATCHES,
  SLOT_VARIANTS,
  type CharacterCustomization,
  type ModularSlot,
} from '../data/CharacterCatalog';

const DISPLAY_SLOTS: Array<{ key: ModularSlot; label: string }> = [
  { key: 'head', label: 'Skin' },
  { key: 'hair', label: 'Hair' },
  { key: 'hat', label: 'Hat' },
  { key: 'top', label: 'Top' },
  { key: 'bottom', label: 'Bottom' },
  { key: 'shoes', label: 'Shoes' },
  { key: 'backpack', label: 'Pack' },
];

export class CharacterCreatorUI {
  private readonly panel: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly confirmBtn: HTMLButtonElement;
  private state: CharacterCustomization;

  constructor(
    root: HTMLElement,
    private readonly events: EventBus<GameEvents>,
    initial: CharacterCustomization
  ) {
    this.state = structuredClone(initial);

    this.panel = document.createElement('div');
    this.panel.className = 'creator-overlay';

    const header = document.createElement('div');
    header.className = 'creator-header';
    this.titleEl = document.createElement('h2');
    this.titleEl.textContent = 'Create Your Farmer';
    const sub = document.createElement('p');
    sub.textContent = 'Drag on the scene to orbit • Customize parts, colors & facial morphs';
    header.append(this.titleEl, sub);

    const partsSection = document.createElement('div');
    partsSection.className = 'creator-section';
    const partsTitle = document.createElement('div');
    partsTitle.className = 'creator-section-title';
    partsTitle.textContent = 'Modular Wardrobe';
    partsSection.appendChild(partsTitle);

    for (const slot of DISPLAY_SLOTS) {
      partsSection.appendChild(this.buildSlotRow(slot.key, slot.label));
    }

    const morphSection = document.createElement('div');
    morphSection.className = 'creator-section';
    const morphTitle = document.createElement('div');
    morphTitle.className = 'creator-section-title';
    morphTitle.textContent = 'Face Blend Shapes';
    morphSection.appendChild(morphTitle);

    morphSection.appendChild(this.buildMorphSlider('Cheek Roundness', 'cheekRoundness'));
    morphSection.appendChild(this.buildMorphSlider('Brow Expressiveness', 'browTilt'));
    morphSection.appendChild(this.buildMorphSlider('Warm Smile', 'smile'));

    const actions = document.createElement('div');
    actions.className = 'creator-actions';
    this.confirmBtn = document.createElement('button');
    this.confirmBtn.className = 'primary-btn';
    this.confirmBtn.textContent = 'Start Farming';
    this.confirmBtn.addEventListener('click', () => {
      this.events.emit('ui:closeCreator', undefined);
    });
    actions.appendChild(this.confirmBtn);

    this.panel.append(header, partsSection, morphSection, actions);
    root.appendChild(this.panel);

    this.events.on('ui:openCreator', ({ mode }) => {
      this.titleEl.textContent =
        mode === 'new-game' ? 'Create Your Farmer' : 'Wardrobe Mirror';
      this.confirmBtn.textContent =
        mode === 'new-game' ? 'Start Farming' : 'Save Outfit';
      this.panel.classList.remove('hidden');
    });

    this.events.on('ui:closeCreator', () => {
      this.panel.classList.add('hidden');
    });
  }

  private buildSlotRow(slot: ModularSlot, label: string): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'slot-row';

    const variants = SLOT_VARIANTS[slot];
    const controls = document.createElement('div');
    controls.className = 'slot-controls';

    const labelEl = document.createElement('span');
    labelEl.className = 'slot-label';
    labelEl.textContent = label;

    const variantText = document.createElement('span');
    variantText.className = 'variant-name';
    const updateVariantText = (): void => {
      const found = variants.find((v) => v.id === this.state.variants[slot]);
      variantText.textContent = found?.label ?? '';
    };
    updateVariantText();

    if (variants.length > 1) {
      const prevBtn = document.createElement('button');
      prevBtn.className = 'cycle-btn';
      prevBtn.textContent = '<';
      prevBtn.addEventListener('click', () => {
        const idx = variants.findIndex((v) => v.id === this.state.variants[slot]);
        const nextIdx = (idx - 1 + variants.length) % variants.length;
        this.state.variants[slot] = variants[nextIdx].id;
        updateVariantText();
        this.pushUpdate();
      });

      const nextBtn = document.createElement('button');
      nextBtn.className = 'cycle-btn';
      nextBtn.textContent = '>';
      nextBtn.addEventListener('click', () => {
        const idx = variants.findIndex((v) => v.id === this.state.variants[slot]);
        const nextIdx = (idx + 1) % variants.length;
        this.state.variants[slot] = variants[nextIdx].id;
        updateVariantText();
        this.pushUpdate();
      });

      controls.append(labelEl, prevBtn, variantText, nextBtn);
    } else {
      controls.append(labelEl, variantText);
    }

    const swatches = document.createElement('div');
    swatches.className = 'swatch-row';
    const swatchButtons: HTMLButtonElement[] = [];

    for (const hex of SLOT_SWATCHES[slot]) {
      const btn = document.createElement('button');
      btn.className = 'swatch-btn';
      btn.style.backgroundColor = hex;
      if (this.state.colors[slot].toLowerCase() === hex.toLowerCase()) {
        btn.classList.add('active');
      }

      btn.addEventListener('click', () => {
        this.state.colors[slot] = hex;
        swatchButtons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.pushUpdate();
      });

      swatchButtons.push(btn);
      swatches.appendChild(btn);
    }

    row.append(controls, swatches);
    return row;
  }

  private buildMorphSlider(
    title: string,
    key: keyof CharacterCustomization['morphs']
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'morph-row';

    const label = document.createElement('label');
    const nameSpan = document.createElement('span');
    nameSpan.textContent = title;
    const valSpan = document.createElement('span');
    valSpan.textContent = `${Math.round(this.state.morphs[key] * 100)}%`;
    label.append(nameSpan, valSpan);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '1';
    slider.step = '0.02';
    slider.value = String(this.state.morphs[key]);

    slider.addEventListener('input', () => {
      const val = Number(slider.value);
      this.state.morphs[key] = val;
      valSpan.textContent = `${Math.round(val * 100)}%`;
      this.pushUpdate();
    });

    row.append(label, slider);
    return row;
  }

  private pushUpdate(): void {
    this.events.emit('character:updated', {
      customization: structuredClone(this.state),
    });
  }
}