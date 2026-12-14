import type { EventBus, GameEvents, TimeTickPayload } from '../core/EventBus';
import {
  CALENDAR_EVENTS,
  SEASON_ELIGIBLE_CROPS,
  SEASONS_ORDER,
  type Season,
} from '../data/CalendarData';
import { GameConfig } from '../data/GameConfig';

export class TimeSeasonSystem {
  private seasonIndex = 0; // 0 = Spring
  private day = 1;
  private hour: number = GameConfig.calendar.startHour;
  private minute: number = GameConfig.calendar.startMinute;
  private minuteAccumulator = 0;
  private paused = false;

  /** 10 game minutes per 7 real seconds => 1.42857 game minutes/sec */
  private readonly gameMinutesPerRealSecond =
    10 / GameConfig.calendar.realSecondsPer10GameMinutes;

  constructor(private readonly events: EventBus<GameEvents>) {
    this.events.on('ui:openCreator', () => {
      this.paused = true;
    });

    this.events.on('ui:closeCreator', () => {
      this.paused = false;
    });

    this.emitTick();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public getSeason(): Season {
    return SEASONS_ORDER[this.seasonIndex];
  }

  public getDay(): number {
    return this.day;
  }

  public getStateSnapshot(): TimeTickPayload {
    const season = this.getSeason();
    const totalMinutes = this.hour * 60 + this.minute;
    const dayProgress = totalMinutes / (24 * 60);
    const decimalHour = this.hour + this.minute / 60;
    const isNight =
      decimalHour >= GameConfig.calendar.duskHour ||
      decimalHour < GameConfig.calendar.dawnHour;

    const todayEvents = CALENDAR_EVENTS.filter(
      (ev) => ev.season === season && ev.day === this.day
    );
    const festival = todayEvents.find((ev) => ev.type === 'festival')?.title ?? null;
    const birthday = todayEvents.find((ev) => ev.type === 'birthday')?.title ?? null;

    return {
      season,
      day: this.day,
      hour: this.hour,
      minute: this.minute,
      formattedTime: this.formatTime12h(this.hour, this.minute),
      dayProgress,
      isNight,
      activeFestival: festival,
      todayBirthday: birthday,
      eligibleCrops: SEASON_ELIGIBLE_CROPS[season],
    };
  }

  public fixedUpdate(dt: number): void {
    if (this.paused) return;

    this.minuteAccumulator += dt * this.gameMinutesPerRealSecond;

    if (this.minuteAccumulator >= 1) {
      const wholeMinutes = Math.floor(this.minuteAccumulator);
      this.minuteAccumulator -= wholeMinutes;
      this.advanceMinutes(wholeMinutes);
    }
  }

  /** Called when the player faints or sleeps to start the next morning at 06:30 AM */
  public advanceToNextMorning(): void {
    this.hour = GameConfig.calendar.startHour;
    this.minute = GameConfig.calendar.startMinute;
    this.minuteAccumulator = 0;
    this.incrementDay();
    this.emitTick();
  }

  private advanceMinutes(deltaMinutes: number): void {
    let total = this.hour * 60 + this.minute + deltaMinutes;

    while (total >= 24 * 60) {
      total -= 24 * 60;
      this.incrementDay();
    }

    this.hour = Math.floor(total / 60);
    this.minute = total % 60;
    this.emitTick();
  }

  private incrementDay(): void {
    this.day += 1;
    if (this.day > GameConfig.calendar.daysPerSeason) {
      this.day = 1;
      this.seasonIndex = (this.seasonIndex + 1) % SEASONS_ORDER.length;
    }

    const snap = this.getStateSnapshot();
    this.events.emit('time:newDay', {
      season: snap.season,
      day: snap.day,
      activeFestival: snap.activeFestival,
      todayBirthday: snap.todayBirthday,
    });
  }

  private emitTick(): void {
    this.events.emit('time:tick', this.getStateSnapshot());
  }

  private formatTime12h(hour24: number, minute: number): string {
    const period = hour24 >= 12 ? 'PM' : 'AM';
    const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    const mm = String(minute).padStart(2, '0');
    return `${String(h12).padStart(2, '0')}:${mm} ${period}`;
  }
}