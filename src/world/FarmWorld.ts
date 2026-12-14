import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { EventBus, GameEvents } from '../core/EventBus';
import { GameConfig } from '../data/GameConfig';
import {
  applyTerrainSurfaceShader,
  applyWindSwayShader,
  createStylizedWaterMaterial,
  type EnvironmentShaderUniforms,
} from '../shaders/StylizedShaders';
import type { WeatherLightingSystem } from '../systems/WeatherLightingSystem';
import { WorldChunkManager } from './WorldChunkManager';

export interface WorldInteractable {
  id:
    | 'wardrobe_mirror'
    | 'apple_basket'
    | 'shipping_bin'
    | 'bulletin_board'
    | 'carpenter_shop'
    | 'cave_entrance';
  label: string;
  position: THREE.Vector3;
  radius: number;
}

export class FarmWorld {
  public readonly physics: RAPIER.World;
  public readonly terrainMesh: THREE.Mesh;
  public readonly chunks: WorldChunkManager;
  public readonly interactables: WorldInteractable[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly envUniforms: EnvironmentShaderUniforms,
    private readonly lighting: WeatherLightingSystem,
    private readonly events: EventBus<GameEvents>
  ) {
    this.physics = new RAPIER.World({ x: 0, y: GameConfig.player.gravity, z: 0 });
    this.chunks = new WorldChunkManager(this.scene, this.events);

    this.terrainMesh = this.buildMultiZoneTerrain();
    this.buildStylizedWater();
    this.buildPlayerHomestead();
    this.buildCentralVillageSquare();
    this.buildOutskirts();
    this.buildInstancedFoliageAndRocks();
  }

  public stepPhysics(fixedDt: number): void {
    this.physics.timestep = fixedDt;
    this.physics.step();
  }

  /**
   * Computes continuous terrain elevation across:
   * - Flat Village Square (0, 0)
   * - Flat Player Homestead (-36, 24)
   * - Sloping Sandy Beach & Ocean at -Z < -40
   * - Elevated Forest Ridge (-X, -Z) and Mining Cliff (+X, -Z)
   */
  public sampleTerrainHeight(x: number, z: number): number {
    // 1. Beach & Ocean drop-off toward z < -40
    if (z < -40) {
      const beachT = THREE.MathUtils.clamp((-40 - z) / 28, 0, 1);
      const cliffBoost =
        x > 36 ? THREE.MathUtils.smoothstep(x, 36, 58) * 3.8 : 0;
      return THREE.MathUtils.lerp(0.15, -2.4, beachT) + cliffBoost;
    }

    // 2. Flatten Central Village Square (0,0) and Player Homestead (-36,24)
    const distPlaza = Math.hypot(x, z);
    const plazaFlat = THREE.MathUtils.smoothstep(distPlaza, 18, 32);

    const distHome = Math.hypot(x - -36, z - 24);
    const homeFlat = THREE.MathUtils.smoothstep(distHome, 16, 28);

    // 3. Gentle rolling hills + forest/cave elevation
    const hills =
      Math.sin(x * 0.08) * 0.85 +
      Math.cos(z * 0.09) * 0.75 +
      Math.sin((x + z) * 0.05) * 0.5;

    const caveMountain =
      THREE.MathUtils.smoothstep(x, 38, 68) *
      THREE.MathUtils.smoothstep(-z, 18, 48) *
      4.5;

    return (hills + caveMountain) * plazaFlat * homeFlat;
  }

  /** Returns surface type code: 0 = grass, 1 = dirt path, 2 = sand, 3 = stone plaza */
  private classifySurface(x: number, z: number): number {
    if (z < -42 && x < 42) return 2; // Beach sand
    if (Math.hypot(x, z) < 17) return 3; // Village Square cobblestone

    // Main dirt roads connecting Homestead (-36,24), Square (0,0), Beach (0,-48), Forest (-50,-34), Cave (48,-32)
    const dHomeRoad = this.distToSegment(x, z, -36, 24, 0, 0);
    const dBeachRoad = this.distToSegment(x, z, 0, 0, 0, -48);
    const dForestRoad = this.distToSegment(x, z, -12, -8, -50, -34);
    const dCaveRoad = this.distToSegment(x, z, 12, -8, 48, -32);

    const minRoad = Math.min(dHomeRoad, dBeachRoad, dForestRoad, dCaveRoad);
    if (minRoad < 2.6) return 1;

    return 0;
  }

  private distToSegment(
    px: number,
    pz: number,
    ax: number,
    az: number,
    bx: number,
    bz: number
  ): number {
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    const t =
      lenSq > 0
        ? THREE.MathUtils.clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1)
        : 0;
    return Math.hypot(px - (ax + t * abx), pz - (az + t * abz));
  }

  private buildMultiZoneTerrain(): THREE.Mesh {
    const { size, segments } = GameConfig.world;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const surfaceTypes = new Float32Array(pos.count);

    const cGrass = new THREE.Color('#78b856');
    const cDirt = new THREE.Color('#b58b5b');
    const cSand = new THREE.Color('#edd69b');
    const cStone = new THREE.Color('#9ea3a8');

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = this.sampleTerrainHeight(x, z);
      pos.setY(i, y);

      const sType = this.classifySurface(x, z);
      surfaceTypes[i] = sType;

      const c =
        sType === 2 ? cSand : sType === 3 ? cStone : sType === 1 ? cDirt : cGrass;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSurfaceType', new THREE.BufferAttribute(surfaceTypes, 1));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
    });
    applyTerrainSurfaceShader(mat, this.envUniforms);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'CozyWorldTerrain';
    this.scene.add(mesh);

    // Static Rapier trimesh collider
    const vertices = new Float32Array(pos.array);
    const indexAttr = geo.index;
    if (indexAttr) {
      const indices = new Uint32Array(indexAttr.array);
      const colliderDesc = RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(0.85);
      this.physics.createCollider(colliderDesc);
    }

    return mesh;
  }

  private buildStylizedWater(): void {
    const waterLevel = GameConfig.world.waterLevel;
    const geo = new THREE.PlaneGeometry(180, 62, 120, 48);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, waterLevel, -62);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const shoreDepth = new Float32Array(pos.count);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const groundY = this.sampleTerrainHeight(x, z);
      shoreDepth[i] = waterLevel - groundY;
    }
    geo.setAttribute('aShoreDepth', new THREE.BufferAttribute(shoreDepth, 1));

    const mat = createStylizedWaterMaterial(this.envUniforms);
    const waterMesh = new THREE.Mesh(geo, mat);
    waterMesh.name = 'StylizedOceanWater';
    this.scene.add(waterMesh);
  }

  private addStaticColliderBox(
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number
  ): void {
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z);
    this.physics.createCollider(desc);
  }

  private createBuilding(
    x: number,
    z: number,
    w: number,
    h: number,
    d: number,
    wallHex: string,
    roofHex: string,
    rotY = 0
  ): THREE.Group {
    const y = this.sampleTerrainHeight(x, z);
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = rotY;

    const walls = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: wallHex, roughness: 0.8 })
    );
    walls.position.y = h * 0.5;
    walls.castShadow = true;
    walls.receiveShadow = true;

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(Math.max(w, d) * 0.76, h * 0.55, 4),
      new THREE.MeshStandardMaterial({ color: roofHex, roughness: 0.72 })
    );
    roof.position.y = h + h * 0.25;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;

    const winMat = new THREE.MeshStandardMaterial({
      color: '#bfe6ff',
      emissive: '#ffcf70',
      emissiveIntensity: 0,
      roughness: 0.2,
    });
    this.lighting.registerEmissiveWindow(winMat);

    const win1 = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), winMat);
    win1.position.set(-w * 0.24, h * 0.52, d * 0.5 + 0.02);
    const win2 = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), winMat);
    win2.position.set(w * 0.24, h * 0.52, d * 0.5 + 0.02);

    const door = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 1.85, 0.12),
      new THREE.MeshStandardMaterial({ color: '#6b4226', roughness: 0.75 })
    );
    door.position.set(0, 0.92, d * 0.5 + 0.02);

    group.add(walls, roof, win1, win2, door);
    this.chunks.registerObject(new THREE.Vector3(x, y, z), group);
    this.addStaticColliderBox(x, y + h * 0.5, z, w * 0.5, h * 0.5, d * 0.5);
    return group;
  }

  private createStreetLamp(x: number, z: number): void {
    const y = this.sampleTerrainHeight(x, z);
    const lamp = new THREE.Group();
    lamp.position.set(x, y, z);

    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.11, 3.1, 8),
      new THREE.MeshStandardMaterial({ color: '#333940', metalness: 0.6, roughness: 0.4 })
    );
    post.position.y = 1.55;
    post.castShadow = true;

    const bulbMat = new THREE.MeshStandardMaterial({
      color: '#fff4d2',
      emissive: '#ffbe55',
      emissiveIntensity: 0,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), bulbMat);
    bulb.position.y = 3.2;

    const pointLight = new THREE.PointLight('#ffbe55', 0, 14, 1.6);
    pointLight.position.set(0, 3.15, 0);

    lamp.add(post, bulb, pointLight);
    this.chunks.registerObject(new THREE.Vector3(x, y, z), lamp);
    this.lighting.registerStreetLamp({ light: pointLight, bulbMaterial: bulbMat });
  }

  private buildPlayerHomestead(): void {
    // Note: The modular player farmhouse at (-42, 31) is managed by HouseUpgradeSystem,
    // and the tillable soil grid at (-34.5, 13.5) is managed by GridFarmingSystem.

    // 1. Overnight Shipping Bin
    const shipPos = new THREE.Vector3(-30.5, this.sampleTerrainHeight(-30.5, 27.2), 27.2);
    const shipGroup = new THREE.Group();
    shipGroup.position.copy(shipPos);

    const shipBox = new THREE.Mesh(
      new THREE.BoxGeometry(1.35, 0.88, 0.85),
      new THREE.MeshStandardMaterial({ color: '#8f5229', roughness: 0.78 })
    );
    shipBox.position.y = 0.44;
    shipBox.castShadow = true;

    const shipLid = new THREE.Mesh(
      new THREE.BoxGeometry(1.42, 0.12, 0.92),
      new THREE.MeshStandardMaterial({ color: '#6b3b1c', roughness: 0.7 })
    );
    shipLid.position.y = 0.92;
    shipGroup.add(shipBox, shipLid);

    this.chunks.registerObject(shipPos, shipGroup);
    this.addStaticColliderBox(shipPos.x, shipPos.y + 0.45, shipPos.z, 0.68, 0.45, 0.43);

    this.interactables.push({
      id: 'shipping_bin',
      label: 'Press [E] — Open Overnight Shipping Bin',
      position: shipPos,
      radius: 2.3,
    });

    // 2. Wardrobe Mirror near Homestead porch
    const mirrorPos = new THREE.Vector3(-36.5, this.sampleTerrainHeight(-36.5, 25.5), 25.5);
    const mirror = new THREE.Group();
    mirror.position.copy(mirrorPos);
    mirror.rotation.y = 0.55;

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 2.0, 0.14),
      new THREE.MeshStandardMaterial({ color: '#7c4e2d', roughness: 0.65 })
    );
    frame.position.y = 1.0;
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.86, 1.72),
      new THREE.MeshStandardMaterial({
        color: '#bde8f5',
        emissive: '#244652',
        roughness: 0.12,
        metalness: 0.85,
      })
    );
    glass.position.set(0, 1.0, 0.08);
    mirror.add(frame, glass);
    this.chunks.registerObject(mirrorPos, mirror);

    this.interactables.push({
      id: 'wardrobe_mirror',
      label: 'Press [E] — Open Wardrobe Mirror',
      position: mirrorPos,
      radius: 2.2,
    });

    // 3. Orchard Apple Basket
    const basketPos = new THREE.Vector3(-32.2, this.sampleTerrainHeight(-32.2, 26.5), 26.5);
    const basket = new THREE.Group();
    basket.position.copy(basketPos);
    const crate = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 0.52, 0.85),
      new THREE.MeshStandardMaterial({ color: '#9c6638' })
    );
    crate.position.y = 0.26;
    const apples = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 12, 10),
      new THREE.MeshStandardMaterial({ color: '#d9483b' })
    );
    apples.position.y = 0.52;
    basket.add(crate, apples);
    this.chunks.registerObject(basketPos, basket);

    this.interactables.push({
      id: 'apple_basket',
      label: 'Press [E] — Pick Fresh Apple',
      position: basketPos,
      radius: 2.2,
    });

    this.createStreetLamp(-29, 25);
  }

  private buildCentralVillageSquare(): void {
    // 1. Center Tiered Stone Fountain
    const fPos = new THREE.Vector3(0, this.sampleTerrainHeight(0, 0), 0);
    const fountain = new THREE.Group();
    fountain.position.copy(fPos);

    const basin = new THREE.Mesh(
      new THREE.CylinderGeometry(2.8, 3.0, 0.75, 20),
      new THREE.MeshStandardMaterial({ color: '#8f969c', roughness: 0.8 })
    );
    basin.position.y = 0.38;
    basin.castShadow = true;

    const waterDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(2.55, 2.55, 0.68, 20),
      new THREE.MeshStandardMaterial({ color: '#48cae4', roughness: 0.15 })
    );
    waterDisc.position.y = 0.42;

    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.65, 1.9, 14),
      new THREE.MeshStandardMaterial({ color: '#7f878d', roughness: 0.8 })
    );
    pillar.position.y = 1.05;

    fountain.add(basin, waterDisc, pillar);
    this.chunks.registerObject(fPos, fountain);
    this.addStaticColliderBox(0, 0.5, 0, 2.6, 0.6, 2.6);

    // 2. Community Bulletin Board (shows Season, Festivals, Birthdays & Crops)
    const boardPos = new THREE.Vector3(-4.6, this.sampleTerrainHeight(-4.6, 5.2), 5.2);
    const board = new THREE.Group();
    board.position.copy(boardPos);
    board.rotation.y = 0.35;

    const boardWood = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 1.3, 0.16),
      new THREE.MeshStandardMaterial({ color: '#7c4e2d' })
    );
    boardWood.position.y = 1.45;
    const postL = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 1.8, 0.14),
      new THREE.MeshStandardMaterial({ color: '#5c381e' })
    );
    postL.position.set(-0.85, 0.9, 0);
    const postR = postL.clone();
    postR.position.x = 0.85;

    board.add(boardWood, postL, postR);
    this.chunks.registerObject(boardPos, board);

    this.interactables.push({
      id: 'bulletin_board',
      label: 'Press [E] — Read Village Calendar & Crop Board',
      position: boardPos,
      radius: 2.4,
    });

    // 3. Village Buildings ringing the Square
    // General Shop
    this.createBuilding(-13, -11, 5.6, 3.6, 4.6, '#f4ebd9', '#3f729b', 0.45);
    // Cozy Café
    this.createBuilding(13, -11, 5.8, 3.5, 4.8, '#fbe4d5', '#c85a48', -0.45);
    // Town Clinic
    this.createBuilding(-15, 7, 5.2, 3.6, 4.4, '#eef5f0', '#4f8a6b', 1.35);
    // Blacksmith Forge
    this.createBuilding(15, 6, 5.4, 3.3, 4.6, '#6e6a68', '#383635', -1.35);
    // Carpenter Workshop
    this.createBuilding(0, 16, 6.2, 3.5, 4.5, '#d8b48a', '#7c4d2b', Math.PI);

    const carpPos = new THREE.Vector3(0, this.sampleTerrainHeight(0, 13.2), 13.2);
    this.interactables.push({
      id: 'carpenter_shop',
      label: 'Press [E] — Carpenter House Upgrades',
      position: carpPos,
      radius: 2.8,
    });

    // Streetlamps around plaza & roads
    this.createStreetLamp(-7, -7);
    this.createStreetLamp(7, -7);
    this.createStreetLamp(-7, 7);
    this.createStreetLamp(7, 7);
    this.createStreetLamp(-16, 12);
    this.createStreetLamp(0, -24);
  }

  private buildOutskirts(): void {
    // 1. Wooden Pier extending into the Stylized Ocean (0, -45 -> 0, -63)
    const pierLength = 18;
    const pierY = GameConfig.world.waterLevel + 0.58;
    const pier = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.24, pierLength),
      new THREE.MeshStandardMaterial({ color: '#8f6038', roughness: 0.85 })
    );
    pier.position.set(0, pierY, -52);
    pier.castShadow = true;
    pier.receiveShadow = true;
    this.chunks.registerObject(new THREE.Vector3(0, pierY, -52), pier);
    this.addStaticColliderBox(0, pierY - 0.1, -52, 1.6, 0.2, pierLength * 0.5);

    for (let pz = -44; pz >= -60; pz -= 4) {
      for (const px of [-1.4, 1.4]) {
        const piling = new THREE.Mesh(
          new THREE.CylinderGeometry(0.14, 0.16, 2.4, 8),
          new THREE.MeshStandardMaterial({ color: '#5c3b21' })
        );
        piling.position.set(px, pierY - 0.8, pz);
        this.chunks.registerObject(new THREE.Vector3(px, pierY, pz), piling);
      }
    }
    this.createStreetLamp(1.5, -44.5);

    // 2. Mining Cave Entrance on Northeast Cliff (54, -40)
    const cavePos = new THREE.Vector3(54, this.sampleTerrainHeight(54, -40), -40);
    const cave = new THREE.Group();
    cave.position.copy(cavePos);
    cave.rotation.y = -0.65;

    const archRock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(3.6, 1),
      new THREE.MeshStandardMaterial({ color: '#5d636a', roughness: 0.95 })
    );
    archRock.position.set(0, 2.2, -1.0);
    archRock.castShadow = true;

    const darkPortal = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 2.6, 1.2),
      new THREE.MeshStandardMaterial({ color: '#111317', roughness: 1.0 })
    );
    darkPortal.position.set(0, 1.3, 0.8);

    const crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.45, 0),
      new THREE.MeshStandardMaterial({
        color: '#5ce1e6',
        emissive: '#228be6',
        emissiveIntensity: 1.2,
      })
    );
    crystal.position.set(1.8, 0.7, 1.6);

    cave.add(archRock, darkPortal, crystal);
    this.chunks.registerObject(cavePos, cave);
    this.createStreetLamp(49, -35);

    this.interactables.push({
      id: 'cave_entrance',
      label: 'Press [E] — Inspect Crystal Mining Cave',
      position: cavePos,
      radius: 3.4,
    });
  }

  private buildInstancedFoliageAndRocks(): void {
    const dummy = new THREE.Object3D();

    // 1. GPU Instanced Wind-Sway Grass Blades
    const grassCount = 4500;
    const grassGeo = new THREE.ConeGeometry(0.08, 0.45, 4);
    grassGeo.translate(0, 0.22, 0);
    const grassMat = new THREE.MeshStandardMaterial({
      color: '#7ac258',
      roughness: 0.85,
    });
    applyWindSwayShader(grassMat, this.envUniforms, {
      amplitude: 0.16,
      maxHeight: 0.45,
      applySeasonTint: true,
    });

    const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
    grassInst.receiveShadow = true;

    let gIdx = 0;
    for (let i = 0; i < grassCount * 2 && gIdx < grassCount; i++) {
      const x = (Math.random() - 0.5) * 165;
      const z = (Math.random() - 0.5) * 165;
      if (this.classifySurface(x, z) !== 0) continue; // Grass biome only
      if (x >= -46 && x <= -33 && z >= 27 && z <= 40) continue; // Keep house interior clear

      const y = this.sampleTerrainHeight(x, z);
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      const s = 0.75 + Math.random() * 0.75;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      grassInst.setMatrixAt(gIdx++, dummy.matrix);
    }
    grassInst.count = gIdx;
    grassInst.instanceMatrix.needsUpdate = true;
    this.scene.add(grassInst);

    // 2. GPU Instanced Trees (Trunks + Wind-Sway Canopies)
    const maxTrees = 180;
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.2, 7);
    trunkGeo.translate(0, 1.1, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#6b442a', roughness: 0.9 });

    const canopyGeo = new THREE.DodecahedronGeometry(1.65, 1);
    canopyGeo.translate(0, 2.9, 0);
    const canopyMat = new THREE.MeshStandardMaterial({ color: '#589c48', roughness: 0.82 });
    applyWindSwayShader(canopyMat, this.envUniforms, {
      amplitude: 0.22,
      maxHeight: 4.5,
      applySeasonTint: true,
    });

    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, maxTrees);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, maxTrees);
    trunkInst.castShadow = true;
    canopyInst.castShadow = true;
    canopyInst.receiveShadow = true;

    let tIdx = 0;
    for (let attempt = 0; attempt < 900 && tIdx < maxTrees; attempt++) {
      const x = (Math.random() - 0.5) * 165;
      const z = (Math.random() - 0.5) * 165;

      // Keep Village Square, Homestead, Farm Grid, Barn Pasture, Beach, and Roads clear
      if (this.classifySurface(x, z) !== 0) continue;
      if (Math.hypot(x, z) < 23) continue;
      if (Math.hypot(x + 36, z - 24) < 18) continue;
      if (Math.hypot(x + 48, z - 14) < 11) continue;

      const y = this.sampleTerrainHeight(x, z);
      const scale = 0.85 + Math.random() * 0.65;
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();

      trunkInst.setMatrixAt(tIdx, dummy.matrix);
      canopyInst.setMatrixAt(tIdx, dummy.matrix);
      tIdx++;
    }
    trunkInst.count = tIdx;
    canopyInst.count = tIdx;
    trunkInst.instanceMatrix.needsUpdate = true;
    canopyInst.instanceMatrix.needsUpdate = true;
    this.scene.add(trunkInst, canopyInst);

    // 3. GPU Instanced Rocks (with snow frosting on top faces in Winter)
    const maxRocks = 120;
    const rockGeo = new THREE.DodecahedronGeometry(0.65, 0);
    rockGeo.translate(0, 0.35, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: '#7d848a', roughness: 0.92 });
    applyWindSwayShader(rockMat, this.envUniforms, {
      amplitude: 0.0,
      maxHeight: 1.0,
      applySeasonTint: false,
    });

    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, maxRocks);
    rockInst.castShadow = true;
    rockInst.receiveShadow = true;

    let rIdx = 0;
    for (let attempt = 0; attempt < 500 && rIdx < maxRocks; attempt++) {
      const x = (Math.random() - 0.5) * 165;
      const z = (Math.random() - 0.5) * 165;
      if (Math.hypot(x, z) < 21) continue;
      if (Math.hypot(x + 36, z - 24) < 18) continue;
      if (Math.hypot(x + 48, z - 14) < 11) continue;
      if (z < -46 && x < 35) continue;

      const y = this.sampleTerrainHeight(x, z);
      const s = 0.6 + Math.random() * 1.15;
      dummy.position.set(x, y, z);
      dummy.rotation.set(Math.random() * 0.3, Math.random() * Math.PI, Math.random() * 0.3);
      dummy.scale.set(s * 1.2, s * 0.85, s);
      dummy.updateMatrix();
      rockInst.setMatrixAt(rIdx++, dummy.matrix);
    }
    rockInst.count = rIdx;
    rockInst.instanceMatrix.needsUpdate = true;
    this.scene.add(rockInst);
  }
}