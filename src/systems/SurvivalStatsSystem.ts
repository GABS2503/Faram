import * as THREE from 'three';
import type { EventBus, GameEvents } from '../core/EventBus';
import type { Season } from '../data/CalendarData';
import { GameConfig } from '../data/GameConfig';
import type { MovementTelemetry } from '../player/PlayerController';
import type { TimeSeasonSystem } from './TimeSeasonSystem';

export class SurvivalStatsSystem {
  private stamina: number = GameConfig.survival.maxStamina;
  private hunger: number = GameConfig.survival.maxHunger;
  private currentSeason: Season = 'Spring';
  private currentDay = 1;
  private isFainted = false;

  constructor(
    private readonly events: EventBus<GameEvents>,
    private readonly timeSystem: TimeSeasonSystem
  ) {
    this.events.on('time:tick', ({ season, day }) => {
      this.currentSeason = season;
      this.currentDay = day;
    });

    this.events.on('player:actionPerformed', ({ staminaCost }) => {
      if (this.isFainted) return;
      this.stamina = Math.max(0, this.stamina - staminaCost);
      this.checkFaintState();
    });

    this.events.on('player:ate', ({ staminaRestore, hungerRestore }) => {
      if (this.isFainted) return;
      this.stamina = Math.min(GameConfig.survival.maxStamina, this.stamina + staminaRestore);
      this.hunger = Math.min(GameConfig.survival.maxHunger, this.hunger + hungerRestore);
      this.emitStats();
    });

    this.emitStats();
  }

  public fixedUpdate(dt: number, telemetry: MovementTelemetry): void {
    if (this.isFainted) return;

    const hungerRate =
      GameConfig.survival.hungerDecayPerSec *
      (telemetry.isSprinting ? GameConfig.survival.sprintHungerMultiplier : 1);
    this.hunger = Math.max(0, this.hunger - hungerRate * dt);

    if (telemetry.isSprinting) {
      this.stamina = Math.max(
        0,
        this.stamina - GameConfig.survival.sprintStaminaDrainPerSec * dt
      );
    } else {
      const hungerPenalty =
        this.hunger < GameConfig.survival.lowHungerThreshold ? 0.35 : 1.0;
      const idleBonus = telemetry.isMoving ? 0.65 : 1.15;
      this.stamina = Math.min(
        GameConfig.survival.maxStamina,
        this.stamina + GameConfig.survival.staminaRegenPerSec * hungerPenalty * idleBonus * dt
      );
    }

    this.checkFaintState();
    this.emitStats();
  }

  private checkFaintState(): void {
    if (this.stamina <= 0 && !this.isFainted) {
      this.isFainted = true;
      this.events.emit('player:fainted', {
        day: this.currentDay,
        season: this.currentSeason,
      });

      window.setTimeout(() => {
        this.timeSystem.advanceToNextMorning();
        this.stamina = 75;
        this.hunger = 65;
        this.isFainted = false;
        this.events.emit('player:wokeUp', {
          day: this.timeSystem.getDay(),
          season: this.timeSystem.getSeason(),
        });
        this.emitStats();
      }, GameConfig.survival.faintRecoveryDelayMs);
    }
  }

  private emitStats(): void {
    const threshold = GameConfig.survival.lowStaminaThreshold;
    const fatigueBlend =
      this.stamina < threshold
        ? THREE.MathUtils.clamp(1 - this.stamina / threshold, 0, 1)
        : 0;

    this.events.emit('stats:updated', {
      stamina: this.stamina,
      maxStamina: GameConfig.survival.maxStamina,
      hunger: this.hunger,
      maxHunger: GameConfig.survival.maxHunger,
      fatigueBlend,
      isFatigued: this.stamina < threshold,
    });
  }
}