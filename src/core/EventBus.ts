import type { CharacterCustomization } from '../data/CharacterCatalog';
import type { Season } from '../data/CalendarData';
import type { ToolKind } from '../data/ItemRegistry';

export type LocomotionState = 'Idle' | 'Walk' | 'Jog' | 'Sprint';
export type UpperBodyState = 'None' | 'HoldItem' | 'Eat';
export type WeatherType = 'Sunny' | 'Overcast' | 'Rain' | 'Snow' | 'Storm';
export type WorldZoneId =
  | 'homestead'
  | 'village_square'
  | 'beach_pier'
  | 'forest'
  | 'mining_cave';

export type VehicleKind = 'bicycle' | 'pickup_truck';
export type NPCExpression = 'neutral' | 'happy' | 'blush' | 'surprised' | 'sad';
export type GiftReaction = 'Loved' | 'Liked' | 'Neutral' | 'Disliked';
export type PetCommand = 'Follow' | 'Stay' | 'Herd Livestock' | 'Dig Rare Items';

export interface InventorySlotData {
  itemId: string;
  count: number;
}

export interface StorageChestData {
  id: string;
  name: string;
  color: string;
  slots: Array<InventorySlotData | null>;
}

export interface TimeTickPayload {
  season: Season;
  day: number;
  hour: number;
  minute: number;
  formattedTime: string;
  dayProgress: number;
  isNight: boolean;
  activeFestival: string | null;
  todayBirthday: string | null;
  eligibleCrops: string[];
}

export interface VehicleUpgradeState {
  engineTier: number;
  offroadTires: boolean;
  paintHex: string;
}

export interface VehicleSaveSnapshot {
  id: string;
  kind: VehicleKind;
  position: [number, number, number];
  yaw: number;
  fuel: number;
  upgrades: VehicleUpgradeState;
  trunkSlots: Array<InventorySlotData | null>;
}

export interface NPCSaveSnapshot {
  id: string;
  hearts: number;
  isDating: boolean;
  isMarried: boolean;
  giftedToday: boolean;
  seenHeartEvents: number[];
}

export interface PetSaveSnapshot {
  id: string;
  species: 'dog' | 'cat' | 'fox' | 'tanuki';
  name: string;
  adopted: boolean;
  bondXp: number;
  command: PetCommand;
  position: [number, number, number];
}

export interface FullGameSaveState {
  version: 1;
  slotId: string;
  slotName: string;
  savedAt: string;
  playTimeSeconds: number;
  player: {
    position: [number, number, number];
    yaw: number;
    gold: number;
    stamina: number;
    maxStamina: number;
    hunger: number;
    customization: CharacterCustomization;
    inventory: Array<InventorySlotData | null>;
  };
  worldTime: {
    day: number;
    season: Season;
    timeOfDay: number;
    weather: WeatherType;
  };
  farming: {
    plots: unknown[];
    chests: Record<string, Array<InventorySlotData | null>>;
    houseTier: number;
    placedFurniture: unknown[];
  };
  vehicles: VehicleSaveSnapshot[];
  npcs: NPCSaveSnapshot[];
  pets: PetSaveSnapshot[];
}

export interface GameEvents {
  [key: string]: any;
  // Milestones 1–4: Player, World, Farming, Economy & Building
  'player:locomotionChanged': { state: LocomotionState; speed: number };
  'player:upperBodyChanged': { state: UpperBodyState; itemName: string | null };
  'player:actionPerformed': { action: string; staminaCost: number };
  'player:toolUsed': { tool: ToolKind; worldPoint: { x: number; y: number; z: number } };
  'player:ate': { itemName: string; staminaRestore: number; hungerRestore: number };
  'player:fainted': { day: number; season: Season };
  'player:wokeUp': { day: number; season: Season };
  'stats:updated': {
    stamina: number;
    maxStamina: number;
    hunger: number;
    maxHunger: number;
    fatigueBlend: number;
    isFatigued: boolean;
  };
  'character:updated': { customization: CharacterCustomization };
  'ui:openCreator': { mode: 'new-game' | 'wardrobe' };
  'ui:closeCreator': void;
  'interaction:prompt': { label: string | null };
  'time:tick': TimeTickPayload;
  'time:newDay': {
    season: Season;
    day: number;
    activeFestival: string | null;
    todayBirthday: string | null;
  };
  'weather:changed': {
    weather: WeatherType;
    wetness: number;
    snowCover: number;
  };
  'soil:autoWatered': {
    reason: 'rain' | 'storm';
    season: Season;
    day: number;
  };
  'world:zoneChanged': {
    zoneId: WorldZoneId;
    zoneName: string;
  };
  'inventory:updated': {
    slots: Array<InventorySlotData | null>;
    selectedHotbarIndex: number;
    selectedItem: InventorySlotData | null;
  };
  'economy:goldChanged': {
    gold: number;
    delta: number;
    reason: string;
  };
  'chest:opened': { chest: StorageChestData };
  'shipping:opened': { pendingItems: InventorySlotData[]; estimatedTotal: number };
  'build:toggled': { active: boolean };
  'house:upgraded': { tier: number; tierName: string };
  'toast:show': { message: string; accent?: 'leaf' | 'gold' | 'coral' };

  // Milestone 5: Rideable Vehicles & Trunk Storage
  'vehicle:mounted': { vehicleId: string; kind: VehicleKind };
  'vehicle:dismounted': { vehicleId: string; kind: VehicleKind };
  'vehicle:trunkOpened': { vehicleId: string };
  'vehicle:upgraded': { vehicleId: string; upgrades: VehicleUpgradeState };

  // Milestone 6: Living Village NPCs, Pets & IndexedDB Save System
  'npc:dialogueOpened': { npcId: string };
  'npc:dialogueClosed': { npcId: string };
  'npc:affinityChanged': { npcId: string; hearts: number; reaction?: GiftReaction };
  'npc:married': { npcId: string; npcName: string };
  'pet:adopted': { petId: string; name: string };
  'pet:commandChanged': { petId: string; command: PetCommand };
  'pet:dugItem': { petId: string; itemId: string; count: number; x: number; z: number };
  'save:completed': { slotId: string; savedAt: string };
  'save:loaded': { slotId: string };
}

type Listener<T> = (payload: T) => void;

export class EventBus<TEvents extends Record<string, any> = GameEvents> {
  private listeners = new Map<keyof TEvents, Set<Listener<unknown>>>();

  public on<K extends keyof TEvents>(event: K, listener: Listener<TEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<unknown>);
    return () => this.off(event, listener);
  }

  public off<K extends keyof TEvents>(event: K, listener: Listener<TEvents[K]>): void {
    this.listeners.get(event)?.delete(listener as Listener<unknown>);
  }

  public emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of set) {
      (listener as Listener<TEvents[K]>)(payload);
    }
  }

  public clear(): void {
    this.listeners.clear();
  }
}