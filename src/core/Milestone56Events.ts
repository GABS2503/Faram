import type { Season } from '../data/CalendarData';
import type { WeatherType, VehicleSaveSnapshot } from './EventBus';

export type { VehicleSaveSnapshot };
export type VehicleKind = 'bicycle' | 'pickup_truck';
export type NPCExpression = 'neutral' | 'happy' | 'blush' | 'surprised' | 'sad';
export type GiftReaction = 'Loved' | 'Liked' | 'Neutral' | 'Disliked';
export type PetCommand = 'Follow' | 'Stay' | 'Herd Livestock' | 'Dig Rare Items';

export interface VehicleUpgradeState {
  engineTier: number;
  offroadTires: boolean;
  paintHex: string;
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
    customization: any;
    inventory: any[];
  };
  worldTime: {
    day: number;
    season: Season;
    timeOfDay: number;
    weather: WeatherType;
  };
  farming: {
    plots: any[];
    chests: Record<string, any[]>;
    houseTier: number;
    placedFurniture: any[];
  };
  vehicles: VehicleSaveSnapshot[];
  npcs: NPCSaveSnapshot[];
  pets: PetSaveSnapshot[];
}

export interface Milestone56Events {
  [key: string]: any;
  'vehicle:mounted': { vehicleId: string; kind: VehicleKind };
  'vehicle:dismounted': { vehicleId: string; kind: VehicleKind };
  'vehicle:trunkOpened': { vehicleId: string };
  'vehicle:upgraded': { vehicleId: string; upgrades: VehicleUpgradeState };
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
