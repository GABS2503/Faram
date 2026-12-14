import { GameConfig } from '../data/GameConfig';

export interface LoopCallbacks {
  onFixedUpdate: (fixedDt: number) => void;
  onRender: (alpha: number, frameDt: number) => void;
}

export class GameLoop {
  private rafId: number | null = null;
  private lastTimeSec = 0;
  private accumulator = 0;
  private running = false;

  constructor(private readonly callbacks: LoopCallbacks) {}

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimeSec = performance.now() * 0.001;
    this.rafId = requestAnimationFrame(this.tick);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private tick = (nowMs: number): void => {
    if (!this.running) return;

    const nowSec = nowMs * 0.001;
    const rawDelta = Math.max(0, nowSec - this.lastTimeSec);
    this.lastTimeSec = nowSec;

    // Clamp frame delta to avoid spiral of death on tab switches
    const frameDt = Math.min(rawDelta, GameConfig.simulation.maxFrameDelta);
    const fixedDt = GameConfig.simulation.fixedTimestep;

    this.accumulator += frameDt;

    while (this.accumulator >= fixedDt) {
      this.callbacks.onFixedUpdate(fixedDt);
      this.accumulator -= fixedDt;
    }

    const alpha = this.accumulator / fixedDt;
    this.callbacks.onRender(alpha, frameDt);

    this.rafId = requestAnimationFrame(this.tick);
  };
}