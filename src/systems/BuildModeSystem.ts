import * as THREE from 'three';
import type { AudioVfxSystem } from '../core/AudioVfxSystem';
import type { EventBus, GameEvents } from '../core/EventBus';
import { getItemDef, type AutoTileCategory } from '../data/ItemRegistry';
import { createGhostPreviewMaterial } from '../shaders/StylizedShaders';
import type { FarmWorld } from '../world/FarmWorld';
import type { GridFarmingSystem } from './GridFarmingSystem';
import type { HouseUpgradeSystem } from './HouseUpgradeSystem';
import type { InventorySystem } from './InventorySystem';

export interface PlacedBuildObject {
  uid: string;
  itemId: string;
  gx: number;
  gz: number;
  position: THREE.Vector3;
  rotationY: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  surface: 'ground' | 'tabletop';
  autoTile: AutoTileCategory;
  mesh: THREE.Group;
  chestId?: string;
}

export class BuildModeSystem {
  private active = false;
  private selectedBuildItemId: string = 'place_fence';
  private rotationY = 0;

  // Build camera state
  private readonly panTarget = new THREE.Vector3(-36, 1, 24);
  private zoomDistance = 13.5;
  private isValidPlacement = false;
  private ghostPos = new THREE.Vector3();
  private ghostGridX = 0;
  private ghostGridZ = 0;

  private readonly ghostMaterial = createGhostPreviewMaterial();
  private ghostMesh: THREE.Mesh;

  private readonly placedObjects: PlacedBuildObject[] = [];
  private readonly pointerNdc = new THREE.Vector2();
  private readonly raycaster = new THREE.Raycaster();
  private readonly buildKeys = new Set<string>();
  private isMiddlePanning = false;
  private lastPanX = 0;
  private lastPanY = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly canvas: HTMLCanvasElement,
    private readonly world: FarmWorld,
    private readonly inventory: InventorySystem,
    private readonly farming: GridFarmingSystem,
    private readonly houseSystem: HouseUpgradeSystem,
    private readonly vfx: AudioVfxSystem,
    private readonly events: EventBus<GameEvents>
  ) {
    this.ghostMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.ghostMaterial);
    this.ghostMesh.visible = false;
    this.scene.add(this.ghostMesh);

    this.bindInputs();
  }

  public isActive(): boolean {
    return this.active;
  }

  public getPlacedObjects(): readonly PlacedBuildObject[] {
    return this.placedObjects;
  }

  public setSelectedBuildItem(itemId: string): void {
    this.selectedBuildItemId = itemId;
    this.rebuildGhostGeometry();
  }

  public rotatePlacement(stepRad = Math.PI / 4): void {
    this.rotationY = (this.rotationY + stepRad) % (Math.PI * 2);
    this.ghostMesh.rotation.y = this.rotationY;
  }

  public toggle(force?: boolean, playerFocusPos?: THREE.Vector3): boolean {
    const next = force ?? !this.active;
    if (this.active === next) return this.active;
    this.active = next;

    if (this.active) {
      if (playerFocusPos) {
        this.panTarget.set(playerFocusPos.x, 0.5, playerFocusPos.z);
      }
      this.rebuildGhostGeometry();
      this.ghostMesh.visible = true;
    } else {
      this.ghostMesh.visible = false;
      this.buildKeys.clear();
    }

    this.events.emit('build:toggled', { active: this.active });
    return this.active;
  }

  public findInteractableChestNear(pos: THREE.Vector3): PlacedBuildObject | null {
    for (const obj of this.placedObjects) {
      if (obj.chestId && pos.distanceTo(obj.position) <= 2.2) {
        return obj;
      }
    }
    return null;
  }

  private rebuildGhostGeometry(): void {
    const def = getItemDef(this.selectedBuildItemId);
    const spec = def.placeable;
    if (!spec) return;

    this.ghostMesh.geometry.dispose();
    this.ghostMesh.geometry = new THREE.BoxGeometry(spec.sizeX, spec.sizeY, spec.sizeZ);
    this.ghostMesh.rotation.y = this.rotationY;
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      this.buildKeys.add(e.code);

      if (e.code === 'KeyR') {
        // Shift+R rotates 90 deg, R rotates 45 deg
        this.rotatePlacement(e.shiftKey ? Math.PI / 2 : Math.PI / 4);
      } else if (e.code === 'KeyX') {
        this.demolishAtGhost();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.buildKeys.delete(e.code);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      const rect = this.canvas.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      if (this.isMiddlePanning) {
        const dx = e.clientX - this.lastPanX;
        const dy = e.clientY - this.lastPanY;
        this.lastPanX = e.clientX;
        this.lastPanY = e.clientY;
        this.panTarget.x -= dx * 0.025;
        this.panTarget.z -= dy * 0.025;
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      if (e.button === 1 || e.button === 2) {
        this.isMiddlePanning = true;
        this.lastPanX = e.clientX;
        this.lastPanY = e.clientY;
      } else if (e.button === 0) {
        this.tryPlaceSelectedItem();
      }
    });

    window.addEventListener('pointerup', () => {
      this.isMiddlePanning = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.active) return;
        this.zoomDistance = THREE.MathUtils.clamp(
          this.zoomDistance + e.deltaY * 0.01,
          5.5,
          26.0
        );
      },
      { passive: true }
    );
  }

  public update(dt: number): void {
    if (!this.active) return;

    this.ghostMaterial.uniforms.uTime.value += dt;

    // Smooth WASD build camera panning
    const panSpeed = 12.0 * dt;
    if (this.buildKeys.has('KeyW') || this.buildKeys.has('ArrowUp')) this.panTarget.z -= panSpeed;
    if (this.buildKeys.has('KeyS') || this.buildKeys.has('ArrowDown')) this.panTarget.z += panSpeed;
    if (this.buildKeys.has('KeyA') || this.buildKeys.has('ArrowLeft')) this.panTarget.x -= panSpeed;
    if (this.buildKeys.has('KeyD') || this.buildKeys.has('ArrowRight')) this.panTarget.x += panSpeed;

    // Smoothly lerp camera to angled top-down/isometric build perspective
    const desiredCamPos = new THREE.Vector3(
      this.panTarget.x,
      this.panTarget.y + this.zoomDistance * 0.86,
      this.panTarget.z + this.zoomDistance * 0.62
    );
    const lerpFactor = 1 - Math.exp(-8 * dt);
    this.camera.position.lerp(desiredCamPos, lerpFactor);
    this.camera.lookAt(this.panTarget);

    this.updateRaycastSnap();
  }

  private updateRaycastSnap(): void {
    const def = getItemDef(this.selectedBuildItemId);
    const spec = def.placeable;
    if (!spec) return;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.world.terrainMesh, false);
    if (hits.length === 0) {
      this.ghostMesh.visible = false;
      return;
    }

    this.ghostMesh.visible = true;
    const hitPoint = hits[0].point;

    // Grid snap: 0.5m fine snap for tabletop items, 1.0m grid snap for ground/auto-tile
    const snapStep = spec.surface === 'tabletop' ? 0.5 : 1.0;
    const snappedX = Math.round(hitPoint.x / snapStep) * snapStep;
    const snappedZ = Math.round(hitPoint.z / snapStep) * snapStep;
    this.ghostGridX = Math.round(snappedX);
    this.ghostGridZ = Math.round(snappedZ);

    let surfaceY = this.world.sampleTerrainHeight(snappedX, snappedZ);
    const houseFloorY = this.houseSystem.getFloorSurfaceAt(snappedX, snappedZ);
    if (houseFloorY !== null) {
      surfaceY = houseFloorY;
    }

    let valid = true;

    if (spec.surface === 'tabletop') {
      // Surface-snapping onto placed Tables
      const supportingTable = this.placedObjects.find((obj) => {
        const objDef = getItemDef(obj.itemId);
        if (objDef.placeable?.functionalType !== 'table') return false;
        return (
          Math.abs(snappedX - obj.position.x) <= obj.sizeX * 0.45 &&
          Math.abs(snappedZ - obj.position.z) <= obj.sizeZ * 0.45
        );
      });

      if (supportingTable) {
        surfaceY = supportingTable.position.y + supportingTable.sizeY * 0.5;
      } else {
        valid = false; // Tabletop items require a table surface
      }
    }

    // Check AABB collision against existing objects on the same surface layer
    if (valid) {
      for (const other of this.placedObjects) {
        if (other.surface !== spec.surface) continue;
        const overlapX =
          Math.abs(snappedX - other.position.x) < (spec.sizeX + other.sizeX) * 0.46;
        const overlapZ =
          Math.abs(snappedZ - other.position.z) < (spec.sizeZ + other.sizeZ) * 0.46;
        if (overlapX && overlapZ) {
          valid = false;
          break;
        }
      }
    }

    // Check inventory stock
    if (this.inventory.countItem(def.id) <= 0) {
      valid = false;
    }

    this.isValidPlacement = valid;
    this.ghostPos.set(snappedX, surfaceY + spec.sizeY * 0.5, snappedZ);
    this.ghostMesh.position.copy(this.ghostPos);
    this.ghostMaterial.uniforms.uValid.value = valid ? 1.0 : 0.0;
  }

  public tryPlaceSelectedItem(): boolean {
    if (!this.active || !this.isValidPlacement) return false;
    const def = getItemDef(this.selectedBuildItemId);
    const spec = def.placeable;
    if (!spec) return false;

    if (!this.inventory.consumeItem(def.id, 1)) return false;

    const uid = `build_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const group = this.createPlacedVisual(def.id, spec.color, spec.sizeX, spec.sizeY, spec.sizeZ);
    group.position.copy(this.ghostPos);
    group.rotation.y = this.rotationY;
    this.scene.add(group);

    let chestId: string | undefined;
    if (spec.functionalType === 'chest') {
      chestId = uid;
      this.inventory.getOrCreateChest(chestId, 'Farm Storage Chest', spec.color);
    }

    const placed: PlacedBuildObject = {
      uid,
      itemId: def.id,
      gx: this.ghostGridX,
      gz: this.ghostGridZ,
      position: this.ghostPos.clone(),
      rotationY: this.rotationY,
      sizeX: spec.sizeX,
      sizeY: spec.sizeY,
      sizeZ: spec.sizeZ,
      surface: spec.surface,
      autoTile: spec.autoTile,
      mesh: group,
      chestId,
    };

    this.placedObjects.push(placed);

    if (placed.autoTile) {
      this.refreshAutoTileNeighborhood(placed.gx, placed.gz, placed.autoTile);
    }
    this.syncFunctionalSystems();

    this.vfx.playSound('build');
    this.vfx.spawnBurst(this.ghostPos, '#7bc96f', 10);
    return true;
  }

  private demolishAtGhost(): void {
    const idx = this.placedObjects.findIndex(
      (o) =>
        Math.abs(o.position.x - this.ghostPos.x) < 0.6 &&
        Math.abs(o.position.z - this.ghostPos.z) < 0.6
    );
    if (idx === -1) return;

    const [removed] = this.placedObjects.splice(idx, 1);
    this.scene.remove(removed.mesh);
    this.inventory.addItem(removed.itemId, 1);

    if (removed.autoTile) {
      this.refreshAutoTileNeighborhood(removed.gx, removed.gz, removed.autoTile);
    }
    this.syncFunctionalSystems();
    this.vfx.playSound('chop');
    this.events.emit('toast:show', {
      message: `Picked up ${getItemDef(removed.itemId).name}`,
      accent: 'leaf',
    });
  }

  /**
   * 4-Bit Cardinal Auto-Tiling (N=1, E=2, S=4, W=8) for Fences and Cobblestone Paths.
   */
  private refreshAutoTileNeighborhood(gx: number, gz: number, category: AutoTileCategory): void {
    if (!category) return;
    const coords = [
      [gx, gz],
      [gx, gz - 1],
      [gx + 1, gz],
      [gx, gz + 1],
      [gx - 1, gz],
    ];

    for (const [cx, cz] of coords) {
      const target = this.placedObjects.find(
        (o) => o.autoTile === category && o.gx === cx && o.gz === cz
      );
      if (!target) continue;

      const hasN = this.placedObjects.some(
        (o) => o.autoTile === category && o.gx === cx && o.gz === cz - 1
      );
      const hasE = this.placedObjects.some(
        (o) => o.autoTile === category && o.gx === cx + 1 && o.gz === cz
      );
      const hasS = this.placedObjects.some(
        (o) => o.autoTile === category && o.gx === cx && o.gz === cz + 1
      );
      const hasW = this.placedObjects.some(
        (o) => o.autoTile === category && o.gx === cx - 1 && o.gz === cz
      );

      target.mesh.clear();

      if (category === 'fence') {
        const woodMat = new THREE.MeshStandardMaterial({ color: '#8f5b32', roughness: 0.82 });
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.95, 0.18), woodMat);
        post.castShadow = true;
        target.mesh.add(post);

        const addRail = (ox: number, oz: number, sx: number, sz: number): void => {
          const r1 = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.12, sz), woodMat);
          r1.position.set(ox, 0.18, oz);
          const r2 = r1.clone();
          r2.position.y = -0.14;
          target.mesh.add(r1, r2);
        };

        if (hasN) addRail(0, -0.25, 0.08, 0.5);
        if (hasS) addRail(0, 0.25, 0.08, 0.5);
        if (hasE) addRail(0.25, 0, 0.5, 0.08);
        if (hasW) addRail(-0.25, 0, 0.5, 0.08);
      } else if (category === 'path') {
        const stoneMat = new THREE.MeshStandardMaterial({ color: '#9aa0a6', roughness: 0.9 });
        const borderMat = new THREE.MeshStandardMaterial({ color: '#787e85', roughness: 0.95 });
        const slab = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.06, 0.98), stoneMat);
        slab.receiveShadow = true;
        target.mesh.add(slab);

        // Add curb trim only on exposed outer edges
        if (!hasN) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.09, 0.1), borderMat);
          curb.position.set(0, 0.015, -0.45);
          target.mesh.add(curb);
        }
        if (!hasS) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.09, 0.1), borderMat);
          curb.position.set(0, 0.015, 0.45);
          target.mesh.add(curb);
        }
        if (!hasE) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, 1.0), borderMat);
          curb.position.set(0.45, 0.015, 0);
          target.mesh.add(curb);
        }
        if (!hasW) {
          const curb = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, 1.0), borderMat);
          curb.position.set(-0.45, 0.015, 0);
          target.mesh.add(curb);
        }
      }
    }
  }

  private syncFunctionalSystems(): void {
    const sprinklers = this.placedObjects
      .filter((o) => o.itemId === 'place_sprinkler')
      .map((o) => o.position.clone());
    this.farming.setSprinklerPositions(sprinklers);
  }

  private createPlacedVisual(
    itemId: string,
    colorHex: string,
    sx: number,
    sy: number,
    sz: number
  ): THREE.Group {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.72 });

    if (itemId === 'place_lamp') {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.22, 10), mat);
      base.position.y = -0.1;
      const shade = new THREE.Mesh(
        new THREE.ConeGeometry(0.18, 0.22, 12),
        new THREE.MeshStandardMaterial({
          color: '#fff1c2',
          emissive: '#ffbe44',
          emissiveIntensity: 1.3,
        })
      );
      shade.position.y = 0.08;
      const light = new THREE.PointLight('#ffbe44', 1.8, 6);
      light.position.y = 0.1;
      group.add(base, shade, light);
      return group;
    }

    if (itemId === 'place_plant') {
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.09, 0.18, 10),
        new THREE.MeshStandardMaterial({ color: '#c46b45' })
      );
      pot.position.y = -0.11;
      const foliage = new THREE.Mesh(new THREE.DodecahedronGeometry(0.17, 1), mat);
      foliage.position.y = 0.06;
      group.add(pot, foliage);
      return group;
    }

    const box = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);
    return group;
  }
}