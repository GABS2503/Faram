import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { AudioVfxSystem } from './AudioVfxSystem';
import { EventBus, type GameEvents } from './EventBus';
import { GameLoop } from './GameLoop';
import { GameConfig } from '../data/GameConfig';
import { getItemDef } from '../data/ItemRegistry';
import { createEnvironmentUniforms } from '../shaders/StylizedShaders';
import { FarmWorld } from '../world/FarmWorld';
import { InteractionRaycaster } from '../world/InteractionRaycaster';
import { PlayerController } from '../player/PlayerController';
import { SurvivalStatsSystem } from '../systems/SurvivalStatsSystem';
import { TimeSeasonSystem } from '../systems/TimeSeasonSystem';
import { WeatherLightingSystem } from '../systems/WeatherLightingSystem';
import { InventorySystem } from '../systems/InventorySystem';
import { GridFarmingSystem } from '../systems/GridFarmingSystem';
import { LivestockSystem } from '../systems/LivestockSystem';
import { HouseUpgradeSystem } from '../systems/HouseUpgradeSystem';
import { BuildModeSystem } from '../systems/BuildModeSystem';
import { CharacterCreatorUI } from '../ui/CharacterCreatorUI';
import { SurvivalHUD } from '../ui/SurvivalHUD';
import { InventoryUI } from '../ui/InventoryUI';
import { BuildModeUI } from '../ui/BuildModeUI';

export class GameEngine {
  public readonly events = new EventBus<GameEvents>();
  private readonly envUniforms = createEnvironmentUniforms();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly loop: GameLoop;

  private vfx!: AudioVfxSystem;
  private timeSystem!: TimeSeasonSystem;
  private lightingSystem!: WeatherLightingSystem;
  private world!: FarmWorld;
  private inventory!: InventorySystem;
  private farming!: GridFarmingSystem;
  private livestock!: LivestockSystem;
  private houseSystem!: HouseUpgradeSystem;
  private buildSystem!: BuildModeSystem;
  private player!: PlayerController;
  private interactor!: InteractionRaycaster;
  private stats!: SurvivalStatsSystem;

  private creatorUI!: CharacterCreatorUI;
  private hud!: SurvivalHUD;
  private inventoryUI!: InventoryUI;
  private buildUI!: BuildModeUI;

  private modalOpen = true;
  private cameraYaw = 0.5;
  private cameraPitch = 0.34;
  private cameraDistance = 4.8;
  private targetCameraDistance = 4.8;
  private isDraggingOrbit = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly uiRoot: HTMLElement
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      50,
      window.innerWidth / window.innerHeight,
      0.1,
      260
    );

    this.loop = new GameLoop({
      onFixedUpdate: (dt) => this.fixedUpdate(dt),
      onRender: (alpha, dt) => this.render(alpha, dt),
    });
  }

  public async init(): Promise<void> {
    await RAPIER.init();

    this.vfx = new AudioVfxSystem(this.scene);
    this.timeSystem = new TimeSeasonSystem(this.events);
    this.lightingSystem = new WeatherLightingSystem(
      this.scene,
      this.envUniforms,
      this.events
    );
    this.world = new FarmWorld(
      this.scene,
      this.envUniforms,
      this.lightingSystem,
      this.events
    );

    this.inventory = new InventorySystem(this.events);
    this.farming = new GridFarmingSystem(
      this.scene,
      this.world,
      this.inventory,
      this.vfx,
      this.events
    );
    this.livestock = new LivestockSystem(
      this.scene,
      this.world,
      this.inventory,
      this.vfx,
      this.events
    );
    this.houseSystem = new HouseUpgradeSystem(
      this.scene,
      this.world,
      this.inventory,
      this.vfx,
      this.events
    );
    this.buildSystem = new BuildModeSystem(
      this.scene,
      this.camera,
      this.canvas,
      this.world,
      this.inventory,
      this.farming,
      this.houseSystem,
      this.vfx,
      this.events
    );

    this.player = new PlayerController(this.scene, this.world, this.events);
    await this.player.init();
    this.player.respawnAtHome();

    this.interactor = new InteractionRaycaster(this.world, this.events);
    this.stats = new SurvivalStatsSystem(this.events, this.timeSystem);

    this.hud = new SurvivalHUD(this.uiRoot, this.events, () =>
      this.lightingSystem.cycleWeather()
    );
    this.creatorUI = new CharacterCreatorUI(
      this.uiRoot,
      this.events,
      this.player.getCharacter().getCustomization()
    );
    this.inventoryUI = new InventoryUI(this.uiRoot, this.inventory, this.events);
    this.buildUI = new BuildModeUI(
      this.uiRoot,
      this.buildSystem,
      this.houseSystem,
      this.inventory,
      this.events
    );

    this.bindEvents();
    this.bindInput();
    this.inventory.emitInventory();

    this.events.emit('ui:openCreator', { mode: 'new-game' });
    this.loop.start();
  }

  private bindEvents(): void {
    this.events.on('inventory:updated', ({ selectedItem }) => {
      this.player.syncSelectedHotbarItem(selectedItem);
    });

    this.events.on('ui:openCreator', () => {
      this.modalOpen = true;
      this.timeSystem.setPaused(true);
      this.player.setInputEnabled(false);
      this.targetCameraDistance = 2.45;
      this.cameraPitch = 0.14;
      this.cameraYaw = Math.PI;
    });

    this.events.on('ui:closeCreator', () => {
      this.modalOpen = false;
      this.timeSystem.setPaused(false);
      this.player.setInputEnabled(!this.buildSystem.isActive());
      this.targetCameraDistance = 4.8;
      this.cameraPitch = 0.36;
      this.cameraYaw = 0.5;
    });

    this.events.on('build:toggled', ({ active }) => {
      this.player.setInputEnabled(!active && !this.modalOpen);
    });

    this.events.on('toast:show', ({ message, accent }) => {
      const toast = document.createElement('div');
      toast.className = 'toast-banner';
      if (accent === 'gold') toast.style.borderColor = 'var(--accent-gold)';
      if (accent === 'coral') toast.style.borderColor = 'var(--accent-coral)';
      toast.textContent = message;
      this.uiRoot.appendChild(toast);
      window.setTimeout(() => toast.remove(), 2600);
    });

    this.events.on('player:fainted', () => this.player.setInputEnabled(false));
    this.events.on('player:wokeUp', () => {
      this.player.respawnAtHome();
      if (!this.modalOpen && !this.buildSystem.isActive()) {
        this.player.setInputEnabled(true);
      }
    });
  }

  private bindInput(): void {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.buildSystem.isActive() || this.modalOpen) return;

      if (e.button === 2) {
        this.isDraggingOrbit = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      } else if (e.button === 0) {
        this.useActiveHotbarItem();
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.isDraggingOrbit) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.cameraYaw -= dx * 0.0065;
      this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + dy * 0.005, 0.05, 1.15);
    });

    window.addEventListener('pointerup', () => {
      this.isDraggingOrbit = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.buildSystem.isActive() || this.modalOpen) return;
        const dir = e.deltaY > 0 ? 1 : -1;
        this.inventory.selectHotbarSlot(this.inventory.getSelectedHotbarIndex() + dir);
      },
      { passive: true }
    );

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      // Hotbar 1-0 keys
      if (e.code.startsWith('Digit')) {
        const num = Number(e.code.replace('Digit', ''));
        const idx = num === 0 ? 9 : num - 1;
        this.inventory.selectHotbarSlot(idx);
        return;
      }

      if (e.code === 'KeyI' || e.code === 'Tab') {
        e.preventDefault();
        const isOpen = this.inventoryUI.toggleBackpack();
        this.modalOpen = isOpen;
        this.timeSystem.setPaused(isOpen);
        this.player.setInputEnabled(!isOpen && !this.buildSystem.isActive());
        return;
      }

      if (e.code === 'KeyB' && !this.modalOpen) {
        this.buildSystem.toggle(undefined, this.player.getWorldPosition());
        return;
      }

      if (e.code === 'KeyT') {
        this.lightingSystem.cycleWeather();
        return;
      }

      if (e.code === 'KeyE' && !this.buildSystem.isActive()) {
        this.handleContextInteract();
      }
    });
  }

  private useActiveHotbarItem(): void {
    const selected = this.inventory.getSelectedItem();
    if (!selected) {
      this.farming.harvestHoveredIfReady();
      return;
    }

    const def = getItemDef(selected.itemId);
    if (def.toolKind) {
      this.player.performActiveToolSwing(() => {
        this.farming.applyToolOrItemAtTarget();
      });
    } else if (def.category === 'seed') {
      this.farming.applyToolOrItemAtTarget();
    } else if (def.staminaRestore) {
      if (this.inventory.consumeItem(def.id, 1)) {
        this.player.eatHeldItem();
      }
    }
  }

  private handleContextInteract(): void {
    const playerPos = this.player.getWorldPosition();

    // 1. Harvest mature crop if standing over one
    if (this.farming.harvestHoveredIfReady()) return;

    // 2. Interact with Livestock (Collect Milk/Wool/Eggs, Feed Hay, Brush)
    if (this.livestock.interactWithNearbyAnimal(playerPos)) return;

    // 3. Open placed Storage Chest
    const chestObj = this.buildSystem.findInteractableChestNear(playerPos);
    if (chestObj?.chestId) {
      const chest = this.inventory.getOrCreateChest(chestObj.chestId);
      this.modalOpen = true;
      this.timeSystem.setPaused(true);
      this.player.setInputEnabled(false);
      this.events.emit('chest:opened', { chest });
      return;
    }

    // 4. World Prop Interactables
    const active = this.interactor.getCurrentInteractable();
    if (!active) return;

    if (active.id === 'wardrobe_mirror' && !this.modalOpen) {
      this.events.emit('ui:openCreator', { mode: 'wardrobe' });
    } else if (active.id === 'apple_basket' && !this.modalOpen) {
      this.inventory.addItem('meal_apple', 3);
      this.vfx.playSound('harvest');
      this.events.emit('toast:show', { message: 'Picked +3 Orchard Apples!', accent: 'leaf' });
    } else if (active.id === 'shipping_bin' && !this.modalOpen) {
      this.modalOpen = true;
      this.timeSystem.setPaused(true);
      this.player.setInputEnabled(false);
      this.events.emit('shipping:opened', {
        pendingItems: [],
        estimatedTotal: this.inventory.getShippingEstimate(),
      });
    } else if (active.id === 'carpenter_shop' && !this.modalOpen) {
      this.modalOpen = true;
      this.timeSystem.setPaused(true);
      this.player.setInputEnabled(false);
      this.buildUI.openCarpenterModal(() => {
        this.modalOpen = false;
        this.timeSystem.setPaused(false);
        this.player.setInputEnabled(true);
      });
    } else if (active.id === 'bulletin_board') {
      const isOpen = this.hud.toggleBulletinBoard();
      this.modalOpen = isOpen;
      this.timeSystem.setPaused(isOpen);
      this.player.setInputEnabled(!isOpen);
    }
  }

  private fixedUpdate(fixedDt: number): void {
    if (this.vfx.consumeHitStop(fixedDt)) return;

    this.player.fixedUpdate(fixedDt, this.cameraYaw);
    this.world.stepPhysics(fixedDt);
    this.player.postPhysicsSync(fixedDt);

    const playerPos = this.player.getWorldPosition();
    this.world.chunks.update(playerPos);
    this.livestock.fixedUpdate(fixedDt);

    if (!this.modalOpen && !this.buildSystem.isActive()) {
      this.timeSystem.fixedUpdate(fixedDt);
      this.stats.fixedUpdate(fixedDt, this.player.getMovementTelemetry());
      this.interactor.update(playerPos);
      this.farming.updateTargetFromPlayer(playerPos, this.player.getFacingYaw());

      // Surface contextual prompts for Livestock, Chests, or Farm Soil
      const animalPrompt = this.livestock.getNearbyAnimalPrompt(playerPos);
      const chestNear = this.buildSystem.findInteractableChestNear(playerPos);
      const soilPrompt = this.farming.getHoveredTileSummary();
      const contextLabel =
        animalPrompt ??
        (chestNear ? 'Press [E] — Open Storage Chest' : null) ??
        soilPrompt;

      if (contextLabel && !this.interactor.getCurrentInteractable()) {
        this.events.emit('interaction:prompt', { label: contextLabel });
      }
    }
  }

  private render(alpha: number, frameDt: number): void {
    this.vfx.update(frameDt);
    this.player.updateVisuals(alpha, frameDt);

    if (this.buildSystem.isActive()) {
      this.buildSystem.update(frameDt);
    } else {
      this.updateFollowCamera(frameDt);
    }

    this.lightingSystem.update(
      frameDt,
      this.player.getInterpolatedPosition(),
      this.modalOpen
    );
    this.renderer.render(this.scene, this.camera);
  }

  private updateFollowCamera(dt: number): void {
    this.cameraDistance = THREE.MathUtils.damp(
      this.cameraDistance,
      this.targetCameraDistance,
      8,
      dt
    );

    const playerPos = this.player.getInterpolatedPosition();
    const lookTarget = playerPos.clone().add(
      new THREE.Vector3(this.modalOpen ? 0.42 : 0, this.modalOpen ? 1.05 : 1.15, 0)
    );

    const offsetX =
      Math.sin(this.cameraYaw) * Math.cos(this.cameraPitch) * this.cameraDistance;
    const offsetY = Math.sin(this.cameraPitch) * this.cameraDistance;
    const offsetZ =
      Math.cos(this.cameraYaw) * Math.cos(this.cameraPitch) * this.cameraDistance;

    this.camera.position.set(
      lookTarget.x + offsetX,
      lookTarget.y + offsetY,
      lookTarget.z + offsetZ
    );
    this.camera.lookAt(lookTarget);
  }
}