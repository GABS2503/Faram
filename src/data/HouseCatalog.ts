import * as THREE from 'three';

export interface HouseRoomDef {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorY: number;
  wallpaperId: string;
  flooringId: string;
}

export interface HouseTierDef {
  tier: number;
  name: string;
  description: string;
  goldCost: number;
  woodCost: number;
  stoneCost: number;
  rooms: HouseRoomDef[];
}

export interface SurfaceStyleOption {
  id: string;
  name: string;
  primaryHex: string;
  secondaryHex: string;
  pattern: 'planks' | 'checker' | 'herringbone' | 'stripes' | 'floral' | 'wainscot';
}

export const WALLPAPER_OPTIONS: readonly SurfaceStyleOption[] = [
  {
    id: 'wall_cream_stripe',
    name: 'Warm Cream Stripes',
    primaryHex: '#f5ebd6',
    secondaryHex: '#e3d2b4',
    pattern: 'stripes',
  },
  {
    id: 'wall_sage_floral',
    name: 'Sage Meadow Floral',
    primaryHex: '#dce8d5',
    secondaryHex: '#9dc295',
    pattern: 'floral',
  },
  {
    id: 'wall_sky_wainscot',
    name: 'Sky Blue Wainscot',
    primaryHex: '#d8e9f2',
    secondaryHex: '#8d6240',
    pattern: 'wainscot',
  },
];

export const FLOORING_OPTIONS: readonly SurfaceStyleOption[] = [
  {
    id: 'floor_oak_planks',
    name: 'Honey Oak Planks',
    primaryHex: '#b8824c',
    secondaryHex: '#966435',
    pattern: 'planks',
  },
  {
    id: 'floor_herringbone',
    name: 'Walnut Herringbone',
    primaryHex: '#7d5233',
    secondaryHex: '#633f25',
    pattern: 'herringbone',
  },
  {
    id: 'floor_terracotta_tile',
    name: 'Kitchen Checker Tile',
    primaryHex: '#e8dec8',
    secondaryHex: '#c47556',
    pattern: 'checker',
  },
];

/**
 * Farmhouse sits centered around (-42, 31) with an open-top interior floor plan
 * so players can walk inside and customize rooms seamlessly.
 */
export const HOUSE_TIERS: readonly HouseTierDef[] = [
  {
    tier: 0,
    name: 'Starter Cabin',
    description: 'Cozy single-room timber cabin with a sunny front porch.',
    goldCost: 0,
    woodCost: 0,
    stoneCost: 0,
    rooms: [
      {
        id: 'room_living',
        name: 'Main Cabin Room',
        minX: -45,
        maxX: -39,
        minZ: 28,
        maxZ: 34,
        floorY: 0.12,
        wallpaperId: 'wall_cream_stripe',
        flooringId: 'floor_oak_planks',
      },
    ],
  },
  {
    tier: 1,
    name: 'Multi-Room Cottage',
    description: 'Adds a spacious Kitchen & Dining wing to the east.',
    goldCost: 1200,
    woodCost: 25,
    stoneCost: 15,
    rooms: [
      {
        id: 'room_living',
        name: 'Living Room',
        minX: -45,
        maxX: -39,
        minZ: 28,
        maxZ: 34,
        floorY: 0.12,
        wallpaperId: 'wall_cream_stripe',
        flooringId: 'floor_oak_planks',
      },
      {
        id: 'room_kitchen',
        name: 'Kitchen Wing',
        minX: -39,
        maxX: -34,
        minZ: 28,
        maxZ: 34,
        floorY: 0.12,
        wallpaperId: 'wall_sky_wainscot',
        flooringId: 'floor_terracotta_tile',
      },
    ],
  },
  {
    tier: 2,
    name: 'Two-Story Farmhouse',
    description: 'Expands with a dormer Upper Loft Suite & wraparound stone terrace.',
    goldCost: 2800,
    woodCost: 50,
    stoneCost: 35,
    rooms: [
      {
        id: 'room_living',
        name: 'Living Room',
        minX: -45,
        maxX: -39,
        minZ: 28,
        maxZ: 34,
        floorY: 0.12,
        wallpaperId: 'wall_cream_stripe',
        flooringId: 'floor_oak_planks',
      },
      {
        id: 'room_kitchen',
        name: 'Kitchen Wing',
        minX: -39,
        maxX: -34,
        minZ: 28,
        maxZ: 34,
        floorY: 0.12,
        wallpaperId: 'wall_sky_wainscot',
        flooringId: 'floor_terracotta_tile',
      },
      {
        id: 'room_loft',
        name: 'Upper Loft Suite',
        minX: -45,
        maxX: -39,
        minZ: 34,
        maxZ: 39,
        floorY: 0.55,
        wallpaperId: 'wall_sage_floral',
        flooringId: 'floor_herringbone',
      },
    ],
  },
];

const textureCache = new Map<string, THREE.CanvasTexture>();

export function getProceduralSurfaceTexture(style: SurfaceStyleOption): THREE.CanvasTexture {
  const cached = textureCache.get(style.id);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = style.primaryHex;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = style.secondaryHex;

  switch (style.pattern) {
    case 'planks':
      for (let y = 0; y < 128; y += 32) {
        ctx.fillRect(0, y, 128, 3);
        ctx.fillRect((y * 2) % 128, y, 3, 32);
      }
      break;
    case 'herringbone':
      for (let y = 0; y < 128; y += 16) {
        for (let x = 0; x < 128; x += 32) {
          ctx.fillRect(x + ((y / 16) % 2) * 16, y, 14, 12);
        }
      }
      break;
    case 'checker':
      for (let y = 0; y < 128; y += 32) {
        for (let x = 0; x < 128; x += 32) {
          if (((x + y) / 32) % 2 === 0) {
            ctx.fillRect(x, y, 32, 32);
          }
        }
      }
      break;
    case 'stripes':
      for (let x = 0; x < 128; x += 24) {
        ctx.fillRect(x, 0, 8, 128);
      }
      break;
    case 'floral':
      for (let y = 16; y < 128; y += 32) {
        for (let x = 16; x < 128; x += 32) {
          ctx.beginPath();
          ctx.arc(x, y, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    case 'wainscot':
      ctx.fillRect(0, 76, 128, 52);
      ctx.fillStyle = '#f8f3e6';
      ctx.fillRect(0, 72, 128, 5);
      break;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(style.id, tex);
  return tex;
}