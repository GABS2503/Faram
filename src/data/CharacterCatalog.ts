export type ModularSlot =
  | 'hair'
  | 'head'
  | 'top'
  | 'bottom'
  | 'shoes'
  | 'hat'
  | 'backpack';

export interface PartVariant {
  id: string;
  label: string;
  /** Optional glTF path under /public; falls back to procedural skinned geometry if absent */
  gltfPath?: string;
}

export interface MorphPreset {
  cheekRoundness: number;
  browTilt: number;
  smile: number;
}

export interface CharacterCustomization {
  variants: Record<ModularSlot, string>;
  colors: Record<ModularSlot, string>;
  morphs: MorphPreset;
}

export const SLOT_VARIANTS: Record<ModularSlot, PartVariant[]> = {
  head: [
    { id: 'head_classic', label: 'Soft Oval', gltfPath: '/models/parts/head_classic.glb' },
  ],
  hair: [
    { id: 'hair_bob', label: 'Cozy Bob', gltfPath: '/models/parts/hair_bob.glb' },
    { id: 'hair_spiky', label: 'Meadow Crop', gltfPath: '/models/parts/hair_spiky.glb' },
    { id: 'hair_bun', label: 'Orchard Bun', gltfPath: '/models/parts/hair_bun.glb' },
  ],
  hat: [
    { id: 'hat_none', label: 'None' },
    { id: 'hat_straw', label: 'Straw Sunhat', gltfPath: '/models/parts/hat_straw.glb' },
    { id: 'hat_beanie', label: 'Knit Beanie', gltfPath: '/models/parts/hat_beanie.glb' },
  ],
  top: [
    { id: 'top_tunic', label: 'Linen Tunic', gltfPath: '/models/parts/top_tunic.glb' },
    { id: 'top_overalls', label: 'Farm Overalls', gltfPath: '/models/parts/top_overalls.glb' },
  ],
  bottom: [
    { id: 'bottom_pants', label: 'Work Trousers', gltfPath: '/models/parts/bottom_pants.glb' },
    { id: 'bottom_shorts', label: 'Cuffed Shorts', gltfPath: '/models/parts/bottom_shorts.glb' },
  ],
  shoes: [
    { id: 'shoes_boots', label: 'Leather Boots', gltfPath: '/models/parts/shoes_boots.glb' },
    { id: 'shoes_clogs', label: 'Garden Clogs', gltfPath: '/models/parts/shoes_clogs.glb' },
  ],
  backpack: [
    { id: 'pack_none', label: 'None' },
    { id: 'pack_canvas', label: 'Canvas Rucksack', gltfPath: '/models/parts/pack_canvas.glb' },
    { id: 'pack_basket', label: 'Wicker Forager', gltfPath: '/models/parts/pack_basket.glb' },
  ],
};

export const SLOT_SWATCHES: Record<ModularSlot, string[]> = {
  head: ['#f6cdb2', '#e5ad89', '#c98a63', '#8d5638', '#563220'],
  hair: ['#4a3123', '#b86b35', '#e4b756', '#23262e', '#9c3d4f', '#6b8e78'],
  hat: ['#e6c57a', '#c95f49', '#5a7d65', '#4b6587', '#f0ece1'],
  top: ['#6c9a76', '#d97b54', '#5b82a6', '#e3b857', '#efe9dc'],
  bottom: ['#45596e', '#755844', '#596e54', '#8c7a6b', '#2f353b'],
  shoes: ['#5c3a24', '#8f5633', '#3b4248', '#b57b45'],
  backpack: ['#9e6b43', '#617a55', '#c78f52', '#526478'],
};

export function createDefaultCustomization(): CharacterCustomization {
  return {
    variants: {
      head: 'head_classic',
      hair: 'hair_bob',
      hat: 'hat_straw',
      top: 'top_overalls',
      bottom: 'bottom_pants',
      shoes: 'shoes_boots',
      backpack: 'pack_canvas',
    },
    colors: {
      head: '#f6cdb2',
      hair: '#4a3123',
      hat: '#e6c57a',
      top: '#6c9a76',
      bottom: '#45596e',
      shoes: '#5c3a24',
      backpack: '#9e6b43',
    },
    morphs: {
      cheekRoundness: 0.35,
      browTilt: 0.2,
      smile: 0.6,
    },
  };
}