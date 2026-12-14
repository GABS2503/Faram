import * as THREE from 'three';
import type { ModularSlot } from '../data/CharacterCatalog';

export interface RigBundle {
  rootBone: THREE.Bone;
  skeleton: THREE.Skeleton;
  bonesByName: Map<string, THREE.Bone>;
  clips: Record<string, THREE.AnimationClip>;
}

const BONE_DEFS: Array<{ name: string; parent: string | null; pos: [number, number, number] }> = [
  { name: 'root', parent: null, pos: [0, 0, 0] },
  { name: 'pelvis', parent: 'root', pos: [0, 0.88, 0] },
  { name: 'spine', parent: 'pelvis', pos: [0, 0.16, 0] },
  { name: 'chest', parent: 'spine', pos: [0, 0.22, 0] },
  { name: 'neck', parent: 'chest', pos: [0, 0.22, 0] },
  { name: 'head', parent: 'neck', pos: [0, 0.1, 0] },
  { name: 'shoulderL', parent: 'chest', pos: [0.16, 0.18, 0] },
  { name: 'upperArmL', parent: 'shoulderL', pos: [0.06, -0.02, 0] },
  { name: 'forearmL', parent: 'upperArmL', pos: [0, -0.24, 0] },
  { name: 'handL', parent: 'forearmL', pos: [0, -0.22, 0] },
  { name: 'shoulderR', parent: 'chest', pos: [-0.16, 0.18, 0] },
  { name: 'upperArmR', parent: 'shoulderR', pos: [-0.06, -0.02, 0] },
  { name: 'forearmR', parent: 'upperArmR', pos: [0, -0.24, 0] },
  { name: 'handR', parent: 'forearmR', pos: [0, -0.22, 0] },
  { name: 'thighL', parent: 'pelvis', pos: [0.1, -0.04, 0] },
  { name: 'calfL', parent: 'thighL', pos: [0, -0.38, 0] },
  { name: 'footL', parent: 'calfL', pos: [0, -0.38, 0] },
  { name: 'thighR', parent: 'pelvis', pos: [-0.1, -0.04, 0] },
  { name: 'calfR', parent: 'thighR', pos: [0, -0.38, 0] },
  { name: 'footR', parent: 'calfR', pos: [0, -0.38, 0] },
];

export class ProceduralRigFactory {
  public static createRig(): RigBundle {
    const bones: THREE.Bone[] = [];
    const bonesByName = new Map<string, THREE.Bone>();

    for (const def of BONE_DEFS) {
      const bone = new THREE.Bone();
      bone.name = def.name;
      bone.position.set(def.pos[0], def.pos[1], def.pos[2]);
      bones.push(bone);
      bonesByName.set(def.name, bone);

      if (def.parent) {
        bonesByName.get(def.parent)?.add(bone);
      }
    }

    const rootBone = bones[0];
    rootBone.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    const clips = this.buildAnimationClips();

    return { rootBone, skeleton, bonesByName, clips };
  }

  public static createProceduralPart(
    slot: ModularSlot,
    variantId: string,
    colorHex: string,
    skeleton: THREE.Skeleton
  ): THREE.SkinnedMesh | null {
    if (variantId === 'hat_none' || variantId === 'pack_none') {
      return null;
    }

    const boneIndex = (name: string): number =>
      Math.max(
        0,
        skeleton.bones.findIndex((b) => b.name === name)
      );

    const geometries: THREE.BufferGeometry[] = [];

    const addSkinnedBox = (
      w: number,
      h: number,
      d: number,
      offset: [number, number, number],
      primaryBone: string,
      secondaryBone?: string,
      secondaryWeight = 0
    ): void => {
      const geo = new THREE.BoxGeometry(w, h, d, 2, 3, 2);
      geo.translate(offset[0], offset[1], offset[2]);
      this.applySkinWeights(
        geo,
        boneIndex(primaryBone),
        boneIndex(secondaryBone ?? primaryBone),
        secondaryWeight
      );
      geometries.push(geo);
    };

    const addSkinnedSphere = (
      radius: number,
      offset: [number, number, number],
      primaryBone: string,
      withFaceMorphs = false
    ): void => {
      const geo = new THREE.SphereGeometry(radius, 18, 14);
      geo.translate(offset[0], offset[1], offset[2]);

      if (withFaceMorphs) {
        const posAttr = geo.attributes.position as THREE.BufferAttribute;
        const cheeks = new Float32Array(posAttr.count * 3);
        const brow = new Float32Array(posAttr.count * 3);
        const smile = new Float32Array(posAttr.count * 3);

        for (let i = 0; i < posAttr.count; i++) {
          const vx = posAttr.getX(i);
          const vy = posAttr.getY(i) - offset[1];
          const vz = posAttr.getZ(i);

          // Cheek puff morph
          const cheekMask = vy < 0 && vz > 0 ? Math.abs(vx) * 0.25 : 0;
          cheeks[i * 3] = vx + Math.sign(vx) * cheekMask;
          cheeks[i * 3 + 1] = posAttr.getY(i);
          cheeks[i * 3 + 2] = vz + cheekMask * 0.6;

          // Brow expressive tilt morph
          const browMask = vy > 0.03 && vz > 0.08 ? 0.025 : 0;
          brow[i * 3] = vx;
          brow[i * 3 + 1] = posAttr.getY(i) + browMask;
          brow[i * 3 + 2] = vz;

          // Jaw/smile forward lift morph
          const smileMask = vy < -0.04 && vz > 0.06 ? 0.02 : 0;
          smile[i * 3] = vx * (1 + smileMask * 1.5);
          smile[i * 3 + 1] = posAttr.getY(i) + smileMask;
          smile[i * 3 + 2] = vz + smileMask;
        }

        geo.morphAttributes.position = [
          new THREE.BufferAttribute(cheeks, 3),
          new THREE.BufferAttribute(brow, 3),
          new THREE.BufferAttribute(smile, 3),
        ];
      }

      this.applySkinWeights(geo, boneIndex(primaryBone), boneIndex(primaryBone), 0);
      geometries.push(geo);
    };

    switch (slot) {
      case 'head':
        addSkinnedSphere(0.18, [0, 1.52, 0], 'head', true);
        break;

      case 'hair':
        if (variantId === 'hair_bob') {
          addSkinnedSphere(0.195, [0, 1.56, -0.015], 'head');
          addSkinnedBox(0.36, 0.16, 0.34, [0, 1.48, -0.02], 'head');
        } else if (variantId === 'hair_spiky') {
          addSkinnedSphere(0.19, [0, 1.57, 0], 'head');
          addSkinnedBox(0.14, 0.12, 0.26, [0, 1.71, 0.02], 'head');
        } else {
          addSkinnedSphere(0.19, [0, 1.55, 0], 'head');
          addSkinnedSphere(0.09, [0, 1.72, -0.08], 'head');
        }
        break;

      case 'hat':
        if (variantId === 'hat_straw') {
          addSkinnedBox(0.56, 0.03, 0.56, [0, 1.67, 0], 'head');
          addSkinnedBox(0.32, 0.11, 0.32, [0, 1.73, 0], 'head');
        } else if (variantId === 'hat_beanie') {
          addSkinnedSphere(0.205, [0, 1.6, -0.01], 'head');
        }
        break;

      case 'top':
        addSkinnedBox(0.34, 0.38, 0.22, [0, 1.15, 0], 'chest', 'spine', 0.35);
        addSkinnedBox(0.1, 0.22, 0.1, [0.22, 1.18, 0], 'upperArmL');
        addSkinnedBox(0.1, 0.22, 0.1, [-0.22, 1.18, 0], 'upperArmR');
        if (variantId === 'top_overalls') {
          addSkinnedBox(0.24, 0.24, 0.24, [0, 0.96, 0], 'pelvis', 'spine', 0.3);
        }
        break;

      case 'bottom':
        if (variantId === 'bottom_pants') {
          addSkinnedBox(0.3, 0.16, 0.21, [0, 0.88, 0], 'pelvis');
          addSkinnedBox(0.12, 0.34, 0.13, [0.1, 0.66, 0], 'thighL');
          addSkinnedBox(0.11, 0.32, 0.12, [0.1, 0.32, 0], 'calfL');
          addSkinnedBox(0.12, 0.34, 0.13, [-0.1, 0.66, 0], 'thighR');
          addSkinnedBox(0.11, 0.32, 0.12, [-0.1, 0.32, 0], 'calfR');
        } else {
          addSkinnedBox(0.3, 0.18, 0.21, [0, 0.87, 0], 'pelvis');
          addSkinnedBox(0.13, 0.2, 0.14, [0.1, 0.72, 0], 'thighL');
          addSkinnedBox(0.13, 0.2, 0.14, [-0.1, 0.72, 0], 'thighR');
        }
        break;

      case 'shoes':
        addSkinnedBox(0.13, 0.11, 0.22, [0.1, 0.06, 0.04], 'footL');
        addSkinnedBox(0.13, 0.11, 0.22, [-0.1, 0.06, 0.04], 'footR');
        break;

      case 'backpack':
        if (variantId === 'pack_canvas') {
          addSkinnedBox(0.26, 0.3, 0.15, [0, 1.14, -0.17], 'chest');
        } else if (variantId === 'pack_basket') {
          addSkinnedBox(0.28, 0.26, 0.18, [0, 1.12, -0.18], 'chest');
        }
        break;
    }

    const merged = this.mergeGeometries(geometries);
    if (slot === 'head') {
      merged.morphAttributes.position = geometries[0].morphAttributes.position;
    }

    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      roughness: 0.72,
      metalness: 0.05,
    });

    const mesh = new THREE.SkinnedMesh(merged, material);
    mesh.name = `modular_${slot}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    if (slot === 'head') {
      mesh.morphTargetDictionary = {
        cheekRoundness: 0,
        browTilt: 1,
        smile: 2,
      };
      mesh.updateMorphTargets();
    }

    mesh.bind(skeleton, new THREE.Matrix4());
    return mesh;
  }

  private static applySkinWeights(
    geo: THREE.BufferGeometry,
    b0: number,
    b1: number,
    w1: number
  ): void {
    const count = geo.attributes.position.count;
    const indices = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    const w0 = 1 - w1;

    for (let i = 0; i < count; i++) {
      indices[i * 4] = b0;
      indices[i * 4 + 1] = b1;
      weights[i * 4] = w0;
      weights[i * 4 + 1] = w1;
    }

    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  }

  private static mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
    let totalVerts = 0;
    let totalIndices = 0;

    for (const g of geos) {
      totalVerts += g.attributes.position.count;
      totalIndices += g.index ? g.index.count : g.attributes.position.count;
    }

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const skinIndices = new Uint16Array(totalVerts * 4);
    const skinWeights = new Float32Array(totalVerts * 4);
    const indices = new Uint32Array(totalIndices);

    let vOffset = 0;
    let iOffset = 0;

    for (const g of geos) {
      const pos = g.attributes.position as THREE.BufferAttribute;
      const norm = g.attributes.normal as THREE.BufferAttribute;
      const sIdx = g.attributes.skinIndex as THREE.Uint16BufferAttribute;
      const sWgt = g.attributes.skinWeight as THREE.Float32BufferAttribute;

      positions.set(pos.array as Float32Array, vOffset * 3);
      normals.set(norm.array as Float32Array, vOffset * 3);
      skinIndices.set(sIdx.array as Uint16Array, vOffset * 4);
      skinWeights.set(sWgt.array as Float32Array, vOffset * 4);

      if (g.index) {
        const idxArr = g.index.array;
        for (let i = 0; i < idxArr.length; i++) {
          indices[iOffset + i] = idxArr[i] + vOffset;
        }
        iOffset += idxArr.length;
      }
      vOffset += pos.count;
    }

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    out.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    out.setIndex(new THREE.BufferAttribute(indices, 1));
    return out;
  }

  private static quatTrack(
    bone: string,
    times: number[],
    eulerKeys: Array<[number, number, number]>
  ): THREE.QuaternionKeyframeTrack {
    const values: number[] = [];
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    for (const [x, y, z] of eulerKeys) {
      e.set(x, y, z);
      q.setFromEuler(e);
      values.push(q.x, q.y, q.z, q.w);
    }
    return new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, values);
  }

  private static buildAnimationClips(): Record<string, THREE.AnimationClip> {
    const idle = new THREE.AnimationClip('Idle', 2.0, [
      this.quatTrack('chest', [0, 1, 2], [
        [0.02, 0, 0],
        [-0.03, 0, 0],
        [0.02, 0, 0],
      ]),
      this.quatTrack('head', [0, 1, 2], [
        [0, 0.04, 0],
        [0.02, -0.04, 0],
        [0, 0.04, 0],
      ]),
      this.quatTrack('upperArmL', [0, 1, 2], [
        [0, 0, 0.14],
        [0, 0, 0.18],
        [0, 0, 0.14],
      ]),
      this.quatTrack('upperArmR', [0, 1, 2], [
        [0, 0, -0.14],
        [0, 0, -0.18],
        [0, 0, -0.14],
      ]),
    ]);

    const makeStrideClip = (
      name: string,
      duration: number,
      legSwing: number,
      kneeBend: number,
      armSwing: number,
      lean: number
    ): THREE.AnimationClip => {
      const h = duration * 0.5;
      return new THREE.AnimationClip(name, duration, [
        this.quatTrack('chest', [0, h, duration], [
          [lean, -0.06, 0],
          [lean, 0.06, 0],
          [lean, -0.06, 0],
        ]),
        this.quatTrack('thighL', [0, h, duration], [
          [legSwing, 0, 0],
          [-legSwing, 0, 0],
          [legSwing, 0, 0],
        ]),
        this.quatTrack('calfL', [0, h * 0.5, h, duration], [
          [0.05, 0, 0],
          [kneeBend, 0, 0],
          [0.15, 0, 0],
          [0.05, 0, 0],
        ]),
        this.quatTrack('thighR', [0, h, duration], [
          [-legSwing, 0, 0],
          [legSwing, 0, 0],
          [-legSwing, 0, 0],
        ]),
        this.quatTrack('calfR', [0, h, h * 1.5, duration], [
          [0.15, 0, 0],
          [0.05, 0, 0],
          [kneeBend, 0, 0],
          [0.15, 0, 0],
        ]),
        this.quatTrack('upperArmL', [0, h, duration], [
          [-armSwing, 0, 0.12],
          [armSwing, 0, 0.12],
          [-armSwing, 0, 0.12],
        ]),
        this.quatTrack('upperArmR', [0, h, duration], [
          [armSwing, 0, -0.12],
          [-armSwing, 0, -0.12],
          [armSwing, 0, -0.12],
        ]),
      ]);
    };

    const walk = makeStrideClip('Walk', 0.9, 0.42, 0.55, 0.35, 0.04);
    const jog = makeStrideClip('Jog', 0.62, 0.68, 0.95, 0.6, 0.12);
    const sprint = makeStrideClip('Sprint', 0.44, 0.95, 1.35, 0.88, 0.22);

    const fatigue = new THREE.AnimationClip('Fatigue', 1.4, [
      this.quatTrack('spine', [0, 0.7, 1.4], [
        [0.24, 0, 0],
        [0.28, 0, 0],
        [0.24, 0, 0],
      ]),
      this.quatTrack('head', [0, 0.7, 1.4], [
        [0.22, 0, 0.05],
        [0.26, 0, -0.05],
        [0.22, 0, 0.05],
      ]),
    ]);

    const holdItem = new THREE.AnimationClip('HoldItem', 1.0, [
      this.quatTrack('upperArmR', [0, 0.5, 1.0], [
        [-0.55, 0, -0.18],
        [-0.58, 0, -0.18],
        [-0.55, 0, -0.18],
      ]),
      this.quatTrack('forearmR', [0, 0.5, 1.0], [
        [-0.85, 0, 0],
        [-0.82, 0, 0],
        [-0.85, 0, 0],
      ]),
    ]);

    const eat = new THREE.AnimationClip('Eat', 1.1, [
      this.quatTrack('upperArmR', [0, 0.45, 0.75, 1.1], [
        [-0.55, 0, -0.18],
        [-1.35, -0.25, -0.2],
        [-1.25, -0.2, -0.2],
        [-0.55, 0, -0.18],
      ]),
      this.quatTrack('forearmR', [0, 0.45, 0.75, 1.1], [
        [-0.85, 0, 0],
        [-1.55, 0, 0],
        [-1.4, 0, 0],
        [-0.85, 0, 0],
      ]),
      this.quatTrack('head', [0, 0.45, 0.65, 0.85, 1.1], [
        [0, 0, 0],
        [0.14, 0, 0],
        [-0.04, 0, 0],
        [0.1, 0, 0],
        [0, 0, 0],
      ]),
    ]);

    return {
      Idle: idle,
      Walk: walk,
      Jog: jog,
      Sprint: sprint,
      Fatigue: fatigue,
      HoldItem: holdItem,
      Eat: eat,
    };
  }
}