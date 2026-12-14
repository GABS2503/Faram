import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { EventBus, GameEvents, InventorySlotData } from '../core/EventBus';
import type {
  Milestone56Events,
  VehicleKind,
  VehicleSaveSnapshot,
  VehicleUpgradeState,
} from '../core/Milestone56Events';
import type { FarmWorld } from '../world/FarmWorld';
import type { PlayerController } from '../player/PlayerController';
import { getItemDef } from '../data/ItemRegistry';
import { DriverIKController, type VehicleRigAnchors } from './DriverIKController';
import { VehicleAudioSynthesizer } from './VehicleAudioSynthesizer';

type CombinedEvents = GameEvents & Milestone56Events;

interface VehicleEntity {
  id: string;
  kind: VehicleKind;
  root: THREE.Group;
  bodyMesh: THREE.Mesh;
  rigidBody: RAPIER.RigidBody;
  colliderHandle: number;
  anchors: VehicleRigAnchors;

  // Visual moving parts
  steerPivot: THREE.Object3D;
  steeringWheel?: THREE.Object3D;
  wheels: THREE.Object3D[];
  wheelHubs: THREE.Object3D[];
  pedalCrank?: THREE.Object3D;
  leftPedalHolder?: THREE.Object3D;
  rightPedalHolder?: THREE.Object3D;
  kickstand?: THREE.Object3D;
  headlights: THREE.SpotLight[];

  // Physics & telemetry state
  steerAngle: number;
  wheelSpinAngle: number;
  fuel: number;
  headlightsOn: boolean;
  upgrades: VehicleUpgradeState;
  trunkSlots: (InventorySlotData | null)[];
}

export class VehicleSystem {
  private readonly vehicles = new Map<string, VehicleEntity>();
  private readonly driverIK = new DriverIKController();
  private readonly audio = new VehicleAudioSynthesizer();
  private activeVehicleId: string | null = null;
  private modalEl: HTMLDivElement | null = null;

  private readonly keys = new Set<string>();
  private staminaDrainAccum = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: FarmWorld,
    private readonly player: PlayerController,
    private readonly events: EventBus<CombinedEvents>
  ) {
    this.spawnDefaultVehicles();
    this.bindInputs();
  }

  public getActiveVehicle(): VehicleEntity | null {
    return this.activeVehicleId ? this.vehicles.get(this.activeVehicleId) ?? null : null;
  }

  public isPlayerDriving(): boolean {
    return this.driverIK.isMountedOrTransitioning();
  }

  public getVehicleInteractPrompt(playerPos: THREE.Vector3): {
    label: string;
    action: () => void;
  } | null {
    if (this.driverIK.isMountedOrTransitioning()) return null;

    for (const v of this.vehicles.values()) {
      const vPos = v.root.position;
      const dist = playerPos.distanceTo(vPos);
      if (dist > 3.6) continue;

      // Check if player is closer to rear trunk/tailgate
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(v.root.quaternion);
      const toPlayer = playerPos.clone().sub(vPos).normalize();
      const rearDot = forward.dot(toPlayer);

      if (rearDot < -0.45 && dist < 3.4) {
        return {
          label:
            v.kind === 'pickup_truck'
              ? 'Press [E] — Open Pickup Bed & Upgrade Garage'
              : 'Press [E] — Open Saddlebag & Bike Tune-Up',
          action: () => this.openTrunkAndUpgradeModal(v.id),
        };
      }

      return {
        label:
          v.kind === 'pickup_truck'
            ? 'Press [E] — Drive Farm Pickup Truck'
            : 'Press [E] — Ride Village Cruiser Bicycle',
        action: () => this.mountVehicle(v.id),
      };
    }

    return null;
  }

  public mountVehicle(vehicleId: string): void {
    if (this.driverIK.isMountedOrTransitioning()) return;
    const v = this.vehicles.get(vehicleId);
    if (!v) return;

    this.activeVehicleId = vehicleId;
    this.player.setInputEnabled(false);
    v.rigidBody.wakeUp();
    this.driverIK.beginMount(this.player.getCharacter(), v.anchors);

    if (v.kind === 'pickup_truck') {
      this.audio.startEngine();
    } else {
      this.audio.playBicycleBell();
    }

    this.events.emit('vehicle:mounted', { vehicleId: v.id, kind: v.kind });
  }

  public dismountActiveVehicle(): void {
    const v = this.getActiveVehicle();
    if (!v || !this.driverIK.isFullySeated()) return;

    if (v.kind === 'pickup_truck') {
      this.audio.stopEngine();
    }

    this.driverIK.beginDismount(
      this.player.getCharacter(),
      (x, z) => this.world.sampleTerrainHeight(x, z),
      (exitPos) => {
        this.activeVehicleId = null;
        this.player.setInputEnabled(true);
        // Sync Rapier player capsule to exit spot
        const rb = (this.player as unknown as { rigidBody?: RAPIER.RigidBody }).rigidBody;
        if (rb) {
          rb.setTranslation({ x: exitPos.x, y: exitPos.y + 1.05, z: exitPos.z }, true);
          rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        }
        this.events.emit('vehicle:dismounted', { vehicleId: v.id, kind: v.kind });
      }
    );
  }

  public fixedUpdate(fixedDt: number): void {
    for (const v of this.vehicles.values()) {
      if (v.kind === 'pickup_truck') {
        this.stepPickupTruckPhysics(v, fixedDt);
      } else {
        this.stepBicyclePhysics(v, fixedDt);
      }
    }
  }

  public updateVisuals(frameDt: number): void {
    let activeSteerNorm = 0;
    let activeAccelNorm = 0;

    for (const v of this.vehicles.values()) {
      const t = v.rigidBody.translation();
      const r = v.rigidBody.rotation();
      v.root.position.set(t.x, t.y, t.z);
      v.root.quaternion.set(r.x, r.y, r.z, r.w);

      const isActive = v.id === this.activeVehicleId;
      const linvel = v.rigidBody.linvel();
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(v.root.quaternion);
      const forwardSpeed = new THREE.Vector3(linvel.x, 0, linvel.z).dot(forward);

      const wheelRadius = v.kind === 'pickup_truck' ? 0.42 : 0.34;
      v.wheelSpinAngle += (forwardSpeed / wheelRadius) * frameDt;

      for (const w of v.wheels) {
        w.rotation.x = v.wheelSpinAngle;
      }

      if (v.kind === 'bicycle') {
        v.steerPivot.rotation.y = v.steerAngle;
        if (v.pedalCrank && v.leftPedalHolder && v.rightPedalHolder) {
          const crankAngle = v.wheelSpinAngle * 0.65;
          v.pedalCrank.rotation.x = crankAngle;
          // Counter-rotate pedals so driver feet remain flat
          v.leftPedalHolder.rotation.x = -crankAngle;
          v.rightPedalHolder.rotation.x = -crankAngle;
        }
        if (v.kickstand) {
          const targetStand = isActive ? -1.35 : 0.15;
          v.kickstand.rotation.x = THREE.MathUtils.lerp(v.kickstand.rotation.x, targetStand, 10 * frameDt);
        }
      } else {
        // Front wheels steer
        if (v.wheelHubs[0]) v.wheelHubs[0].rotation.y = v.steerAngle;
        if (v.wheelHubs[1]) v.wheelHubs[1].rotation.y = v.steerAngle;
        if (v.steeringWheel) {
          v.steeringWheel.rotation.z = -v.steerAngle * 3.4;
        }
      }

      if (isActive) {
        const maxSteer = v.kind === 'pickup_truck' ? 0.52 : 0.58;
        activeSteerNorm = v.steerAngle / maxSteer;
        const throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
        activeAccelNorm = throttle;

        if (v.kind === 'pickup_truck') {
          const maxSpeed = 14 + (v.upgrades.engineTier - 1) * 3.5;
          const rpm = Math.min(1, Math.abs(forwardSpeed) / maxSpeed * 0.8 + throttle * 0.25);
          this.audio.updateEngineRpm(rpm, throttle);
        }
      }
    }

    this.driverIK.update(frameDt, this.player.getCharacter(), activeSteerNorm, activeAccelNorm);
  }

  private stepPickupTruckPhysics(v: VehicleEntity, fixedDt: number): void {
    const isDriverSeated = v.id === this.activeVehicleId && this.driverIK.isFullySeated();

    const throttle =
      isDriverSeated && v.fuel > 0
        ? (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
          (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 0.75 : 0)
        : 0;

    const steerInput = isDriverSeated
      ? (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0)
      : 0;

    const handbrake = isDriverSeated && this.keys.has('Space');

    const maxSteer = 0.52;
    v.steerAngle = THREE.MathUtils.lerp(v.steerAngle, steerInput * maxSteer, 8 * fixedDt);

    const pos = v.rigidBody.translation();
    const rot = v.rigidBody.rotation();
    const q = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);

    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);

    // 4-wheel Raycast Hooke's Law Suspension
    const wheelOffsets = [
      new THREE.Vector3(-0.92, -0.15, 1.35),  // FL
      new THREE.Vector3(0.92, -0.15, 1.35),   // FR
      new THREE.Vector3(-0.92, -0.15, -1.35), // RL
      new THREE.Vector3(0.92, -0.15, -1.35),  // RR
    ];

    const restLength = v.upgrades.offroadTires ? 0.62 : 0.5;
    const wheelRadius = 0.42;
    const rayMax = restLength + wheelRadius;
    const stiffness = v.upgrades.offroadTires ? 3600 : 3200;
    const damping = 340;
    let groundedWheels = 0;

    for (let i = 0; i < 4; i++) {
      const localAttach = wheelOffsets[i];
      const worldAttach = localAttach.clone().applyQuaternion(q).add(new THREE.Vector3(pos.x, pos.y, pos.z));
      const rayDir = up.clone().negate();

      const ray = new RAPIER.Ray(
        { x: worldAttach.x, y: worldAttach.y, z: worldAttach.z },
        { x: rayDir.x, y: rayDir.y, z: rayDir.z }
      );

      const hit = this.world.physics.castRay(
        ray,
        rayMax,
        true,
        undefined,
        undefined,
        undefined,
        v.rigidBody
      );

      const hub = v.wheelHubs[i];
      if (hit) {
        groundedWheels++;
        const compression = Math.max(0, rayMax - hit.timeOfImpact);
        const velAtPoint = v.rigidBody.velocityAtPoint({
          x: worldAttach.x,
          y: worldAttach.y,
          z: worldAttach.z,
        });
        const vertSpeed = new THREE.Vector3(velAtPoint.x, velAtPoint.y, velAtPoint.z).dot(up);
        const springForce = Math.max(0, compression * stiffness - vertSpeed * damping);

        const impulse = up.clone().multiplyScalar(springForce * fixedDt);
        v.rigidBody.applyImpulseAtPoint(
          { x: impulse.x, y: impulse.y, z: impulse.z },
          { x: worldAttach.x, y: worldAttach.y, z: worldAttach.z },
          true
        );

        if (hub) {
          hub.position.y = -0.15 - (hit.timeOfImpact - wheelRadius);
        }
      } else if (hub) {
        hub.position.y = -0.15 - restLength;
      }
    }

    if (groundedWheels > 0) {
      const linvel = v.rigidBody.linvel();
      const velVec = new THREE.Vector3(linvel.x, linvel.y, linvel.z);
      const forwardSpeed = velVec.dot(forward);
      const lateralSpeed = velVec.dot(right);

      // Drive force with engine tier & off-road tire hill torque
      const enginePower = (1650 + (v.upgrades.engineTier - 1) * 450) * (v.upgrades.offroadTires ? 1.18 : 1.0);
      const driveImpulse = forward.clone().multiplyScalar(throttle * enginePower * fixedDt);
      v.rigidBody.applyImpulse({ x: driveImpulse.x, y: driveImpulse.y, z: driveImpulse.z }, true);

      if (Math.abs(throttle) > 0.05) {
        v.fuel = Math.max(0, v.fuel - fixedDt * 0.14);
      }

      // Lateral grip (reduced during handbrake drift!)
      const lateralGrip = handbrake ? 1.4 : v.upgrades.offroadTires ? 8.5 : 7.0;
      const lateralCorrection = right.clone().multiplyScalar(-lateralSpeed * lateralGrip * 120 * fixedDt);
      v.rigidBody.applyImpulse(
        { x: lateralCorrection.x, y: lateralCorrection.y, z: lateralCorrection.z },
        true
      );

      if (handbrake && Math.abs(lateralSpeed) > 2.2) {
        this.audio.playDriftScrub(Math.abs(lateralSpeed) / 6);
      }

      // Steering yaw torque
      if (Math.abs(forwardSpeed) > 0.35) {
        const dirSign = forwardSpeed >= 0 ? 1 : -1;
        const driftBoost = handbrake ? 1.45 : 1.0;
        const targetYawRate = v.steerAngle * 2.5 * dirSign * driftBoost * Math.min(1, Math.abs(forwardSpeed) / 3);
        const angvel = v.rigidBody.angvel();
        v.rigidBody.setAngvel(
          {
            x: angvel.x * 0.9,
            y: THREE.MathUtils.lerp(angvel.y, targetYawRate, 8 * fixedDt),
            z: angvel.z * 0.9,
          },
          true
        );
      }
    }
  }

  private stepBicyclePhysics(v: VehicleEntity, fixedDt: number): void {
    const isRiding = v.id === this.activeVehicleId && this.driverIK.isFullySeated();

    const pedalInput = isRiding
      ? (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
        (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 0.5 : 0)
      : 0;

    const steerInput = isRiding
      ? (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0)
      : 0;

    v.steerAngle = THREE.MathUtils.lerp(v.steerAngle, steerInput * 0.58, 10 * fixedDt);

    const pos = v.rigidBody.translation();
    const rot = v.rigidBody.rotation();
    const q = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const euler = new THREE.Euler().setFromQuaternion(q, 'YXZ');

    const forward = new THREE.Vector3(Math.sin(euler.y), 0, Math.cos(euler.y));
    const right = new THREE.Vector3(Math.cos(euler.y), 0, -Math.sin(euler.y));

    const linvel = v.rigidBody.linvel();
    const velVec = new THREE.Vector3(linvel.x, 0, linvel.z);
    const forwardSpeed = velVec.dot(forward);
    const lateralSpeed = velVec.dot(right);

    const topSpeed = (9.5 + (v.upgrades.engineTier - 1) * 2.2) * (v.upgrades.offroadTires ? 1.12 : 1.0);
    const targetSpeed = pedalInput * topSpeed;
    const nextForwardSpeed = THREE.MathUtils.lerp(forwardSpeed, targetSpeed, isRiding ? 3.5 * fixedDt : 5.0 * fixedDt);

    const nextYaw =
      euler.y + (Math.abs(nextForwardSpeed) > 0.25 ? v.steerAngle * 2.3 * Math.sign(nextForwardSpeed) * fixedDt : 0);

    // Bank into turn when riding; lean on kickstand when parked
    const targetRoll = isRiding
      ? -v.steerAngle * Math.min(1, Math.abs(nextForwardSpeed) / 7) * 0.42
      : 0.14;

    const groundY = this.world.sampleTerrainHeight(pos.x, pos.z);
    const aheadY = this.world.sampleTerrainHeight(pos.x + forward.x * 0.8, pos.z + forward.z * 0.8);
    const slopeAngle = Math.atan2(aheadY - groundY, 0.8);

    // Uphill stamina drain when pedaling uphill
    if (isRiding && pedalInput > 0 && slopeAngle > 0.09) {
      this.staminaDrainAccum += fixedDt * (slopeAngle * 14);
      if (this.staminaDrainAccum >= 1) {
        const drain = Math.floor(this.staminaDrainAccum);
        this.staminaDrainAccum -= drain;
        this.events.emit('player:actionPerformed', {
          action: 'Uphill Cycling',
          staminaCost: drain,
        });
      }
    }

    const stabilizedQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-slopeAngle, nextYaw, targetRoll, 'YXZ')
    );

    const newVel = forward
      .clone()
      .multiplyScalar(nextForwardSpeed)
      .addScaledVector(right, lateralSpeed * 0.82);

    v.rigidBody.setLinvel({ x: newVel.x, y: linvel.y, z: newVel.z }, true);
    v.rigidBody.setRotation(
      { x: stabilizedQuat.x, y: stabilizedQuat.y, z: stabilizedQuat.z, w: stabilizedQuat.w },
      true
    );
  }

  private spawnDefaultVehicles(): void {
    this.createBicycle('starter_bicycle', -27.5, 24.5, '#3b82f6');
    this.createPickupTruck('farm_pickup', -23.5, 29.0, '#d9534f');
  }

  private createBicycle(id: string, x: number, z: number, paintHex: string): void {
    const y = this.world.sampleTerrainHeight(x, z) + 0.55;
    const root = new THREE.Group();
    root.position.set(x, y, z);

    const paintMat = new THREE.MeshStandardMaterial({ color: paintHex, metalness: 0.45, roughness: 0.35 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: '#d8dee9', metalness: 0.85, roughness: 0.2 });
    const tireMat = new THREE.MeshStandardMaterial({ color: '#22252a', roughness: 0.85 });

    // Frame diamond
    const frameMesh = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.38, 1.05), paintMat);
    frameMesh.position.set(0, 0.08, 0);
    frameMesh.castShadow = true;
    root.add(frameMesh);

    // Seat
    const seat = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.08, 0.3),
      new THREE.MeshStandardMaterial({ color: '#4a3219', roughness: 0.8 })
    );
    seat.position.set(0, 0.34, -0.22);
    root.add(seat);

    // Steer Pivot + Handlebars
    const steerPivot = new THREE.Group();
    steerPivot.position.set(0, 0.26, 0.48);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.45, 8), chromeMat);
    stem.position.y = 0.16;
    const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.62, 8), chromeMat);
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.y = 0.38;
    steerPivot.add(stem, handlebar);
    root.add(steerPivot);

    // Front & Rear Wheels
    const wheelGeo = new THREE.TorusGeometry(0.34, 0.045, 10, 24);
    wheelGeo.rotateY(Math.PI / 2);
    const frontWheel = new THREE.Mesh(wheelGeo, tireMat);
    frontWheel.position.set(0, -0.34, 0.08);
    steerPivot.add(frontWheel);

    const rearWheel = new THREE.Mesh(wheelGeo, tireMat);
    rearWheel.position.set(0, -0.08, -0.56);
    root.add(rearWheel);

    // Rotating Pedal Crank & Counter-Rotated Pedals
    const pedalCrank = new THREE.Group();
    pedalCrank.position.set(0, -0.08, -0.06);
    const crankArm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.04), chromeMat);
    pedalCrank.add(crankArm);

    const leftPedalHolder = new THREE.Group();
    leftPedalHolder.position.set(-0.16, 0.12, 0);
    const leftPedal = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.03, 0.09), tireMat);
    leftPedalHolder.add(leftPedal);

    const rightPedalHolder = new THREE.Group();
    rightPedalHolder.position.set(0.16, -0.12, 0);
    const rightPedal = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.03, 0.09), tireMat);
    rightPedalHolder.add(rightPedal);

    pedalCrank.add(leftPedalHolder, rightPedalHolder);
    root.add(pedalCrank);

    // Kickstand
    const kickstand = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.42, 6), chromeMat);
    kickstand.position.set(-0.1, -0.22, -0.18);
    root.add(kickstand);

    // IK Anchors
    const seatAnchor = new THREE.Object3D();
    seatAnchor.position.set(0, 0.36, -0.22);
    const leftGripAnchor = new THREE.Object3D();
    leftGripAnchor.position.set(-0.26, 0.38, 0);
    const rightGripAnchor = new THREE.Object3D();
    rightGripAnchor.position.set(0.26, 0.38, 0);
    steerPivot.add(leftGripAnchor, rightGripAnchor);

    const leftFootAnchor = new THREE.Object3D();
    leftFootAnchor.position.set(0, 0.03, 0);
    leftPedalHolder.add(leftFootAnchor);

    const rightFootAnchor = new THREE.Object3D();
    rightFootAnchor.position.set(0, 0.03, 0);
    rightPedalHolder.add(rightFootAnchor);

    const dismountAnchor = new THREE.Object3D();
    dismountAnchor.position.set(-1.15, 0, 0);
    root.add(seatAnchor, dismountAnchor);

    this.scene.add(root);

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setLinearDamping(0.8)
      .setAngularDamping(4.0);
    const rigidBody = this.world.physics.createRigidBody(bodyDesc);
    const collider = this.world.physics.createCollider(
      RAPIER.ColliderDesc.cuboid(0.28, 0.42, 0.78).setMass(22),
      rigidBody
    );

    this.vehicles.set(id, {
      id,
      kind: 'bicycle',
      root,
      bodyMesh: frameMesh,
      rigidBody,
      colliderHandle: collider.handle,
      anchors: {
        kind: 'bicycle',
        seatAnchor,
        leftGripAnchor,
        rightGripAnchor,
        leftFootAnchor,
        rightFootAnchor,
        dismountAnchor,
      },
      steerPivot,
      wheels: [frontWheel, rearWheel],
      wheelHubs: [],
      pedalCrank,
      leftPedalHolder,
      rightPedalHolder,
      kickstand,
      headlights: [],
      steerAngle: 0,
      wheelSpinAngle: 0,
      fuel: 100,
      headlightsOn: false,
      upgrades: { engineTier: 1, offroadTires: false, paintHex },
      trunkSlots: new Array<InventorySlotData | null>(6).fill(null),
    });
  }

  private createPickupTruck(id: string, x: number, z: number, paintHex: string): void {
    const y = this.world.sampleTerrainHeight(x, z) + 0.95;
    const root = new THREE.Group();
    root.position.set(x, y, z);

    const paintMat = new THREE.MeshStandardMaterial({ color: paintHex, metalness: 0.35, roughness: 0.42 });
    const bedMat = new THREE.MeshStandardMaterial({ color: '#3b3e42', roughness: 0.85 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#a8dadc',
      transparent: true,
      opacity: 0.48,
      roughness: 0.1,
    });

    // Main Chassis & Cab
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.68, 4.15), paintMat);
    chassis.position.set(0, 0.22, 0);
    chassis.castShadow = true;
    chassis.receiveShadow = true;

    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.78, 1.45), paintMat);
    cab.position.set(0, 0.92, 0.35);
    cab.castShadow = true;

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.56, 0.08), glassMat);
    windshield.position.set(0, 0.95, 1.08);
    windshield.rotation.x = -0.22;

    const cargoBed = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.38, 1.75), bedMat);
    cargoBed.position.set(0, 0.48, -1.15);

    root.add(chassis, cab, windshield, cargoBed);

    // Steering Wheel
    const steeringWheel = new THREE.Group();
    steeringWheel.position.set(-0.46, 0.72, 0.82);
    steeringWheel.rotation.x = -0.48;
    const wheelRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.025, 8, 18),
      new THREE.MeshStandardMaterial({ color: '#1f2328' })
    );
    steeringWheel.add(wheelRim);
    root.add(steeringWheel);

    // 4 Suspension Wheel Hubs
    const wheelCoords: [number, number, number][] = [
      [-0.92, -0.35, 1.35],
      [0.92, -0.35, 1.35],
      [-0.92, -0.35, -1.35],
      [0.92, -0.35, -1.35],
    ];
    const tireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.28, 18);
    tireGeo.rotateZ(Math.PI / 2);
    const tireMat = new THREE.MeshStandardMaterial({ color: '#1e2124', roughness: 0.88 });

    const wheels: THREE.Object3D[] = [];
    const wheelHubs: THREE.Object3D[] = [];
    for (const [wx, wy, wz] of wheelCoords) {
      const hub = new THREE.Group();
      hub.position.set(wx, wy, wz);
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      hub.add(tire);
      root.add(hub);
      wheelHubs.push(hub);
      wheels.push(tire);
    }

    // Dual SpotLight Headlights
    const headlights: THREE.SpotLight[] = [];
    for (const hx of [-0.68, 0.68]) {
      const spot = new THREE.SpotLight('#fff3cc', 0, 28, Math.PI / 5, 0.45, 1.4);
      spot.position.set(hx, 0.35, 2.08);
      spot.target.position.set(hx, -0.4, 12);
      root.add(spot, spot.target);
      headlights.push(spot);
    }

    // IK Anchors
    const seatAnchor = new THREE.Object3D();
    seatAnchor.position.set(-0.46, 0.22, 0.25);

    const leftGripAnchor = new THREE.Object3D();
    leftGripAnchor.position.set(-0.18, 0.04, 0);
    const rightGripAnchor = new THREE.Object3D();
    rightGripAnchor.position.set(0.18, 0.04, 0);
    steeringWheel.add(leftGripAnchor, rightGripAnchor);

    const leftFootAnchor = new THREE.Object3D();
    leftFootAnchor.position.set(-0.56, 0.08, 0.92);
    const rightFootAnchor = new THREE.Object3D();
    rightFootAnchor.position.set(-0.34, 0.08, 0.92);

    const dismountAnchor = new THREE.Object3D();
    dismountAnchor.position.set(-1.75, 0, 0.25);

    root.add(seatAnchor, leftFootAnchor, rightFootAnchor, dismountAnchor);
    this.scene.add(root);

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setLinearDamping(0.35)
      .setAngularDamping(2.2);
    const rigidBody = this.world.physics.createRigidBody(bodyDesc);
    const collider = this.world.physics.createCollider(
      RAPIER.ColliderDesc.cuboid(0.98, 0.48, 2.02).setMass(420).setFriction(0.2),
      rigidBody
    );

    this.vehicles.set(id, {
      id,
      kind: 'pickup_truck',
      root,
      bodyMesh: chassis,
      rigidBody,
      colliderHandle: collider.handle,
      anchors: {
        kind: 'pickup_truck',
        seatAnchor,
        leftGripAnchor,
        rightGripAnchor,
        leftFootAnchor,
        rightFootAnchor,
        dismountAnchor,
      },
      steerPivot: steeringWheel,
      steeringWheel,
      wheels,
      wheelHubs,
      headlights,
      steerAngle: 0,
      wheelSpinAngle: 0,
      fuel: 100,
      headlightsOn: false,
      upgrades: { engineTier: 1, offroadTires: false, paintHex },
      trunkSlots: new Array<InventorySlotData | null>(16).fill(null),
    });
  }

  private toggleHeadlights(v: VehicleEntity): void {
    v.headlightsOn = !v.headlightsOn;
    for (const light of v.headlights) {
      light.intensity = v.headlightsOn ? 5.5 : 0;
    }
  }

  public openTrunkAndUpgradeModal(vehicleId: string): void {
    const v = this.vehicles.get(vehicleId);
    if (!v) return;

    this.closeModal();
    this.player.setInputEnabled(false);
    this.events.emit('vehicle:trunkOpened', { vehicleId });

    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;background:rgba(12,18,28,0.72);display:flex;align-items:center;justify-content:center;z-index:1200;font-family:system-ui,sans-serif;color:#f8fafc;';

    const renderContents = (): void => {
      const slotButtons = v.trunkSlots
        .map((slot, idx) => {
          const label = slot ? `${getItemDef(slot.itemId).name} ×${slot.count}` : 'Empty';
          return `<button data-slot="${idx}" style="padding:10px;border-radius:8px;border:1px solid #475569;background:${
            slot ? '#1e293b' : '#0f172a'
          };color:#f8fafc;cursor:pointer;font-size:12px;">${label}</button>`;
        })
        .join('');

      overlay.innerHTML = `
        <div style="background:#1e293b;border:1px solid #38bdf8;border-radius:14px;padding:22px;width:540px;max-width:92vw;box-shadow:0 20px 45px rgba(0,0,0,0.5);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <h2 style="margin:0;font-size:18px;color:#7dd3fc;">
              ${v.kind === 'pickup_truck' ? 'Farm Pickup Cargo Bed & Garage' : 'Bicycle Saddlebag & Tune-Up'}
            </h2>
            <button id="veh-close" style="background:#ef4444;border:none;color:white;border-radius:6px;padding:6px 12px;cursor:pointer;">Close [ESC]</button>
          </div>

          <div style="margin-bottom:14px;">
            <div style="font-size:13px;color:#94a3b8;margin-bottom:8px;">
              Cargo Storage (${v.trunkSlots.length} slots) — Click any slot to stash/retrieve crops & ore:
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;">
              ${slotButtons}
            </div>
          </div>

          <div style="border-top:1px solid #334155;padding-top:14px;display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            ${
              v.kind === 'pickup_truck'
                ? `<button id="veh-refuel" style="padding:9px;border-radius:8px;border:none;background:#0ea5e9;color:white;cursor:pointer;">
                     Refuel Tank (${Math.round(v.fuel)}%) — 25G
                   </button>`
                : `<div style="padding:9px;border-radius:8px;background:#0f172a;font-size:12px;color:#94a3b8;">Pedal-Powered (Zero Fuel)</div>`
            }
            <button id="veh-speed" style="padding:9px;border-radius:8px;border:none;background:#10b981;color:white;cursor:pointer;">
              Upgrade Speed/Drivetrain (Tier ${v.upgrades.engineTier}/3)
            </button>
            <button id="veh-tires" style="padding:9px;border-radius:8px;border:none;background:#f59e0b;color:#0f172a;font-weight:600;cursor:pointer;">
              ${v.upgrades.offroadTires ? 'Off-Road Tires Equipped ✓' : 'Equip Off-Road Tires'}
            </button>
            <label style="display:flex;align-items:center;justify-content:space-between;background:#0f172a;padding:6px 10px;border-radius:8px;font-size:13px;">
              <span>Paint Color</span>
              <input id="veh-paint" type="color" value="${v.upgrades.paintHex}" style="border:none;background:none;cursor:pointer;" />
            </label>
          </div>
        </div>
      `;

      overlay.querySelector('#veh-close')?.addEventListener('click', () => this.closeModal());
      overlay.querySelector('#veh-refuel')?.addEventListener('click', () => {
        v.fuel = 100;
        renderContents();
      });
      overlay.querySelector('#veh-speed')?.addEventListener('click', () => {
        v.upgrades.engineTier = Math.min(3, v.upgrades.engineTier + 1);
        this.events.emit('vehicle:upgraded', { vehicleId: v.id, upgrades: { ...v.upgrades } });
        renderContents();
      });
      overlay.querySelector('#veh-tires')?.addEventListener('click', () => {
        v.upgrades.offroadTires = true;
        this.events.emit('vehicle:upgraded', { vehicleId: v.id, upgrades: { ...v.upgrades } });
        renderContents();
      });
      overlay.querySelector('#veh-paint')?.addEventListener('input', (ev) => {
        const hex = (ev.target as HTMLInputElement).value;
        v.upgrades.paintHex = hex;
        (v.bodyMesh.material as THREE.MeshStandardMaterial).color.set(hex);
        this.events.emit('vehicle:upgraded', { vehicleId: v.id, upgrades: { ...v.upgrades } });
      });

      overlay.querySelectorAll<HTMLButtonElement>('button[data-slot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.slot);
          // Toggle demo crop crate deposit/withdraw when clicked
          if (v.trunkSlots[idx]) {
            v.trunkSlots[idx] = null;
          } else {
            v.trunkSlots[idx] = { itemId: 'turnip' as never, count: 12 };
          }
          renderContents();
        });
      });
    };

    renderContents();
    document.body.appendChild(overlay);
    this.modalEl = overlay;
  }

  private closeModal(): void {
    if (this.modalEl) {
      this.modalEl.remove();
      this.modalEl = null;
      if (!this.driverIK.isMountedOrTransitioning()) {
        this.player.setInputEnabled(true);
      }
    }
  }

  public serializeVehicles(): VehicleSaveSnapshot[] {
    return Array.from(this.vehicles.values()).map((v) => {
      const t = v.rigidBody.translation();
      const r = v.rigidBody.rotation();
      const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w), 'YXZ');
      return {
        id: v.id,
        kind: v.kind,
        position: [t.x, t.y, t.z],
        yaw: euler.y,
        fuel: v.fuel,
        upgrades: { ...v.upgrades },
        trunkSlots: v.trunkSlots.map((s) => (s ? { ...s } : null)),
      };
    });
  }

  public restoreVehicles(snapshots: VehicleSaveSnapshot[]): void {
    for (const snap of snapshots) {
      const v = this.vehicles.get(snap.id);
      if (!v) continue;
      v.rigidBody.setTranslation({ x: snap.position[0], y: snap.position[1], z: snap.position[2] }, true);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), snap.yaw);
      v.rigidBody.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
      v.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      v.fuel = snap.fuel;
      v.upgrades = { ...snap.upgrades };
      (v.bodyMesh.material as THREE.MeshStandardMaterial).color.set(snap.upgrades.paintHex);
      v.trunkSlots = snap.trunkSlots.map((s) => (s ? { ...s } : null));
    }
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);

      if (e.code === 'Escape' && this.modalEl) {
        this.closeModal();
        return;
      }

      const active = this.getActiveVehicle();
      if (!active || !this.driverIK.isFullySeated()) return;

      if (e.code === 'KeyE') {
        this.dismountActiveVehicle();
      } else if (e.code === 'KeyH' && active.kind === 'pickup_truck') {
        this.audio.playTruckHorn();
      } else if (e.code === 'KeyB' && active.kind === 'bicycle') {
        this.audio.playBicycleBell();
      } else if (e.code === 'KeyL' && active.kind === 'pickup_truck') {
        this.toggleHeadlights(active);
      } else if (e.code === 'KeyT') {
        this.openTrunkAndUpgradeModal(active.id);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }
}