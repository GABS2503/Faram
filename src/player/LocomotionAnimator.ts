import * as THREE from 'three';
import type { LocomotionState, UpperBodyState } from '../core/EventBus';
import { GameConfig } from '../data/GameConfig';
import type { ModularCharacter } from './ModularCharacter';

const LOWER_BODY_BONES = new Set([
  'pelvis',
  'thighL',
  'calfL',
  'footL',
  'thighR',
  'calfR',
  'footR',
]);

export class LocomotionAnimator {
  private readonly mixer: THREE.AnimationMixer;
  private readonly locomotionActions = new Map<LocomotionState, THREE.AnimationAction>();
  private readonly upperActions = new Map<Exclude<UpperBodyState, 'None'>, THREE.AnimationAction>();
  private readonly fatigueAction: THREE.AnimationAction;

  private activeLocomotion: LocomotionState = 'Idle';
  private activeUpper: UpperBodyState = 'None';
  private targetFatigueWeight = 0;

  // Foot raycast IK state
  private readonly raycaster = new THREE.Raycaster();
  private smoothFootOffsetL = 0;
  private smoothFootOffsetR = 0;
  private smoothPelvisDrop = 0;
  private readonly smoothNormalL = new THREE.Vector3(0, 1, 0);
  private readonly smoothNormalR = new THREE.Vector3(0, 1, 0);

  constructor(private readonly character: ModularCharacter) {
    this.mixer = new THREE.AnimationMixer(this.character.root);
    const clips = this.character.getClips();

    // 1. Lower/Full-body locomotion clips
    (['Idle', 'Walk', 'Jog', 'Sprint'] as LocomotionState[]).forEach((state) => {
      const action = this.mixer.clipAction(clips[state]);
      action.enabled = true;
      action.setEffectiveWeight(state === 'Idle' ? 1 : 0);
      action.play();
      this.locomotionActions.set(state, action);
    });

    // 2. Bone-filtered Upper-Body Masked clips (strips lower-body tracks so legs keep walking)
    const holdClip = this.createUpperBodyMaskedClip(clips.HoldItem);
    const holdAction = this.mixer.clipAction(holdClip);
    holdAction.setLoop(THREE.LoopRepeat, Infinity);
    holdAction.setEffectiveWeight(0);
    holdAction.play();
    this.upperActions.set('HoldItem', holdAction);

    const eatClip = this.createUpperBodyMaskedClip(clips.Eat);
    const eatAction = this.mixer.clipAction(eatClip);
    eatAction.setLoop(THREE.LoopOnce, 1);
    eatAction.clampWhenFinished = true;
    eatAction.setEffectiveWeight(0);
    this.upperActions.set('Eat', eatAction);

    // 3. Fatigue posture blend clip
    this.fatigueAction = this.mixer.clipAction(clips.Fatigue);
    this.fatigueAction.setEffectiveWeight(0);
    this.fatigueAction.play();
  }

  private createUpperBodyMaskedClip(sourceClip: THREE.AnimationClip): THREE.AnimationClip {
    const cloned = sourceClip.clone();
    cloned.tracks = cloned.tracks.filter((track) => {
      const boneName = track.name.split('.')[0];
      return !LOWER_BODY_BONES.has(boneName);
    });
    return cloned;
  }

  public setLocomotionState(next: LocomotionState, horizontalSpeed: number): void {
    const currentAction = this.locomotionActions.get(this.activeLocomotion);
    const nextAction = this.locomotionActions.get(next);

    if (next !== this.activeLocomotion && currentAction && nextAction) {
      const fadeDuration = next === 'Idle' || this.activeLocomotion === 'Idle' ? 0.22 : 0.16;
      nextAction.reset();
      nextAction.enabled = true;
      nextAction.setEffectiveWeight(1);
      nextAction.crossFadeFrom(currentAction, fadeDuration, true);
      nextAction.play();
      this.activeLocomotion = next;
    }

    // Match stride cadence to ground speed to prevent foot sliding
    if (nextAction) {
      const refSpeed =
        next === 'Walk'
          ? GameConfig.player.walkSpeed
          : next === 'Jog'
            ? GameConfig.player.jogSpeed
            : next === 'Sprint'
              ? GameConfig.player.sprintSpeed
              : 1;
      const timeScale =
        next === 'Idle' ? 1 : THREE.MathUtils.clamp(horizontalSpeed / refSpeed, 0.65, 1.35);
      nextAction.setEffectiveTimeScale(timeScale);
    }
  }

  public setUpperBodyState(next: UpperBodyState, onEatComplete?: () => void): void {
    if (next === this.activeUpper) return;

    const prevAction =
      this.activeUpper !== 'None' ? this.upperActions.get(this.activeUpper) : undefined;

    if (next === 'None') {
      if (prevAction) {
        prevAction.fadeOut(0.2);
      }
      this.activeUpper = 'None';
      return;
    }

    const nextAction = this.upperActions.get(next);
    if (!nextAction) return;

    nextAction.reset();
    nextAction.enabled = true;
    nextAction.setEffectiveWeight(1);

    if (prevAction) {
      nextAction.crossFadeFrom(prevAction, 0.15, false);
    } else {
      nextAction.fadeIn(0.15);
    }
    nextAction.play();
    this.activeUpper = next;

    if (next === 'Eat' && onEatComplete) {
      const handler = (e: { action: THREE.AnimationAction }): void => {
        if (e.action === nextAction) {
          this.mixer.removeEventListener('finished', handler);
          onEatComplete();
        }
      };
      this.mixer.addEventListener('finished', handler);
    }
  }

  public setFatigueWeight(weight: number): void {
    this.targetFatigueWeight = THREE.MathUtils.clamp(weight, 0, 1);
  }

  public update(dt: number, terrainMesh: THREE.Object3D): void {
    const currentFatigue = this.fatigueAction.getEffectiveWeight();
    const dampedFatigue = THREE.MathUtils.damp(currentFatigue, this.targetFatigueWeight, 6, dt);
    this.fatigueAction.setEffectiveWeight(dampedFatigue);

    this.mixer.update(dt);
    this.character.root.updateMatrixWorld(true);

    this.applyFootRaycastIK(dt, terrainMesh);
  }

  private applyFootRaycastIK(dt: number, terrainMesh: THREE.Object3D): void {
    const footL = this.character.getBone('footL');
    const footR = this.character.getBone('footR');
    const calfL = this.character.getBone('calfL');
    const calfR = this.character.getBone('calfR');
    const pelvis = this.character.getBone('pelvis');

    if (!footL || !footR || !calfL || !calfR || !pelvis) return;

    const sampleL = this.sampleFootGround(footL, terrainMesh);
    const sampleR = this.sampleFootGround(footR, terrainMesh);

    const speed = GameConfig.ik.footSmoothSpeed;
    this.smoothFootOffsetL = THREE.MathUtils.damp(
      this.smoothFootOffsetL,
      sampleL.heightDelta,
      speed,
      dt
    );
    this.smoothFootOffsetR = THREE.MathUtils.damp(
      this.smoothFootOffsetR,
      sampleR.heightDelta,
      speed,
      dt
    );

    this.smoothNormalL.lerp(sampleL.normal, 1 - Math.exp(-speed * dt)).normalize();
    this.smoothNormalR.lerp(sampleR.normal, 1 - Math.exp(-speed * dt)).normalize();

    // Lower pelvis slightly when one foot is lower on a slope so neither leg overextends
    const lowestFoot = Math.min(this.smoothFootOffsetL, this.smoothFootOffsetR);
    const targetPelvisDrop = Math.min(0, lowestFoot * 0.75);
    this.smoothPelvisDrop = THREE.MathUtils.damp(
      this.smoothPelvisDrop,
      targetPelvisDrop,
      speed,
      dt
    );
    pelvis.position.y += this.smoothPelvisDrop;

    // Bend knee & align ankle orientation to terrain slope normal
    const leftLift = Math.max(0, this.smoothFootOffsetL - this.smoothPelvisDrop);
    const rightLift = Math.max(0, this.smoothFootOffsetR - this.smoothPelvisDrop);

    calfL.rotation.x += leftLift * 1.45;
    calfR.rotation.x += rightLift * 1.45;

    this.alignFootToNormal(footL, this.smoothNormalL);
    this.alignFootToNormal(footR, this.smoothNormalR);
  }

  private sampleFootGround(
    footBone: THREE.Bone,
    terrainMesh: THREE.Object3D
  ): { heightDelta: number; normal: THREE.Vector3 } {
    const footWorld = new THREE.Vector3();
    footBone.getWorldPosition(footWorld);

    const rootY = this.character.root.position.y;
    const rayOrigin = new THREE.Vector3(
      footWorld.x,
      rootY + GameConfig.ik.rayStartOffset,
      footWorld.z
    );

    this.raycaster.set(rayOrigin, new THREE.Vector3(0, -1, 0));
    this.raycaster.far = GameConfig.ik.rayMaxDistance;

    const hits = this.raycaster.intersectObject(terrainMesh, false);
    if (hits.length === 0) {
      return { heightDelta: 0, normal: new THREE.Vector3(0, 1, 0) };
    }

    const hit = hits[0];
    const heightDelta = THREE.MathUtils.clamp(
      hit.point.y - rootY + GameConfig.ik.footSoleOffset,
      -0.32,
      0.32
    );

    const normal = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      normal.copy(hit.face.normal).transformDirection(terrainMesh.matrixWorld).normalize();
    }

    return { heightDelta, normal };
  }

  private alignFootToNormal(footBone: THREE.Bone, worldNormal: THREE.Vector3): void {
    const up = new THREE.Vector3(0, 1, 0);
    const slopeQuat = new THREE.Quaternion().setFromUnitVectors(up, worldNormal);
    const invRootQuat = this.character.root.quaternion.clone().invert();
    const localSlope = invRootQuat.multiply(slopeQuat);
    footBone.quaternion.slerp(localSlope, 0.55);
  }
}