import * as THREE from 'three';
import type { EventBus, GameEvents } from '../core/EventBus';
import type {
  Milestone56Events,
  PetCommand,
  PetSaveSnapshot,
} from '../core/Milestone56Events';
import type { FarmWorld } from '../world/FarmWorld';
import type { PlayerController } from '../player/PlayerController';

type CombinedEvents = GameEvents & Milestone56Events;

interface PetEntity {
  id: string;
  species: 'dog' | 'cat' | 'fox' | 'tanuki';
  name: string;
  adopted: boolean;
  bondXp: number; // 0..500 (Level 1..5)
  command: PetCommand;

  root: THREE.Group;
  body: THREE.Object3D;
  headPivot: THREE.Object3D;
  tailPivot: THREE.Object3D;
  legs: THREE.Object3D[];

  position: THREE.Vector3;
  yaw: number;
  animTime: number;
  affectionTimer: number;
  digCooldown: number;
}

interface FetchStick {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  landed: boolean;
}

export class PetCompanionSystem {
  private readonly pets = new Map<string, PetEntity>();
  private activeStick: FetchStick | null = null;
  private fetchingPetId: string | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: FarmWorld,
    private readonly player: PlayerController,
    private readonly events: EventBus<CombinedEvents>
  ) {
    this.spawnInitialPets();
  }

  public getBondLevel(pet: PetEntity): number {
    return Math.min(5, 1 + Math.floor(pet.bondXp / 100));
  }

  public getUnlockedCommands(pet: PetEntity): PetCommand[] {
    const lvl = this.getBondLevel(pet);
    const cmds: PetCommand[] = ['Follow', 'Stay'];
    if (lvl >= 2) cmds.push('Herd Livestock');
    if (lvl >= 3) cmds.push('Dig Rare Items');
    return cmds;
  }

  public getNearestPetPrompt(playerPos: THREE.Vector3): {
    label: string;
    action: () => void;
  } | null {
    for (const pet of this.pets.values()) {
      const dist = playerPos.distanceTo(pet.position);
      if (dist > 2.6) continue;

      if (!pet.adopted) {
        return {
          label: `Press [E] — Adopt & Tame ${pet.name} (${pet.species})`,
          action: () => this.adoptPet(pet.id),
        };
      }

      const lvl = this.getBondLevel(pet);
      return {
        label: `Press [E] — Pet ${pet.name} (Bond Lv.${lvl} • ${pet.command}) | [G] Cycle Command | [V] Throw Stick`,
        action: () => this.petOrBrush(pet.id),
      };
    }
    return null;
  }

  public adoptPet(petId: string): void {
    const pet = this.pets.get(petId);
    if (!pet || pet.adopted) return;
    pet.adopted = true;
    pet.bondXp = 100;
    pet.command = 'Follow';
    pet.affectionTimer = 1.4;
    this.events.emit('pet:adopted', { petId: pet.id, name: pet.name });
  }

  public petOrBrush(petId: string): void {
    const pet = this.pets.get(petId);
    if (!pet || !pet.adopted) return;
    pet.bondXp = Math.min(500, pet.bondXp + 35);
    pet.affectionTimer = 1.3;
  }

  public cycleCommandNearPlayer(playerPos: THREE.Vector3): void {
    for (const pet of this.pets.values()) {
      if (!pet.adopted || playerPos.distanceTo(pet.position) > 4.5) continue;
      const unlocked = this.getUnlockedCommands(pet);
      const nextIdx = (unlocked.indexOf(pet.command) + 1) % unlocked.length;
      pet.command = unlocked[nextIdx];
      pet.affectionTimer = 0.8;
      this.events.emit('pet:commandChanged', { petId: pet.id, command: pet.command });
      return;
    }
  }

  public throwFetchStick(playerPos: THREE.Vector3, facingYaw: number): void {
    const companion = Array.from(this.pets.values()).find((p) => p.adopted && p.command === 'Follow');
    if (!companion) return;

    if (this.activeStick) {
      this.scene.remove(this.activeStick.mesh);
    }

    const stickMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.45, 6),
      new THREE.MeshStandardMaterial({ color: '#7c4d2b' })
    );
    stickMesh.rotation.z = Math.PI / 2;

    const startPos = playerPos.clone().add(new THREE.Vector3(0, 1.1, 0));
    stickMesh.position.copy(startPos);
    this.scene.add(stickMesh);

    const dir = new THREE.Vector3(Math.sin(facingYaw), 0, Math.cos(facingYaw));
    this.activeStick = {
      mesh: stickMesh,
      pos: startPos,
      vel: new THREE.Vector3(dir.x * 9.5, 5.2, dir.z * 9.5),
      landed: false,
    };
    this.fetchingPetId = companion.id;
  }

  public update(frameDt: number): void {
    const playerPos = this.player.getWorldPosition();

    // Update thrown fetch stick arc
    if (this.activeStick) {
      const s = this.activeStick;
      if (!s.landed) {
        s.vel.y -= 14.5 * frameDt;
        s.pos.addScaledVector(s.vel, frameDt);
        s.mesh.rotation.y += 10 * frameDt;
        const ground = this.world.sampleTerrainHeight(s.pos.x, s.pos.z) + 0.05;
        if (s.pos.y <= ground) {
          s.pos.y = ground;
          s.landed = true;
        }
        s.mesh.position.copy(s.pos);
      }
    }

    for (const pet of this.pets.values()) {
      pet.animTime += frameDt;
      pet.affectionTimer = Math.max(0, pet.affectionTimer - frameDt);
      pet.digCooldown = Math.max(0, pet.digCooldown - frameDt);

      let moveTarget: THREE.Vector3 | null = null;
      let moveSpeed = 0;

      if (this.fetchingPetId === pet.id && this.activeStick) {
        moveTarget = this.activeStick.pos;
        moveSpeed = 5.4;
        if (pet.position.distanceTo(this.activeStick.pos) < 0.75) {
          this.scene.remove(this.activeStick.mesh);
          this.activeStick = null;
          this.fetchingPetId = null;
          pet.bondXp = Math.min(500, pet.bondXp + 40);
          pet.affectionTimer = 1.5;
        }
      } else if (pet.adopted) {
        if (pet.command === 'Follow') {
          const dist = pet.position.distanceTo(playerPos);
          if (dist > 2.4) {
            moveTarget = playerPos;
            moveSpeed = dist > 7 ? 5.2 : 3.2;
          }
        } else if (pet.command === 'Herd Livestock') {
          // Patrol circular arc around the Homestead Pasture (-48, 14)
          const orbitAngle = pet.animTime * 0.55;
          moveTarget = new THREE.Vector3(
            -48 + Math.cos(orbitAngle) * 6.5,
            0,
            14 + Math.sin(orbitAngle) * 6.5
          );
          moveSpeed = 2.8;
        } else if (pet.command === 'Dig Rare Items') {
          if (pet.digCooldown <= 0) {
            pet.digCooldown = 28;
            const rarePool = ['ruby', 'amethyst', 'truffle', 'gold_ore'];
            const found = rarePool[Math.floor(Math.random() * rarePool.length)];
            pet.affectionTimer = 1.2;
            this.events.emit('pet:dugItem', {
              petId: pet.id,
              itemId: found,
              count: 1,
              x: pet.position.x,
              z: pet.position.z,
            });
          }
        }
      }

      if (moveTarget && moveSpeed > 0) {
        const dx = moveTarget.x - pet.position.x;
        const dz = moveTarget.z - pet.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.25) {
          pet.position.x += (dx / d) * moveSpeed * frameDt;
          pet.position.z += (dz / d) * moveSpeed * frameDt;
          pet.yaw = Math.atan2(dx, dz);
        }
      }

      pet.position.y = this.world.sampleTerrainHeight(pet.position.x, pet.position.z);
      pet.root.position.copy(pet.position);

      const rootQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), pet.yaw);
      pet.root.quaternion.slerp(rootQuat, 1 - Math.exp(-9 * frameDt));

      // Procedural Head Look-At Bone Tracking toward Player or Fetch Stick
      const lookTarget = this.activeStick ? this.activeStick.pos : playerPos;
      this.updateHeadLookAt(pet, lookTarget, frameDt);

      // Speed & Bond-reactive Tail Wagging
      const wagFreq = pet.affectionTimer > 0 ? 18 : pet.adopted ? 9.5 : 4.0;
      const wagAmp = pet.affectionTimer > 0 ? 0.65 : pet.adopted ? 0.38 : 0.14;
      pet.tailPivot.rotation.y = Math.sin(pet.animTime * wagFreq) * wagAmp;

      // Quadruped gait & happy hop
      const legSwing = moveSpeed > 0.1 ? Math.sin(pet.animTime * 11) * 0.55 : 0;
      pet.legs[0].rotation.x = legSwing;
      pet.legs[1].rotation.x = -legSwing;
      pet.legs[2].rotation.x = -legSwing;
      pet.legs[3].rotation.x = legSwing;

      const hop = pet.affectionTimer > 0 ? Math.abs(Math.sin(pet.animTime * 12)) * 0.16 : 0;
      pet.body.position.y = 0.28 + hop;
    }
  }

  private updateHeadLookAt(pet: PetEntity, worldTarget: THREE.Vector3, frameDt: number): void {
    const headWorld = new THREE.Vector3();
    pet.headPivot.getWorldPosition(headWorld);

    const toTarget = worldTarget.clone().add(new THREE.Vector3(0, 0.85, 0)).sub(headWorld);
    if (toTarget.lengthSq() > 64) {
      pet.headPivot.rotation.y = THREE.MathUtils.lerp(pet.headPivot.rotation.y, 0, 5 * frameDt);
      pet.headPivot.rotation.x = THREE.MathUtils.lerp(pet.headPivot.rotation.x, 0, 5 * frameDt);
      return;
    }

    const desiredWorldYaw = Math.atan2(toTarget.x, toTarget.z);
    let relYaw = desiredWorldYaw - pet.yaw;
    while (relYaw > Math.PI) relYaw -= Math.PI * 2;
    while (relYaw < -Math.PI) relYaw += Math.PI * 2;

    const clampedYaw = THREE.MathUtils.clamp(relYaw, -0.85, 0.85);
    const horiz = Math.hypot(toTarget.x, toTarget.z);
    const clampedPitch = THREE.MathUtils.clamp(-Math.atan2(toTarget.y, horiz), -0.45, 0.45);

    pet.headPivot.rotation.y = THREE.MathUtils.lerp(pet.headPivot.rotation.y, clampedYaw, 8 * frameDt);
    pet.headPivot.rotation.x = THREE.MathUtils.lerp(pet.headPivot.rotation.x, clampedPitch, 8 * frameDt);
  }

  private spawnInitialPets(): void {
    this.createPet('barnaby_dog', 'dog', 'Biscuit', -33.5, 25.0, '#d4a373', true);
    this.createPet('mochi_cat', 'cat', 'Mochi', -37.2, 26.2, '#f8edeb', true);
    this.createPet('forest_fox', 'fox', 'Rusty', -44.0, -28.0, '#e76f51', false);
    this.createPet('woodland_tanuki', 'tanuki', 'Poko', -38.0, -20.0, '#8d6e63', false);
  }

  private createPet(
    id: string,
    species: PetEntity['species'],
    name: string,
    x: number,
    z: number,
    furHex: string,
    adopted: boolean
  ): void {
    const y = this.world.sampleTerrainHeight(x, z);
    const root = new THREE.Group();
    root.position.set(x, y, z);

    const furMat = new THREE.MeshStandardMaterial({ color: furHex, roughness: 0.82 });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#2b2d42', roughness: 0.7 });

    const body = new THREE.Group();
    body.position.y = 0.28;

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.54), furMat);
    torso.castShadow = true;
    body.add(torso);

    // Head Pivot with Ears & Snout
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.14, 0.28);
    const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.24), furMat);
    headMesh.position.set(0, 0.04, 0.08);
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.12), darkMat);
    snout.position.set(0, 0.0, 0.22);

    const earGeo = new THREE.ConeGeometry(0.05, 0.11, 4);
    const earL = new THREE.Mesh(earGeo, furMat);
    earL.position.set(-0.07, 0.18, 0.06);
    const earR = new THREE.Mesh(earGeo, furMat);
    earR.position.set(0.07, 0.18, 0.06);
    headPivot.add(headMesh, snout, earL, earR);
    body.add(headPivot);

    // Tail Pivot
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.08, -0.26);
    const tailMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.055, species === 'fox' || species === 'tanuki' ? 0.36 : 0.24, 7),
      furMat
    );
    tailMesh.rotation.x = -0.65;
    tailMesh.position.set(0, 0.08, -0.1);
    tailPivot.add(tailMesh);
    body.add(tailPivot);

    // 4 Legs
    const legGeo = new THREE.BoxGeometry(0.07, 0.24, 0.07);
    legGeo.translate(0, -0.12, 0);
    const legOffsets: [number, number][] = [
      [-0.09, 0.18],
      [0.09, 0.18],
      [-0.09, -0.18],
      [0.09, -0.18],
    ];
    const legs: THREE.Object3D[] = [];
    for (const [lx, lz] of legOffsets) {
      const leg = new THREE.Mesh(legGeo, darkMat);
      leg.position.set(lx, -0.06, lz);
      body.add(leg);
      legs.push(leg);
    }

    root.add(body);
    this.scene.add(root);

    this.pets.set(id, {
      id,
      species,
      name,
      adopted,
      bondXp: adopted ? 150 : 0,
      command: 'Follow',
      root,
      body,
      headPivot,
      tailPivot,
      legs,
      position: new THREE.Vector3(x, y, z),
      yaw: 0,
      animTime: Math.random() * 8,
      affectionTimer: 0,
      digCooldown: 12,
    });
  }

  public serializePets(): PetSaveSnapshot[] {
    return Array.from(this.pets.values()).map((p) => ({
      id: p.id,
      species: p.species,
      name: p.name,
      adopted: p.adopted,
      bondXp: p.bondXp,
      command: p.command,
      position: [p.position.x, p.position.y, p.position.z],
    }));
  }

  public restorePets(snapshots: PetSaveSnapshot[]): void {
    for (const snap of snapshots) {
      const pet = this.pets.get(snap.id);
      if (!pet) continue;
      pet.adopted = snap.adopted;
      pet.bondXp = snap.bondXp;
      pet.command = snap.command;
      pet.position.set(snap.position[0], snap.position[1], snap.position[2]);
      pet.root.position.copy(pet.position);
    }
  }
}