import * as THREE from 'three';
import type { ModularCharacter } from '../player/ModularCharacter';
import type { VehicleKind } from '../core/Milestone56Events';

export interface VehicleRigAnchors {
  kind: VehicleKind;
  seatAnchor: THREE.Object3D;
  leftGripAnchor: THREE.Object3D;
  rightGripAnchor: THREE.Object3D;
  leftFootAnchor: THREE.Object3D;
  rightFootAnchor: THREE.Object3D;
  dismountAnchor: THREE.Object3D;
}

type MountPhase = 'unmounted' | 'mounting' | 'seated' | 'dismounting';

export class DriverIKController {
  private phase: MountPhase = 'unmounted';
  private transitionT = 0;
  private readonly transitionDuration = 0.42;

  private anchors: VehicleRigAnchors | null = null;
  private readonly startPos = new THREE.Vector3();
  private readonly startQuat = new THREE.Quaternion();
  private readonly targetExitPos = new THREE.Vector3();
  private onDismountComplete: ((exitPos: THREE.Vector3) => void) | null = null;

  // Reusable scratch vectors
  private readonly tmpSeatPos = new THREE.Vector3();
  private readonly tmpSeatQuat = new THREE.Quaternion();
  private readonly tmpLeftGrip = new THREE.Vector3();
  private readonly tmpRightGrip = new THREE.Vector3();
  private readonly tmpLeftFoot = new THREE.Vector3();
  private readonly tmpRightFoot = new THREE.Vector3();

  public isMountedOrTransitioning(): boolean {
    return this.phase !== 'unmounted';
  }

  public isFullySeated(): boolean {
    return this.phase === 'seated';
  }

  public beginMount(character: ModularCharacter, anchors: VehicleRigAnchors): void {
    this.anchors = anchors;
    this.phase = 'mounting';
    this.transitionT = 0;
    this.startPos.copy(character.root.position);
    this.startQuat.copy(character.root.quaternion);
  }

  public beginDismount(
    character: ModularCharacter,
    groundSampler: (x: number, z: number) => number,
    onComplete: (exitWorldPos: THREE.Vector3) => void
  ): void {
    if (!this.anchors || this.phase === 'unmounted' || this.phase === 'dismounting') return;

    this.phase = 'dismounting';
    this.transitionT = 0;
    this.startPos.copy(character.root.position);
    this.startQuat.copy(character.root.quaternion);

    this.anchors.dismountAnchor.getWorldPosition(this.targetExitPos);
    this.targetExitPos.y = groundSampler(this.targetExitPos.x, this.targetExitPos.z);
    this.onDismountComplete = onComplete;
  }

  /**
   * Updates mount/dismount interpolation and applies procedural Driver IK:
   * - Hands lock onto rotating handlebars / steering wheel
   * - Feet lock onto rotating crank pedals / truck floorboards
   * - Spine leans into steering turns and pitches under acceleration
   */
  public update(
    frameDt: number,
    character: ModularCharacter,
    steerNormalized: number,
    accelNormalized: number
  ): void {
    if (this.phase === 'unmounted' || !this.anchors) return;

    this.anchors.seatAnchor.updateWorldMatrix(true, false);
    this.anchors.seatAnchor.getWorldPosition(this.tmpSeatPos);
    this.anchors.seatAnchor.getWorldQuaternion(this.tmpSeatQuat);

    let ikWeight = 1;

    if (this.phase === 'mounting') {
      this.transitionT = Math.min(1, this.transitionT + frameDt / this.transitionDuration);
      const ease = 1 - Math.pow(1 - this.transitionT, 3);
      // Subtle hop arc during seat entry
      const arcY = Math.sin(ease * Math.PI) * 0.35;

      character.root.position.lerpVectors(this.startPos, this.tmpSeatPos, ease);
      character.root.position.y += arcY;
      character.root.quaternion.slerpQuaternions(this.startQuat, this.tmpSeatQuat, ease);
      ikWeight = ease;

      if (this.transitionT >= 1) {
        this.phase = 'seated';
      }
    } else if (this.phase === 'seated') {
      character.root.position.copy(this.tmpSeatPos);
      character.root.quaternion.copy(this.tmpSeatQuat);
      ikWeight = 1;
    } else if (this.phase === 'dismounting') {
      this.transitionT = Math.min(1, this.transitionT + frameDt / this.transitionDuration);
      const ease = 1 - Math.pow(1 - this.transitionT, 3);
      const arcY = Math.sin(ease * Math.PI) * 0.32;

      character.root.position.lerpVectors(this.startPos, this.targetExitPos, ease);
      character.root.position.y += arcY;
      ikWeight = 1 - ease;

      if (this.transitionT >= 1) {
        const done = this.onDismountComplete;
        const exitCopy = this.targetExitPos.clone();
        this.resetBoneOffsets(character);
        this.phase = 'unmounted';
        this.anchors = null;
        this.onDismountComplete = null;
        done?.(exitCopy);
        return;
      }
    }

    this.applyDriverPostureAndIK(character, ikWeight, steerNormalized, accelNormalized);
  }

  private applyDriverPostureAndIK(
    character: ModularCharacter,
    weight: number,
    steerNormalized: number,
    accelNormalized: number
  ): void {
    if (!this.anchors) return;

    const isBike = this.anchors.kind === 'bicycle';

    // 1. Spine lean into turns + forward athletic posture on bicycle
    const spine =
      character.root.getObjectByName('spine') ??
      character.root.getObjectByName('torso') ??
      character.root.children[0];

    if (spine) {
      const forwardLean = isBike ? 0.36 : 0.06;
      const bankRoll = -steerNormalized * (isBike ? 0.24 : 0.14);
      const accelPitch = -accelNormalized * 0.07;

      spine.rotation.x = THREE.MathUtils.lerp(spine.rotation.x, forwardLean + accelPitch, weight);
      spine.rotation.z = THREE.MathUtils.lerp(spine.rotation.z, bankRoll, weight);
      spine.rotation.y = THREE.MathUtils.lerp(spine.rotation.y, steerNormalized * 0.12, weight);
    }

    // 2. Two-bone arm & leg IK toward rotating grips & pedals
    this.anchors.leftGripAnchor.getWorldPosition(this.tmpLeftGrip);
    this.anchors.rightGripAnchor.getWorldPosition(this.tmpRightGrip);
    this.anchors.leftFootAnchor.getWorldPosition(this.tmpLeftFoot);
    this.anchors.rightFootAnchor.getWorldPosition(this.tmpRightFoot);

    this.solveTwoBoneLimb(
      character.root.getObjectByName('armL') ?? character.root.getObjectByName('upperArmL'),
      character.root.getObjectByName('forearmL') ?? character.root.getObjectByName('lowerArmL'),
      this.tmpLeftGrip,
      new THREE.Vector3(-0.35, -0.4, -0.5),
      weight
    );

    this.solveTwoBoneLimb(
      character.root.getObjectByName('armR') ?? character.root.getObjectByName('upperArmR'),
      character.root.getObjectByName('forearmR') ?? character.root.getObjectByName('lowerArmR'),
      this.tmpRightGrip,
      new THREE.Vector3(0.35, -0.4, -0.5),
      weight
    );

    this.solveTwoBoneLimb(
      character.root.getObjectByName('thighL') ?? character.root.getObjectByName('upperLegL'),
      character.root.getObjectByName('shinL') ?? character.root.getObjectByName('lowerLegL'),
      this.tmpLeftFoot,
      new THREE.Vector3(-0.15, 0.3, 1.0),
      weight
    );

    this.solveTwoBoneLimb(
      character.root.getObjectByName('thighR') ?? character.root.getObjectByName('upperLegR'),
      character.root.getObjectByName('shinR') ?? character.root.getObjectByName('lowerLegR'),
      this.tmpRightFoot,
      new THREE.Vector3(0.15, 0.3, 1.0),
      weight
    );
  }

  /** Analytical Law-of-Cosines two-bone IK solver */
  private solveTwoBoneLimb(
    upper: THREE.Object3D | undefined,
    lower: THREE.Object3D | undefined,
    targetWorld: THREE.Vector3,
    poleHintLocal: THREE.Vector3,
    weight: number
  ): void {
    if (!upper || !lower || !upper.parent || weight <= 0.001) return;

    upper.parent.updateWorldMatrix(true, false);
    const upperPos = new THREE.Vector3();
    upper.getWorldPosition(upperPos);

    const lowerPos = new THREE.Vector3();
    lower.getWorldPosition(lowerPos);

    const L1 = Math.max(0.18, upperPos.distanceTo(lowerPos));
    const L2 = L1 * 0.95;

    const toTarget = targetWorld.clone().sub(upperPos);
    const dist = THREE.MathUtils.clamp(toTarget.length(), 0.08, (L1 + L2) * 0.985);
    const dir = toTarget.normalize();

    const cosA = THREE.MathUtils.clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
    const cosB = THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1);

    const angleA = Math.acos(cosA);
    const angleB = Math.PI - Math.acos(cosB);

    const poleWorld = poleHintLocal
      .clone()
      .applyQuaternion(upper.parent.getWorldQuaternion(new THREE.Quaternion()))
      .normalize();

    const bendAxis = new THREE.Vector3().crossVectors(dir, poleWorld).normalize();
    if (bendAxis.lengthSq() < 0.001) bendAxis.set(1, 0, 0);

    const upperDirWorld = dir.clone().applyAxisAngle(bendAxis, angleA);
    const targetUpperQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, -1, 0),
      upperDirWorld
    );

    const parentWorldQuat = upper.parent.getWorldQuaternion(new THREE.Quaternion());
    const localUpperQuat = parentWorldQuat.clone().invert().multiply(targetUpperQuat);

    upper.quaternion.slerp(localUpperQuat, weight);
    lower.rotation.x = THREE.MathUtils.lerp(lower.rotation.x, -angleB, weight);
  }

  private resetBoneOffsets(character: ModularCharacter): void {
    const spine =
      character.root.getObjectByName('spine') ??
      character.root.getObjectByName('torso') ??
      character.root.children[0];
    if (spine) {
      spine.rotation.set(0, 0, 0);
    }
  }
}