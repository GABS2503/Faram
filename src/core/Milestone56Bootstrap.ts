import * as THREE from 'three';
import type { EventBus, GameEvents } from './EventBus';
import type { FullGameSaveState, Milestone56Events } from './Milestone56Events';
import type { FarmWorld } from '../world/FarmWorld';
import type { PlayerController } from '../player/PlayerController';
import { VehicleSystem } from '../vehicles/VehicleSystem';
import { VillageNPCManager } from '../npcs/VillageNPCManager';
import { DialogueCutsceneRunner } from '../npcs/DialogueCutsceneRunner';
import { PetCompanionSystem } from '../pets/PetCompanionSystem';
import { IndexedDBSaveManager } from '../save/IndexedDBSaveManager';

type CombinedEvents = GameEvents & Milestone56Events;

export class Milestone56Bootstrap {
  public readonly vehicles: VehicleSystem;
  public readonly npcs: VillageNPCManager;
  public readonly dialogue: DialogueCutsceneRunner;
  public readonly pets: PetCompanionSystem;
  public readonly saves: IndexedDBSaveManager;

  private playTimeSeconds = 0;

  constructor(
    scene: THREE.Scene,
    world: FarmWorld,
    private readonly player: PlayerController,
    events: EventBus<CombinedEvents>,
    externalStateHooks?: {
      captureWorldState: () => Pick<FullGameSaveState, 'player' | 'worldTime' | 'farming'>;
      applyWorldState: (state: FullGameSaveState) => Promise<void> | void;
    }
  ) {
    this.vehicles = new VehicleSystem(scene, world, player, events);
    this.npcs = new VillageNPCManager(scene, world, events);
    this.dialogue = new DialogueCutsceneRunner(this.npcs, player, events);
    this.pets = new PetCompanionSystem(scene, world, player, events);

    this.saves = new IndexedDBSaveManager(
      {
        captureState: (slotId, slotName) => {
          const pPos = player.getWorldPosition();
          const base = externalStateHooks?.captureWorldState() ?? {
            player: {
              position: [pPos.x, pPos.y, pPos.z] as [number, number, number],
              yaw: player.getFacingYaw(),
              gold: 500,
              stamina: 100,
              maxStamina: 100,
              hunger: 100,
              customization: {},
              inventory: [],
            },
            worldTime: { day: 1, season: 'Spring' as const, timeOfDay: 8, weather: 'Sunny' },
            farming: { plots: [], chests: {}, houseTier: 1, placedFurniture: [] },
          };

          return {
            version: 1,
            slotId,
            slotName,
            savedAt: new Date().toISOString(),
            playTimeSeconds: Math.floor(this.playTimeSeconds),
            ...base,
            vehicles: this.vehicles.serializeVehicles(),
            npcs: this.npcs.serializeNPCs(),
            pets: this.pets.serializePets(),
          };
        },
        applyState: async (state) => {
          await externalStateHooks?.applyWorldState(state);
          this.vehicles.restoreVehicles(state.vehicles);
          this.npcs.restoreNPCs(state.npcs);
          this.pets.restorePets(state.pets);
        },
        setPlayerInputEnabled: (enabled) => player.setInputEnabled(enabled),
      },
      events
    );

    // Autosave on every new day
    events.on('time:newDay', () => {
      void this.saves.saveToSlot('autosave', 'Autosave Slot');
    });

    this.bindGlobalHotkeys();
  }

  public fixedUpdate(fixedDt: number): void {
    this.vehicles.fixedUpdate(fixedDt);
  }

  public update(frameDt: number): void {
    this.playTimeSeconds += frameDt;
    this.vehicles.updateVisuals(frameDt);
    this.npcs.update(frameDt);
    this.pets.update(frameDt);
  }

  /** Query nearest Vehicle, Villager, or Pet interaction prompt for your HUD `[E]` handler */
  public getContextInteraction(): { label: string; action: () => void } | null {
    if (this.dialogue.isOpen()) return null;

    const pPos = this.player.getWorldPosition();

    const vehPrompt = this.vehicles.getVehicleInteractPrompt(pPos);
    if (vehPrompt) return vehPrompt;

    const npc = this.npcs.getNearestInteractableNPC(pPos);
    if (npc) {
      return {
        label: `Press [E] — Talk to ${npc.profile.name} (${npc.profile.role})`,
        action: () => this.dialogue.openConversation(npc),
      };
    }

    const petPrompt = this.pets.getNearestPetPrompt(pPos);
    if (petPrompt) return petPrompt;

    return null;
  }

  private bindGlobalHotkeys(): void {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F5') {
        e.preventDefault();
        void this.saves.saveToSlot('slot_1', 'Homestead Slot 1');
      } else if (e.code === 'F9') {
        e.preventDefault();
        void this.saves.openSaveManagerModal();
      } else if (e.code === 'KeyG' && !this.vehicles.isPlayerDriving() && !this.dialogue.isOpen()) {
        this.pets.cycleCommandNearPlayer(this.player.getWorldPosition());
      } else if (e.code === 'KeyV' && !this.vehicles.isPlayerDriving() && !this.dialogue.isOpen()) {
        this.pets.throwFetchStick(this.player.getWorldPosition(), this.player.getFacingYaw());
      } else if (e.code === 'Escape') {
        this.dialogue.close();
        this.saves.closeModal();
      }
    });
  }
}