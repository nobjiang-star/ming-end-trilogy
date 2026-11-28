import {
  LEVEL1_TACTICAL_MAP_URL,
  type CutsceneCameraPose,
  type Level1CutsceneDef,
} from '../shared/level1Campaign';

export interface CutscenePlayerCallbacks {
  onFocusCamera: (pose: CutsceneCameraPose) => void;
  onCutsceneStart: (cutscene: Level1CutsceneDef) => void;
  onCutsceneEnd: (cutscene: Level1CutsceneDef) => void;
}

/**
 * 第一关宽银幕过场动画播放器 & 战役态势舆图弹窗（ADR-054）
 */
export class CutscenePlayer {
  private readonly callbacks: CutscenePlayerCallbacks;
  private overlay: HTMLDivElement | null = null;
  private mapOverlay: HTMLDivElement | null = null;
  private activeCutscene: Level1CutsceneDef | null = null;
  private lineIndex = 0;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(callbacks: CutscenePlayerCallbacks) {
    this.callbacks = callbacks;
  }

  public isPlaying(): boolean {
    return this.activeCutscene !== null;
  }

  public isMapOpen(): boolean {
    return this.mapOverlay !== null;
  }

  public play(cutscene: Level1CutsceneDef): void {
    this.stop(false);
    this.closeTacticalMap();
    this.activeCutscene = cutscene;
    this.lineIndex = 0;
    this.callbacks.onCutsceneStart(cutscene);
    this.renderCutscene();
    this.bindKeys();
  }

  public advance(): void {
    if (!this.activeCutscene) return;
    if (this.lineIndex + 1 < this.activeCutscene.lines.length) {
      this.lineIndex += 1;
      this.renderCutscene();
    } else {
      this.stop(true);
    }
  }

  public skip(): void {
    this.stop(true);
  }

  public stop(notify = true): void {
    const finished = this.activeCutscene;
    this.activeCutscene = null;
    this.lineIndex = 0;
    this.unbindKeys();
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
    if (notify && finished) {
      this.callbacks.onCutsceneEnd(finished);
    }
  }

  public toggleTacticalMap(): void {
    if (this.mapOverlay) {
      this.closeTacticalMap();
    } else {
      this.openTacticalMap();
    }
  }

  public openTacticalMap(): void {
    if (this.mapOverlay) return;
    const wrap = document.createElement('div');
    wrap.className = 'tactical-map-overlay';
    wrap.innerHTML = `
      <div class="tactical-map-dialog woodblock-panel">
        <div class="tactical-map-header">
          <div>
            <div class="tactical-map-title">第一关《先锋渡浑河》战役态势舆图</div>
            <div class="tactical-map-sub">万历四十七年旧历三月初一（公历 1619 年 4 月 14 日）· 960×960m 同源战场坐标</div>
          </div>
          <button type="button" class="tactical-map-close" aria-label="关闭舆图">关闭 (Esc)</button>
        </div>
        <div class="tactical-map-body">
          <img src="${LEVEL1_TACTICAL_MAP_URL}" alt="第一关战役态势舆图" />
        </div>
      </div>
    `;
    const closeBtn = wrap.querySelector('.tactical-map-close') as HTMLButtonElement | null;
    closeBtn?.addEventListener('click', () => this.closeTacticalMap());
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap) this.closeTacticalMap();
    });
    document.body.appendChild(wrap);
    this.mapOverlay = wrap;
  }

  public closeTacticalMap(): void {
    if (this.mapOverlay) {
      this.mapOverlay.remove();
      this.mapOverlay = null;
    }
  }

  public dispose(): void {
    this.stop(false);
    this.closeTacticalMap();
  }

  private renderCutscene(): void {
    const cs = this.activeCutscene;
    if (!cs) return;
    const line = cs.lines[this.lineIndex];
    if (line?.cameraPose) {
      this.callbacks.onFocusCamera(line.cameraPose);
    }

    if (!this.overlay) {
      this.overlay = document.createElement('div');
      this.overlay.className = 'cutscene-overlay';
      document.body.appendChild(this.overlay);
    }

    const isLast = this.lineIndex >= cs.lines.length - 1;
    const dots = cs.lines
      .map(
        (_, idx) =>
          `<span class="cutscene-dot${idx === this.lineIndex ? ' active' : idx < this.lineIndex ? ' done' : ''}"></span>`,
      )
      .join('');

    this.overlay.innerHTML = `
      <div class="cutscene-letterbox-top">
        <div class="cutscene-act-meta">
          <span class="cutscene-act-title">${cs.title}</span>
          <span class="cutscene-act-sub">${cs.subtitle}</span>
          <span class="cutscene-hist-tag">${cs.historicalTag}</span>
        </div>
        <button type="button" class="cutscene-skip-btn">跳过过场 (Esc)</button>
      </div>
      <div class="cutscene-stage">
        <img class="cutscene-art" src="${cs.imageUrl}" alt="${cs.title}" />
        <div class="cutscene-vignette"></div>
      </div>
      <div class="cutscene-letterbox-bottom">
        <div class="cutscene-dialogue-card">
          <div class="cutscene-speaker-row">
            <span class="cutscene-speaker">${line.speaker}</span>
            <span class="cutscene-role">${line.roleTitle}</span>
            <span class="cutscene-line-tag">${line.historicalTag}</span>
          </div>
          <p class="cutscene-text">${line.text}</p>
          <div class="cutscene-footer">
            <div class="cutscene-dots">${dots}</div>
            <button type="button" class="cutscene-next-btn">${isLast ? '投入战局 (Space)' : '下一句 (Space)'}</button>
          </div>
        </div>
      </div>
    `;

    const skipBtn = this.overlay.querySelector('.cutscene-skip-btn') as HTMLButtonElement | null;
    const nextBtn = this.overlay.querySelector('.cutscene-next-btn') as HTMLButtonElement | null;
    skipBtn?.addEventListener('click', () => this.skip());
    nextBtn?.addEventListener('click', () => this.advance());
  }

  private bindKeys(): void {
    this.unbindKeys();
    this.keyHandler = (e: KeyboardEvent) => {
      if (!this.activeCutscene) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.skip();
      } else if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.advance();
      }
    };
    window.addEventListener('keydown', this.keyHandler, true);
  }

  private unbindKeys(): void {
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler, true);
      this.keyHandler = null;
    }
  }
}
