import * as THREE from 'three';
import type { EventBus, GameEvents, WeatherType } from '../core/EventBus';
import { SEASON_PALETTES, type Season } from '../data/CalendarData';
import { GameConfig } from '../data/GameConfig';
import type { EnvironmentShaderUniforms } from '../shaders/StylizedShaders';

export interface LampLightHandle {
  light: THREE.PointLight;
  bulbMaterial: THREE.MeshStandardMaterial;
}

const WEATHER_CYCLE: readonly WeatherType[] = [
  'Sunny',
  'Overcast',
  'Rain',
  'Snow',
  'Storm',
];

export class WeatherLightingSystem {
  private readonly sunLight: THREE.DirectionalLight;
  private readonly moonLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly skyColor = new THREE.Color('#9bd6e3');
  private readonly fogColor = new THREE.Color('#9bd6e3');

  private readonly streetLamps: LampLightHandle[] = [];
  private readonly windowMaterials: THREE.MeshStandardMaterial[] = [];

  private currentSeason: Season = 'Spring';
  private currentDay = 1;
  private currentWeather: WeatherType = 'Sunny';
  private weatherTimerGameMinutes = 240;
  private rainWaterTimerGameMinutes = 0;

  private wetness = 0;
  private snowCover = 0;
  private lampFactor = 0;

  // GPU THREE.Points particle system
  private readonly particlePoints: THREE.Points;
  private readonly particleMaterial: THREE.ShaderMaterial;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly envUniforms: EnvironmentShaderUniforms,
    private readonly events: EventBus<GameEvents>
  ) {
    this.hemiLight = new THREE.HemisphereLight(0xfff8e7, 0x5c7c4e, 0.9);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.9);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 140;
    const d = 48;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.moonLight = new THREE.DirectionalLight(0x7aa4e8, 0.0);
    this.scene.add(this.moonLight);

    this.scene.background = this.skyColor;
    this.scene.fog = new THREE.FogExp2(this.fogColor.getHex(), 0.0095);

    const { points, material } = this.createGpuWeatherParticles();
    this.particlePoints = points;
    this.particleMaterial = material;
    this.scene.add(this.particlePoints);

    this.applySeasonPalette('Spring');
    this.bindEvents();
  }

  public registerStreetLamp(handle: LampLightHandle): void {
    this.streetLamps.push(handle);
  }

  public registerEmissiveWindow(material: THREE.MeshStandardMaterial): void {
    this.windowMaterials.push(material);
  }

  public getWeather(): WeatherType {
    return this.currentWeather;
  }

  public cycleWeather(): void {
    const idx = WEATHER_CYCLE.indexOf(this.currentWeather);
    const next = WEATHER_CYCLE[(idx + 1) % WEATHER_CYCLE.length];
    this.setWeather(next);
  }

  public setWeather(next: WeatherType): void {
    if (this.currentWeather === next) return;
    this.currentWeather = next;
    this.weatherTimerGameMinutes =
      GameConfig.weather.minDurationGameMinutes +
      Math.random() *
        (GameConfig.weather.maxDurationGameMinutes -
          GameConfig.weather.minDurationGameMinutes);

    this.events.emit('weather:changed', {
      weather: this.currentWeather,
      wetness: this.wetness,
      snowCover: this.snowCover,
    });
  }

  private bindEvents(): void {
    this.events.on('time:tick', (tick) => {
      if (tick.season !== this.currentSeason) {
        this.currentSeason = tick.season;
        this.applySeasonPalette(tick.season);
      }
      this.currentDay = tick.day;
      this.updateCelestialOrbit(tick.hour + tick.minute / 60, tick.isNight);
    });
  }

  private applySeasonPalette(season: Season): void {
    const palette = SEASON_PALETTES[season];
    this.envUniforms.uSeasonGrassColor.value.set(palette.grassColor);
    this.envUniforms.uSeasonFoliageTint.value.set(palette.foliageTint);
    this.envUniforms.uWaterShallow.value.set(palette.waterShallow);
    this.envUniforms.uWaterDeep.value.set(palette.waterDeep);
  }

  public update(dt: number, focusPos: THREE.Vector3, isPaused: boolean): void {
    this.envUniforms.uTime.value += dt;

    // Update GPU weather box center so particles always surround the player/camera
    this.particleMaterial.uniforms.uCenter.value.copy(focusPos);
    this.particleMaterial.uniforms.uTime.value = this.envUniforms.uTime.value;

    if (!isPaused) {
      const gameMinDelta = dt * (10 / GameConfig.calendar.realSecondsPer10GameMinutes);
      this.weatherTimerGameMinutes -= gameMinDelta;
      if (this.weatherTimerGameMinutes <= 0) {
        this.pickNextWeatherForSeason();
      }

      // Auto-water outdoor soil during Rain or Storm
      if (this.currentWeather === 'Rain' || this.currentWeather === 'Storm') {
        this.rainWaterTimerGameMinutes += gameMinDelta;
        if (this.rainWaterTimerGameMinutes >= GameConfig.weather.autoWaterIntervalGameMinutes) {
          this.rainWaterTimerGameMinutes = 0;
          this.events.emit('soil:autoWatered', {
            reason: this.currentWeather === 'Storm' ? 'storm' : 'rain',
            season: this.currentSeason,
            day: this.currentDay,
          });
        }
      } else {
        this.rainWaterTimerGameMinutes = 0;
      }
    }

    // Smoothly transition shader wetness, snow cover, wind, and particle modes
    const targetWetness =
      this.currentWeather === 'Rain'
        ? 0.85
        : this.currentWeather === 'Storm'
          ? 1.0
          : 0.0;

    const seasonBaseSnow = SEASON_PALETTES[this.currentSeason].baseSnowCover;
    const targetSnow =
      this.currentWeather === 'Snow'
        ? 1.0
        : Math.max(seasonBaseSnow, this.currentWeather === 'Rain' ? 0 : seasonBaseSnow);

    const targetWind =
      this.currentWeather === 'Storm'
        ? 1.35
        : this.currentWeather === 'Rain' || this.currentWeather === 'Snow'
          ? 0.72
          : this.currentWeather === 'Overcast'
            ? 0.48
            : 0.32;

    this.wetness = THREE.MathUtils.damp(this.wetness, targetWetness, 0.8, dt);
    this.snowCover = THREE.MathUtils.damp(this.snowCover, targetSnow, 0.5, dt);
    this.envUniforms.uWetness.value = this.wetness;
    this.envUniforms.uSnowCover.value = this.snowCover;
    this.envUniforms.uWindStrength.value = THREE.MathUtils.damp(
      this.envUniforms.uWindStrength.value,
      targetWind,
      1.5,
      dt
    );

    this.updateParticleUniforms(dt);
    this.updateVillageLights(dt);
  }

  private pickNextWeatherForSeason(): void {
    const roll = Math.random();
    if (this.currentSeason === 'Winter') {
      if (roll < 0.45) this.setWeather('Snow');
      else if (roll < 0.75) this.setWeather('Overcast');
      else this.setWeather('Sunny');
    } else if (this.currentSeason === 'Summer') {
      if (roll < 0.62) this.setWeather('Sunny');
      else if (roll < 0.82) this.setWeather('Overcast');
      else if (roll < 0.93) this.setWeather('Rain');
      else this.setWeather('Storm');
    } else {
      if (roll < 0.5) this.setWeather('Sunny');
      else if (roll < 0.72) this.setWeather('Overcast');
      else if (roll < 0.92) this.setWeather('Rain');
      else this.setWeather('Storm');
    }
  }

  private updateCelestialOrbit(decimalHour: number, isNight: boolean): void {
    // Sun angle: 06:00 = horizon east, 12:00 = zenith, 18:00 = horizon west
    const sunAngle = ((decimalHour - 6) / 12) * Math.PI;
    const sunHeight = Math.sin(sunAngle);
    const sunHoriz = Math.cos(sunAngle);

    this.sunLight.position.set(sunHoriz * 55, Math.max(-20, sunHeight * 60), 26);
    this.moonLight.position.set(-sunHoriz * 55, Math.max(8, -sunHeight * 50), -24);

    // Color grading across Dawn, Noon, Golden Hour, Night
    const dawnColor = new THREE.Color('#f7a97c');
    const noonColor = new THREE.Color('#95d5eb');
    const goldenColor = new THREE.Color('#f4935c');
    const nightColor = new THREE.Color('#131c33');

    if (decimalHour >= 5 && decimalHour < 7.5) {
      const t = (decimalHour - 5) / 2.5;
      this.skyColor.copy(nightColor).lerp(dawnColor, Math.min(1, t * 1.4));
      if (t > 0.5) this.skyColor.lerp(noonColor, (t - 0.5) * 2);
    } else if (decimalHour >= 7.5 && decimalHour < 16.5) {
      this.skyColor.copy(noonColor);
    } else if (decimalHour >= 16.5 && decimalHour < 19.5) {
      const t = (decimalHour - 16.5) / 3.0;
      this.skyColor.copy(noonColor).lerp(goldenColor, Math.min(1, t * 1.5));
      if (t > 0.55) this.skyColor.lerp(nightColor, (t - 0.55) / 0.45);
    } else {
      this.skyColor.copy(nightColor);
    }

    // Desaturate and darken sky during Overcast/Rain/Snow/Storm
    const weatherDim =
      this.currentWeather === 'Storm'
        ? 0.45
        : this.currentWeather === 'Rain' || this.currentWeather === 'Snow'
          ? 0.65
          : this.currentWeather === 'Overcast'
            ? 0.78
            : 1.0;

    const stormTint = new THREE.Color('#4d5866');
    if (weatherDim < 1.0) {
      this.skyColor.lerp(stormTint, (1 - weatherDim) * 0.75);
    }

    this.fogColor.copy(this.skyColor);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.fogColor);
      this.scene.fog.density =
        this.currentWeather === 'Storm' || this.currentWeather === 'Snow'
          ? 0.015
          : 0.0095;
    }

    const daylight = THREE.MathUtils.clamp(sunHeight * 1.35 + 0.15, 0, 1);
    this.sunLight.intensity = daylight * 2.0 * weatherDim;
    this.moonLight.intensity = isNight ? 0.55 : 0.0;
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.28, 0.95, daylight) * weatherDim;
    this.envUniforms.uSunIntensity.value = daylight * weatherDim;

    // Warm sun tint near horizon
    if (decimalHour > 16.0 && decimalHour < 19.5) {
      this.sunLight.color.set('#ffb478');
    } else if (decimalHour >= 5.0 && decimalHour < 8.0) {
      this.sunLight.color.set('#ffd2a6');
    } else {
      this.sunLight.color.set('#fff4dc');
    }

    this.lampFactor = isNight ? 1.0 : 0.0;
  }

  private updateVillageLights(dt: number): void {
    const targetIntensity = this.lampFactor * 3.8;
    for (const lamp of this.streetLamps) {
      lamp.light.intensity = THREE.MathUtils.damp(
        lamp.light.intensity,
        targetIntensity,
        3.0,
        dt
      );
      lamp.bulbMaterial.emissiveIntensity = THREE.MathUtils.damp(
        lamp.bulbMaterial.emissiveIntensity,
        this.lampFactor * 2.2,
        3.0,
        dt
      );
    }

    for (const winMat of this.windowMaterials) {
      winMat.emissiveIntensity = THREE.MathUtils.damp(
        winMat.emissiveIntensity,
        this.lampFactor * 1.4,
        3.0,
        dt
      );
    }
  }

  private createGpuWeatherParticles(): {
    points: THREE.Points;
    material: THREE.ShaderMaterial;
  } {
    const count = GameConfig.weather.particleCount;
    const area = GameConfig.weather.particleAreaSize;
    const height = GameConfig.weather.particleAreaHeight;

    const offsets = new Float32Array(count * 3);
    const seeds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      offsets[i * 3] = (Math.random() - 0.5) * area;
      offsets[i * 3 + 1] = Math.random() * height;
      offsets[i * 3 + 2] = (Math.random() - 0.5) * area;
      seeds[i] = Math.random();
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(offsets, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector3() },
        uAreaSize: { value: area },
        uAreaHeight: { value: height },
        uFallSpeed: { value: 14.0 },
        uSlant: { value: 2.2 },
        uPointSize: { value: 4.5 },
        uOpacity: { value: 0.0 },
        uIsSnow: { value: 0.0 },
        uColor: { value: new THREE.Color('#cde6ff') },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime;
        uniform vec3 uCenter;
        uniform float uAreaSize;
        uniform float uAreaHeight;
        uniform float uFallSpeed;
        uniform float uSlant;
        uniform float uPointSize;
        uniform float uIsSnow;
        varying float vAlpha;

        void main() {
          float speed = uFallSpeed * (0.75 + aSeed * 0.5);
          float y = mod(position.y - uTime * speed, uAreaHeight);
          float sway = uIsSnow > 0.5 ? sin(uTime * 2.2 + aSeed * 18.0) * 0.85 : 0.0;
          float x = mod(position.x + uTime * uSlant + sway + uAreaSize * 0.5, uAreaSize) - uAreaSize * 0.5;
          float z = mod(position.z + uTime * (uSlant * 0.5) + uAreaSize * 0.5, uAreaSize) - uAreaSize * 0.5;

          vec3 worldPos = vec3(uCenter.x + x, uCenter.y - 2.0 + y, uCenter.z + z);
          vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);

          float heightFade = smoothstep(0.0, 2.5, y) * (1.0 - smoothstep(uAreaHeight - 2.5, uAreaHeight, y));
          vAlpha = heightFade;

          gl_PointSize = clamp(uPointSize * (16.0 / max(1.0, -mvPos.z)), 1.5, 14.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        uniform float uIsSnow;
        uniform vec3 uColor;
        varying float vAlpha;

        void main() {
          if (uOpacity <= 0.01) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float shape = uIsSnow > 0.5
            ? 1.0 - smoothstep(0.15, 0.5, length(uv))
            : (1.0 - smoothstep(0.05, 0.16, abs(uv.x))) * (1.0 - smoothstep(0.2, 0.5, abs(uv.y)));

          if (shape <= 0.02) discard;
          gl_FragColor = vec4(uColor, shape * uOpacity * vAlpha);
        }
      `,
    });

    const points = new THREE.Points(geo, material);
    points.frustumCulled = false;
    points.name = 'GpuWeatherParticles';
    return { points, material };
  }

  private updateParticleUniforms(dt: number): void {
    const isPrecip =
      this.currentWeather === 'Rain' ||
      this.currentWeather === 'Storm' ||
      this.currentWeather === 'Snow';
    const isSnow = this.currentWeather === 'Snow';

    const targetOpacity = !isPrecip
      ? 0
      : this.currentWeather === 'Storm'
        ? 0.78
        : isSnow
          ? 0.85
          : 0.62;

    const u = this.particleMaterial.uniforms;
    u.uOpacity.value = THREE.MathUtils.damp(u.uOpacity.value, targetOpacity, 2.5, dt);
    u.uIsSnow.value = isSnow ? 1.0 : 0.0;
    u.uFallSpeed.value = isSnow ? 2.6 : this.currentWeather === 'Storm' ? 21.0 : 15.0;
    u.uSlant.value = isSnow ? 0.6 : this.currentWeather === 'Storm' ? 5.2 : 2.1;
    u.uPointSize.value = isSnow ? 6.5 : 5.0;
    u.uColor.value.set(isSnow ? '#ffffff' : '#c6e2ff');
    this.particlePoints.visible = u.uOpacity.value > 0.01;
  }
}