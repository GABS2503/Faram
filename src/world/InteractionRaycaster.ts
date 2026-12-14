import * as THREE from 'three';
import type { EventBus, GameEvents } from '../core/EventBus';
import type { FarmWorld, WorldInteractable } from './FarmWorld';

export class InteractionRaycaster {
  private current: WorldInteractable | null = null;

  constructor(
    private readonly world: FarmWorld,
    private readonly events: EventBus<GameEvents>
  ) {}

  public getCurrentInteractable(): WorldInteractable | null {
    return this.current;
  }

  public update(playerPos: THREE.Vector3): void {
    let closest: WorldInteractable | null = null;
    let closestDist = Infinity;

    for (const item of this.world.interactables) {
      const dist = playerPos.distanceTo(item.position);
      if (dist <= item.radius && dist < closestDist) {
        closest = item;
        closestDist = dist;
      }
    }

    if (closest?.id !== this.current?.id) {
      this.current = closest;
      this.events.emit('interaction:prompt', {
        label: closest ? closest.label : null,
      });
    }
  }
}