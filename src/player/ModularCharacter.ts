import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  createDefaultCustomization,
  SLOT_VARIANTS,
  type CharacterCustomization,
  type ModularSlot,
} from '../data/CharacterCatalog';
import { ProceduralRigFactory, type RigBundle } from './ProceduralRigFactory';

export class ModularCharacter {
  public readonly root = new THREE.Group();
  private readonly rig: RigBundle;
  private readonly gltfLoader = new GLTFLoader();
  private readonly activeMeshes = new Map<ModularSlot, THREE.SkinnedMesh[]>();
  private readonly heldAnchor = new THREE.Group();
  private customization: CharacterCustomization = createDefaultCustomization();

  constructor() {
    this.root.name = 'ModularCharacterRoot';
    this.rig = ProceduralRigFactory.createRig();
    this.root.add(this.rig.rootBone);

    const handR = this.rig.bonesByName.get('handR');
    if (handR) {
      this.heldAnchor.position.set(0, -0.05, 0.06);
      handR.add(this.heldAnchor);
    }
  }

  public async init(): Promise<void> {
    const slots = Object.keys(SLOT_VARIANTS) as ModularSlot[];
    await Promise.all(
      slots.map((slot) =>
        this.equipSlot(slot, this.customization.variants[slot], this.customization.colors[slot])
      )
    );
    this.applyMorphs(this.customization.morphs);
  }

  public getSkeleton(): THREE.Skeleton {
    return this.rig.skeleton;
  }

  public getBone(name: string): THREE.Bone | undefined {
    return this.rig.bonesByName.get(name);
  }

  public getClips(): Record<string, THREE.AnimationClip> {
    return this.rig.clips;
  }

  public getCustomization(): CharacterCustomization {
    return structuredClone(this.customization);
  }

  public setHeldProp(prop: THREE.Object3D | null): void {
    this.heldAnchor.clear();
    if (prop) {
      this.heldAnchor.add(prop);
    }
  }

  public async applyCustomization(next: CharacterCustomization): Promise<void> {
    const slots = Object.keys(SLOT_VARIANTS) as ModularSlot[];
    for (const slot of slots) {
      const variantChanged = this.customization.variants[slot] !== next.variants[slot];
      const colorChanged = this.customization.colors[slot] !== next.colors[slot];

      if (variantChanged) {
        await this.equipSlot(slot, next.variants[slot], next.colors[slot]);
      } else if (colorChanged) {
        this.setSlotColor(slot, next.colors[slot]);
      }
    }

    this.customization = structuredClone(next);
    this.applyMorphs(this.customization.morphs);
  }

  public setSlotColor(slot: ModularSlot, hexColor: string): void {
    this.customization.colors[slot] = hexColor;
    const meshes = this.activeMeshes.get(slot) ?? [];
    for (const mesh of meshes) {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of materials) {
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.color.set(hexColor);
        }
      }
    }
  }

  public applyMorphs(morphs: CharacterCustomization['morphs']): void {
    this.customization.morphs = { ...morphs };
    const headMeshes = this.activeMeshes.get('head') ?? [];
    for (const mesh of headMeshes) {
      if (!mesh.morphTargetDictionary || !mesh.morphTargetInfluences) continue;
      for (const [key, value] of Object.entries(morphs)) {
        const idx = mesh.morphTargetDictionary[key];
        if (idx !== undefined) {
          mesh.morphTargetInfluences[idx] = value;
        }
      }
    }
  }

  private async equipSlot(
    slot: ModularSlot,
    variantId: string,
    colorHex: string
  ): Promise<void> {
    // Dispose and remove previous slot meshes
    const existing = this.activeMeshes.get(slot) ?? [];
    for (const oldMesh of existing) {
      this.root.remove(oldMesh);
      oldMesh.geometry.dispose();
    }
    this.activeMeshes.delete(slot);

    const variantDef = SLOT_VARIANTS[slot].find((v) => v.id === variantId);
    if (!variantDef || variantId.endsWith('_none')) {
      this.customization.variants[slot] = variantId;
      return;
    }

    let boundMeshes: THREE.SkinnedMesh[] = [];

    // Attempt to load modular glTF asset and bind to the single shared skeleton
    if (variantDef.gltfPath) {
      try {
        const gltf = await this.gltfLoader.loadAsync(variantDef.gltfPath);
        gltf.scene.traverse((child) => {
          if (child instanceof THREE.SkinnedMesh) {
            const clonedGeo = child.geometry.clone();
            const mat = new THREE.MeshStandardMaterial({
              color: new THREE.Color(colorHex),
              roughness: 0.72,
            });
            const rehomed = new THREE.SkinnedMesh(clonedGeo, mat);
            rehomed.castShadow = true;
            rehomed.receiveShadow = true;
            rehomed.bind(this.rig.skeleton, new THREE.Matrix4());
            boundMeshes.push(rehomed);
          }
        });
      } catch {
        // Fallback seamlessly to procedural skinned mesh when .glb file is not present
      }
    }

    if (boundMeshes.length === 0) {
      const procedural = ProceduralRigFactory.createProceduralPart(
        slot,
        variantId,
        colorHex,
        this.rig.skeleton
      );
      if (procedural) {
        boundMeshes = [procedural];
      }
    }

    for (const mesh of boundMeshes) {
      this.root.add(mesh);
    }
    this.activeMeshes.set(slot, boundMeshes);
    this.customization.variants[slot] = variantId;
    this.customization.colors[slot] = colorHex;
  }
}