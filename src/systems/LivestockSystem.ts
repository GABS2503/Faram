import * as THREE from 'three';
import type { AudioVfxSystem } from '../core/AudioVfxSystem';
import type { EventBus, GameEvents } from '../core/EventBus';
import type { FarmWorld } from '../world/FarmWorld';
import type { InventorySystem } from './InventorySystem';

export type AnimalSpecies = 'cow' | 'sheep' | 'chicken';

export interface LivestockAnimal {
  id: string;
  name: string;
  species: AnimalSpecies;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  wanderTimer: number;
  hearts: number; // 0 to 5
  fedToday: boolean;
  brushedToday: boolean;
  produceReady: boolean;
}

export class LivestockSystem {
  private readonly animals: LivestockAnimal[] = [];
  private readonly pastureCenter = new THREE.Vector2(-47, 16);
  private readonly pastureRadius = 6.2;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: FarmWorld,
    private readonly inventory: InventorySystem,
    private readonly vfx: AudioVfxSystem,
    private readonly events: EventBus<GameEvents>
  ) {
    this.buildBarnAndCoopStructures();
    this.spawnInitialHerd();

    this.events.on('time:newDay', () => {
      for (const a of this.animals) {
        if (a.fedToday) {
          a.produceReady = true;
          a.hearts = Math.min(5, a.hearts + 0.5);
        }
        a.fedToday = false;
        a.brushedToday = false;
      }
    });
  }

  private buildBarnAndCoopStructures(): void {
    const bx = -50;
    const bz = 11;
    const by = this.world.sampleTerrainHeight(bx, bz);

    // Red Cozy Barn
    const barn = new THREE.Group();
    barn.position.set(bx, by, bz);
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 3.2, 4.4),
      new THREE.MeshStandardMaterial({ color: '#b54438', roughness: 0.78 })
    );
    body.position.y = 1.6;
    body.castShadow = true;

    const roof = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 3.8, 1.8, 4),
      new THREE.MeshStandardMaterial({ color: '#4a433e', roughness: 0.85 })
    );
    roof.position.y = 4.1;
    roof.rotation.y = Math.PI / 4;
    barn.add(body, roof);
    this.scene.add(barn);

    // Timber Coop
    const cx = -43.5;
    const cz = 10.5;
    const cy = this.world.sampleTerrainHeight(cx, cz);
    const coop = new THREE.Group();
    coop.position.set(cx, cy, cz);
    const coopBody = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 1.8, 2.4),
      new THREE.MeshStandardMaterial({ color: '#d49b54', roughness: 0.8 })
    );
    coopBody.position.y = 0.9;
    coopBody.castShadow = true;
    coop.add(coopBody);
    this.scene.add(coop);
  }

  private spawnInitialHerd(): void {
    this.createAnimal('cow_1', 'Daisy', 'cow', -48, 16);
    this.createAnimal('sheep_1', 'Woolly', 'sheep', -46, 18);
    this.createAnimal('chicken_1', 'Henrietta', 'chicken', -44, 14.5);
    this.createAnimal('chicken_2', 'Nugget', 'chicken', -45.5, 13.8);
  }

  private createAnimal(
    id: string,
    name: string,
    species: AnimalSpecies,
    x: number,
    z: number
  ): void {
    const group = new THREE.Group();
    const y = this.world.sampleTerrainHeight(x, z);
    group.position.set(x, y, z);

    if (species === 'cow') {
      const torso = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 0.7, 1.25),
        new THREE.MeshStandardMaterial({ color: '#f7f4eb', roughness: 0.8 })
      );
      torso.position.y = 0.68;
      torso.castShadow = true;
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.44, 0.48),
        new THREE.MeshStandardMaterial({ color: '#e8c4b8' })
      );
      head.position.set(0, 0.85, 0.75);
      group.add(torso, head);
    } else if (species === 'sheep') {
      const wool = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.55, 1),
        new THREE.MeshStandardMaterial({ color: '#f2efe6', roughness: 0.95 })
      );
      wool.position.y = 0.56;
      wool.castShadow = true;
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 10, 8),
        new THREE.MeshStandardMaterial({ color: '#474340' })
      );
      head.position.set(0, 0.65, 0.56);
      group.add(wool, head);
    } else {
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.25, 10, 8),
        new THREE.MeshStandardMaterial({ color: '#f5d08a', roughness: 0.8 })
      );
      body.position.y = 0.28;
      body.castShadow = true;
      const comb = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.1, 0.12),
        new THREE.MeshStandardMaterial({ color: '#d62828' })
      );
      comb.position.set(0, 0.48, 0.14);
      group.add(body, comb);
    }

    this.scene.add(group);
    this.animals.push({
      id,
      name,
      species,
      mesh: group,
      position: new THREE.Vector3(x, y, z),
      velocity: new THREE.Vector3(),
      wanderTimer: Math.random() * 2,
      hearts: 2,
      fedToday: false,
      brushedToday: false,
      produceReady: true,
    });
  }

  public fixedUpdate(dt: number): void {
    for (const a of this.animals) {
      a.wanderTimer -= dt;
      if (a.wanderTimer <= 0) {
        a.wanderTimer = 2.0 + Math.random() * 3.0;
        if (Math.random() < 0.35) {
          a.velocity.set(0, 0, 0);
        } else {
          const angle = Math.random() * Math.PI * 2;
          const speed = a.species === 'chicken' ? 1.15 : 0.8;
          a.velocity.set(Math.cos(angle) * speed, 0, Math.sin(angle) * speed);
        }
      }

      // Soft steering pull back toward pasture center if near perimeter
      const dx = this.pastureCenter.x - a.position.x;
      const dz = this.pastureCenter.y - a.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > this.pastureRadius) {
        a.velocity.x += (dx / dist) * 2.5 * dt;
        a.velocity.z += (dz / dist) * 2.5 * dt;
      }

      a.position.x += a.velocity.x * dt;
      a.position.z += a.velocity.z * dt;
      a.position.y = this.world.sampleTerrainHeight(a.position.x, a.position.z);

      a.mesh.position.copy(a.position);
      if (a.velocity.lengthSq() > 0.02) {
        const targetYaw = Math.atan2(a.velocity.x, a.velocity.z);
        a.mesh.rotation.y = targetYaw;
      }
    }
  }

  public getNearbyAnimalPrompt(playerPos: THREE.Vector3): string | null {
    const animal = this.findClosestAnimal(playerPos, 2.3);
    if (!animal) return null;

    const heartsStr = '♥'.repeat(Math.floor(animal.hearts));
    if (animal.produceReady) {
      const prod =
        animal.species === 'cow' ? 'Milk' : animal.species === 'sheep' ? 'Wool' : 'Egg';
      return `Press [E] — Collect ${prod} from ${animal.name} (${heartsStr})`;
    }
    if (!animal.fedToday) {
      return `Press [E] — Feed Hay to ${animal.name} (${heartsStr})`;
    }
    if (!animal.brushedToday) {
      return `Press [E] — Brush & Pet ${animal.name} (${heartsStr})`;
    }
    return `${animal.name} is Happy & Fed (${heartsStr})`;
  }

  public interactWithNearbyAnimal(playerPos: THREE.Vector3): boolean {
    const animal = this.findClosestAnimal(playerPos, 2.3);
    if (!animal) return false;

    // 1. Collect daily produce if ready
    if (animal.produceReady) {
      const produceId =
        animal.species === 'cow'
          ? 'produce_milk'
          : animal.species === 'sheep'
            ? 'produce_wool'
            : 'produce_egg';

      if (this.inventory.addItem(produceId, 1) > 0) {
        animal.produceReady = false;
        this.vfx.playSound('animal');
        this.vfx.spawnBurst(animal.position, '#fff3b0', 10);
        this.events.emit('toast:show', {
          message: `Collected fresh produce from ${animal.name}!`,
          accent: 'gold',
        });
        return true;
      }
      return false;
    }

    // 2. Feed daily Hay
    if (!animal.fedToday) {
      if (this.inventory.consumeItem('mat_hay', 1)) {
        animal.fedToday = true;
        animal.hearts = Math.min(5, animal.hearts + 0.5);
        this.vfx.playSound('animal');
        this.vfx.spawnBurst(animal.position, '#f2c14e', 8);
        this.events.emit('toast:show', {
          message: `Fed ${animal.name}! Produce will be ready tomorrow.`,
          accent: 'leaf',
        });
        return true;
      } else {
        this.events.emit('toast:show', {
          message: 'You need Golden Hay to feed livestock!',
          accent: 'coral',
        });
        return true;
      }
    }

    // 3. Brush & Pet for Heart Affection
    if (!animal.brushedToday) {
      animal.brushedToday = true;
      animal.hearts = Math.min(5, animal.hearts + 0.5);
      this.vfx.playSound('animal');
      this.vfx.spawnBurst(animal.position, '#ff758f', 12);
      this.events.emit('toast:show', {
        message: `Brushed ${animal.name}! Affection increased.`,
        accent: 'leaf',
      });
      return true;
    }

    return false;
  }

  private findClosestAnimal(pos: THREE.Vector3, maxDist: number): LivestockAnimal | null {
    let best: LivestockAnimal | null = null;
    let bestDist = maxDist;
    for (const a of this.animals) {
      const d = pos.distanceTo(a.position);
      if (d < bestDist) {
        bestDist = d;
        best = a;
      }
    }
    return best;
  }
}