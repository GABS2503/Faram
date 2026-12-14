import type { Season } from './CalendarData';

export type ItemCategory =
  | 'tool'
  | 'seed'
  | 'crop'
  | 'produce'
  | 'meal'
  | 'material'
  | 'gift'
  | 'placeable';

export type ToolKind =
  | 'hoe'
  | 'watering_can'
  | 'axe'
  | 'pickaxe'
  | 'sickle'
  | 'fishing_rod';

export type PlacementSurface = 'ground' | 'tabletop';
export type AutoTileCategory = 'fence' | 'path' | null;

export interface PlaceableSpec {
  surface: PlacementSurface;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  color: string;
  autoTile: AutoTileCategory;
  functionalType?: 'chest' | 'sprinkler' | 'scarecrow' | 'table' | 'lamp' | 'plant' | 'dish' | 'chair';
}

export interface ItemDefinition {
  id: string;
  name: string;
  icon: string;
  category: ItemCategory;
  description: string;
  maxStack: number;
  sellPrice: number;
  toolKind?: ToolKind;
  /** Seed-specific metadata */
  cropId?: string;
  eligibleSeasons?: readonly Season[];
  daysToGrow?: number;
  cropColor?: string;
  /** Edible restoration */
  staminaRestore?: number;
  hungerRestore?: number;
  /** Build/Decorate placement metadata */
  placeable?: PlaceableSpec;
}

export const ITEM_REGISTRY: Record<string, ItemDefinition> = {
  // Tools
  tool_hoe: {
    id: 'tool_hoe',
    name: 'Iron Hoe',
    icon: '🪓',
    category: 'tool',
    description: 'Tills homestead soil tiles for planting seeds.',
    maxStack: 1,
    sellPrice: 0,
    toolKind: 'hoe',
  },
  tool_watering_can: {
    id: 'tool_watering_can',
    name: 'Copper Watering Can',
    icon: '💧',
    category: 'tool',
    description: 'Waters tilled soil so crops grow overnight.',
    maxStack: 1,
    sellPrice: 0,
    toolKind: 'watering_can',
  },
  tool_sickle: {
    id: 'tool_sickle',
    name: 'Harvest Sickle',
    icon: '🌾',
    category: 'tool',
    description: 'Harvests mature crops and clears weeds cleanly.',
    maxStack: 1,
    sellPrice: 0,
    toolKind: 'sickle',
  },
  tool_axe: {
    id: 'tool_axe',
    name: 'Forester Axe',
    icon: '🪓',
    category: 'tool',
    description: 'Chops timber and clears fallen branches.',
    maxStack: 1,
    sellPrice: 0,
    toolKind: 'axe',
  },
  tool_pickaxe: {
    id: 'tool_pickaxe',
    name: 'Miner Pickaxe',
    icon: '⛏️',
    category: 'tool',
    description: 'Breaks rocks and mining cave crystal nodes.',
    maxStack: 1,
    sellPrice: 0,
    toolKind: 'pickaxe',
  },
  tool_fishing_rod: {
    id: 'tool_fishing_rod',
    name: 'Bamboo Fishing Rod',
    icon: '🎣',
    category: 'tool',
    description: 'Cast from the pier or riverbank to catch fish.',
    maxStack: 1,
    sellPrice: 0,
    toolKind: 'fishing_rod',
  },

  // Seasonal Seeds
  seed_turnip: {
    id: 'seed_turnip',
    name: 'Turnip Seeds',
    icon: '🌱',
    category: 'seed',
    description: 'Plant in Spring. Matures in 2 days.',
    maxStack: 99,
    sellPrice: 10,
    cropId: 'crop_turnip',
    eligibleSeasons: ['Spring'],
    daysToGrow: 2,
    cropColor: '#e8d8f0',
  },
  seed_strawberry: {
    id: 'seed_strawberry',
    name: 'Strawberry Seeds',
    icon: '🍓',
    category: 'seed',
    description: 'Plant in Spring. Sweet berries in 3 days.',
    maxStack: 99,
    sellPrice: 25,
    cropId: 'crop_strawberry',
    eligibleSeasons: ['Spring'],
    daysToGrow: 3,
    cropColor: '#e63946',
  },
  seed_tomato: {
    id: 'seed_tomato',
    name: 'Tomato Seeds',
    icon: '🍅',
    category: 'seed',
    description: 'Plant in Summer. Juicy tomatoes in 3 days.',
    maxStack: 99,
    sellPrice: 20,
    cropId: 'crop_tomato',
    eligibleSeasons: ['Summer'],
    daysToGrow: 3,
    cropColor: '#d62828',
  },
  seed_pumpkin: {
    id: 'seed_pumpkin',
    name: 'Pumpkin Seeds',
    icon: '🎃',
    category: 'seed',
    description: 'Plant in Fall. Prize pumpkins in 4 days.',
    maxStack: 99,
    sellPrice: 35,
    cropId: 'crop_pumpkin',
    eligibleSeasons: ['Fall'],
    daysToGrow: 4,
    cropColor: '#f77f00',
  },
  seed_winter_root: {
    id: 'seed_winter_root',
    name: 'Winter Root Seeds',
    icon: '❄️',
    category: 'seed',
    description: 'Hardy frost tubers for Winter. Matures in 3 days.',
    maxStack: 99,
    sellPrice: 30,
    cropId: 'crop_winter_root',
    eligibleSeasons: ['Winter'],
    daysToGrow: 3,
    cropColor: '#72efdd',
  },

  // Harvested Crops & Livestock Produce
  crop_turnip: {
    id: 'crop_turnip',
    name: 'Crisp Turnip',
    icon: '🥬',
    category: 'crop',
    description: 'Freshly harvested Spring turnip.',
    maxStack: 99,
    sellPrice: 45,
    staminaRestore: 14,
    hungerRestore: 18,
  },
  crop_strawberry: {
    id: 'crop_strawberry',
    name: 'Sunlit Strawberry',
    icon: '🍓',
    category: 'crop',
    description: 'Fragrant, ruby-red berry loved by villagers.',
    maxStack: 99,
    sellPrice: 85,
    staminaRestore: 22,
    hungerRestore: 20,
  },
  crop_tomato: {
    id: 'crop_tomato',
    name: 'Heirloom Tomato',
    icon: '🍅',
    category: 'crop',
    description: 'Plump Summer tomato bursting with flavor.',
    maxStack: 99,
    sellPrice: 70,
    staminaRestore: 18,
    hungerRestore: 22,
  },
  crop_pumpkin: {
    id: 'crop_pumpkin',
    name: 'Autumn Pumpkin',
    icon: '🎃',
    category: 'crop',
    description: 'Heavy golden-orange harvest pumpkin.',
    maxStack: 99,
    sellPrice: 130,
    staminaRestore: 28,
    hungerRestore: 35,
  },
  crop_winter_root: {
    id: 'crop_winter_root',
    name: 'Frost Yam',
    icon: '🥔',
    category: 'crop',
    description: 'Warming winter root vegetable.',
    maxStack: 99,
    sellPrice: 105,
    staminaRestore: 25,
    hungerRestore: 30,
  },
  produce_milk: {
    id: 'produce_milk',
    name: 'Fresh Barn Milk',
    icon: '🥛',
    category: 'produce',
    description: 'Creamy morning milk from a happy cow.',
    maxStack: 99,
    sellPrice: 95,
    staminaRestore: 30,
    hungerRestore: 28,
  },
  produce_wool: {
    id: 'produce_wool',
    name: 'Fluffy Fleece',
    icon: '🧶',
    category: 'produce',
    description: 'Soft sheared sheep wool for crafting or shipping.',
    maxStack: 99,
    sellPrice: 120,
  },
  produce_egg: {
    id: 'produce_egg',
    name: 'Farmhouse Egg',
    icon: '🥚',
    category: 'produce',
    description: 'Warm speckled egg gathered from the coop.',
    maxStack: 99,
    sellPrice: 55,
    staminaRestore: 16,
    hungerRestore: 20,
  },

  // Meals, Materials & Gifts
  meal_apple: {
    id: 'meal_apple',
    name: 'Orchard Apple',
    icon: '🍎',
    category: 'meal',
    description: 'Crisp valley apple. Press [F] or Left-Click to eat.',
    maxStack: 99,
    sellPrice: 25,
    staminaRestore: 32,
    hungerRestore: 38,
  },
  meal_farm_stew: {
    id: 'meal_farm_stew',
    name: 'Hearty Harvest Stew',
    icon: '🍲',
    category: 'meal',
    description: 'Rich vegetable & milk stew that restores deep energy.',
    maxStack: 20,
    sellPrice: 180,
    staminaRestore: 65,
    hungerRestore: 75,
  },
  mat_wood: {
    id: 'mat_wood',
    name: 'Cedar Timber',
    icon: '🪵',
    category: 'material',
    description: 'Sturdy lumber used for house upgrades and chests.',
    maxStack: 999,
    sellPrice: 8,
  },
  mat_stone: {
    id: 'mat_stone',
    name: 'Quarry Stone',
    icon: '🪨',
    category: 'material',
    description: 'Dressed valley stone for foundations and paths.',
    maxStack: 999,
    sellPrice: 8,
  },
  mat_hay: {
    id: 'mat_hay',
    name: 'Golden Hay',
    icon: '🌾',
    category: 'material',
    description: 'Nutritious fodder for barn and coop livestock.',
    maxStack: 999,
    sellPrice: 5,
  },
  gift_bouquet: {
    id: 'gift_bouquet',
    name: 'Meadow Bouquet',
    icon: '💐',
    category: 'gift',
    description: 'Hand-tied wildflowers prized by every villager.',
    maxStack: 20,
    sellPrice: 90,
  },

  // Placeable Farm & Interior Build Items
  place_chest: {
    id: 'place_chest',
    name: 'Storage Chest',
    icon: '🧰',
    category: 'placeable',
    description: 'Stores up to 20 item stacks with custom label & color.',
    maxStack: 20,
    sellPrice: 60,
    placeable: {
      surface: 'ground',
      sizeX: 1.0,
      sizeY: 0.75,
      sizeZ: 0.75,
      color: '#9c6234',
      autoTile: null,
      functionalType: 'chest',
    },
  },
  place_sprinkler: {
    id: 'place_sprinkler',
    name: 'Brass Sprinkler',
    icon: '💦',
    category: 'placeable',
    description: 'Automatically waters adjacent 3x3 farm soil each dawn.',
    maxStack: 20,
    sellPrice: 150,
    placeable: {
      surface: 'ground',
      sizeX: 0.65,
      sizeY: 0.75,
      sizeZ: 0.65,
      color: '#d4a338',
      autoTile: null,
      functionalType: 'sprinkler',
    },
  },
  place_scarecrow: {
    id: 'place_scarecrow',
    name: 'Straw Scarecrow',
    icon: '🎃',
    category: 'placeable',
    description: 'Protects nearby crops from crows in an 8-tile radius.',
    maxStack: 10,
    sellPrice: 80,
    placeable: {
      surface: 'ground',
      sizeX: 0.75,
      sizeY: 1.75,
      sizeZ: 0.75,
      color: '#c97b42',
      autoTile: null,
      functionalType: 'scarecrow',
    },
  },
  place_fence: {
    id: 'place_fence',
    name: 'Split-Rail Fence',
    icon: '🚧',
    category: 'placeable',
    description: 'Auto-tiling wooden fence that connects to neighbors.',
    maxStack: 99,
    sellPrice: 12,
    placeable: {
      surface: 'ground',
      sizeX: 1.0,
      sizeY: 0.95,
      sizeZ: 1.0,
      color: '#8f5b32',
      autoTile: 'fence',
    },
  },
  place_path: {
    id: 'place_path',
    name: 'Cobblestone Path',
    icon: '🧱',
    category: 'placeable',
    description: 'Auto-tiling stone walkway with smart border trim.',
    maxStack: 99,
    sellPrice: 10,
    placeable: {
      surface: 'ground',
      sizeX: 1.0,
      sizeY: 0.08,
      sizeZ: 1.0,
      color: '#9aa0a6',
      autoTile: 'path',
    },
  },
  place_table: {
    id: 'place_table',
    name: 'Oak Dining Table',
    icon: '🪑',
    category: 'placeable',
    description: 'Sturdy wooden table supporting tabletop lamps & dishes.',
    maxStack: 10,
    sellPrice: 110,
    placeable: {
      surface: 'ground',
      sizeX: 1.6,
      sizeY: 0.82,
      sizeZ: 1.0,
      color: '#a86e3b',
      autoTile: null,
      functionalType: 'table',
    },
  },
  place_lamp: {
    id: 'place_lamp',
    name: 'Warm Table Lamp',
    icon: '🛋️',
    category: 'placeable',
    description: 'Tabletop brass lantern casting a cozy warm glow.',
    maxStack: 10,
    sellPrice: 75,
    placeable: {
      surface: 'tabletop',
      sizeX: 0.34,
      sizeY: 0.48,
      sizeZ: 0.34,
      color: '#f4c96b',
      autoTile: null,
      functionalType: 'lamp',
    },
  },
  place_plant: {
    id: 'place_plant',
    name: 'Potted Fern',
    icon: '🪴',
    category: 'placeable',
    description: 'Tabletop terracotta planter with lush valley fronds.',
    maxStack: 10,
    sellPrice: 55,
    placeable: {
      surface: 'tabletop',
      sizeX: 0.32,
      sizeY: 0.42,
      sizeZ: 0.32,
      color: '#5fa352',
      autoTile: null,
      functionalType: 'plant',
    },
  },
  place_dish: {
    id: 'place_dish',
    name: 'Pie & Tea Platter',
    icon: '🥧',
    category: 'placeable',
    description: 'Tabletop ceramic platter with freshly baked berry pie.',
    maxStack: 10,
    sellPrice: 65,
    placeable: {
      surface: 'tabletop',
      sizeX: 0.4,
      sizeY: 0.18,
      sizeZ: 0.4,
      color: '#e6dfd3',
      autoTile: null,
      functionalType: 'dish',
    },
  },
};

export function getItemDef(itemId: string): ItemDefinition {
  const def = ITEM_REGISTRY[itemId];
  if (!def) {
    throw new Error(`Unknown item id: ${itemId}`);
  }
  return def;
}