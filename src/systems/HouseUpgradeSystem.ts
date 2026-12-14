import * as THREE from 'three';
import type { AudioVfxSystem } from '../core/AudioVfxSystem';
import type { EventBus, GameEvents } from '../core/EventBus';
import {
  FLOORING_OPTIONS,
  getProceduralSurfaceTexture,
  HOUSE_TIERS,
  WALLPAPER_OPTIONS,
  type HouseRoomDef,
} from '../data/HouseCatalog';
import type { FarmWorld } from '../world/FarmWorld';
import type { InventorySystem } from './InventorySystem';

export class HouseUpgradeSystem {
  private currentTier = 0;
  private rooms: HouseRoomDef[] = structuredClone(HOUSE_TIERS[0].rooms);
  private readonly houseRoot = new THREE.Group();
  private readonly roomFloorMeshes = new Map<string, THREE.Mesh>();
  private readonly roomWallMeshes = new Map<string, THREE.Mesh[]>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: FarmWorld,
    private readonly inventory: InventorySystem,
    private readonly vfx: AudioVfxSystem,
    private readonly events: EventBus<GameEvents>
  ) {
    this.houseRoot.name = 'ModularPlayerHouse';
    this.scene.add(this.houseRoot);
    this.rebuildHouseGeometry();
  }

  public getCurrentTier(): number {
    return this.currentTier;
  }

  public getRooms(): HouseRoomDef[] {
    return this.rooms;
  }

  public getFloorSurfaceAt(x: number, z: number): number | null {
    for (const room of this.rooms) {
      if (x >= room.minX && x <= room.maxX && z >= room.minZ && z <= room.maxZ) {
        const baseGround = this.world.sampleTerrainHeight(-42, 31);
        return baseGround + room.floorY;
      }
    }
    return null;
  }

  public canPurchaseNextTier(): {
    available: boolean;
    reason?: string;
    nextTier?: (typeof HOUSE_TIERS)[number];
  } {
    const next = HOUSE_TIERS[this.currentTier + 1];
    if (!next) {
      return { available: false, reason: 'Farmhouse is already at Maximum Tier!' };
    }
    if (this.inventory.getGold() < next.goldCost) {
      return { available: false, reason: `Need ${next.goldCost}g`, nextTier: next };
    }
    if (this.inventory.countItem('mat_wood') < next.woodCost) {
      return { available: false, reason: `Need ${next.woodCost} Cedar Timber`, nextTier: next };
    }
    if (this.inventory.countItem('mat_stone') < next.stoneCost) {
      return { available: false, reason: `Need ${next.stoneCost} Quarry Stone`, nextTier: next };
    }
    return { available: true, nextTier: next };
  }

  public purchaseNextUpgrade(): boolean {
    const check = this.canPurchaseNextTier();
    if (!check.available || !check.nextTier) {
      this.events.emit('toast:show', {
        message: check.reason ?? 'Cannot upgrade house right now.',
        accent: 'coral',
      });
      return false;
    }

    const next = check.nextTier;
    this.inventory.spendGold(next.goldCost, `House Upgrade: ${next.name}`);
    this.inventory.consumeItem('mat_wood', next.woodCost);
    this.inventory.consumeItem('mat_stone', next.stoneCost);

    // Preserve existing room customization while appending newly unlocked rooms
    const prevRoomsById = new Map(this.rooms.map((r) => [r.id, r]));
    this.currentTier = next.tier;
    this.rooms = next.rooms.map((template) => {
      const existing = prevRoomsById.get(template.id);
      return existing ? { ...template, wallpaperId: existing.wallpaperId, flooringId: existing.flooringId } : structuredClone(template);
    });

    this.rebuildHouseGeometry();
    this.vfx.playSound('build');
    this.vfx.spawnBurst(new THREE.Vector3(-42, 1.5, 31), '#f2c14e', 24, 4.5);
    this.events.emit('house:upgraded', { tier: this.currentTier, tierName: next.name });
    this.events.emit('toast:show', {
      message: `Upgraded Home to ${next.name}!`,
      accent: 'gold',
    });
    return true;
  }

  public setRoomWallpaper(roomId: string, wallpaperId: string): void {
    const room = this.rooms.find((r) => r.id === roomId);
    const style = WALLPAPER_OPTIONS.find((w) => w.id === wallpaperId);
    if (!room || !style) return;

    room.wallpaperId = wallpaperId;
    const tex = getProceduralSurfaceTexture(style);
    const walls = this.roomWallMeshes.get(roomId) ?? [];
    for (const wall of walls) {
      const mat = wall.material as THREE.MeshStandardMaterial;
      mat.map = tex;
      mat.needsUpdate = true;
    }
    this.vfx.playSound('build');
  }

  public setRoomFlooring(roomId: string, flooringId: string): void {
    const room = this.rooms.find((r) => r.id === roomId);
    const style = FLOORING_OPTIONS.find((f) => f.id === flooringId);
    if (!room || !style) return;

    room.flooringId = flooringId;
    const tex = getProceduralSurfaceTexture(style);
    const floor = this.roomFloorMeshes.get(roomId);
    if (floor) {
      const mat = floor.material as THREE.MeshStandardMaterial;
      mat.map = tex;
      mat.needsUpdate = true;
    }
    this.vfx.playSound('build');
  }

  private rebuildHouseGeometry(): void {
    this.houseRoot.clear();
    this.roomFloorMeshes.clear();
    this.roomWallMeshes.clear();

    const baseGround = this.world.sampleTerrainHeight(-42, 31);

    // Build cutaway open-top rooms so both interior decoration & exterior silhouette shine
    for (const room of this.rooms) {
      const width = room.maxX - room.minX;
      const depth = room.maxZ - room.minZ;
      const cx = (room.minX + room.maxX) * 0.5;
      const cz = (room.minZ + room.maxZ) * 0.5;
      const fy = baseGround + room.floorY;

      const floorStyle =
        FLOORING_OPTIONS.find((f) => f.id === room.flooringId) ?? FLOORING_OPTIONS[0];
      const floorMat = new THREE.MeshStandardMaterial({
        map: getProceduralSurfaceTexture(floorStyle),
        roughness: 0.78,
      });

      const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(width, 0.24, depth), floorMat);
      floorMesh.position.set(cx, fy - 0.12, cz);
      floorMesh.receiveShadow = true;
      this.houseRoot.add(floorMesh);
      this.roomFloorMeshes.set(room.id, floorMesh);

      const wallStyle =
        WALLPAPER_OPTIONS.find((w) => w.id === room.wallpaperId) ?? WALLPAPER_OPTIONS[0];
      const wallMat = new THREE.MeshStandardMaterial({
        map: getProceduralSurfaceTexture(wallStyle),
        roughness: 0.85,
      });

      const wallHeight = 2.15;
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(width, wallHeight, 0.2), wallMat);
      backWall.position.set(cx, fy + wallHeight * 0.5, room.maxZ);
      backWall.castShadow = true;

      const sideWallL = new THREE.Mesh(new THREE.BoxGeometry(0.2, wallHeight, depth), wallMat);
      sideWallL.position.set(room.minX, fy + wallHeight * 0.5, cz);
      sideWallL.castShadow = true;

      const sideWallR = new THREE.Mesh(new THREE.BoxGeometry(0.2, wallHeight, depth), wallMat);
      sideWallR.position.set(room.maxX, fy + wallHeight * 0.5, cz);
      sideWallR.castShadow = true;

      this.houseRoot.add(backWall, sideWallL, sideWallR);
      this.roomWallMeshes.set(room.id, [backWall, sideWallL, sideWallR]);
    }

    // Modular Exterior Trim & Tier-specific Roof/Chimney/Second-Story Loft Gable
    const trimColor =
      this.currentTier === 2 ? '#8c3b2b' : this.currentTier === 1 ? '#4f7a5b' : '#9c6234';
    const gableWidth = this.currentTier >= 1 ? 11.4 : 6.4;
    const gableCenterX = this.currentTier >= 1 ? -39.5 : -42.0;

    const frontEave = new THREE.Mesh(
      new THREE.BoxGeometry(gableWidth, 0.45, 0.5),
      new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.7 })
    );
    frontEave.position.set(gableCenterX, baseGround + 2.35, 27.9);
    frontEave.castShadow = true;
    this.houseRoot.add(frontEave);

    if (this.currentTier >= 1) {
      // Brick Chimney on Kitchen Wing
      const chimney = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 3.6, 0.75),
        new THREE.MeshStandardMaterial({ color: '#8c4438', roughness: 0.9 })
      );
      chimney.position.set(-34.4, baseGround + 1.8, 33.6);
      chimney.castShadow = true;
      this.houseRoot.add(chimney);
    }

    if (this.currentTier >= 2) {
      // Second-Story Dormer Tower & Stone Terrace Steps
      const dormerRoof = new THREE.Mesh(
        new THREE.ConeGeometry(3.9, 1.8, 4),
        new THREE.MeshStandardMaterial({ color: '#7a3528', roughness: 0.72 })
      );
      dormerRoof.position.set(-42, baseGround + 3.55, 36.5);
      dormerRoof.rotation.y = Math.PI / 4;
      dormerRoof.castShadow = true;

      const terrace = new THREE.Mesh(
        new THREE.BoxGeometry(11.6, 0.2, 1.8),
        new THREE.MeshStandardMaterial({ color: '#a5aab0', roughness: 0.85 })
      );
      terrace.position.set(-39.5, baseGround + 0.08, 27.0);
      terrace.receiveShadow = true;
      this.houseRoot.add(dormerRoof, terrace);
    }
  }
}