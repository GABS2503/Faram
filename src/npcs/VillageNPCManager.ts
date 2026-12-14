import * as THREE from 'three';
import type { EventBus, GameEvents } from '../core/EventBus';
import type {
  GiftReaction,
  Milestone56Events,
  NPCSaveSnapshot,
} from '../core/Milestone56Events';
import type { FarmWorld } from '../world/FarmWorld';

type CombinedEvents = GameEvents & Milestone56Events;

export type NPCActivity = 'Walk' | 'Idle' | 'Sit' | 'Work';

export interface ScheduleSlot {
  startHour: number;
  target: [number, number];
  activity: NPCActivity;
  facingYaw?: number;
}

export interface VillagerProfile {
  id: string;
  name: string;
  role: string;
  romanceable: boolean;
  hairHex: string;
  outfitHex: string;
  accentHex: string;
  lovedItems: string[];
  likedItems: string[];
  dislikedItems: string[];
  indoorShelter: [number, number];
  weekdaySchedule: ScheduleSlot[];
  weekendSchedule: ScheduleSlot[];
}

interface NavNode {
  id: string;
  pos: THREE.Vector2;
  neighbors: string[];
}

/** Lightweight NavMesh-style spatial waypoint graph with A* pathfinding */
class VillageNavMeshRouter {
  private readonly nodes = new Map<string, NavNode>();

  constructor() {
    const pts: [string, number, number, string[]][] = [
      ['plaza_center', 0, 0, ['plaza_n', 'plaza_s', 'plaza_w', 'plaza_e', 'home_road_mid']],
      ['plaza_n', 0, -10, ['plaza_center', 'shop_general', 'shop_cafe', 'beach_road']],
      ['plaza_s', 0, 11, ['plaza_center', 'shop_carpenter', 'shop_clinic', 'shop_smith']],
      ['plaza_w', -10, 0, ['plaza_center', 'shop_clinic', 'shop_general', 'home_road_mid']],
      ['plaza_e', 10, 0, ['plaza_center', 'shop_smith', 'shop_cafe']],
      ['shop_general', -11, -8, ['plaza_n', 'plaza_w', 'forest_road']],
      ['shop_cafe', 11, -8, ['plaza_n', 'plaza_e', 'cave_road']],
      ['shop_clinic', -12, 6, ['plaza_w', 'plaza_s']],
      ['shop_smith', 12, 5, ['plaza_e', 'plaza_s']],
      ['shop_carpenter', 0, 13, ['plaza_s']],
      ['home_road_mid', -18, 12, ['plaza_center', 'plaza_w', 'homestead_yard']],
      ['homestead_yard', -34, 24, ['home_road_mid', 'homestead_porch']],
      ['homestead_porch', -39, 28, ['homestead_yard']],
      ['beach_road', 0, -28, ['plaza_n', 'pier_entrance']],
      ['pier_entrance', 0, -45, ['beach_road']],
      ['forest_road', -32, -22, ['shop_general', 'forest_glade']],
      ['forest_glade', -48, -32, ['forest_road']],
      ['cave_road', 32, -22, ['shop_cafe', 'cave_camp']],
      ['cave_camp', 49, -35, ['cave_road']],
    ];

    for (const [id, x, z, neighbors] of pts) {
      this.nodes.set(id, { id, pos: new THREE.Vector2(x, z), neighbors });
    }
  }

  public findPath(start: THREE.Vector2, goal: THREE.Vector2): THREE.Vector2[] {
    const startNode = this.nearestNode(start);
    const goalNode = this.nearestNode(goal);
    if (!startNode || !goalNode || startNode.id === goalNode.id) {
      return [goal.clone()];
    }

    const open = new Set<string>([startNode.id]);
    const cameFrom = new Map<string, string>();
    const gScore = new Map<string, number>([[startNode.id, 0]]);
    const fScore = new Map<string, number>([[startNode.id, startNode.pos.distanceTo(goalNode.pos)]]);

    while (open.size > 0) {
      let currentId = '';
      let bestF = Infinity;
      for (const id of open) {
        const f = fScore.get(id) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          currentId = id;
        }
      }

      if (currentId === goalNode.id) {
        const path: THREE.Vector2[] = [goal.clone()];
        let curr: string | undefined = currentId;
        while (curr) {
          const n = this.nodes.get(curr);
          if (n) path.unshift(n.pos.clone());
          curr = cameFrom.get(curr);
        }
        return path;
      }

      open.delete(currentId);
      const current = this.nodes.get(currentId);
      if (!current) continue;

      for (const nextId of current.neighbors) {
        const neighbor = this.nodes.get(nextId);
        if (!neighbor) continue;

        const tentativeG = (gScore.get(currentId) ?? Infinity) + current.pos.distanceTo(neighbor.pos);
        if (tentativeG < (gScore.get(nextId) ?? Infinity)) {
          cameFrom.set(nextId, currentId);
          gScore.set(nextId, tentativeG);
          fScore.set(nextId, tentativeG + neighbor.pos.distanceTo(goalNode.pos));
          open.add(nextId);
        }
      }
    }

    return [goal.clone()];
  }

  private nearestNode(p: THREE.Vector2): NavNode | undefined {
    let best: NavNode | undefined;
    let bestDist = Infinity;
    for (const node of this.nodes.values()) {
      const d = p.distanceToSquared(node.pos);
      if (d < bestDist) {
        bestDist = d;
        best = node;
      }
    }
    return best;
  }
}

export interface RuntimeNPC {
  profile: VillagerProfile;
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  limbs: {
    armL: THREE.Object3D;
    armR: THREE.Object3D;
    legL: THREE.Object3D;
    legR: THREE.Object3D;
    hips: THREE.Object3D;
  };
  position: THREE.Vector3;
  yaw: number;
  activity: NPCActivity;
  path: THREE.Vector2[];
  lastGoalKey: string;
  animTime: number;

  // Social & Romance State
  affinity: number;        // 0..1000 (100 = 1 heart)
  isDating: boolean;
  isMarried: boolean;
  giftedToday: boolean;
  seenHeartEvents: Set<number>;
}

const VILLAGER_ROSTER: VillagerProfile[] = [
  {
    id: 'clara',
    name: 'Clara',
    role: 'Café Barista',
    romanceable: true,
    hairHex: '#a8432e',
    outfitHex: '#f4a261',
    accentHex: '#fff3e0',
    lovedItems: ['apple', 'strawberry', 'coffee'],
    likedItems: ['turnip', 'milk', 'honey'],
    dislikedItems: ['stone', 'weed'],
    indoorShelter: [12, -8],
    weekdaySchedule: [
      { startHour: 6, target: [11.5, -7.5], activity: 'Work', facingYaw: -0.4 },
      { startHour: 13, target: [2.8, -2.5], activity: 'Sit', facingYaw: 0.4 },
      { startHour: 17, target: [11.5, -7.5], activity: 'Idle', facingYaw: -0.4 },
    ],
    weekendSchedule: [
      { startHour: 7, target: [0.8, -46], activity: 'Idle', facingYaw: Math.PI },
      { startHour: 14, target: [3.2, 2.2], activity: 'Sit', facingYaw: -0.8 },
    ],
  },
  {
    id: 'rowan',
    name: 'Rowan',
    role: 'Master Carpenter',
    romanceable: true,
    hairHex: '#4a3219',
    outfitHex: '#8d5b4c',
    accentHex: '#e9c46a',
    lovedItems: ['hardwood', 'apple', 'pumpkin'],
    likedItems: ['wood', 'stone', 'potato'],
    dislikedItems: ['seaweed'],
    indoorShelter: [0, 13],
    weekdaySchedule: [
      { startHour: 6, target: [0, 13], activity: 'Work', facingYaw: Math.PI },
      { startHour: 15, target: [-45, -30], activity: 'Work', facingYaw: 0.7 },
      { startHour: 19, target: [9, -6], activity: 'Sit', facingYaw: 1.2 },
    ],
    weekendSchedule: [
      { startHour: 8, target: [-3.5, 3.0], activity: 'Idle', facingYaw: 0.2 },
      { startHour: 15, target: [0, 13], activity: 'Idle', facingYaw: Math.PI },
    ],
  },
  {
    id: 'elena',
    name: 'Dr. Elena',
    role: 'Village Physician',
    romanceable: true,
    hairHex: '#264653',
    outfitHex: '#e9f5f2',
    accentHex: '#2a9d8f',
    lovedItems: ['honey', 'herbs', 'apple'],
    likedItems: ['tomato', 'corn', 'tea'],
    dislikedItems: ['ore_copper'],
    indoorShelter: [-12, 6],
    weekdaySchedule: [
      { startHour: 6, target: [-12, 6], activity: 'Work', facingYaw: 1.3 },
      { startHour: 14, target: [-3.5, -3.5], activity: 'Idle', facingYaw: 0.5 },
      { startHour: 18, target: [-12, 6], activity: 'Sit', facingYaw: 1.3 },
    ],
    weekendSchedule: [
      { startHour: 8, target: [-46, -32], activity: 'Idle', facingYaw: -0.5 },
      { startHour: 15, target: [-2.5, 2.5], activity: 'Sit', facingYaw: 0.1 },
    ],
  },
  {
    id: 'garrick',
    name: 'Garrick',
    role: 'Blacksmith',
    romanceable: true,
    hairHex: '#1f2421',
    outfitHex: '#495057',
    accentHex: '#e76f51',
    lovedItems: ['gold_bar', 'ruby', 'amethyst'],
    likedItems: ['iron_ore', 'copper_ore', 'apple'],
    dislikedItems: ['weed'],
    indoorShelter: [12, 5],
    weekdaySchedule: [
      { startHour: 6, target: [12, 5], activity: 'Work', facingYaw: -1.3 },
      { startHour: 16, target: [49, -35], activity: 'Work', facingYaw: -0.6 },
      { startHour: 20, target: [10, -6], activity: 'Sit', facingYaw: 0.8 },
    ],
    weekendSchedule: [
      { startHour: 9, target: [12, 5], activity: 'Idle', facingYaw: -1.3 },
      { startHour: 15, target: [48, -34], activity: 'Idle', facingYaw: -0.6 },
    ],
  },
];

// Generate remaining 18 distinct villagers to reach 22 active villagers
const EXTRA_VILLAGER_SPECS: [string, string, string, boolean, string, string, [number, number]][] = [
  ['martha', 'Martha', 'General Storekeeper', false, '#8d99ae', '#3f729b', [-11, -8]],
  ['tobias', 'Mayor Tobias', 'Town Mayor', false, '#d8e2dc', '#5e548e', [2.2, 2.2]],
  ['finn', 'Finn', 'Harbor Fisherman', true, '#d4a373', '#2b9348', [0, -54]],
  ['iris', 'Iris', 'Forest Botanist', true, '#6a994e', '#a7c957', [-49, -33]],
  ['julian', 'Julian', 'Traveling Bard', true, '#bc6c25', '#dda15e', [-2.8, -1.8]],
  ['nadia', 'Nadia', 'Pastry Baker', true, '#ffb4a2', '#e5989b', [9.5, -8.5]],
  ['owen', 'Owen', 'Dairy Rancher', true, '#7f4f24', '#588157', [-24, 16]],
  ['celeste', 'Celeste', 'Astronomer', true, '#3a0ca3', '#4361ee', [45, -30]],
  ['barnaby', 'Barnaby', 'Retired Mariner', false, '#ced4da', '#457b9d', [-1.2, -50]],
  ['hazel', 'Hazel', 'Weaver & Tailor', true, '#9b2226', '#ca6702', [-8, -5]],
  ['leo', 'Leo', 'Junior Scout', false, '#e07a5f', '#3d405b', [-18, 12]],
  ['mina', 'Mina', 'Potter & Sculptor', true, '#6d597a', '#b56576', [6, 8]],
  ['victor', 'Victor', 'Beekeeper', false, '#b08968', '#e6ccb2', [-30, -18]],
  ['sora', 'Sora', 'Tea Merchant', true, '#283618', '#606c38', [8, -10]],
  ['arthur', 'Arthur', 'Archivist', false, '#6c757d', '#343a40', [-6, 8]],
  ['daisy', 'Daisy', 'Florist', true, '#ff758f', '#ffccd5', [-4, -6]],
  ['kael', 'Kael', 'Quarry Miner', true, '#4a4e69', '#9a8c98', [51, -37]],
  ['pippa', 'Pippa', 'Courier', false, '#f77f00', '#fcbf49', [4, -4]],
];

for (const [id, name, role, romanceable, hairHex, outfitHex, homeSpot] of EXTRA_VILLAGER_SPECS) {
  VILLAGER_ROSTER.push({
    id,
    name,
    role,
    romanceable,
    hairHex,
    outfitHex,
    accentHex: '#f8f9fa',
    lovedItems: ['apple', 'honey', 'ruby'],
    likedItems: ['turnip', 'potato', 'tomato'],
    dislikedItems: ['weed', 'stone'],
    indoorShelter: homeSpot,
    weekdaySchedule: [
      { startHour: 6, target: homeSpot, activity: 'Work', facingYaw: 0 },
      { startHour: 13, target: [homeSpot[0] * 0.35, homeSpot[1] * 0.35], activity: 'Idle', facingYaw: 0.4 },
      { startHour: 18, target: homeSpot, activity: 'Sit', facingYaw: 0 },
    ],
    weekendSchedule: [
      { startHour: 8, target: [homeSpot[0] * 0.3, homeSpot[1] * 0.3], activity: 'Idle', facingYaw: -0.3 },
      { startHour: 15, target: homeSpot, activity: 'Sit', facingYaw: 0 },
    ],
  });
}

export class VillageNPCManager {
  private readonly npcs = new Map<string, RuntimeNPC>();
  private readonly navMesh = new VillageNavMeshRouter();

  private currentHour = 8;
  private currentDay = 1;
  private currentSeason: 'Spring' | 'Summer' | 'Autumn' | 'Winter' = 'Spring';
  private isBadWeather = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: FarmWorld,
    private readonly events: EventBus<CombinedEvents>
  ) {
    this.spawnAllVillagers();
    this.bindEvents();
  }

  public getAllNPCs(): RuntimeNPC[] {
    return Array.from(this.npcs.values());
  }

  public getNPC(id: string): RuntimeNPC | undefined {
    return this.npcs.get(id);
  }

  public getSpouse(): RuntimeNPC | undefined {
    return Array.from(this.npcs.values()).find((n) => n.isMarried);
  }

  public getNearestInteractableNPC(playerPos: THREE.Vector3): RuntimeNPC | null {
    let best: RuntimeNPC | null = null;
    let bestDist = 2.8;
    for (const npc of this.npcs.values()) {
      const d = playerPos.distanceTo(npc.position);
      if (d < bestDist) {
        bestDist = d;
        best = npc;
      }
    }
    return best;
  }

  public evaluateGift(npc: RuntimeNPC, itemId: string): GiftReaction {
    if (npc.profile.lovedItems.includes(itemId)) return 'Loved';
    if (npc.profile.likedItems.includes(itemId)) return 'Liked';
    if (npc.profile.dislikedItems.includes(itemId)) return 'Disliked';
    return 'Neutral';
  }

  public applyGift(npcId: string, itemId: string): GiftReaction | null {
    const npc = this.npcs.get(npcId);
    if (!npc || npc.giftedToday) return null;

    const reaction = this.evaluateGift(npc, itemId);
    const deltaMap: Record<GiftReaction, number> = {
      Loved: 85,
      Liked: 45,
      Neutral: 20,
      Disliked: -30,
    };

    npc.giftedToday = true;
    npc.affinity = THREE.MathUtils.clamp(npc.affinity + deltaMap[reaction], 0, 1000);

    this.events.emit('npc:affinityChanged', {
      npcId: npc.profile.id,
      hearts: Math.floor(npc.affinity / 100),
      reaction,
    });
    return reaction;
  }

  public startDating(npcId: string): boolean {
    const npc = this.npcs.get(npcId);
    if (!npc || !npc.profile.romanceable || npc.affinity < 600) return false;
    npc.isDating = true;
    return true;
  }

  public marryVillager(npcId: string): boolean {
    const npc = this.npcs.get(npcId);
    if (!npc || !npc.profile.romanceable || !npc.isDating || npc.affinity < 900) return false;
    if (this.getSpouse()) return false;

    npc.isMarried = true;
    npc.affinity = 1000;
    this.events.emit('npc:married', { npcId: npc.profile.id, npcName: npc.profile.name });
    return true;
  }

  public update(frameDt: number): void {
    const isWeekend = this.currentDay % 7 === 6 || this.currentDay % 7 === 0;

    for (const npc of this.npcs.values()) {
      const goal = this.resolveScheduleGoal(npc, isWeekend);
      const goalKey = `${goal.target[0].toFixed(1)},${goal.target[1].toFixed(1)},${goal.activity}`;

      if (goalKey !== npc.lastGoalKey) {
        npc.lastGoalKey = goalKey;
        npc.path = this.navMesh.findPath(
          new THREE.Vector2(npc.position.x, npc.position.z),
          new THREE.Vector2(goal.target[0], goal.target[1])
        );
      }

      // Advance along NavMesh path waypoints
      if (npc.path.length > 0) {
        const nextWp = npc.path[0];
        const dx = nextWp.x - npc.position.x;
        const dz = nextWp.y - npc.position.z;
        const dist = Math.hypot(dx, dz);

        if (dist < 0.35) {
          npc.path.shift();
        } else {
          const speed = 2.45;
          const vx = (dx / dist) * speed;
          const vz = (dz / dist) * speed;
          npc.position.x += vx * frameDt;
          npc.position.z += vz * frameDt;
          npc.yaw = Math.atan2(vx, vz);
          npc.activity = 'Walk';
        }
      } else {
        npc.activity = goal.activity;
        if (goal.facingYaw !== undefined) {
          npc.yaw = goal.facingYaw;
        }
      }

      npc.position.y = this.world.sampleTerrainHeight(npc.position.x, npc.position.z);
      npc.root.position.copy(npc.position);

      const targetQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), npc.yaw);
      npc.root.quaternion.slerp(targetQuat, 1 - Math.exp(-8 * frameDt));

      npc.mixer.update(frameDt);
      this.applyProceduralActivityBlend(npc, frameDt);
    }
  }

  private resolveScheduleGoal(npc: RuntimeNPC, isWeekend: boolean): ScheduleSlot {
    // 1. Spouse Cohabitation at Player Homestead (-39, 28) morning & evening
    if (npc.isMarried && (this.currentHour < 9 || this.currentHour >= 19)) {
      return {
        startHour: 6,
        target: [-38.2, 27.5],
        activity: this.currentHour >= 21 ? 'Sit' : 'Idle',
        facingYaw: 0.4,
      };
    }

    // 2. Weather-reactive shelter during Rain / Storm / Blizzard
    if (this.isBadWeather) {
      return {
        startHour: 6,
        target: npc.profile.indoorShelter,
        activity: 'Sit',
        facingYaw: 0,
      };
    }

    // 3. Seasonal Festival override (Day 14 & Day 28 at Village Square)
    if (this.currentDay === 14 || this.currentDay === 28) {
      const angle = (VILLAGER_ROSTER.indexOf(npc.profile) / VILLAGER_ROSTER.length) * Math.PI * 2;
      return {
        startHour: 6,
        target: [Math.cos(angle) * 5.2, Math.sin(angle) * 5.2],
        activity: 'Idle',
        facingYaw: angle + Math.PI,
      };
    }

    // 4. Daily / Weekend schedule lookup
    const slots = isWeekend ? npc.profile.weekendSchedule : npc.profile.weekdaySchedule;
    let activeSlot = slots[0];
    for (const s of slots) {
      if (this.currentHour >= s.startHour) {
        activeSlot = s;
      }
    }

    // Winter outdoor shift slightly closer to plaza warm lamps
    if (this.currentSeason === 'Winter' && activeSlot.target[1] < -40) {
      return { ...activeSlot, target: [0, -12] };
    }

    return activeSlot;
  }

  private applyProceduralActivityBlend(npc: RuntimeNPC, frameDt: number): void {
    npc.animTime += frameDt;
    const t = npc.animTime;
    const { armL, armR, legL, legR, hips } = npc.limbs;

    if (npc.activity === 'Walk') {
      const swing = Math.sin(t * 7.5) * 0.52;
      armL.rotation.x = THREE.MathUtils.lerp(armL.rotation.x, -swing, 10 * frameDt);
      armR.rotation.x = THREE.MathUtils.lerp(armR.rotation.x, swing, 10 * frameDt);
      legL.rotation.x = THREE.MathUtils.lerp(legL.rotation.x, swing, 10 * frameDt);
      legR.rotation.x = THREE.MathUtils.lerp(legR.rotation.x, -swing, 10 * frameDt);
      hips.position.y = THREE.MathUtils.lerp(hips.position.y, 0.88 + Math.abs(Math.cos(t * 7.5)) * 0.04, 10 * frameDt);
    } else if (npc.activity === 'Sit') {
      hips.position.y = THREE.MathUtils.lerp(hips.position.y, 0.56, 8 * frameDt);
      legL.rotation.x = THREE.MathUtils.lerp(legL.rotation.x, -1.35, 8 * frameDt);
      legR.rotation.x = THREE.MathUtils.lerp(legR.rotation.x, -1.35, 8 * frameDt);
      armL.rotation.x = THREE.MathUtils.lerp(armL.rotation.x, -0.35, 8 * frameDt);
      armR.rotation.x = THREE.MathUtils.lerp(armR.rotation.x, -0.35, 8 * frameDt);
    } else if (npc.activity === 'Work') {
      hips.position.y = THREE.MathUtils.lerp(hips.position.y, 0.86, 8 * frameDt);
      legL.rotation.x = THREE.MathUtils.lerp(legL.rotation.x, 0, 8 * frameDt);
      legR.rotation.x = THREE.MathUtils.lerp(legR.rotation.x, 0, 8 * frameDt);
      armR.rotation.x = THREE.MathUtils.lerp(armR.rotation.x, -0.9 + Math.sin(t * 5.0) * 0.45, 10 * frameDt);
      armL.rotation.x = THREE.MathUtils.lerp(armL.rotation.x, -0.45, 8 * frameDt);
    } else {
      // Idle gentle breathing
      hips.position.y = THREE.MathUtils.lerp(hips.position.y, 0.88 + Math.sin(t * 2.2) * 0.015, 8 * frameDt);
      armL.rotation.x = THREE.MathUtils.lerp(armL.rotation.x, Math.sin(t * 2.2) * 0.05, 8 * frameDt);
      armR.rotation.x = THREE.MathUtils.lerp(armR.rotation.x, -Math.sin(t * 2.2) * 0.05, 8 * frameDt);
      legL.rotation.x = THREE.MathUtils.lerp(legL.rotation.x, 0, 8 * frameDt);
      legR.rotation.x = THREE.MathUtils.lerp(legR.rotation.x, 0, 8 * frameDt);
    }
  }

  private spawnAllVillagers(): void {
    for (const profile of VILLAGER_ROSTER) {
      const start = profile.weekdaySchedule[0].target;
      const y = this.world.sampleTerrainHeight(start[0], start[1]);

      const root = new THREE.Group();
      root.position.set(start[0], y, start[1]);

      const skinMat = new THREE.MeshStandardMaterial({ color: '#f3c6a5', roughness: 0.7 });
      const outfitMat = new THREE.MeshStandardMaterial({ color: profile.outfitHex, roughness: 0.78 });
      const hairMat = new THREE.MeshStandardMaterial({ color: profile.hairHex, roughness: 0.65 });

      const hips = new THREE.Group();
      hips.position.y = 0.88;

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.24), outfitMat);
      torso.position.y = 0.28;
      torso.castShadow = true;

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), skinMat);
      head.position.y = 0.74;
      head.castShadow = true;

      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.195, 12, 10), hairMat);
      hair.position.set(0, 0.78, -0.02);

      const armGeo = new THREE.BoxGeometry(0.11, 0.48, 0.11);
      armGeo.translate(0, -0.22, 0);
      const armL = new THREE.Mesh(armGeo, outfitMat);
      armL.position.set(-0.28, 0.52, 0);
      const armR = new THREE.Mesh(armGeo, outfitMat);
      armR.position.set(0.28, 0.52, 0);

      const legGeo = new THREE.BoxGeometry(0.14, 0.52, 0.14);
      legGeo.translate(0, -0.25, 0);
      const legL = new THREE.Mesh(legGeo, new THREE.MeshStandardMaterial({ color: '#2b2d42' }));
      legL.position.set(-0.11, 0.0, 0);
      const legR = new THREE.Mesh(legGeo, new THREE.MeshStandardMaterial({ color: '#2b2d42' }));
      legR.position.set(0.11, 0.0, 0);

      hips.add(torso, head, hair, armL, armR, legL, legR);
      root.add(hips);
      this.scene.add(root);

      this.npcs.set(profile.id, {
        profile,
        root,
        mixer: new THREE.AnimationMixer(root),
        limbs: { armL, armR, legL, legR, hips },
        position: new THREE.Vector3(start[0], y, start[1]),
        yaw: 0,
        activity: 'Idle',
        path: [],
        lastGoalKey: '',
        animTime: Math.random() * 10,
        affinity: 150,
        isDating: false,
        isMarried: false,
        giftedToday: false,
        seenHeartEvents: new Set<number>(),
      });
    }
  }

  public serializeNPCs(): NPCSaveSnapshot[] {
    return Array.from(this.npcs.values()).map((n) => ({
      id: n.profile.id,
      hearts: Math.floor(n.affinity / 100),
      isDating: n.isDating,
      isMarried: n.isMarried,
      giftedToday: n.giftedToday,
      seenHeartEvents: Array.from(n.seenHeartEvents),
    }));
  }

  public restoreNPCs(snapshots: NPCSaveSnapshot[]): void {
    for (const snap of snapshots) {
      const npc = this.npcs.get(snap.id);
      if (!npc) continue;
      npc.affinity = snap.hearts * 100;
      npc.isDating = snap.isDating;
      npc.isMarried = snap.isMarried;
      npc.giftedToday = snap.giftedToday;
      npc.seenHeartEvents = new Set(snap.seenHeartEvents);
    }
  }

  private bindEvents(): void {
    this.events.on('time:updated' as never, (payload: { hour?: number; day?: number; season?: 'Spring' | 'Summer' | 'Autumn' | 'Winter' }) => {
      if (typeof payload.hour === 'number') this.currentHour = payload.hour;
      if (typeof payload.day === 'number') this.currentDay = payload.day;
      if (payload.season) this.currentSeason = payload.season;
    });

    this.events.on('time:newDay', () => {
      for (const npc of this.npcs.values()) {
        npc.giftedToday = false;
      }
    });

    this.events.on('weather:changed' as never, (payload: { weather?: string }) => {
      const w = (payload.weather ?? '').toLowerCase();
      this.isBadWeather = w.includes('rain') || w.includes('storm') || w.includes('blizzard');
    });
  }
}