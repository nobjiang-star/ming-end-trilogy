/**
 * 模块：atmosphereAndPost（第 1 阶段：初春阴天 IBL、河谷高度雾、低角度晨光苍穹与 GTAO+调色+SMAA 后期链）
 */
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import type { PerformanceTier } from '../shared/contracts';

/** 1619 年 4 月辽东午后偏斜春光方向（约 25° 高度角，东南偏南/东侧照亮铁背山与萨尔浒山坡面层次） */
export const MORNING_SUN_DIR = new THREE.Vector3(154, 78, 96).normalize();

let heightFogPatched = false;

/** 河谷指数高度雾锁定参数（2026-12-05 返工收光锁定：地形 + 军阵 MeshStandardMaterial onBeforeCompile） */
export const VALLEY_HEIGHT_FOG_CONFIG = {
  color: 0x7a8894,
  density: 0.00130,
  baseY: 2.0,
  falloff: 0.085,
  mixCap: 0.82,
} as const;

/**
 * 将河谷指数高度雾注入 MeshStandardMaterial 的 onBeforeCompile 着色器（兼容普通 Mesh 与 InstancedMesh / VAT）。
 */
export function injectValleyHeightFogShader(
  shader: THREE.WebGLProgramParametersWithUniforms,
  enabledUniform: { value: number } = { value: 1.0 },
): void {
  shader.uniforms.uValleyFogColor = { value: new THREE.Color(VALLEY_HEIGHT_FOG_CONFIG.color) };
  shader.uniforms.uValleyFogDensity = { value: VALLEY_HEIGHT_FOG_CONFIG.density };
  shader.uniforms.uValleyFogBaseY = { value: VALLEY_HEIGHT_FOG_CONFIG.baseY };
  shader.uniforms.uValleyFogFalloff = { value: VALLEY_HEIGHT_FOG_CONFIG.falloff };
  shader.uniforms.uValleyFogMixCap = { value: VALLEY_HEIGHT_FOG_CONFIG.mixCap };
  shader.uniforms.uValleyFogEnabled = enabledUniform;

  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec3 vValleyFogWorldPos;`,
    )
    .replace(
      '#include <fog_vertex>',
      `#include <fog_vertex>
vec4 vfLocalPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  vfLocalPos = instanceMatrix * vfLocalPos;
#endif
vValleyFogWorldPos = ( modelMatrix * vfLocalPos ).xyz;`,
    );

  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
uniform vec3 uValleyFogColor;
uniform float uValleyFogDensity;
uniform float uValleyFogBaseY;
uniform float uValleyFogFalloff;
uniform float uValleyFogMixCap;
uniform float uValleyFogEnabled;
varying vec3 vValleyFogWorldPos;`,
    )
    .replace(
      '#include <fog_fragment>',
      `#include <fog_fragment>
if ( uValleyFogEnabled > 0.5 ) {
  float vfDist = length( vValleyFogWorldPos - cameraPosition );
  float vfHeight = max( 0.0, vValleyFogWorldPos.y - uValleyFogBaseY );
  float vfExp = exp( -vfHeight * uValleyFogFalloff );
  float vfFactor = clamp( ( 1.0 - exp( -uValleyFogDensity * vfDist ) ) * vfExp, 0.0, uValleyFogMixCap );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, uValleyFogColor, vfFactor );
}`,
    );
}

/**
 * 幂等注入远距空气透视底雾着色器补丁（河谷指数高度雾由地形与军阵 MeshStandardMaterial 的 onBeforeCompile 承担）。
 * 必须在任何场景材质首次编译/渲染前调用。
 */
export function installHeightFogShaderPatch(): void {
  if (heightFogPatched) return;
  heightFogPatched = true;

  THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG
\tvarying float vFogDepth;
#endif`;

  THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
\tvFogDepth = - mvPosition.z;
#endif`;

  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
\tuniform vec3 fogColor;
\tvarying float vFogDepth;
\t#ifdef FOG_EXP2
\t\tuniform float fogDensity;
\t#else
\t\tuniform float fogNear;
\t\tuniform float fogFar;
\t#endif
#endif`;

  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
\t#ifdef FOG_EXP2
\t\tfloat fogFactor = clamp( 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth ), 0.0, 0.90 );
\t#else
\t\tfloat fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
\t#endif
\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;
}

export interface IblEnvironmentHandle {
  envRT: THREE.WebGLRenderTarget;
  texture: THREE.Texture;
  equirect?: THREE.DataTexture;
  dispose: () => void;
}

export type IblEnvironmentMood = 'sarhu' | 'training_overcast';

/**
 * 程序化生成辽东初春阴天雪野 IBL（HDR 线性空间供 PMREM 预滤波，避免塑料漫反射与金属发黑）
 */
export function createLiaodongOvercastEnvironment(
  renderer: THREE.WebGLRenderer,
  sunDir: THREE.Vector3 = MORNING_SUN_DIR,
  mood: IblEnvironmentMood = 'sarhu',
): IblEnvironmentHandle {
  const isTrainingOvercast = mood === 'training_overcast';
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(40, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenithCol: {
        value: isTrainingOvercast
          ? new THREE.Vector3(0.08, 0.12, 0.19)
          : new THREE.Vector3(0.20, 0.27, 0.36),
      },
      uCloudCol: {
        value: isTrainingOvercast
          ? new THREE.Vector3(0.18, 0.24, 0.34)
          : new THREE.Vector3(0.42, 0.48, 0.54),
      },
      uHorizCol: {
        value: isTrainingOvercast
          ? new THREE.Vector3(0.32, 0.39, 0.48)
          : new THREE.Vector3(0.68, 0.70, 0.72),
      },
      uGroundEarth: {
        value: isTrainingOvercast
          ? new THREE.Vector3(0.055, 0.058, 0.068)
          : new THREE.Vector3(0.14, 0.12, 0.095),
      },
      uGroundSnow: {
        value: isTrainingOvercast
          ? new THREE.Vector3(0.16, 0.20, 0.26)
          : new THREE.Vector3(0.32, 0.35, 0.38),
      },
      uSunWarm: {
        value: isTrainingOvercast
          ? new THREE.Vector3(0.68, 0.75, 0.86)
          : new THREE.Vector3(1.0, 0.86, 0.68),
      },
      uSunHaloScale: { value: isTrainingOvercast ? 0.52 : 1.0 },
      uSunDiscScale: { value: isTrainingOvercast ? 0.34 : 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uZenithCol;
      uniform vec3 uCloudCol;
      uniform vec3 uHorizCol;
      uniform vec3 uGroundEarth;
      uniform vec3 uGroundSnow;
      uniform vec3 uSunWarm;
      uniform float uSunHaloScale;
      uniform float uSunDiscScale;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;

        vec3 col;
        if (y >= 0.0) {
          float tMid = smoothstep(0.0, 0.38, y);
          float tTop = smoothstep(0.32, 0.95, y);
          col = mix(uHorizCol, uCloudCol, tMid);
          col = mix(col, uZenithCol, tTop);

          // 柔和多层阴云明暗条带（让铁盔与水面产生自然天光变化）
          float band1 = sin(d.x * 5.2 + d.z * 3.1) * 0.5 + 0.5;
          float band2 = cos(d.z * 7.8 - d.x * 4.4) * 0.5 + 0.5;
          float cloudMod = mix(0.88, 1.15, band1 * 0.6 + band2 * 0.4);
          col *= mix(1.0, cloudMod, smoothstep(0.05, 0.6, y));
        } else {
          float gT = smoothstep(0.0, -0.45, y);
          vec3 groundBounce = mix(uGroundSnow, uGroundEarth, 0.48);
          col = mix(uHorizCol * 0.76, groundBounce, gT);
        }

        // 柔和低角度晨光散射光晕（为金属盔甲提供方向高光而不产生刺眼水斑）
        float sunCos = max(0.0, dot(d, uSunDir));
        float sunHalo = (pow(sunCos, 6.0) * 0.55 + pow(sunCos, 32.0) * 0.95) * uSunHaloScale;
        float sunDisc = smoothstep(0.992, 0.9985, sunCos) * 1.35 * uSunDiscScale;
        col += uSunWarm * (sunHalo + sunDisc);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const dome = new THREE.Mesh(geo, mat);
  envScene.add(dome);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromScene(envScene, 0.035);

  geo.dispose();
  mat.dispose();
  pmrem.dispose();

  return {
    envRT,
    texture: envRT.texture,
    dispose: () => {
      envRT.dispose();
    },
  };
}

interface HdriManifest {
  file?: string | null;
}

export interface ManifestHdriLoadStatus {
  url: string;
  httpOk: boolean;
  decodeOk: boolean;
  fallback: boolean;
  width?: number;
  format?: string;
  attached: boolean;
}

/**
 * 探测 public/hdri/manifest.json；若已配置 CC0 .hdr 文件，先 HEAD 探测再以 RGBELoader 热加载，
 * 通过 PMREMGenerator 预滤波为环境贴图并保留源 equirect 贴图交给调用方做天空盒与统一释放。
 * manifest 默认 file=null 时静默跳过；任何失败路径均不抛异常、不输出 console.error，回退程序化 IBL。
 */
export async function tryLoadManifestHdri(
  renderer: THREE.WebGLRenderer,
  onLoaded?: (rt: THREE.WebGLRenderTarget, equirect?: THREE.DataTexture) => boolean | void,
): Promise<ManifestHdriLoadStatus> {
  let url = '';
  try {
    const resp = await fetch('./hdri/manifest.json', { cache: 'no-cache' });
    if (!resp.ok) {
      console.info(`[IBL] manifest.json unavailable (HTTP ${resp.status}); using procedural overcast IBL.`);
      return {
        url: './hdri/manifest.json',
        httpOk: false,
        decodeOk: false,
        fallback: true,
        attached: false,
      };
    }
    const data = (await resp.json()) as HdriManifest;
    const filename = typeof data?.file === 'string' ? data.file.trim() : '';
    if (!filename) {
      return {
        url: '',
        httpOk: false,
        decodeOk: false,
        fallback: true,
        attached: false,
      };
    }

    url = `./hdri/${filename}`;
    const headResp = await fetch(url, { method: 'HEAD', cache: 'no-cache' });
    if (!headResp.ok) {
      console.info(`[IBL] HDRI probe failed (HTTP ${headResp.status}) for ${url}; using procedural overcast IBL.`);
      return {
        url,
        httpOk: false,
        decodeOk: false,
        fallback: true,
        attached: false,
      };
    }

    let hdrTex: THREE.DataTexture;
    try {
      const loader = new RGBELoader();
      hdrTex = await loader.loadAsync(url);
    } catch (err) {
      console.info(`[IBL] HDRI decode failed for ${url}; using procedural overcast IBL.`, err);
      return {
        url,
        httpOk: true,
        decodeOk: false,
        fallback: true,
        attached: false,
      };
    }

    if (hdrTex.mapping !== THREE.EquirectangularReflectionMapping) {
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
    }

    const pmrem = new THREE.PMREMGenerator(renderer);
    let envRT: THREE.WebGLRenderTarget;
    try {
      pmrem.compileEquirectangularShader();
      envRT = pmrem.fromEquirectangular(hdrTex);
    } catch (err) {
      pmrem.dispose();
      hdrTex.dispose();
      console.info(`[IBL] HDRI PMREM generation failed for ${url}; using procedural overcast IBL.`, err);
      return {
        url,
        httpOk: true,
        decodeOk: false,
        fallback: true,
        attached: false,
      };
    }
    pmrem.dispose();

    const img = hdrTex.image as { width?: number } | undefined;
    const width = typeof img?.width === 'number' ? img.width : undefined;
    const typeLabel =
      hdrTex.type === THREE.HalfFloatType
        ? 'HalfFloat'
        : hdrTex.type === THREE.FloatType
          ? 'Float'
          : String(hdrTex.type);
    const format = `RGBE/${typeLabel}`;

    let attached = false;
    if (onLoaded) {
      attached = Boolean(onLoaded(envRT, hdrTex));
    } else {
      envRT.dispose();
      hdrTex.dispose();
    }

    return {
      url,
      httpOk: true,
      decodeOk: true,
      fallback: false,
      width,
      format,
      attached,
    };
  } catch (err) {
    console.info(`[IBL] HDRI load aborted for ${url || './hdri/manifest.json'}; using procedural overcast IBL.`, err);
    return {
      url: url || './hdri/manifest.json',
      httpOk: false,
      decodeOk: false,
      fallback: true,
      attached: false,
    };
  }
}

export interface SkyAtmosphereOverrides {
  midColor?: THREE.Color;
  zenithColor?: THREE.Color;
  sunColor?: THREE.Color;
  sunGlowStrength?: number;
  cloudContrast?: number;
  brightness?: number;
}

export interface EnhancedSkyHandle {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  applyAtmosphere: (
    fogColor: THREE.Color,
    windSandIntensity: number,
    nightTorchIntensity: number,
    overrides?: SkyAtmosphereOverrides,
  ) => void;
}

/**
 * 升级版初春苍穹着色器：与地平雾色无缝衔接，包含低角度晨光散射与薄云层次
 */
export function createEnhancedEarlySpringSky(
  sunDir: THREE.Vector3 = MORNING_SUN_DIR,
): EnhancedSkyHandle {
  const geo = new THREE.SphereGeometry(1320, 36, 24);

  const uniforms = {
    uSunDir: { value: sunDir.clone().normalize() },
    uHorizonColor: { value: new THREE.Color('#c2c8cc') },
    uMidColor: { value: new THREE.Color('#889cae') },
    uZenithColor: { value: new THREE.Color('#4b627b') },
    uSunColor: { value: new THREE.Color('#ffe4ba') },
    uSunGlowStrength: { value: 0.46 },
    uCloudContrast: { value: 0.16 },
    uBrightness: { value: 1.0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uHorizonColor;
      uniform vec3 uMidColor;
      uniform vec3 uZenithColor;
      uniform vec3 uSunColor;
      uniform float uSunGlowStrength;
      uniform float uCloudContrast;
      uniform float uBrightness;
      varying vec3 vWorldDir;

      void main() {
        vec3 d = normalize(vWorldDir);
        float y = d.y;

        vec3 skyCol;
        if (y >= 0.0) {
          float tMid = smoothstep(0.0, 0.32, y);
          float tTop = smoothstep(0.28, 0.92, y);
          skyCol = mix(uHorizonColor, uMidColor, tMid);
          skyCol = mix(skyCol, uZenithColor, tTop);

          // 高空薄云丝带
          float w1 = sin(d.x * 6.5 + d.z * 2.8) * 0.5 + 0.5;
          float w2 = cos(d.z * 9.2 - d.x * 5.1) * 0.5 + 0.5;
          float cloudMask = smoothstep(0.06, 0.55, y) * (w1 * 0.58 + w2 * 0.42);
          skyCol = mix(skyCol, skyCol * (1.0 + uCloudContrast), cloudMask);

          // 晨光透射薄雾光晕
          float sunDot = max(0.0, dot(d, uSunDir));
          float halo = pow(sunDot, 10.0) * 0.42 + pow(sunDot, 72.0) * 0.85;
          skyCol += uSunColor * halo * uSunGlowStrength;
        } else {
          skyCol = mix(uHorizonColor, uHorizonColor * 0.58, smoothstep(0.0, -0.35, y));
        }

        skyCol *= uBrightness;
        gl_FragColor = vec4(skyCol, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'enhanced_early_spring_sky';
  mesh.userData.excludeFromAO = true;

  const dayMid = new THREE.Color('#8699ab');
  const dayZenith = new THREE.Color('#4f647c');
  const sandMid = new THREE.Color('#8b785c');
  const sandZenith = new THREE.Color('#665845');
  const nightMid = new THREE.Color('#1a2434');
  const nightZenith = new THREE.Color('#0f1622');
  const daySun = new THREE.Color('#ffe5be');
  const sandSun = new THREE.Color('#d8a060');
  const nightSun = new THREE.Color('#788fb8');

  const applyAtmosphere = (
    fogColor: THREE.Color,
    windSandIntensity: number,
    nightTorchIntensity: number,
    overrides?: SkyAtmosphereOverrides,
  ): void => {
    uniforms.uHorizonColor.value.copy(fogColor);

    if (overrides?.midColor) {
      uniforms.uMidColor.value.copy(overrides.midColor);
    } else {
      uniforms.uMidColor.value
        .copy(dayMid)
        .lerp(sandMid, windSandIntensity * 0.72)
        .lerp(nightMid, nightTorchIntensity * 0.92);
    }

    if (overrides?.zenithColor) {
      uniforms.uZenithColor.value.copy(overrides.zenithColor);
    } else {
      uniforms.uZenithColor.value
        .copy(dayZenith)
        .lerp(sandZenith, windSandIntensity * 0.72)
        .lerp(nightZenith, nightTorchIntensity * 0.94);
    }

    if (overrides?.sunColor) {
      uniforms.uSunColor.value.copy(overrides.sunColor);
    } else {
      uniforms.uSunColor.value
        .copy(daySun)
        .lerp(sandSun, windSandIntensity * 0.7)
        .lerp(nightSun, nightTorchIntensity * 0.85);
    }

    uniforms.uSunGlowStrength.value =
      overrides?.sunGlowStrength ??
      0.42 * (1 - windSandIntensity * 0.35 - nightTorchIntensity * 0.72);
    uniforms.uCloudContrast.value =
      overrides?.cloudContrast ?? 0.14 * (1 - nightTorchIntensity * 0.5);
    uniforms.uBrightness.value =
      overrides?.brightness ??
      Math.max(
        0.26,
        1.0 - windSandIntensity * 0.16 - nightTorchIntensity * 0.68,
      );
  };

  return { mesh, mat, applyAtmosphere };
}

/**
 * 定制战场 GTAOPass：
 *  1. G-Buffer 阶段排除精灵、水面、树叶平面片、天空球，消除黑色方形 AO 块；
 *  2. 支持按画质档位缩放到 0.5x / 0.75x 分辨率计算 AO，再双线性融合回全分辨率画面。
 */
export class BattlefieldGTAOPass extends GTAOPass {
  private aoScale = 0.5;
  private fullWidth = 512;
  private fullHeight = 512;

  constructor(scene: THREE.Scene, camera: THREE.Camera, width: number, height: number) {
    super(scene, camera, Math.max(64, Math.round(width * 0.5)), Math.max(64, Math.round(height * 0.5)));
    this.fullWidth = Math.max(1, Math.round(width));
    this.fullHeight = Math.max(1, Math.round(height));
    this.output = GTAOPass.OUTPUT.Default;
    this.blendIntensity = 0.62;

    this.updateGtaoMaterial({
      radius: 2.1,
      distanceExponent: 1.55,
      thickness: 1.8,
      distanceFallOff: 1.0,
      scale: 1.12,
      samples: 9,
    });

    this.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 6,
      radiusExponent: 2,
      rings: 2,
      samples: 8,
    });
  }

  public setAoScale(scale: number): void {
    const clamped = Math.max(0.25, Math.min(1.0, scale));
    if (Math.abs(clamped - this.aoScale) < 0.01) return;
    this.aoScale = clamped;
    this.setSize(this.fullWidth, this.fullHeight);
  }

  public override overrideVisibility(): void {
    super.overrideVisibility();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Sprite || obj.userData?.excludeFromAO === true) {
        obj.visible = false;
      }
    });
  }

  public override setSize(width: number, height: number): void {
    this.fullWidth = Math.max(1, Math.round(width));
    this.fullHeight = Math.max(1, Math.round(height));
    const sw = Math.max(64, Math.round(this.fullWidth * this.aoScale));
    const sh = Math.max(64, Math.round(this.fullHeight * this.aoScale));
    super.setSize(sw, sh);
  }
}

/**
 * 线性 HDR 空间克制冷灰调色与轻暗角（位于 OutputPass ACESFilmic 之前）
 */
export const ColorGradingShader = {
  name: 'SarhuColorGradingShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSaturation: { value: 0.89 },
    uContrast: { value: 1.03 },
    uShadowTint: { value: new THREE.Vector3(0.95, 0.975, 1.04) },
    uHighlightTint: { value: new THREE.Vector3(1.04, 1.01, 0.96) },
    uVignetteStrength: { value: 0.16 },
    uVignetteRadius: { value: 0.86 },
    uNightMix: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSaturation;
    uniform float uContrast;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uVignetteStrength;
    uniform float uVignetteRadius;
    uniform float uNightMix;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = max(tex.rgb, vec3(0.0));

      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));

      // 克制冷暖分离着色：暗部略偏冷青，亮部保留晨光微暖
      float hiWeight = smoothstep(0.18, 0.85, luma);
      vec3 tint = mix(uShadowTint, uHighlightTint, hiWeight);
      col *= mix(tint, vec3(1.0), uNightMix * 0.45);

      // 围绕中灰的温和对比度（限制在非过曝域）
      vec3 midPivot = vec3(0.18);
      col = max(vec3(0.0), midPivot + (col - midPivot) * uContrast);

      // 克制降饱和（军服暗朱红与靛蓝保持克制写实）
      float postLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(postLuma), col, uSaturation);

      // 柔和径向暗角（入夜时减弱避免四周死黑）
      vec2 centered = vUv - vec2(0.5);
      float dist = length(centered) * 1.4142;
      float vig = smoothstep(uVignetteRadius * 0.55, uVignetteRadius * 1.18, dist);
      float vigStrength = uVignetteStrength * (1.0 - uNightMix * 0.45);
      col *= 1.0 - vig * vigStrength;

      gl_FragColor = vec4(col, tex.a);
    }
  `,
};

export interface PostPipelineConfig {
  tier: PerformanceTier;
  width: number;
  height: number;
  dpr: number;
  disablePost: boolean;
  disableGtao: boolean;
  forcePost?: boolean;
}

/**
 * 后期管线总控：RenderPass -> BattlefieldGTAOPass -> ColorGrading -> OutputPass (ACES+sRGB) -> SMAAPass
 * 默认全部档位均走硬件 MSAA + ACES 原生前向直出（单 Pass 最高性能），仅明确传入 ?post=1 且 ultra 档时启用 EffectComposer。
 */
export class BattlePostPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly gtaoPass: BattlefieldGTAOPass;
  private readonly gradePass: ShaderPass;
  private readonly outputPass: OutputPass;
  private readonly smaaPass: SMAAPass;

  private useComposer = false;
  private lastDpr = 1;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    onAsyncResourceReady: () => void,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.lastDpr = renderer.getPixelRatio();

    const size = renderer.getSize(new THREE.Vector2());
    const initW = Math.max(1, size.width);
    const initH = Math.max(1, size.height);

    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(scene, camera);
    this.gtaoPass = new BattlefieldGTAOPass(scene, camera, initW, initH);
    this.gtaoPass.enabled = false;
    this.gradePass = new ShaderPass(ColorGradingShader);
    this.outputPass = new OutputPass();
    this.smaaPass = new SMAAPass(
      Math.max(1, Math.round(initW * this.lastDpr)),
      Math.max(1, Math.round(initH * this.lastDpr)),
    );

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.gtaoPass);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.smaaPass);

    // 监控 SMAAPass 内置 area/search data-URI 图片异步解码完成，避免首帧暂停时缺失 SMAA LUT
    const hookAsyncTex = (tex: THREE.Texture) => {
      const img = tex.image as HTMLImageElement | undefined;
      if (!img) return;
      if (img.complete) {
        onAsyncResourceReady();
      } else {
        img.addEventListener('load', () => onAsyncResourceReady(), { once: true });
      }
    };
    hookAsyncTex(this.smaaPass.areaTexture);
    hookAsyncTex(this.smaaPass.searchTexture);
  }

  public applyConfig(cfg: PostPipelineConfig): void {
    const enabled = cfg.tier === 'ultra' && !cfg.disablePost && Boolean(cfg.forcePost);
    this.useComposer = enabled;

    if (enabled) {
      this.gtaoPass.enabled = !cfg.disableGtao;
      if (this.gtaoPass.enabled) {
        this.gtaoPass.setAoScale(0.65);
        this.gtaoPass.blendIntensity = 0.56;
        this.gtaoPass.updateGtaoMaterial({ samples: 10 });
        this.gtaoPass.updatePdMaterial({ samples: 10 });
      }
      this.setSize(cfg.width, cfg.height, cfg.dpr);
    } else {
      this.gtaoPass.enabled = false;
    }
  }

  public setSize(width: number, height: number, dpr: number): void {
    if (!this.useComposer) return;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (Math.abs(dpr - this.lastDpr) > 1e-4) {
      this.lastDpr = dpr;
      this.composer.setPixelRatio(dpr);
    }
    this.composer.setSize(w, h);
  }

  public setNightMix(nightMix: number): void {
    const u = this.gradePass.uniforms as Record<string, THREE.IUniform<unknown>>;
    if (u.uNightMix) {
      u.uNightMix.value = Math.max(0, Math.min(1, nightMix));
    }
  }

  public render(): void {
    if (this.useComposer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    this.renderPass.dispose();
    this.gtaoPass.dispose();
    this.gradePass.dispose();
    this.outputPass.dispose();
    this.smaaPass.dispose();
    this.composer.dispose();
  }
}
