import type { EventBus, GameEvents, TimeTickPayload, WeatherType } from '../core/EventBus';
import { SEASON_PALETTES } from '../data/CalendarData';

const WEATHER_ICONS: Record<WeatherType, string> = {
  Sunny: '☀ Sunny',
  Overcast: '☁ Overcast',
  Rain: '🌧 Rain (Auto-Water)',
  Snow: '❄ Snowfall',
  Storm: '⛈ Storm (Auto-Water)',
};

export class SurvivalHUD {
  private readonly staminaFill: HTMLDivElement;
  private readonly staminaVal: HTMLSpanElement;
  private readonly hungerFill: HTMLDivElement;
  private readonly hungerVal: HTMLSpanElement;
  private readonly gaitBadge: HTMLSpanElement;
  private readonly upperBadge: HTMLSpanElement;
  private readonly fatigueBadge: HTMLSpanElement;

  private readonly seasonPill: HTMLSpanElement;
  private readonly dayTitle: HTMLDivElement;
  private readonly clockSub: HTMLDivElement;
  private readonly zoneBadge: HTMLSpanElement;
  private readonly weatherBtn: HTMLButtonElement;
  private readonly eventBanner: HTMLDivElement;

  private readonly promptEl: HTMLDivElement;
  private readonly faintOverlay: HTMLDivElement;
  private readonly faintSub: HTMLParagraphElement;
  private readonly boardModal: HTMLDivElement;
  private readonly boardBody: HTMLDivElement;

  private latestTick: TimeTickPayload | null = null;
  private latestWeather: WeatherType = 'Sunny';

  constructor(
    root: HTMLElement,
    events: EventBus<GameEvents>,
    onCycleWeather: () => void
  ) {
    const hud = document.createElement('div');
    hud.className = 'hud-container';

    hud.innerHTML = `
      <div class="hud-top">
        <div class="stats-card">
          <div class="stat-row">
            <div class="stat-header">
              <span>Stamina</span>
              <span id="hud-stamina-val">100 / 100</span>
            </div>
            <div class="stat-bar-track">
              <div id="hud-stamina-fill" class="stat-bar-fill stamina" style="width: 100%"></div>
            </div>
          </div>
          <div class="stat-row">
            <div class="stat-header">
              <span>Hunger</span>
              <span id="hud-hunger-val">100 / 100</span>
            </div>
            <div class="stat-bar-track">
              <div id="hud-hunger-fill" class="stat-bar-fill hunger" style="width: 100%"></div>
            </div>
          </div>
          <div class="hud-badges">
            <span id="hud-gait" class="badge-pill">Idle</span>
            <span id="hud-upper" class="badge-pill">Hands: Orchard Apple</span>
            <span id="hud-fatigue" class="badge-pill fatigue" style="display: none">Fatigued</span>
          </div>
        </div>

        <div class="day-card">
          <div class="calendar-header-row">
            <span id="hud-season-pill" class="season-pill">Spring</span>
            <div id="hud-day" class="day-title">Day 1 / 28</div>
          </div>
          <div id="hud-clock" class="clock-readout">06:30 AM</div>
          <div class="calendar-meta-row">
            <span id="hud-zone" class="zone-pill">Player Homestead</span>
            <button id="hud-weather-btn" class="weather-pill" title="Click or press [T] to cycle weather">
              ☀ Sunny
            </button>
          </div>
          <div id="hud-event-banner" class="event-banner hidden"></div>
        </div>
      </div>

      <div class="hud-bottom">
        <div id="hud-prompt" class="interact-prompt hidden"></div>
        <div class="controls-bar">
          WASD: Move • Shift: Sprint • E: Interact • F: Eat Apple • T: Cycle Weather • Right-Drag: Orbit
        </div>
      </div>
    `;

    this.faintOverlay = document.createElement('div');
    this.faintOverlay.className = 'faint-overlay';
    this.faintOverlay.innerHTML = `
      <h2>You Collapsed from Exhaustion!</h2>
      <p id="faint-sub">Resting until the next morning...</p>
    `;

    this.boardModal = document.createElement('div');
    this.boardModal.className = 'board-modal hidden';
    this.boardModal.innerHTML = `
      <div class="board-card">
        <h3>Village Almanac & Seasonal Board</h3>
        <div id="board-body" class="board-body"></div>
        <button id="board-close-btn" class="primary-btn">Close Almanac</button>
      </div>
    `;

    root.append(hud, this.faintOverlay, this.boardModal);

    this.staminaFill = hud.querySelector('#hud-stamina-fill') as HTMLDivElement;
    this.staminaVal = hud.querySelector('#hud-stamina-val') as HTMLSpanElement;
    this.hungerFill = hud.querySelector('#hud-hunger-fill') as HTMLDivElement;
    this.hungerVal = hud.querySelector('#hud-hunger-val') as HTMLSpanElement;
    this.gaitBadge = hud.querySelector('#hud-gait') as HTMLSpanElement;
    this.upperBadge = hud.querySelector('#hud-upper') as HTMLSpanElement;
    this.fatigueBadge = hud.querySelector('#hud-fatigue') as HTMLSpanElement;

    this.seasonPill = hud.querySelector('#hud-season-pill') as HTMLSpanElement;
    this.dayTitle = hud.querySelector('#hud-day') as HTMLDivElement;
    this.clockSub = hud.querySelector('#hud-clock') as HTMLDivElement;
    this.zoneBadge = hud.querySelector('#hud-zone') as HTMLSpanElement;
    this.weatherBtn = hud.querySelector('#hud-weather-btn') as HTMLButtonElement;
    this.eventBanner = hud.querySelector('#hud-event-banner') as HTMLDivElement;

    this.promptEl = hud.querySelector('#hud-prompt') as HTMLDivElement;
    this.faintSub = this.faintOverlay.querySelector('#faint-sub') as HTMLParagraphElement;
    this.boardBody = this.boardModal.querySelector('#board-body') as HTMLDivElement;

    this.weatherBtn.addEventListener('click', onCycleWeather);
    this.boardModal
      .querySelector('#board-close-btn')
      ?.addEventListener('click', () => this.toggleBulletinBoard(false));

    events.on('stats:updated', ({ stamina, maxStamina, hunger, maxHunger, isFatigued }) => {
      const sPct = Math.round((stamina / maxStamina) * 100);
      const hPct = Math.round((hunger / maxHunger) * 100);

      this.staminaFill.style.width = `${sPct}%`;
      this.staminaFill.classList.toggle('low', isFatigued);
      this.staminaVal.textContent = `${Math.ceil(stamina)} / ${maxStamina}`;

      this.hungerFill.style.width = `${hPct}%`;
      this.hungerVal.textContent = `${Math.ceil(hunger)} / ${maxHunger}`;

      this.fatigueBadge.style.display = isFatigued ? 'inline-block' : 'none';
    });

    events.on('player:locomotionChanged', ({ state }) => {
      this.gaitBadge.textContent = state;
    });

    events.on('player:upperBodyChanged', ({ itemName }) => {
      this.upperBadge.textContent = itemName ? `Hands: ${itemName}` : 'Hands: Empty';
    });

    events.on('interaction:prompt', ({ label }) => {
      if (label) {
        this.promptEl.textContent = label;
        this.promptEl.classList.remove('hidden');
      } else {
        this.promptEl.classList.add('hidden');
      }
    });

    events.on('time:tick', (tick) => {
      this.latestTick = tick;
      const palette = SEASON_PALETTES[tick.season];
      this.seasonPill.textContent = tick.season;
      this.seasonPill.style.backgroundColor = palette.accentHex;
      this.dayTitle.textContent = `Day ${tick.day} / 28`;
      this.clockSub.textContent = tick.formattedTime;

      const notice = tick.activeFestival ?? tick.todayBirthday;
      if (notice) {
        this.eventBanner.textContent = `★ ${notice}`;
        this.eventBanner.classList.remove('hidden');
      } else {
        this.eventBanner.classList.add('hidden');
      }
    });

    events.on('weather:changed', ({ weather }) => {
      this.latestWeather = weather;
      this.weatherBtn.textContent = WEATHER_ICONS[weather];
    });

    events.on('world:zoneChanged', ({ zoneName }) => {
      this.zoneBadge.textContent = zoneName;
    });

    events.on('player:fainted', ({ day, season }) => {
      this.faintSub.textContent = `${season} Day ${day} ended early — waking up tomorrow morning...`;
      this.faintOverlay.classList.add('visible');
    });

    events.on('player:wokeUp', () => {
      this.faintOverlay.classList.remove('visible');
    });
  }

  public toggleBulletinBoard(open?: boolean): boolean {
    const nextState = open ?? this.boardModal.classList.contains('hidden');
    this.boardModal.classList.toggle('hidden', !nextState);

    if (nextState && this.latestTick) {
      const t = this.latestTick;
      this.boardBody.innerHTML = `
        <p><strong>Current Date:</strong> ${t.season}, Day ${t.day} (${t.formattedTime})</p>
        <p><strong>Forecast:</strong> ${WEATHER_ICONS[this.latestWeather]}</p>
        <p><strong>Today's Festival:</strong> ${t.activeFestival ?? 'None today'}</p>
        <p><strong>NPC Birthday:</strong> ${t.todayBirthday ?? 'None today'}</p>
        <p><strong>${t.season} Eligible Crops:</strong> ${t.eligibleCrops.join(', ')}</p>
      `;
    }
    return nextState;
  }
}