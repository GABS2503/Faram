import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type {
  EventBus,
  GameEvents,
  InventorySlotData,
  LocomotionState,
} from '../core/EventBus';
import { GameConfig } from '../data/GameConfig';
import { getItemDef } from '../data/ItemRegistry';
import type { FarmWorld } from '../world/FarmWorld';
import { ModularCharacter } from './ModularCharacter';
import { LocomotionAnimator } from './LocomotionAnimator';
import { ToolActionController } from './ToolActionController';

export interface MovementTelemetry {
  isMoving: boolean;
  isSprinting: boolean;
  horizontalSpeed: number;
}

interface HeldEdibleMeta {
  name: string;
  staminaRestore: number;
  hungerRestore: number;
}

export class PlayerController {
  private readonly character = new ModularCharacter();
  private readonly animator: LocomotionAnimator;
  private readonly tools: ToolActionController;
  private readonly rigidBody: RAPIER.RigidBody;

  private readonly keys = new Set<string>();
  private inputEnabled = false;
  private isFatigued = false;
  private heldEdible: HeldEdibleMeta | null = null;
  private isEating = false;

  private currentLocomotion: LocomotionState = 'Idle';
  private currentHorizontalSpeed = 0;

  private readonly prevPhysPos = new THREE.Vector3();
  private readonly currPhysPos = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();
  private targetYaw = 0;

  constructor(
    scene: THREE.Scene,
    private readonly world: FarmWorld,
    private readonly events: EventBus<GameEvents>
  ) {
    this.animator = new LocomotionAnimator(this.character);
    this.tools = new ToolActionController(this.character);
    scene.add(this.character.root);

    const { x, z } = GameConfig.player.homeSpawn;
    const startY = this.world.sampleTerrainHeight(x, z) + 1.1;
    this.prevPhysPos.set(x, startY, z);
    this.currPhysPos.set(x, startY, z);
    this.interpPos.set(x, startY, z);

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, startY, z)
      .lockRotations()
      .setLinearDamping(1.5);
    this.rigidBody = this.world.physics.createRigidBody(bodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.capsule(
      GameConfig.player.capsuleHalfHeight,
      GameConfig.player.capsuleRadius
    )
      .setFriction(0.1)
      .setRestitution(0);
    this.world.physics.createCollider(colliderDesc, this.rigidBody);

    this.bindInputs();
    this.bindEvents();
  }

  public async init(): Promise<void> {
    await this.character.init();
  }

  public getCharacter(): ModularCharacter {
    return this.character;
  }

  public setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
    }
  }

  public getWorldPosition(): THREE.Vector3 {
    return this.currPhysPos.clone();
  }

  public getInterpolatedPosition(): THREE.Vector3 {
    return this.interpPos.clone();
  }

  public getFacingYaw(): number {
    return this.targetYaw;
  }

  public getMovementTelemetry(): MovementTelemetry {
    return {
      isMoving: this.currentHorizontalSpeed > 0.15,
      isSprinting: this.currentLocomotion === 'Sprint',
      horizontalSpeed: this.currentHorizontalSpeed,
    };
  }

  public syncSelectedHotbarItem(item: InventorySlotData | null): void {
    if (this.isEating) return;

    if (!item) {
      this.tools.equipTool(null);
      this.heldEdible = null;
      this.character.setHeldProp(null);
      this.animator.setUpperBodyState('None');
      this.events.emit('player:upperBodyChanged', { state: 'None', itemName: null });
      return;
    }

    const def = getItemDef(item.itemId);
    if (def.toolKind) {
      this.heldEdible = null;
      this.animator.setUpperBodyState('None');
      this.tools.equipTool(def.toolKind);
      this.events.emit('player:upperBodyChanged', { state: 'HoldItem', itemName: def.name });
    } else if (def.staminaRestore) {
      this.tools.equipTool(null);
      this.equipEdibleProp({
        name: def.name,
        staminaRestore: def.staminaRestore,
        hungerRestore: def.hungerRestore ?? 0,
      });
    } else {
      this.tools.equipTool(null);
      this.heldEdible = null;
      this.character.setHeldProp(null);
      this.animator.setUpperBodyState('None');
      this.events.emit('player:upperBodyChanged', { state: 'HoldItem', itemName: def.name });
    }
  }

  public performActiveToolSwing(onImpact: () => void): boolean {
    if (!this.inputEnabled || this.tools.isActionInProgress()) return false;
    return this.tools.triggerUse(() => {
      this.events.emit('player:actionPerformed', {
        action: 'Tool Action',
        staminaCost: GameConfig.survival.actionStaminaCost,
      });
      onImpact();
    });
  }

  public equipEdibleProp(edible: HeldEdibleMeta): void {
    this.heldEdible = edible;

    const foodGroup = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xd9483b, roughness: 0.45 })
    );
    const leaf = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.015, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x5da148 })
    );
    leaf.position.set(0.02, 0.08, 0);
    foodGroup.add(body, leaf);

    this.character.setHeldProp(foodGroup);
    this.animator.setUpperBodyState('HoldItem');
    this.events.emit('player:upperBodyChanged', {
      state: 'HoldItem',
      itemName: edible.name,
    });
  }

  public eatHeldItem(): void {
    if (!this.heldEdible || this.isEating || !this.inputEnabled) return;
    const consumed = { ...this.heldEdible };
    this.isEating = true;

    this.events.emit('player:upperBodyChanged', {
      state: 'Eat',
      itemName: consumed.name,
    });

    this.animator.setUpperBodyState('Eat', () => {
      this.isEating = false;
      this.heldEdible = null;
      this.character.setHeldProp(null);
      this.animator.setUpperBodyState('None');
      this.events.emit('player:upperBodyChanged', { state: 'None', itemName: null });
      this.events.emit('player:ate', {
        itemName: consumed.name,
        staminaRestore: consumed.staminaRestore,
        hungerRestore: consumed.hungerRestore,
      });
    });
  }

  public respawnAtHome(): void {
    const { x, z } = GameConfig.player.homeSpawn;
    const spawnY = this.world.sampleTerrainHeight(x, z) + 1.1;
    this.rigidBody.setTranslation({ x, y: spawnY, z }, true);
    this.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.prevPhysPos.set(x, spawnY, z);
    this.currPhysPos.set(x, spawnY, z);
    this.interpPos.set(x, spawnY, z);
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);

      if (e.code === 'KeyF') {
        this.eatHeldItem();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  private bindEvents(): void {
    this.events.on('character:updated', ({ customization }) => {
      void this.character.applyCustomization(customization);
    });

    this.events.on('stats:updated', ({ fatigueBlend, isFatigued }) => {
      this.isFatigued = isFatigued;
      this.animator.setFatigueWeight(fatigueBlend);
    });
  }

  public fixedUpdate(_fixedDt: number, cameraYaw: number): void {
    this.prevPhysPos.copy(this.currPhysPos);

    let forwardInput = 0;
    let rightInput = 0;

    if (this.inputEnabled && !this.tools.isActionInProgress()) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forwardInput += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forwardInput -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rightInput += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rightInput -= 1;
    }

    const inputVec = new THREE.Vector2(rightInput, forwardInput);
    const hasMoveInput = inputVec.lengthSq() > 0.001;

    const currentVel = this.rigidBody.linvel();
    let targetVx = 0;
    let targetVz = 0;
    let nextState: LocomotionState = 'Idle';

    if (hasMoveInput) {
      inputVec.normalize();

      // Convert camera-relative 2D stick into world XZ direction
      const forwardDir = new THREE.Vector3(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
      const rightDir = new THREE.Vector3(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));

      const moveDir = new THREE.Vector3()
        .addScaledVector(forwardDir, inputVec.y)
        .addScaledVector(rightDir, inputVec.x)
        .normalize();

      const wantsWalk = this.keys.has('ControlLeft') || this.keys.has('KeyC');
      const wantsSprint =
        (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && !this.isFatigued;

      let speed: number = GameConfig.player.jogSpeed;
      nextState = 'Jog';

      if (wantsWalk) {
        speed = GameConfig.player.walkSpeed;
        nextState = 'Walk';
      } else if (wantsSprint) {
        speed = GameConfig.player.sprintSpeed;
        nextState = 'Sprint';
      }

      if (this.isFatigued) {
        speed *= GameConfig.player.fatigueSpeedMultiplier;
        if (nextState === 'Sprint') nextState = 'Jog';
      }

      targetVx = moveDir.x * speed;
      targetVz = moveDir.z * speed;
      this.targetYaw = Math.atan2(moveDir.x, moveDir.z);
    }

    this.rigidBody.setLinvel(
      {
        x: THREE.MathUtils.lerp(currentVel.x, targetVx, 0.25),
        y: currentVel.y,
        z: THREE.MathUtils.lerp(currentVel.z, targetVz, 0.25),
      },
      true
    );

    this.currentHorizontalSpeed = Math.hypot(targetVx, targetVz);

    if (nextState !== this.currentLocomotion) {
      this.currentLocomotion = nextState;
      this.events.emit('player:locomotionChanged', {
        state: nextState,
        speed: this.currentHorizontalSpeed,
      });
    }
  }

  public postPhysicsSync(_fixedDt: number): void {
    const t = this.rigidBody.translation();
    this.currPhysPos.set(t.x, t.y, t.z);
  }

  public updateVisuals(alpha: number, frameDt: number): void {
    this.interpPos.lerpVectors(this.prevPhysPos, this.currPhysPos, alpha);

    // Place character feet at bottom of Rapier capsule
    const footOffset =
      GameConfig.player.capsuleHalfHeight + GameConfig.player.capsuleRadius;
    this.character.root.position.set(
      this.interpPos.x,
      this.interpPos.y - footOffset,
      this.interpPos.z
    );

    // Smooth quaternion rotation toward travel direction
    const targetQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      this.targetYaw
    );
    const slerpFactor = 1 - Math.exp(-GameConfig.player.rotationTurnRate * frameDt);
    this.character.root.quaternion.slerp(targetQuat, slerpFactor);

    this.animator.setLocomotionState(this.currentLocomotion, this.currentHorizontalSpeed);
    this.animator.update(frameDt, this.world.terrainMesh);
    this.tools.update(frameDt);
  }
}