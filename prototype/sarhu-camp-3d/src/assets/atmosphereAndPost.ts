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

/** Single soft smoke column beyond the eastern slope. Its base stays on the hill as the camera orbits. */
export function createDistantCampaignSmoke() {
  const clock = { value: 0 };
  const mat = new THREE.MeshBasicMaterial({
    color: 0x645e5a, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  mat.forceSinglePass = true;
  mat.customProgramCacheKey = () => 'distant-campaign-smoke-v1';
  mat.onBeforeCompile = shader => {
    shader.uniforms.uSmokeTime = clock;
    shader.vertexShader = 'varying vec2 vPlumeUv;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      vPlumeUv = uv;
      vec4 mvPosition = modelViewMatrix * vec4(uv.y * uv.y * 20.0, position.y, 0., 1.);
      mvPosition.x += position.x;
      gl_Position = projectionMatrix * mvPosition;`);
    shader.fragmentShader = `
      uniform float uSmokeTime;
      varying vec2 vPlumeUv;
      float smokeHash(vec2 p) {
        return fract(sin(dot(p, vec2(41.3, 73.9))) * 4375.3);
      }
      float smokeNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(smokeHash(i), smokeHash(i + vec2(1., 0.)), f.x),
                   mix(smokeHash(i + vec2(0., 1.)), smokeHash(i + 1.), f.x), f.y);
      }\n` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphamap_fragment>', `
      vec2 p = vPlumeUv;
      vec2 flow = p * vec2(5., 8.) - vec2(0.0, uSmokeTime * .20);
      float curl = smokeNoise(flow) * .7 + smokeNoise(flow * 2.3) * .3;
      float radius = .08 + p.y * .36;
      float edge = abs(p.x - .5 + (curl - .5) * .20);
      float body = 1. - smoothstep(radius * .15, radius, edge);
      float glow = (1. - smoothstep(.02,.21,p.y)) * (.55 + .45 * curl);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.85,.24,.045),glow);
      diffuseColor.a *= body * smoothstep(0., .08, p.y) * (1. - smoothstep(.40, 1., p.y)) * (.24 + .54 * curl);
    `);
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(36, 62, 1, 8).translate(0, 31, 0), mat);
  mesh.name = 'jilin_distant_smoke';
  // The shader moves the top downwind beyond the CPU plane bounds.
  mesh.frustumCulled = false;
  mesh.userData.excludeFromAO = true;
  mesh.visible = false;
  return { mesh, update(timeSec: number, act: number) {
    mesh.visible = act >= 1;
    clock.value = timeSec;
  } };
}

/**
 * 幂等注入「距离空气透视雾 + 河谷低空轻霭」着色器补丁。
 * 前景 0–75m 保持通透清晰以保证战阵可读性，远景山岭与河谷低凹处逐层融入初春淡霭。
 * 必须在任何场景材质首次编译/渲染前调用。
 */
export function installHeightFogShaderPatch(): void {
  if (heightFogPatched) return;
  heightFogPatched = true;

  THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG
\tvarying float vFogDepth;
\tvarying float vFogWorldY;
#endif`;

  THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
\tvFogDepth = - mvPosition.z;
\tvFogWorldY = cameraPosition.y + dot( viewMatrix[ 1 ].xyz, mvPosition.xyz );
#endif`;

  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
\tuniform vec3 fogColor;
\tvarying float vFogDepth;
\tvarying float vFogWorldY;
\t#ifdef FOG_EXP2
\t\tuniform float fogDensity;
\t#else
\t\tuniform float fogNear;
\t\tuniform float fogFar;
\t#endif
#endif`;

  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
\t#ifdef FOG_EXP2
\t\tfloat distFog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
\t\tfloat heightFactor = exp( - max( 0.0, vFogWorldY + 3.8 ) * 0.068 );
\t\tfloat distMask = smoothstep( 64.0, 460.0, vFogDepth );
\t\tfloat heightFog = heightFactor * distMask * clamp( fogDensity * 210.0, 0.0, 0.46 );
\t\tfloat fogFactor = clamp( 1.0 - ( 1.0 - distFog ) * ( 1.0 - heightFog ), 0.0, 0.90 );
\t#else
\t\tfloat fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
\t#endif
\tvec3 valleyMistColor = mix( fogColor, fogColor * vec3( 1.03, 1.02, 0.98 ), 0.35 );
\tgl_FragColor.rgb = mix( gl_FragColor.rgb, valleyMistColor, fogFactor );
#endif`;
}

export interface IblEnvironmentHandle {
  envRT: THREE.WebGLRenderTarget;
  texture: THREE.Texture;
  dispose: () => void;
}

/**
 * 程序化生成辽东初春阴天雪野 IBL（HDR 线性空间供 PMREM 预滤波，避免塑料漫反射与金属发黑）
 */
export function createLiaodongOvercastEnvironment(
  renderer: THREE.WebGLRenderer,
  sunDir: THREE.Vector3 = MORNING_SUN_DIR,
): IblEnvironmentHandle {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(40, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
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
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;

        // 线性空间中的冷灰阴天穹顶 -> 雾灰地平 -> 冻土残雪地面反射
        vec3 zenithCol = vec3(0.20, 0.27, 0.36);
        vec3 cloudCol  = vec3(0.42, 0.48, 0.54);
        vec3 horizCol  = vec3(0.68, 0.70, 0.72);
        vec3 groundEarth = vec3(0.14, 0.12, 0.095);
        vec3 groundSnow  = vec3(0.32, 0.35, 0.38);

        vec3 col;
        if (y >= 0.0) {
          float tMid = smoothstep(0.0, 0.38, y);
          float tTop = smoothstep(0.32, 0.95, y);
          col = mix(horizCol, cloudCol, tMid);
          col = mix(col, zenithCol, tTop);

          // 柔和多层阴云明暗条带（让铁盔与水面产生自然天光变化）
          float band1 = sin(d.x * 5.2 + d.z * 3.1) * 0.5 + 0.5;
          float band2 = cos(d.z * 7.8 - d.x * 4.4) * 0.5 + 0.5;
          float cloudMod = mix(0.88, 1.15, band1 * 0.6 + band2 * 0.4);
          col *= mix(1.0, cloudMod, smoothstep(0.05, 0.6, y));
        } else {
          float gT = smoothstep(0.0, -0.45, y);
          vec3 groundBounce = mix(groundSnow, groundEarth, 0.48);
          col = mix(horizCol * 0.76, groundBounce, gT);
        }

        // 柔和低角度晨光散射光晕（为金属盔甲提供方向高光而不产生刺眼水斑）
        float sunCos = max(0.0, dot(d, uSunDir));
        float sunHalo = pow(sunCos, 6.0) * 0.55 + pow(sunCos, 32.0) * 0.95;
        float sunDisc = smoothstep(0.992, 0.9985, sunCos) * 1.35;
        vec3 sunWarm = vec3(1.0, 0.86, 0.68);
        col += sunWarm * (sunHalo + sunDisc);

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

/**
 * 探测 public/hdri/manifest.json；若用户已放入 CC0 .hdr 文件，则热加载为 PMREM 环境贴图。
 * manifest 默认 file=null 时静默跳过，保证 0 个 404 与 0 个控制台异常。
 */
export async function tryLoadManifestHdri(
  renderer: THREE.WebGLRenderer,
  onLoaded: (rt: THREE.WebGLRenderTarget) => void,
): Promise<void> {
  try {
    const resp = await fetch('./hdri/manifest.json', { cache: 'no-cache' });
    if (!resp.ok) return;
    const data = (await resp.json()) as HdriManifest;
    const filename = typeof data?.file === 'string' ? data.file.trim() : '';
    if (!filename) return;

    const loader = new RGBELoader();
    const hdrTex = await loader.loadAsync(`./hdri/${filename}`);
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromEquirectangular(hdrTex);
    hdrTex.dispose();
    pmrem.dispose();
    onLoaded(envRT);
  } catch {
    // 外置 HDRI 可选：加载失败时保持程序化辽东阴天 IBL
  }
}

export interface EnhancedSkyHandle {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  applyAtmosphere: (
    fogColor: THREE.Color,
    windSandIntensity: number,
    nightTorchIntensity: number,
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
  ): void => {
    uniforms.uHorizonColor.value.copy(fogColor);

    uniforms.uMidColor.value
      .copy(dayMid)
      .lerp(sandMid, windSandIntensity * 0.72)
      .lerp(nightMid, nightTorchIntensity * 0.92);

    uniforms.uZenithColor.value
      .copy(dayZenith)
      .lerp(sandZenith, windSandIntensity * 0.72)
      .lerp(nightZenith, nightTorchIntensity * 0.94);

    uniforms.uSunColor.value
      .copy(daySun)
      .lerp(sandSun, windSandIntensity * 0.7)
      .lerp(nightSun, nightTorchIntensity * 0.85);

    uniforms.uSunGlowStrength.value =
      0.42 * (1 - windSandIntensity * 0.35 - nightTorchIntensity * 0.72);
    uniforms.uCloudContrast.value = 0.14 * (1 - nightTorchIntensity * 0.5);
    uniforms.uBrightness.value = Math.max(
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
