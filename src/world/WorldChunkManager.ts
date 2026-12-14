import * as THREE from 'three';
import type { EventBus, GameEvents, WorldZoneId } from '../core/EventBus';
import { GameConfig } from '../data/GameConfig';

interface WorldChunk {
  key: string;
  centerX: number;
  centerZ: number;
  group: THREE.Group;
}

interface ZoneRegion {
  id: WorldZoneId;
  name: string;
  center: THREE.Vector2;
  radius: number;
}

const ZONE_REGIONS: readonly ZoneRegion[] = [
  { id: 'homestead', name: 'Player Homestead', center: new THREE.Vector2(-36, 24), radius: 26 },
  { id: 'village_square', name: 'Central Village Square', center: new THREE.Vector2(0, 0), radius: 34 },
  { id: 'beach_pier', name: 'Sunset Beach & Pier', center: new THREE.Vector2(0, -56), radius: 32 },
  { id: 'forest', name: 'Whispering Forest', center: new THREE.Vector2(-56, -38), radius: 34 },
  { id: 'mining_cave', name: 'Crystal Mining Cave', center: new THREE.Vector2(56, -42), radius: 30 },
];

export class WorldChunkManager {
  private readonly chunks = new Map<string, WorldChunk>();
  private activeZone: WorldZoneId | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly events: EventBus<GameEvents>
  ) {}

  public registerObject(worldPos: THREE.Vector3, obj: THREE.Object3D): void {
    const chunk = this.getOrCreateChunk(worldPos.x, worldPos.z);
    chunk.group.add(obj);
  }

  public update(playerPos: THREE.Vector3): void {
    const maxDist = GameConfig.world.chunkActiveRadius;
    const maxDistSq = maxDist * maxDist;

    for (const chunk of this.chunks.values()) {
      const dx = playerPos.x - chunk.centerX;
      const dz = playerPos.z - chunk.centerZ;
      const shouldBeVisible = dx * dx + dz * dz <= maxDistSq;
      if (chunk.group.visible !== shouldBeVisible) {
        chunk.group.visible = shouldBeVisible;
      }
    }

    this.updateCurrentZone(playerPos);
  }

  private getOrCreateChunk(x: number, z: number): WorldChunk {
    const size = GameConfig.world.chunkSize;
    const cx = Math.floor(x / size);
    const cz = Math.floor(z / size);
    const key = `${cx}:${cz}`;

    let chunk = this.chunks.get(key);
    if (!chunk) {
      const group = new THREE.Group();
      group.name = `WorldChunk_${key}`;
      this.scene.add(group);
      chunk = {
        key,
        centerX: (cx + 0.5) * size,
        centerZ: (cz + 0.5) * size,
        group,
      };
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  private updateCurrentZone(playerPos: THREE.Vector3): void {
    let matched: ZoneRegion = ZONE_REGIONS[1]; // Default to Village Square / Meadow
    let bestDist = Infinity;

    for (const region of ZONE_REGIONS) {
      const dist = Math.hypot(
        playerPos.x - region.center.x,
        playerPos.z - region.center.y
      );
      if (dist <= region.radius && dist < bestDist) {
        matched = region;
        bestDist = dist;
      }
    }

    if (matched.id !== this.activeZone) {
      this.activeZone = matched.id;
      this.events.emit('world:zoneChanged', {
        zoneId: matched.id,
        zoneName: matched.name,
      });
    }
  }
}