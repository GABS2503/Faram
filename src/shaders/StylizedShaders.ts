import * as THREE from 'three';

export interface EnvironmentShaderUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
  uWindDirection: { value: THREE.Vector2 };
  uSeasonGrassColor: { value: THREE.Color };
  uSeasonFoliageTint: { value: THREE.Color };
  uWetness: { value: number };
  uSnowCover: { value: number };
  uWaterShallow: { value: THREE.Color };
  uWaterDeep: { value: THREE.Color };
  uSunIntensity: { value: number };
}

export function createEnvironmentUniforms(): EnvironmentShaderUniforms {
  return {
    uTime: { value: 0 },
    uWindStrength: { value: 0.35 },
    uWindDirection: { value: new THREE.Vector2(0.85, 0.52).normalize() },
    uSeasonGrassColor: { value: new THREE.Color('#78b856') },
    uSeasonFoliageTint: { value: new THREE.Color('#a6e079') },
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uWaterShallow: { value: new THREE.Color('#68d4cf') },
    uWaterDeep: { value: new THREE.Color('#247ba0') },
    uSunIntensity: { value: 1.0 },
  };
}

export interface WindSwayOptions {
  /** Maximum horizontal displacement in world units at tip */
  amplitude: number;
  /** Local Y height at which sway reaches full amplitude */
  maxHeight: number;
  /** Whether fragment shader applies seasonal foliage tint */
  applySeasonTint: boolean;
}

/**
 * Injects instance-aware GLSL wind sway + seasonal tint + snow frosting
 * into MeshStandardMaterial via onBeforeCompile.
 */
export function applyWindSwayShader(
  material: THREE.MeshStandardMaterial,
  env: EnvironmentShaderUniforms,
  options: WindSwayOptions
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = env.uTime;
    shader.uniforms.uWindStrength = env.uWindStrength;
    shader.uniforms.uWindDirection = env.uWindDirection;
    shader.uniforms.uSeasonFoliageTint = env.uSeasonFoliageTint;
    shader.uniforms.uSnowCover = env.uSnowCover;
    shader.uniforms.uSwayAmp = { value: options.amplitude };
    shader.uniforms.uSwayMaxHeight = { value: options.maxHeight };
    shader.uniforms.uUseSeasonTint = { value: options.applySeasonTint ? 1.0 : 0.0 };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec2 uWindDirection;
        uniform float uSwayAmp;
        uniform float uSwayMaxHeight;
        varying float vWorldUpFactor;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 anchorPos = vec3(0.0);
        #ifdef USE_INSTANCING
          anchorPos = instanceMatrix[3].xyz;
        #endif
        float heightFactor = clamp(position.y / max(0.001, uSwayMaxHeight), 0.0, 1.5);
        float bendWeight = heightFactor * heightFactor;
        float gustPhase = dot(anchorPos.xz, vec2(0.24, 0.19)) + uTime * (1.8 + uWindStrength * 2.2);
        float flutter = sin(gustPhase) * 0.65 + cos(gustPhase * 2.13 + position.x * 2.0) * 0.35;
        float disp = flutter * uSwayAmp * uWindStrength * bendWeight;
        transformed.x += uWindDirection.x * disp;
        transformed.z += uWindDirection.y * disp;
        transformed.y -= abs(disp) * 0.18;

        vec3 worldN = objectNormal;
        #ifdef USE_INSTANCING
          worldN = mat3(instanceMatrix) * worldN;
        #endif
        vWorldUpFactor = normalize(mat3(modelMatrix) * worldN).y;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSeasonFoliageTint;
        uniform float uSnowCover;
        uniform float uUseSeasonTint;
        varying float vWorldUpFactor;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uUseSeasonTint > 0.5) {
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uSeasonFoliageTint * 1.25, 0.72);
        }
        float frostMask = smoothstep(0.25, 0.85, vWorldUpFactor) * uSnowCover;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.96, 1.0), frostMask * 0.85);`
      );
  };
  material.customProgramCacheKey = () =>
    `wind_sway_${options.amplitude}_${options.maxHeight}_${options.applySeasonTint ? 1 : 0}`;
}

/**
 * Injects seasonal grass color grading, rain wetness sheen, and winter snow cover
 * onto the terrain mesh using custom vertex attribute `aSurfaceType`:
 * 0 = grass, 1 = dirt path, 2 = beach sand, 3 = cobblestone/rock
 */
export function applyTerrainSurfaceShader(
  material: THREE.MeshStandardMaterial,
  env: EnvironmentShaderUniforms
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSeasonGrassColor = env.uSeasonGrassColor;
    shader.uniforms.uWetness = env.uWetness;
    shader.uniforms.uSnowCover = env.uSnowCover;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aSurfaceType;
        varying float vSurfaceType;
        varying float vTerrainUp;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSurfaceType = aSurfaceType;
        vTerrainUp = normalize(mat3(modelMatrix) * objectNormal).y;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSeasonGrassColor;
        uniform float uWetness;
        uniform float uSnowCover;
        varying float vSurfaceType;
        varying float vTerrainUp;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float isGrass = 1.0 - smoothstep(0.0, 0.45, vSurfaceType);
        diffuseColor.rgb = mix(diffuseColor.rgb, uSeasonGrassColor, isGrass * 0.88);

        // Damp darkening during rain/storm
        diffuseColor.rgb *= mix(1.0, 0.74, uWetness);

        // Snow accumulation on upward-facing terrain (reduced on wet sand)
        float isSand = smoothstep(1.5, 1.9, vSurfaceType) * (1.0 - smoothstep(2.1, 2.5, vSurfaceType));
        float snowMask = smoothstep(0.45, 0.9, vTerrainUp) * uSnowCover * (1.0 - isSand * 0.65);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.96, 1.0), snowMask * 0.9);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.22, uWetness * 0.85);`
      );
  };
  material.customProgramCacheKey = () => 'terrain_surface_shader_v1';
}

/**
 * Stylized water shader with animated multi-wave ripples, depth gradient,
 * and animated shoreline foam bands driven by `aShoreDepth`.
 */
export function createStylizedWaterMaterial(
  env: EnvironmentShaderUniforms
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: env.uTime,
      uWaterShallow: env.uWaterShallow,
      uWaterDeep: env.uWaterDeep,
      uSunIntensity: env.uSunIntensity,
      uSnowCover: env.uSnowCover,
    },
    vertexShader: /* glsl */ `
      attribute float aShoreDepth;
      uniform float uTime;
      varying vec2 vWorldXZ;
      varying float vShoreDepth;

      void main() {
        vShoreDepth = aShoreDepth;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        float wave1 = sin(worldPos.x * 0.65 + uTime * 2.1) * 0.045;
        float wave2 = cos(worldPos.z * 0.55 + uTime * 1.7) * 0.04;
        float shallowDamp = clamp(aShoreDepth * 1.4, 0.15, 1.0);
        worldPos.y += (wave1 + wave2) * shallowDamp;
        vWorldXZ = worldPos.xz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uWaterShallow;
      uniform vec3 uWaterDeep;
      uniform float uSunIntensity;
      uniform float uSnowCover;
      varying vec2 vWorldXZ;
      varying float vShoreDepth;

      void main() {
        if (vShoreDepth <= -0.05) discard;

        float depthFactor = clamp(vShoreDepth / 2.6, 0.0, 1.0);
        vec3 baseCol = mix(uWaterShallow, uWaterDeep, depthFactor);

        // Animated caustic shimmer
        float c1 = sin(vWorldXZ.x * 1.8 + uTime * 1.6) * cos(vWorldXZ.y * 1.8 - uTime * 1.3);
        float c2 = sin((vWorldXZ.x + vWorldXZ.y) * 2.6 - uTime * 2.2);
        float caustic = smoothstep(0.45, 0.95, (c1 + c2) * 0.5 + 0.5);
        baseCol += vec3(0.14, 0.18, 0.2) * caustic * (0.4 + 0.6 * uSunIntensity);

        // Animated shoreline foam bands
        float shoreZone = 1.0 - smoothstep(0.0, 0.68, vShoreDepth);
        float foamWave = sin(vShoreDepth * 26.0 - uTime * 3.4 + sin(vWorldXZ.x * 0.9) * 1.5);
        float edgeFoam = smoothstep(0.08, 0.0, vShoreDepth);
        float bandFoam = smoothstep(0.42, 0.85, foamWave) * shoreZone;
        float foam = clamp(edgeFoam + bandFoam * 0.85, 0.0, 1.0);

        // Slight icy sheen in deep Winter
        vec3 foamColor = mix(vec3(0.95, 0.99, 1.0), vec3(0.86, 0.94, 0.99), uSnowCover);
        vec3 finalCol = mix(baseCol, foamColor, foam);

        // Day/night lighting modulation
        float lightScale = mix(0.26, 1.08, uSunIntensity);
        finalCol *= lightScale;

        float alpha = clamp(0.68 + depthFactor * 0.26 + foam * 0.2, 0.0, 0.95);
        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
  });
}
/**
 * Semi-transparent holographic ghost preview shader for Build & Decorate Mode.
 * uValid = 1.0 renders emerald green; uValid = 0.0 renders warning red.
 */
export function createGhostPreviewMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uValid: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uValid;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;

      void main() {
        vec3 validColor = vec3(0.24, 0.88, 0.48);
        vec3 invalidColor = vec3(0.95, 0.28, 0.28);
        vec3 baseCol = mix(invalidColor, validColor, uValid);

        float fresnel = pow(1.0 - abs(dot(normalize(vNormalWorld), normalize(vViewDir))), 2.0);
        float pulse = 0.55 + 0.15 * sin(uTime * 5.0);
        float alpha = clamp(pulse + fresnel * 0.35, 0.32, 0.88);
        gl_FragColor = vec4(baseCol + fresnel * 0.25, alpha);
      }
    `,
  });
}