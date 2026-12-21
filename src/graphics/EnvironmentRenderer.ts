import * as THREE from 'three';
import { FOG_GRID_SIZE, HALF_WORLD, WATER_LEVEL, WORLD_SIZE } from '../core/Config';
import { clamp, lerp, smoothstep } from '../core/MathUtils';
import { TimePreset } from '../core/Types';
import { TerrainData } from '../sim/TerrainData';
import { WorldState } from '../sim/WorldState';
import { ProceduralTextureSet } from './ProceduralTextures';

export class EnvironmentRenderer {
  public readonly group = new THREE.Group();
  public readonly fogTexture: THREE.DataTexture;
  public readonly groundDataTexture: THREE.DataTexture;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly moonLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly skyMesh: THREE.Mesh;

  private terrainMesh: THREE.Mesh;
  private terrainMat: THREE.MeshStandardMaterial;
  private waterMesh: THREE.Mesh;
  private waterMat: THREE.ShaderMaterial;
  private skyMat: THREE.ShaderMaterial;
  private fogExp: THREE.FogExp2;
  private groundDataRgba: Uint8Array;

  private dayTime = 0.27;
  private timePreset: TimePreset = 'cycle';
  public nightFactor = 0;

  private readonly timeUniform = { value: 0 };
  private readonly sunDirUniform = { value: new THREE.Vector3(0.5, 0.6, 0.4).normalize() };
  private readonly sunColorUniform = { value: new THREE.Color(0xfff1d6) };
  private readonly topColorUniform = { value: new THREE.Color(0x2d6cb8) };
  private readonly horizonColorUniform = { value: new THREE.Color(0xcde2f5) };

  constructor(
    scene: THREE.Scene,
    world: WorldState,
    textures: ProceduralTextureSet
  ) {
    this.fogExp = new THREE.FogExp2(0xbfd4e8, 0.0032);
    scene.fog = this.fogExp;

    // 1. Fog of War DataTexture (flipY = false matches grid indexing & minimap)
    this.fogTexture = new THREE.DataTexture(
      world.fogRgba,
      FOG_GRID_SIZE,
      FOG_GRID_SIZE,
      THREE.RGBAFormat
    );
    this.fogTexture.flipY = false;
    this.fogTexture.minFilter = THREE.LinearFilter;
    this.fogTexture.magFilter = THREE.LinearFilter;
    this.fogTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.fogTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.fogTexture.needsUpdate = true;

    // 2. Ground Data Texture: R=roadMask, G=contactAO, B=height((h+6)/26), A=moisture
    const gRes = world.terrain.res;
    this.groundDataRgba = new Uint8Array(gRes * gRes * 4);
    this.groundDataTexture = new THREE.DataTexture(
      this.groundDataRgba,
      gRes,
      gRes,
      THREE.RGBAFormat
    );
    this.groundDataTexture.flipY = false;
    this.groundDataTexture.minFilter = THREE.LinearFilter;
    this.groundDataTexture.magFilter = THREE.LinearFilter;
    this.groundDataTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.groundDataTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.packGroundData(world.terrain);

    // 3. Atmospheric Gradient Sky Dome
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: this.topColorUniform,
        uHorizonColor: this.horizonColorUniform,
        uSunDir: this.sunDirUniform,
        uSunColor: this.sunColorUniform,
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, 0.0, 1.0);
          vec3 sky = mix(uHorizonColor, uTopColor, pow(h, 0.52));
          float sunDot = max(dot(normalize(vWorldDir), normalize(uSunDir)), 0.0);
          sky += uSunColor * pow(sunDot, 24.0) * 0.42;
          sky += uSunColor * pow(sunDot, 240.0) * 1.5;
          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(290, 32, 20), this.skyMat);
    this.group.add(this.skyMesh);

    // 4. Cinematic Golden-Hour / Daylight Rig
    this.hemiLight = new THREE.HemisphereLight(0xb2d4f5, 0x455031, 0.85);
    this.group.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff0d2, 2.55);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    const sc = this.sunLight.shadow.camera;
    sc.near = 10;
    sc.far = 260;
    sc.left = -70;
    sc.right = 70;
    sc.top = 70;
    sc.bottom = -70;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.035;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);

    this.moonLight = new THREE.DirectionalLight(0x6c90cf, 0.14);
    this.moonLight.position.set(-80, 60, -70);
    this.group.add(this.moonLight);

    // 5. Next-Gen Multi-Splat Terrain Shader (dual-scale PBR textures + AO + cloud shadows + wet shore)
    const terrainGeom = this.buildTerrainGeometry(world.terrain);
    this.terrainMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.02,
      normalMap: textures.grassNormal,
      normalScale: new THREE.Vector2(0.58, 0.58),
    });
    this.injectTerrainSplatShader(this.terrainMat, textures);

    this.terrainMesh = new THREE.Mesh(terrainGeom, this.terrainMat);
    this.terrainMesh.receiveShadow = true;
    this.terrainMesh.castShadow = false;
    this.group.add(this.terrainMesh);

    // 6. Physical Beer-Lambert Water Shader (depth refraction, caustics, Fresnel sky & breaking foam)
    const waterGeom = new THREE.PlaneGeometry(WORLD_SIZE + 90, WORLD_SIZE + 90, 128, 128);
    waterGeom.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: this.timeUniform,
        uFogMap: { value: this.fogTexture },
        uGroundData: { value: this.groundDataTexture },
        uWaterNormal: { value: textures.waterNormal },
        uSandAlbedo: { value: textures.sandRoadAlbedo },
        uSunDir: this.sunDirUniform,
        uSunColor: this.sunColorUniform,
        uTopColor: this.topColorUniform,
        uHorizonColor: this.horizonColorUniform,
      },
      vertexShader: `
        uniform float uTime;
        varying vec3 vWorldPos;
        varying float vWave;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float w = sin(wp.x * 0.14 + uTime * 1.4) * 0.055
                  + cos(wp.z * 0.18 + uTime * 1.1) * 0.045;
          wp.y += w;
          vWave = w;
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform sampler2D uFogMap;
        uniform sampler2D uGroundData;
        uniform sampler2D uWaterNormal;
        uniform sampler2D uSandAlbedo;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        varying vec3 vWorldPos;
        varying float vWave;

        void main() {
          vec2 gUv = (vWorldPos.xz + ${HALF_WORLD.toFixed(1)}) / ${WORLD_SIZE.toFixed(1)};
          vec2 clampedUv = clamp(gUv, 0.0, 1.0);
          vec4 gData = texture2D(uGroundData, clampedUv);
          float inside = step(0.0, gUv.x) * step(gUv.x, 1.0) * step(0.0, gUv.y) * step(gUv.y, 1.0);
          float terrainH = mix(-4.5, gData.b * 26.0 - 6.0, inside);
          float depth = max(0.0, vWave - terrainH);

          // Dual-scrolling high-resolution normal ripples
          vec2 nUv1 = vWorldPos.xz * 0.055 + vec2(uTime * 0.018, uTime * 0.012);
          vec2 nUv2 = vWorldPos.xz * 0.11 - vec2(uTime * 0.014, -uTime * 0.019);
          vec3 n1 = texture2D(uWaterNormal, nUv1).rgb * 2.0 - 1.0;
          vec3 n2 = texture2D(uWaterNormal, nUv2).rgb * 2.0 - 1.0;
          vec3 N = normalize(vec3((n1.x + n2.x) * 0.34, 1.0, (n1.y + n2.y) * 0.34));

          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);
          float NdotV = max(dot(N, V), 0.0);
          float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 4.0);

          // Sky reflection gradient
          vec3 R = reflect(-V, N);
          vec3 skyRefl = mix(uHorizonColor, uTopColor, clamp(R.y * 1.4, 0.0, 1.0));

          // Beer-Lambert depth absorption + shallow sand caustics
          vec3 sandBed = texture2D(uSandAlbedo, vWorldPos.xz * 0.12 + N.xz * 0.12).rgb * vec3(0.85, 0.95, 0.95);
          float caustic = pow(max(0.0, sin((vWorldPos.x * 1.3 + n1.x * 3.0 + uTime * 1.6)) * cos((vWorldPos.z * 1.2 + n2.y * 3.0 - uTime * 1.2))), 2.0);
          sandBed += uSunColor * caustic * 0.24 * smoothstep(1.3, 0.08, depth);

          vec3 shallowCol = vec3(0.11, 0.48, 0.54);
          vec3 deepCol = vec3(0.035, 0.16, 0.27);
          vec3 bodyCol = mix(sandBed, shallowCol, smoothstep(0.0, 0.85, depth));
          bodyCol = mix(bodyCol, deepCol, smoothstep(0.6, 3.6, depth));

          // Crisp HDR Sun specular glints
          float spec = pow(max(dot(R, L), 0.0), 210.0) * 3.1;
          float broadSpec = pow(max(dot(R, L), 0.0), 32.0) * 0.28;

          // Organic breaking shoreline foam
          float foamNoise = texture2D(uWaterNormal, vWorldPos.xz * 0.16 + vec2(uTime * 0.025, 0.0)).r;
          float shoreWave = sin(depth * 18.0 - uTime * 2.4 + foamNoise * 3.2) * 0.5 + 0.5;
          float foamMask = smoothstep(0.46, 0.03, depth) * smoothstep(0.32, 0.72, shoreWave * 0.65 + foamNoise * 0.55);
          foamMask = clamp(foamMask + smoothstep(0.09, 0.0, depth) * 0.6, 0.0, 0.92);

          vec3 col = mix(bodyCol, skyRefl, fresnel * 0.78);
          col += uSunColor * (spec + broadSpec);
          col = mix(col, vec3(0.88, 0.93, 0.96), foamMask * 0.82);

          // Soft atmospheric distance haze
          float dist = length(cameraPosition - vWorldPos);
          float haze = smoothstep(75.0, 210.0, dist);
          col = mix(col, uHorizonColor * 0.92, haze * 0.68);

          // Fog of War blending matching terrain
          float fogVis = texture2D(uFogMap, clampedUv).r;
          vec3 fogTint = vec3(0.06, 0.10, 0.16);
          col = mix(fogTint, col, smoothstep(0.08, 0.96, fogVis));

          float alpha = smoothstep(0.0, 0.14, depth) * 0.96 + foamMask * 0.25;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.97));
        }
      `,
    });
    this.waterMesh = new THREE.Mesh(waterGeom, this.waterMat);
    this.waterMesh.position.y = WATER_LEVEL;
    this.group.add(this.waterMesh);

    scene.add(this.group);
    this.updateLighting(new THREE.Vector3(-56, 2, 54));
  }

  public packGroundData(terrain: TerrainData): void {
    const n = terrain.res * terrain.res;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      this.groundDataRgba[o] = Math.round(clamp(terrain.roadMask[i], 0, 1) * 255);
      this.groundDataRgba[o + 1] = Math.round(clamp(terrain.contactAO[i], 0, 1) * 255);
      this.groundDataRgba[o + 2] = Math.round(clamp((terrain.heights[i] + 6.0) / 26.0, 0, 1) * 255);
      this.groundDataRgba[o + 3] = Math.round(clamp(terrain.moisture[i], 0, 1) * 255);
    }
    this.groundDataTexture.needsUpdate = true;
    terrain.roadDirty = false;
    terrain.aoDirty = false;
  }

  private injectTerrainSplatShader(mat: THREE.MeshStandardMaterial, textures: ProceduralTextureSet): void {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFogMap = { value: this.fogTexture };
      shader.uniforms.uGroundData = { value: this.groundDataTexture };
      shader.uniforms.uGrassAlbedo = { value: textures.grassAlbedo };
      shader.uniforms.uRockAlbedo = { value: textures.rockAlbedo };
      shader.uniforms.uSandAlbedo = { value: textures.sandRoadAlbedo };
      shader.uniforms.uTime = this.timeUniform;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vTerrWorldPos;
           varying vec3 vTerrWorldNormal;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vec4 tWp = modelMatrix * vec4(transformed, 1.0);
           vTerrWorldPos = tWp.xyz;
           vTerrWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform sampler2D uFogMap;
           uniform sampler2D uGroundData;
           uniform sampler2D uGrassAlbedo;
           uniform sampler2D uRockAlbedo;
           uniform sampler2D uSandAlbedo;
           uniform float uTime;
           varying vec3 vTerrWorldPos;
           varying vec3 vTerrWorldNormal;`
        )
        .replace(
          '#include <map_fragment>',
          `vec2 tWorldUv = clamp((vTerrWorldPos.xz + ${HALF_WORLD.toFixed(1)}) / ${WORLD_SIZE.toFixed(1)}, 0.0, 1.0);
           vec4 gData = texture2D(uGroundData, tWorldUv);
           float roadMask = gData.r;
           float contactAO = mix(0.46, 1.0, gData.g);
           float moist = gData.a;
           float h = vTerrWorldPos.y;
           float slope = 1.0 - clamp(vTerrWorldNormal.y, 0.0, 1.0);

           // Dual-scale sampling eliminates tiling completely!
           vec3 grassHi = texture2D(uGrassAlbedo, vTerrWorldPos.xz * 0.14).rgb;
           vec3 grassLo = texture2D(uGrassAlbedo, vTerrWorldPos.xz * 0.033 + vec2(0.37, 0.19)).rgb;
           vec3 grassCol = mix(grassLo, grassHi, 0.58);
           // Natural biome variation (emerald valleys -> golden sunny meadows)
           float macroPatch = sin(vTerrWorldPos.x * 0.055) * cos(vTerrWorldPos.z * 0.048) * 0.5 + 0.5;
           grassCol *= mix(vec3(0.86, 0.96, 0.78), vec3(1.12, 1.06, 0.84), macroPatch * (1.0 - moist * 0.5));
           grassCol = mix(grassCol, grassCol * vec3(0.76, 0.86, 0.68), smoothstep(0.58, 0.92, moist) * 0.6);

           vec3 sandHi = texture2D(uSandAlbedo, vTerrWorldPos.xz * 0.15).rgb;
           vec3 sandLo = texture2D(uSandAlbedo, vTerrWorldPos.xz * 0.041).rgb;
           vec3 sandCol = mix(sandLo, sandHi, 0.6);

           vec3 rockHi = texture2D(uRockAlbedo, vTerrWorldPos.xz * 0.11 + vTerrWorldPos.y * 0.06).rgb;
           vec3 rockLo = texture2D(uRockAlbedo, vTerrWorldPos.xz * 0.031 - vTerrWorldPos.y * 0.03).rgb;
           vec3 rockCol = mix(rockLo, rockHi, 0.62);

           // Start with grass, splat shoreline sand, wet beach, cliffs, snow & village paths
           vec3 finalCol = grassCol;
           float sandMask = 1.0 - smoothstep(0.35, 1.15, h);
           finalCol = mix(finalCol, sandCol, sandMask);

           // Wet shoreline darkening near water level
           float wetMask = 1.0 - smoothstep(-0.08, 0.45, h);
           finalCol *= mix(1.0, 0.62, wetMask);

           // Sharp rock cliff blending modulated by rock luminance
           float rockBlend = smoothstep(0.08, 0.24, slope + (rockHi.r - 0.5) * 0.08);
           float highRock = smoothstep(7.2, 9.6, h);
           finalCol = mix(finalCol, rockCol, clamp(max(rockBlend, highRock), 0.0, 1.0));

           // Alpine snow clinging to flatter high peaks
           float snowMask = smoothstep(10.8, 13.5, h) * (1.0 - smoothstep(0.18, 0.38, slope));
           finalCol = mix(finalCol, vec3(0.9, 0.93, 0.96), snowMask);

           // Weathered village dirt/cobble roads
           vec3 roadCol = sandCol * vec3(0.84, 0.78, 0.68);
           finalCol = mix(finalCol, roadCol, smoothstep(0.08, 0.75, roadMask) * 0.88);

           // Grounded Contact Ambient Occlusion
           finalCol *= contactAO;

           // Subtle drifting cloud shadows across the continent
           float c1 = sin(vTerrWorldPos.x * 0.032 + uTime * 0.16) * cos(vTerrWorldPos.z * 0.028 + uTime * 0.11);
           float cloud = smoothstep(0.28, 0.78, c1 * 0.5 + 0.5);
           finalCol *= mix(0.84, 1.03, cloud);

           diffuseColor.rgb = finalCol;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float shoreWet = 1.0 - smoothstep(-0.05, 0.42, vTerrWorldPos.y);
           roughnessFactor = mix(roughnessFactor, 0.28, shoreWet);`
        )
        .replace(
          '#include <dithering_fragment>',
          `vec2 fUv = clamp((vTerrWorldPos.xz + ${HALF_WORLD.toFixed(1)}) / ${WORLD_SIZE.toFixed(1)}, 0.0, 1.0);
           float fogVis = texture2D(uFogMap, fUv).r;
           vec3 unexploredTint = vec3(0.06, 0.10, 0.16);
           gl_FragColor.rgb = mix(unexploredTint, gl_FragColor.rgb, smoothstep(0.08, 0.96, fogVis));
           #include <dithering_fragment>`
        );
    };
    mat.customProgramCacheKey = () => 'aeterna-terrain-multisplat-v2';
  }

  private buildTerrainGeometry(terrain: TerrainData): THREE.BufferGeometry {
    const segs = terrain.res - 1;
    const geom = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segs, segs);
    geom.rotateX(-Math.PI / 2);
    const uv = geom.getAttribute('uv');
    const pos = geom.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, terrain.getHeightAt(x, z));
      uv.setXY(i, x * 0.14, z * 0.14);
    }
    geom.computeVertexNormals();
    return geom;
  }

  public setTimePreset(preset: TimePreset): void {
    this.timePreset = preset;
    if (preset === 'morning') this.dayTime = 0.22;
    else if (preset === 'noon') this.dayTime = 0.5;
    else if (preset === 'golden') this.dayTime = 0.74;
    else if (preset === 'night') this.dayTime = 0.96;
  }

  public getTimePreset(): TimePreset {
    return this.timePreset;
  }

  public setShadowQuality(mapSize: number, enabled: boolean): void {
    this.sunLight.castShadow = enabled;
    if (this.sunLight.shadow.mapSize.x !== mapSize) {
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
  }

  public update(dt: number, world: WorldState, camTarget: THREE.Vector3): void {
    this.timeUniform.value += dt;

    if (world.fogDirty) {
      this.fogTexture.needsUpdate = true;
      world.fogDirty = false;
    }

    if (world.terrain.roadDirty || world.terrain.aoDirty) {
      this.packGroundData(world.terrain);
    }

    if (this.timePreset === 'cycle') {
      this.dayTime = (this.dayTime + dt * 0.0055) % 1;
    }

    this.updateLighting(camTarget);
  }

  private updateLighting(camTarget: THREE.Vector3): void {
    const sunAngle = (this.dayTime - 0.22) * Math.PI * 2;
    const sunElevation = Math.sin(sunAngle);
    const sunHoriz = Math.cos(sunAngle);

    const sunDir = new THREE.Vector3(sunHoriz * 0.75, Math.max(-0.18, sunElevation), 0.56).normalize();
    this.sunDirUniform.value.copy(sunDir);

    const snap = 2.0;
    const tx = Math.round(camTarget.x / snap) * snap;
    const tz = Math.round(camTarget.z / snap) * snap;
    this.sunLight.target.position.set(tx, 0, tz);
    this.sunLight.position.set(
      tx + sunDir.x * 112,
      Math.max(18, sunDir.y * 112),
      tz + sunDir.z * 112
    );

    const dayMix = smoothstep(-0.08, 0.26, sunElevation);
    const goldenMix =
      (1 - smoothstep(0.0, 0.44, Math.abs(sunElevation - 0.14))) * smoothstep(-0.1, 0.08, sunElevation);
    this.nightFactor = 1 - dayMix;

    const dayTop = new THREE.Color(0x2867b2);
    const nightTop = new THREE.Color(0x091324);
    const goldHorizon = new THREE.Color(0xe89e64);
    const dayHorizon = new THREE.Color(0xcde2f4);
    const nightHorizon = new THREE.Color(0x132036);

    this.topColorUniform.value.copy(nightTop).lerp(dayTop, dayMix);
    this.horizonColorUniform.value.copy(nightHorizon).lerp(dayHorizon, dayMix).lerp(goldHorizon, goldenMix * 0.7);

    const sunCol = new THREE.Color(0xfff0d4).lerp(new THREE.Color(0xff9c4a), goldenMix * 0.85);
    this.sunColorUniform.value.copy(sunCol);
    this.sunLight.color.copy(sunCol);
    this.sunLight.intensity = lerp(0.18, 2.55, dayMix);
    this.moonLight.intensity = lerp(0.58, 0.12, dayMix);
    this.hemiLight.intensity = lerp(0.32, 0.88, dayMix);
    this.hemiLight.color.copy(new THREE.Color(0x3a5280).lerp(new THREE.Color(0xb8d9f7), dayMix));

    this.fogExp.color.copy(this.horizonColorUniform.value);
    this.fogExp.density = lerp(0.0048, 0.003, dayMix);

    this.skyMesh.position.copy(camTarget);
  }
}
