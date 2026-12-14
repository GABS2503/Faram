import * as THREE from 'three';
import type { ToolKind } from '../data/ItemRegistry';
import type { ModularCharacter } from './ModularCharacter';

export class ToolActionController {
  private readonly mixer: THREE.AnimationMixer;
  private readonly swingAction: THREE.AnimationAction;
  private readonly waterAction: THREE.AnimationAction;
  private readonly castAction: THREE.AnimationAction;

  private activeTool: ToolKind | null = null;
  private secondaryGripAnchor: THREE.Object3D | null = null;
  private isBusy = false;
  private actionElapsed = 0;
  private actionDuration = 0.44;
  private impactTriggered = false;
  private onImpactCallback: (() => void) | null = null;

  constructor(private readonly character: ModularCharacter) {
    this.mixer = new THREE.AnimationMixer(this.character.root);

    this.swingAction = this.mixer.clipAction(this.buildSwingClip());
    this.swingAction.setLoop(THREE.LoopOnce, 1);
    this.swingAction.clampWhenFinished = true;

    this.waterAction = this.mixer.clipAction(this.buildWaterClip());
    this.waterAction.setLoop(THREE.LoopOnce, 1);
    this.waterAction.clampWhenFinished = true;

    this.castAction = this.mixer.clipAction(this.buildCastClip());
    this.castAction.setLoop(THREE.LoopOnce, 1);
    this.castAction.clampWhenFinished = true;
  }

  public isActionInProgress(): boolean {
    return this.isBusy;
  }

  public equipTool(tool: ToolKind | null): void {
    if (this.activeTool === tool) return;
    this.activeTool = tool;
    this.secondaryGripAnchor = null;

    if (!tool) {
      this.character.setHeldProp(null);
      return;
    }

    const { mesh, secondaryGrip } = this.createToolMesh(tool);
    this.secondaryGripAnchor = secondaryGrip;
    this.character.setHeldProp(mesh);
  }

  public triggerUse(onImpact: () => void): boolean {
    if (!this.activeTool || this.isBusy) return false;

    this.isBusy = true;
    this.actionElapsed = 0;
    this.impactTriggered = false;
    this.onImpactCallback = onImpact;

    this.swingAction.stop();
    this.waterAction.stop();
    this.castAction.stop();

    if (this.activeTool === 'watering_can') {
      this.actionDuration = 0.48;
      this.waterAction.reset().fadeIn(0.08).play();
    } else if (this.activeTool === 'fishing_rod') {
      this.actionDuration = 0.56;
      this.castAction.reset().fadeIn(0.08).play();
    } else {
      this.actionDuration = 0.42;
      this.swingAction.reset().fadeIn(0.07).play();
    }
    return true;
  }

  public update(dt: number): void {
    if (this.isBusy) {
      this.actionElapsed += dt;
      this.mixer.update(dt);

      const impactTime = this.actionDuration * 0.52;
      if (!this.impactTriggered && this.actionElapsed >= impactTime) {
        this.impactTriggered = true;
        this.onImpactCallback?.();
      }

      if (this.actionElapsed >= this.actionDuration) {
        this.isBusy = false;
        this.swingAction.fadeOut(0.14);
        this.waterAction.fadeOut(0.14);
        this.castAction.fadeOut(0.14);
      }
    }

    // Solve left-hand IK onto two-handed tool shaft whenever a two-handed tool is equipped
    if (this.activeTool && this.secondaryGripAnchor && this.activeTool !== 'watering_can') {
      this.solveLeftHandHandleIK();
    }
  }

  /**
   * Two-bone analytical IK solver locking `handL` onto the tool handle grip point
   * while `handR` drives the primary swing trajectory.
   */
  private solveLeftHandHandleIK(): void {
    const upperArmL = this.character.getBone('upperArmL');
    const forearmL = this.character.getBone('forearmL');
    const handL = this.character.getBone('handL');
    if (!upperArmL || !forearmL || !handL || !this.secondaryGripAnchor) return;

    this.character.root.updateMatrixWorld(true);

    const targetWorld = new THREE.Vector3();
    this.secondaryGripAnchor.getWorldPosition(targetWorld);

    const shoulderWorld = new THREE.Vector3();
    upperArmL.getWorldPosition(shoulderWorld);

    const len1 = 0.24; // upperArmL -> forearmL
    const len2 = 0.22; // forearmL -> handL
    const toTarget = targetWorld.clone().sub(shoulderWorld);
    const dist = THREE.MathUtils.clamp(toTarget.length(), 0.08, len1 + len2 - 0.01);

    // Law of cosines for elbow flexion angle
    const cosElbow = THREE.MathUtils.clamp(
      (len1 * len1 + len2 * len2 - dist * dist) / (2 * len1 * len2),
      -1,
      1
    );
    const elbowBend = Math.PI - Math.acos(cosElbow);
    forearmL.rotation.set(-elbowBend, 0, 0);

    // Aim upperArmL toward handle target in parent bone space
    const parent = upperArmL.parent;
    if (parent) {
      const localTarget = parent.worldToLocal(targetWorld.clone()).sub(upperArmL.position).normalize();
      const restDir = new THREE.Vector3(0, -1, 0);
      const aimQuat = new THREE.Quaternion().setFromUnitVectors(restDir, localTarget);
      upperArmL.quaternion.slerp(aimQuat, 0.85);
    }

    handL.rotation.set(0, 0, -0.35);
    this.character.root.updateMatrixWorld(true);
  }

  private createToolMesh(tool: ToolKind): {
    mesh: THREE.Group;
    secondaryGrip: THREE.Object3D | null;
  } {
    const group = new THREE.Group();
    const woodMat = new THREE.MeshStandardMaterial({ color: '#8f5d34', roughness: 0.8 });
    const metalMat = new THREE.MeshStandardMaterial({
      color: '#b8c2cc',
      metalness: 0.72,
      roughness: 0.28,
    });

    if (tool === 'watering_can') {
      const can = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.13, 0.2, 12),
        new THREE.MeshStandardMaterial({ color: '#d48448', metalness: 0.45, roughness: 0.4 })
      );
      can.position.set(0, -0.06, 0.12);
      const spout = new THREE.Mesh(
        new THREE.CylinderGeometry(0.02, 0.035, 0.22, 8),
        new THREE.MeshStandardMaterial({ color: '#d48448', metalness: 0.45 })
      );
      spout.position.set(0, 0.02, 0.25);
      spout.rotation.x = Math.PI / 3;
      group.add(can, spout);
      return { mesh: group, secondaryGrip: null };
    }

    // Shaft for Hoe, Axe, Pickaxe, Sickle, Fishing Rod
    const shaftLength = tool === 'fishing_rod' ? 1.15 : 0.74;
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.026, shaftLength, 8),
      woodMat
    );
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, 0, shaftLength * 0.36);
    group.add(shaft);

    const secondaryGrip = new THREE.Object3D();
    secondaryGrip.position.set(0, 0, 0.16);
    group.add(secondaryGrip);

    if (tool === 'hoe') {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.03), metalMat);
      blade.position.set(0, -0.06, shaftLength * 0.72);
      group.add(blade);
    } else if (tool === 'axe') {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.14), metalMat);
      head.position.set(0, -0.05, shaftLength * 0.7);
      group.add(head);
    } else if (tool === 'pickaxe') {
      const pick = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.04), metalMat);
      pick.position.set(0, 0, shaftLength * 0.72);
      group.add(pick);
    } else if (tool === 'sickle') {
      const arc = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.018, 6, 12, Math.PI), metalMat);
      arc.rotation.x = Math.PI / 2;
      arc.position.set(0.08, 0, shaftLength * 0.65);
      group.add(arc);
    } else if (tool === 'fishing_rod') {
      const line = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.004, 0.55, 4),
        new THREE.MeshBasicMaterial({ color: '#ffffff' })
      );
      line.position.set(0, -0.28, shaftLength * 0.85);
      group.add(line);
    }

    return { mesh: group, secondaryGrip };
  }

  private quatTrack(
    bone: string,
    times: number[],
    keys: Array<[number, number, number]>
  ): THREE.QuaternionKeyframeTrack {
    const vals: number[] = [];
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    for (const [x, y, z] of keys) {
      e.set(x, y, z);
      q.setFromEuler(e);
      vals.push(q.x, q.y, q.z, q.w);
    }
    return new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, vals);
  }

  private buildSwingClip(): THREE.AnimationClip {
    return new THREE.AnimationClip('ToolSwing', 0.42, [
      this.quatTrack('chest', [0, 0.14, 0.24, 0.42], [
        [0, 0, 0],
        [-0.18, -0.28, 0],
        [0.24, 0.22, 0],
        [0, 0, 0],
      ]),
      this.quatTrack('upperArmR', [0, 0.14, 0.24, 0.42], [
        [-0.3, 0, -0.2],
        [-2.1, -0.2, -0.15],
        [-0.35, 0.15, -0.1],
        [-0.3, 0, -0.2],
      ]),
      this.quatTrack('forearmR', [0, 0.14, 0.24, 0.42], [
        [-0.5, 0, 0],
        [-0.95, 0, 0],
        [-0.25, 0, 0],
        [-0.5, 0, 0],
      ]),
    ]);
  }

  private buildWaterClip(): THREE.AnimationClip {
    return new THREE.AnimationClip('ToolWater', 0.48, [
      this.quatTrack('upperArmR', [0, 0.2, 0.36, 0.48], [
        [-0.3, 0, -0.2],
        [-0.95, 0, -0.15],
        [-0.95, 0, -0.15],
        [-0.3, 0, -0.2],
      ]),
      this.quatTrack('forearmR', [0, 0.2, 0.36, 0.48], [
        [-0.6, 0, 0],
        [-0.4, 0, 0.45],
        [-0.4, 0, 0.45],
        [-0.6, 0, 0],
      ]),
    ]);
  }

  private buildCastClip(): THREE.AnimationClip {
    return new THREE.AnimationClip('ToolCast', 0.56, [
      this.quatTrack('upperArmR', [0, 0.2, 0.38, 0.56], [
        [-0.3, 0, -0.2],
        [-2.35, 0, -0.1],
        [-0.75, 0, -0.1],
        [-0.55, 0, -0.15],
      ]),
    ]);
  }
}