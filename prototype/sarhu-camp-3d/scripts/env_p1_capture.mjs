import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import fs from 'fs';
import path from 'path';

const OUT = '/workspace/p1-fort-glb-wire';
const LOGS = '/workspace/1619-p1-fort-glb/logs';
// hud=0：应用自身在 applyUrlQueryParams 把 #hud-root display:none（含顶栏/部队栏/指令栏/小地图/世界旗帜）
const URL = process.env.SARHU_URL || 'http://127.0.0.1:5173/?scenario=sarhu&hud=0&cutscene=0';
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(LOGS, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.setDefaultTimeout(180000);

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => !!window.__SARHU_DEMO__ && !!document.getElementById('scene-canvas'),
  { timeout: 90000 },
);
await page.waitForTimeout(1500);

const enterSelectors = [
  'button:has-text("进入第一关战役")',
  'text=进入第一关战役',
  '[data-action="enter-sarhu"]',
  '[data-action="start-sarhu"]',
  'button:has-text("进入第一关")',
];
for (const sel of enterSelectors) {
  const loc = page.locator(sel).first();
  if (await loc.count()) {
    try {
      await loc.click({ timeout: 3000 });
      console.log('clicked', sel);
      break;
    } catch (e) {
      console.log('click fail', sel, String(e).slice(0, 120));
    }
  }
}

for (let i = 0; i < 12; i++) {
  const overlay = await page.locator('.cutscene-overlay').count();
  const chooser = await page.locator('text=进入第一关战役').count();
  if (!overlay && !chooser) break;
  if (chooser) {
    await page.locator('text=进入第一关战役').first().click({ timeout: 2000 }).catch(() => {});
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  await page.keyboard.press('Space');
  await page.waitForTimeout(350);
}

// Wait for env glb hot-load (InstancedMesh envP1HotLoaded)
await page.waitForTimeout(2500);
const hot = await page.evaluate(async () => {
  const start = performance.now();
  while (performance.now() - start < 20000) {
    const demo = window.__SARHU_DEMO__;
    const scene = demo?.getScene?.() || demo?.scene || null;
    let hotCount = 0;
    let settlement = false;
    let yard = false;
    const root = scene;
    if (root?.traverse) {
      root.traverse((o) => {
        if (o.name === 'sarhu_env_p1_settlement') settlement = true;
        if (o.name === 'sarhu_env_p1_jiefan_yard') yard = true;
        if (o.userData?.envP1HotLoaded) hotCount += 1;
      });
    }
    if (settlement && yard && hotCount >= 6) {
      return { ok: true, hotCount, settlement, yard, ms: performance.now() - start };
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  // Fallback probe via renderer scene if exposed differently
  let info = { ok: false, hotCount: 0, settlement: false, yard: false };
  try {
    const demo = window.__SARHU_DEMO__;
    info.keys = Object.keys(demo || {}).slice(0, 40);
  } catch {}
  return info;
});
console.log('hot-load wait', hot);

// 彻底隐藏 DOM 叠层（display:none），不再只降透明度
const hidden = await page.evaluate(() => {
  const sels = ['#hud-root', '#selection-box', '.cutscene-overlay', '[class*="hud-"]', '.world-banners-layer'];
  const report = [];
  for (const sel of sels) {
    document.querySelectorAll(sel).forEach((el) => {
      el.style.setProperty('display', 'none', 'important');
      el.style.setProperty('visibility', 'hidden', 'important');
    });
    report.push([sel, document.querySelectorAll(sel).length]);
  }
  // 列出仍可见的非 canvas 覆盖层
  const visible = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el.tagName === 'CANVAS' && el.id === 'scene-canvas') continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0 || r.height === 0) continue;
    if (el.closest('#hud-root')) continue;
    if (el.id === 'app') continue;
    visible.push(`${el.tagName}#${el.id}.${String(el.className || '')}`);
  }
  return { report, visibleOutsideHud: visible };
});
console.log('hidden overlays', JSON.stringify(hidden));

async function shot(name, x, z, dist, yaw, pitch) {
  await page.evaluate(
    ({ x, z, dist, yaw, pitch }) => {
      window.__SARHU_DEMO__.setCamera(x, z, dist, yaw, pitch);
    },
    { x, z, dist, yaw, pitch },
  );
  await page.waitForTimeout(2200);
  const meta = await page.evaluate(() => ({
    fps: window.__SARHU_DEMO__.getFps?.() ?? null,
    act: window.__SARHU_DEMO__.getState?.()?.campaignAct ?? null,
    hasChooser: !!document.body.innerText.includes('进入第一关战役'),
  }));
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, type: 'png', timeout: 180000 });
  fs.copyFileSync(file, path.join(LOGS, name));
  console.log('wrote', file, meta);
  return file;
}

// 俯角 = pitch（弧度，距水平面）；29° ≈ 0.506 rad，落在 27–31°
const PITCH = 0.506;
const shots = [
  // midnear A：河口空屯 ford+(36,-36) ≈ (-124.67,-10)；相机在簇东南外侧朝西北，营寨落左侧边缘
  ['env_p1_ad_gate_midnear_a.png', -124.67, -10, 22, 2.356, PITCH],
  // midnear B：界藩料场与石料堆中点 (269, 11)，人字架双柱/横梁/垂绳 + 石料堆
  ['env_p1_ad_gate_midnear_b.png', 269, 11, 22, 3.6, PITCH],
  // 河沿屯：中心 ≈ (-220, 117)
  ['env_p1_ad_gate_midnear_riverside.png', -220, 117, 32, -0.6, PITCH],
];
const files = [];
for (const [name, x, z, dist, yaw, pitch] of shots) {
  files.push(await shot(name, x, z, dist, yaw, pitch));
}

await browser.close();
console.log('DONE', files);
