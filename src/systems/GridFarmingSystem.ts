import * as THREE from 'three';
import type { AudioVfxSystem } from '../core/AudioVfxSystem';
import type { EventBus, GameEvents } from '../core/EventBus';
import type { Season } from '../data/CalendarData';
import { getItemDef } from '../data/ItemRegistry';
import type { FarmWorld } from '../world/FarmWorld';
import type { InventorySystem } from './InventorySystem';

interface FarmTileState {
  gx: number;
  gz: number;
  worldPos: THREE.Vector3;
  tilled: boolean;
  watered: boolean;
  seedItemId: string | null;
  growthDays: number;
  daysRequired: number;
}

export class GridFarmingSystem {
  public static readonly COLS = 12;
  public static readonly ROWS = 10;
  public static readonly TILE_SIZE = 1.25;
  public static readonly ORIGIN_X = -34.5;
  public static readonly ORIGIN_Z = 13.5;

  private readonly tiles: FarmTileState[] = [];
  private readonly soilInstanced: THREE.InstancedMesh;
  private readonly cropStageInstanced: THREE.InstancedMesh[] = [];
  private readonly cursorMesh: THREE.Mesh;

  private hoveredTile: FarmTileState | null = null;
  private currentSeason: Season = 'Spring';
  private sprinklerPositions: THREE.Vector3[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: FarmWorld,
    private readonly inventory: InventorySystem,
    private readonly vfx: AudioVfxSystem,
    private readonly events: EventBus<GameEvents>
  ) {
    // 1. InstancedMesh for Tilled / Watered Soil Tiles
    const maxTiles = GridFarmingSystem.COLS * GridFarmingSystem.ROWS;
    const soilGeo = new THREE.BoxGeometry(1.12, 0.14, 1.12);
    const soilMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.88,
    });
    this.soilInstanced = new THREE.InstancedMesh(soilGeo, soilMat, maxTiles);
    this.soilInstanced.receiveShadow = true;
    this.scene.add(this.soilInstanced);

    // 2. Multi-stage InstancedMesh crop meshes (Stage 0 = Sprout, Stage 1 = Leafy, Stage 2 = Mature)
    const stageGeos = [
      new THREE.ConeGeometry(0.14, 0.25, 6),
      new THREE.DodecahedronGeometry(0.26, 0),
      new THREE.DodecahedronGeometry(0.42, 1),
    ];
    stageGeos[0].translate(0, 0.14, 0);
    stageGeos[1].translate(0, 0.28, 0);
    stageGeos[2].translate(0, 0.44, 0);

    for (const geo of stageGeos) {
      const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.72 });
      const inst = new THREE.InstancedMesh(geo, mat, maxTiles);
      inst.castShadow = true;
      this.scene.add(inst);
      this.cropStageInstanced.push(inst);
    }

    // 3. Selection reticle
    this.cursorMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.56, 4),
      new THREE.MeshBasicMaterial({ color: '#f2c14e', side: THREE.DoubleSide })
    );
    this.cursorMesh.rotation.x = -Math.PI / 2;
    this.cursorMesh.rotation.z = Math.PI / 4;
    this.cursorMesh.visible = false;
    this.scene.add(this.cursorMesh);

    this.initGrid();
    this.bindEvents();
    this.rebuildInstances();
  }

  private initGrid(): void {
    for (let gz = 0; gz < GridFarmingSystem.ROWS; gz++) {
      for (let gx = 0; gx < GridFarmingSystem.COLS; gx++) {
        const wx = GridFarmingSystem.ORIGIN_X + gx * GridFarmingSystem.TILE_SIZE;
        const wz = GridFarmingSystem.ORIGIN_Z + gz * GridFarmingSystem.TILE_SIZE;
        const wy = this.world.sampleTerrainHeight(wx, wz);

        // Pre-till a starter 3x3 patch near the farmhouse
        const isStarterPatch = gx >= 2 && gx <= 4 && gz >= 5 && gz <= 7;
        this.tiles.push({
          gx,
          gz,
          worldPos: new THREE.Vector3(wx, wy, wz),
          tilled: isStarterPatch,
          watered: false,
          seedItemId: null,
          growthDays: 0,
          daysRequired: 2,
        });
      }
    }
  }

  private bindEvents(): void {
    this.events.on('time:tick', ({ season }) => {
      this.currentSeason = season;
    });

    this.events.on('soil:autoWatered', () => {
      let changed = false;
      for (const tile of this.tiles) {
        if (tile.tilled && !tile.watered) {
          tile.watered = true;
          changed = true;
        }
      }
      if (changed) this.rebuildInstances();
    });

    this.events.on('time:newDay', () => {
      for (const tile of this.tiles) {
        if (tile.tilled && tile.seedItemId && tile.watered) {
          tile.growthDays = Math.min(tile.daysRequired, tile.growthDays + 1);
        }
        tile.watered = false;

        // Sprinklers placed in Build Mode auto-water a 3x3 tile radius each morning
        if (tile.tilled) {
          for (const sp of this.sprinklerPositions) {
            if (
              Math.abs(tile.worldPos.x - sp.x) <= GridFarmingSystem.TILE_SIZE * 1.35 &&
              Math.abs(tile.worldPos.z - sp.z) <= GridFarmingSystem.TILE_SIZE * 1.35
            ) {
              tile.watered = true;
              break;
            }
          }
        }
      }
      this.rebuildInstances();
    });
  }

  public setSprinklerPositions(positions: THREE.Vector3[]): void {
    this.sprinklerPositions = positions;
  }

  public updateTargetFromPlayer(playerPos: THREE.Vector3, playerYaw: number): void {
    const reachPoint = new THREE.Vector3(
      playerPos.x + Math.sin(playerYaw) * 1.25,
      playerPos.y,
      playerPos.z + Math.cos(playerYaw) * 1.25
    );

    let best: FarmTileState | null = null;
    let bestDist = 1.15;

    for (const tile of this.tiles) {
      const d = Math.hypot(reachPoint.x - tile.worldPos.x, reachPoint.z - tile.worldPos.z);
      if (d < bestDist) {
        bestDist = d;
        best = tile;
      }
    }

    this.hoveredTile = best;
    if (best) {
      this.cursorMesh.visible = true;
      this.cursorMesh.position.set(best.worldPos.x, best.worldPos.y + 0.14, best.worldPos.z);
    } else {
      this.cursorMesh.visible = false;
    }
  }

  public getHoveredTileSummary(): string | null {
    const t = this.hoveredTile;
    if (!t) return null;
    if (!t.tilled) return 'Untilled Homestead Soil (Use Hoe)';
    if (!t.seedItemId) {
      return `Tilled Soil (${t.watered ? 'Watered' : 'Dry'}) — Plant Seeds`;
    }
    const seedDef = getItemDef(t.seedItemId);
    if (t.growthDays >= t.daysRequired) {
      return `Mature ${seedDef.name.replace(' Seeds', '')}! Press [E] or Sickle to Harvest`;
    }
    return `${seedDef.name.replace(' Seeds', '')} (Day ${t.growthDays}/${t.daysRequired}, ${
      t.watered ? 'Watered' : 'Needs Water'
    })`;
  }

  public applyToolOrItemAtTarget(): boolean {
    const tile = this.hoveredTile;
    if (!tile) return false;

    const selected = this.inventory.getSelectedItem();
    if (!selected) {
      return this.tryHarvestTile(tile);
    }

    const def = getItemDef(selected.itemId);

    // 1. Hoe -> Till soil
    if (def.toolKind === 'hoe') {
      if (!tile.tilled) {
        tile.tilled = true;
        this.vfx.playSound('till');
        this.vfx.triggerHitStop(0.05);
        this.vfx.spawnBurst(tile.worldPos, '#8c5e3c', 10);
        this.rebuildInstances();
        return true;
      }
      return false;
    }

    // 2. Watering Can -> Water soil (shader-darkened)
    if (def.toolKind === 'watering_can') {
      if (tile.tilled && !tile.watered) {
        tile.watered = true;
        this.vfx.playSound('water');
        this.vfx.spawnBurst(tile.worldPos, '#5ec8f8', 12, 2.4);
        this.rebuildInstances();
        return true;
      }
      return false;
    }

    // 3. Sickle -> Harvest mature crop
    if (def.toolKind === 'sickle') {
      return this.tryHarvestTile(tile);
    }

    // 4. Seeds -> Plant seasonal crop
    if (def.category === 'seed') {
      if (!tile.tilled) {
        this.events.emit('toast:show', {
          message: 'Till the soil with your Hoe first!',
          accent: 'coral',
        });
        return false;
      }
      if (tile.seedItemId) return false;

      if (def.eligibleSeasons && !def.eligibleSeasons.includes(this.currentSeason)) {
        this.events.emit('toast:show', {
          message: `${def.name} can only grow in ${def.eligibleSeasons.join('/')}!`,
          accent: 'coral',
        });
        return false;
      }

      if (this.inventory.consumeItem(def.id, 1)) {
        tile.seedItemId = def.id;
        tile.growthDays = 0;
        tile.daysRequired = def.daysToGrow ?? 2;
        this.vfx.playSound('plant');
        this.vfx.spawnBurst(tile.worldPos, '#7bc96f', 8);
        this.rebuildInstances();
        return true;
      }
    }

    return false;
  }

  public harvestHoveredIfReady(): boolean {
    if (!this.hoveredTile) return false;
    return this.tryHarvestTile(this.hoveredTile);
  }

  private tryHarvestTile(tile: FarmTileState): boolean {
    if (!tile.seedItemId || tile.growthDays < tile.daysRequired) return false;
    const seedDef = getItemDef(tile.seedItemId);
    const cropId = seedDef.cropId;
    if (!cropId) return false;

    const added = this.inventory.addItem(cropId, 1);
    if (added <= 0) {
      this.events.emit('toast:show', { message: 'Backpack is full!', accent: 'coral' });
      return false;
    }

    const cropDef = getItemDef(cropId);
    tile.seedItemId = null;
    tile.growthDays = 0;

    this.vfx.playSound('harvest');
    this.vfx.triggerHitStop(0.055);
    this.vfx.spawnBurst(tile.worldPos, seedDef.cropColor ?? '#f2c14e', 14);
    this.events.emit('toast:show', {
      message: `Harvested ${cropDef.name}!`,
      accent: 'leaf',
    });
    this.rebuildInstances();
    return true;
  }

  private rebuildInstances(): void {
    const dummy = new THREE.Object3D();
    const dryColor = new THREE.Color('#8c5e3c');
    const wetColor = new THREE.Color('#3b2313');
    const sproutColor = new THREE.Color('#6ab04c');

    let soilIdx = 0;
    const stageCounts = [0, 0, 0];

    for (const tile of this.tiles) {
      if (!tile.tilled) continue;

      dummy.position.set(tile.worldPos.x, tile.worldPos.y + 0.06, tile.worldPos.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();

      this.soilInstanced.setMatrixAt(soilIdx, dummy.matrix);
      this.soilInstanced.setColorAt(soilIdx, tile.watered ? wetColor : dryColor);
      soilIdx++;

      if (tile.seedItemId) {
        const seedDef = getItemDef(tile.seedItemId);
        const progress = tile.growthDays / Math.max(1, tile.daysRequired);
        const stageIdx = progress >= 1 ? 2 : progress >= 0.5 ? 1 : 0;

        const cIdx = stageCounts[stageIdx]++;
        this.cropStageInstanced[stageIdx].setMatrixAt(cIdx, dummy.matrix);
        this.cropStageInstanced[stageIdx].setColorAt(
          cIdx,
          stageIdx === 2
            ? new THREE.Color(seedDef.cropColor ?? '#f2c14e')
            : sproutColor
        );
      }
    }

    this.soilInstanced.count = soilIdx;
    this.soilInstanced.instanceMatrix.needsUpdate = true;
    if (this.soilInstanced.instanceColor) this.soilInstanced.instanceColor.needsUpdate = true;

    for (let s = 0; s < 3; s++) {
      this.cropStageInstanced[s].count = stageCounts[s];
      this.cropStageInstanced[s].instanceMatrix.needsUpdate = true;
      if (this.cropStageInstanced[s].instanceColor) {
        this.cropStageInstanced[s].instanceColor.needsUpdate = true;
      }
    }
  }
}