import './hud.css';
import type { GameController, TrainGameStateSnapshot } from '../core/GameController';
import type { StageId, ThrottleLevel, TrainConsistId } from '../core/types';
import type { CameraModeId } from '../renderer/CameraDirector';
import { ALL_STAGE_IDS } from '../stages/StageManager';
import { ALL_TRAIN_CONSIST_IDS } from '../trains/TrainConsists';
import {
  getAudioSvg,
  getCameraSvg,
  getConsistSvg,
  getHornSvg,
  getLaunchSvg,
  getPhysicsModeSvg,
  getResetSvg,
  getSlowMoSvg,
  getStageSvg,
  getStarSvg,
  getThrottleSvg,
  getTiltShiftSvg,
} from './icons';

const STAGE_LABELS: Readonly<Record<StageId, string>> = {
  canyon_bridge: 'Canyon Steel Bridge',
  downtown_crossing: 'Downtown Skyscrapers',
  domino_viaduct: 'Domino Viaduct Valley',
};

const CONSIST_LABELS: Readonly<Record<TrainConsistId, string>> = {
  heavy_freight: 'Heavy Diesel Freight',
  bullet_express: 'High-Speed Bullet Train',
  tanker_boom: 'Explosive Tanker Train',
  steam_northern: 'Steam Express',
};

const CAMERA_LABELS: Readonly<Record<CameraModeId, string>> = {
  helicopter_orbit: 'Helicopter Camera',
  nose_cam: 'Train Nose Camera',
  action_cam: 'Crash Action Camera',
};

export interface KidHudOptions {
  container: HTMLElement;
  controller: GameController;
}

/**
 * Kid-friendly zero-reading tactile cockpit HUD:
 * - Every primary interactive control is >= 56 px with crisp inline SVG artwork
 * - Leaves >= 80% of the viewport open for the 3D miniature city diorama
 * - Animates the Crash Chaos score counter and 1..5 Golden Crash Stars
 */
export class KidHud {
  public readonly root: HTMLDivElement;

  private readonly container: HTMLElement;
  private readonly controller: GameController;
  private readonly unsubscribe: () => void;

  private readonly stageButtons = new Map<StageId, HTMLButtonElement>();
  private readonly consistButtons = new Map<TrainConsistId, HTMLButtonElement>();
  private readonly throttleButtons = new Map<ThrottleLevel, HTMLButtonElement>();
  private readonly starSlots: HTMLDivElement[] = [];

  private readonly chaosMeterEl: HTMLDivElement;
  private readonly scoreReadoutEl: HTMLDivElement;
  private readonly tiltShiftBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly hornBtn: HTMLButtonElement;
  private readonly physicsModeBtn: HTMLButtonElement;
  private readonly slowMoBtn: HTMLButtonElement;
  private readonly cameraBtn: HTMLButtonElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly launchBtn: HTMLButtonElement;

  private displayedScore = 0;
  private targetScore = 0;
  private lastEarnedStars = 0;
  private lastCameraIconMode: CameraModeId | null = null;
  private lastPhysicsIconMode: 'heavy_iron' | 'cartoon_chaos' | null = null;
  private lastLaunchedState: boolean | null = null;
  private lastMutedState: boolean | null = null;
  private hornHoldTimer: number | null = null;
  private disposed = false;

  public constructor(options: KidHudOptions) {
    this.container = options.container;
    this.controller = options.controller;

    this.root = document.createElement('div');
    this.root.className = 'kid-hud-root';
    this.root.dataset.testid = 'kid-hud';

    // --- TOP BAR ---
    const topbar = document.createElement('div');
    topbar.className = 'kid-hud-topbar';

    const stageDeck = document.createElement('div');
    stageDeck.className = 'hud-deck';
    stageDeck.setAttribute('role', 'group');
    stageDeck.setAttribute('aria-label', 'Stages');
    for (const stageId of ALL_STAGE_IDS) {
      const btn = this.createIconButton({
        className: 'hud-btn hud-stage-btn',
        svg: getStageSvg(stageId),
        label: STAGE_LABELS[stageId],
        testId: `hud-stage-${stageId}`,
        onClick: () => {
          void this.controller.setStage(stageId);
        },
      });
      this.stageButtons.set(stageId, btn);
      stageDeck.appendChild(btn);
    }

    this.chaosMeterEl = document.createElement('div');
    this.chaosMeterEl.className = 'hud-chaos-meter';
    this.chaosMeterEl.dataset.testid = 'hud-chaos-meter';

    const starsRow = document.createElement('div');
    starsRow.className = 'hud-stars-row';
    for (let i = 0; i < 5; i += 1) {
      const slot = document.createElement('div');
      slot.className = 'hud-star-slot';
      slot.dataset.starIndex = String(i + 1);
      slot.innerHTML = getStarSvg(false);
      this.starSlots.push(slot);
      starsRow.appendChild(slot);
    }

    this.scoreReadoutEl = document.createElement('div');
    this.scoreReadoutEl.className = 'hud-score-readout';
    this.scoreReadoutEl.dataset.testid = 'hud-score';
    this.scoreReadoutEl.textContent = '0';

    this.chaosMeterEl.append(starsRow, this.scoreReadoutEl);

    const utilDeck = document.createElement('div');
    utilDeck.className = 'hud-deck';

    this.tiltShiftBtn = this.createIconButton({
      className: 'hud-btn hud-util-btn',
      svg: getTiltShiftSvg(),
      label: 'Tilt-Shift Miniature Lens',
      testId: 'hud-tilt-shift',
      onClick: () => {
        this.controller.toggleTiltShift();
      },
    });

    this.muteBtn = this.createIconButton({
      className: 'hud-btn hud-util-btn',
      svg: getAudioSvg(false),
      label: 'Toggle Audio Mute',
      testId: 'hud-mute',
      onClick: () => {
        this.controller.toggleMute();
      },
    });

    utilDeck.append(this.tiltShiftBtn, this.muteBtn);
    topbar.append(stageDeck, this.chaosMeterEl, utilDeck);

    // --- LEFT / BOTTOM TRAIN & THROTTLE DECK ---
    const leftDock = document.createElement('div');
    leftDock.className = 'kid-hud-leftdock';

    const consistDeck = document.createElement('div');
    consistDeck.className = 'hud-deck hud-consist-grid';
    consistDeck.setAttribute('role', 'group');
    consistDeck.setAttribute('aria-label', 'Trains');
    for (const consistId of ALL_TRAIN_CONSIST_IDS) {
      const btn = this.createIconButton({
        className: 'hud-btn hud-consist-btn',
        svg: getConsistSvg(consistId),
        label: CONSIST_LABELS[consistId],
        testId: `hud-consist-${consistId}`,
        onClick: () => {
          void this.controller.setConsist(consistId);
        },
      });
      this.consistButtons.set(consistId, btn);
      consistDeck.appendChild(btn);
    }

    const throttleDeck = document.createElement('div');
    throttleDeck.className = 'hud-deck hud-throttle-rail';
    throttleDeck.setAttribute('role', 'group');
    throttleDeck.setAttribute('aria-label', 'Throttle Speed');
    const throttleLevels: readonly ThrottleLevel[] = [1, 2, 3, 4];
    for (const lvl of throttleLevels) {
      const btn = this.createIconButton({
        className: 'hud-btn hud-throttle-btn',
        svg: getThrottleSvg(lvl),
        label: lvl === 4 ? 'Rocket Overdrive Throttle 4' : `Throttle ${lvl}`,
        testId: `hud-throttle-${lvl}`,
        onClick: () => {
          this.controller.setThrottle(lvl);
        },
      });
      btn.dataset.throttle = String(lvl);
      const pip = document.createElement('span');
      pip.className = 'hud-throttle-pip';
      pip.textContent = String(lvl);
      btn.appendChild(pip);
      this.throttleButtons.set(lvl, btn);
      throttleDeck.appendChild(btn);
    }

    leftDock.append(consistDeck, throttleDeck);

    // --- BOTTOM-RIGHT PRIMARY ACTION CLUSTER ---
    const actionDock = document.createElement('div');
    actionDock.className = 'kid-hud-actiondock';

    const secondaryDeck = document.createElement('div');
    secondaryDeck.className = 'hud-deck';

    this.hornBtn = this.createIconButton({
      className: 'hud-btn hud-horn-btn',
      svg: getHornSvg(),
      label: 'Blast Train Horn',
      testId: 'hud-horn',
      onClick: () => {
        this.blastHornWithAnimation();
      },
    });
    this.hornBtn.addEventListener('pointerdown', this.onHornPointerDown);
    this.hornBtn.addEventListener('pointerup', this.stopHornHold);
    this.hornBtn.addEventListener('pointerleave', this.stopHornHold);
    this.hornBtn.addEventListener('pointercancel', this.stopHornHold);

    this.physicsModeBtn = this.createIconButton({
      className: 'hud-btn hud-mode-btn is-heavy',
      svg: getPhysicsModeSvg('heavy_iron'),
      label: 'Toggle Heavy Iron vs Cartoon Chaos Physics',
      testId: 'hud-physics-mode',
      onClick: () => {
        this.controller.togglePhysicsMode();
      },
    });

    this.slowMoBtn = this.createIconButton({
      className: 'hud-btn hud-action-btn',
      svg: getSlowMoSvg(),
      label: 'Slow-Mo Bullet Time',
      testId: 'hud-slowmo',
      onClick: () => {
        this.controller.toggleSlowMo();
      },
    });

    this.cameraBtn = this.createIconButton({
      className: 'hud-btn hud-action-btn',
      svg: getCameraSvg('helicopter_orbit'),
      label: 'Switch Camera Mode',
      testId: 'hud-camera',
      onClick: () => {
        this.controller.cycleCameraMode();
      },
    });

    this.resetBtn = this.createIconButton({
      className: 'hud-btn hud-reset-btn',
      svg: getResetSvg(),
      label: 'Instant Reset Stage',
      testId: 'hud-reset',
      onClick: () => {
        void this.controller.reset();
      },
    });

    secondaryDeck.append(
      this.hornBtn,
      this.physicsModeBtn,
      this.slowMoBtn,
      this.cameraBtn,
      this.resetBtn,
    );

    const launchDeck = document.createElement('div');
    launchDeck.className = 'hud-deck';

    this.launchBtn = this.createIconButton({
      className: 'hud-btn hud-launch-btn',
      svg: getLaunchSvg(false),
      label: 'Launch Train',
      testId: 'hud-launch',
      onClick: () => {
        this.controller.toggleLaunch();
      },
    });
    launchDeck.appendChild(this.launchBtn);

    actionDock.append(secondaryDeck, launchDeck);

    this.root.append(topbar, leftDock, actionDock);
    this.container.appendChild(this.root);

    this.unsubscribe = this.controller.subscribe((state) => this.syncFromState(state));
    this.syncFromState(this.controller.getState());
  }

  public tickAnimation(realDtSeconds: number): void {
    if (this.disposed) return;
    if (this.displayedScore === this.targetScore) return;
    const diff = this.targetScore - this.displayedScore;
    if (Math.abs(diff) <= 3 || this.targetScore === 0) {
      this.displayedScore = this.targetScore;
    } else {
      const rate = Math.min(1, Math.max(0.18, realDtSeconds * 12));
      this.displayedScore += Math.round(diff * rate);
    }
    this.scoreReadoutEl.textContent = this.displayedScore.toLocaleString('en-US');
  }

  public syncFromState(state: TrainGameStateSnapshot): void {
    if (this.disposed) return;

    for (const [id, btn] of this.stageButtons.entries()) {
      const active = id === state.stageId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    for (const [id, btn] of this.consistButtons.entries()) {
      const active = id === state.consistId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    for (const [lvl, btn] of this.throttleButtons.entries()) {
      const active = lvl === state.throttle;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    this.tiltShiftBtn.classList.toggle('is-active', state.tiltShift);
    this.tiltShiftBtn.setAttribute('aria-pressed', String(state.tiltShift));

    if (this.lastMutedState !== state.muted) {
      this.lastMutedState = state.muted;
      this.muteBtn.innerHTML = getAudioSvg(state.muted);
      this.muteBtn.classList.toggle('is-muted', state.muted);
      this.muteBtn.setAttribute('aria-pressed', String(state.muted));
    }

    if (this.lastPhysicsIconMode !== state.physicsMode) {
      this.lastPhysicsIconMode = state.physicsMode;
      this.physicsModeBtn.innerHTML = getPhysicsModeSvg(state.physicsMode);
      this.physicsModeBtn.classList.toggle('is-heavy', state.physicsMode === 'heavy_iron');
      this.physicsModeBtn.classList.toggle('is-cartoon', state.physicsMode === 'cartoon_chaos');
      this.physicsModeBtn.setAttribute(
        'aria-label',
        state.physicsMode === 'heavy_iron'
          ? 'Heavy Iron Physics (Click for Cartoon Chaos)'
          : 'Cartoon Chaos Physics (Click for Heavy Iron)',
      );
    }

    this.slowMoBtn.classList.toggle('is-slowmo-on', state.slowMo);
    this.slowMoBtn.setAttribute('aria-pressed', String(state.slowMo));

    if (this.lastCameraIconMode !== state.cameraMode) {
      this.lastCameraIconMode = state.cameraMode;
      this.cameraBtn.innerHTML = getCameraSvg(state.cameraMode);
      this.cameraBtn.setAttribute('aria-label', CAMERA_LABELS[state.cameraMode]);
      this.cameraBtn.title = CAMERA_LABELS[state.cameraMode];
    }

    if (this.lastLaunchedState !== state.launched) {
      this.lastLaunchedState = state.launched;
      this.launchBtn.innerHTML = getLaunchSvg(state.launched);
      this.launchBtn.classList.toggle('is-running', state.launched);
      this.launchBtn.setAttribute('aria-label', state.launched ? 'Stop Train' : 'Launch Train');
    }

    // Score & Golden Crash Stars
    if (state.score < this.targetScore) {
      // Stage reset
      this.displayedScore = state.score;
      this.scoreReadoutEl.textContent = String(state.score);
    } else if (state.score > this.targetScore) {
      this.chaosMeterEl.classList.remove('is-bumping');
      void this.chaosMeterEl.offsetWidth;
      this.chaosMeterEl.classList.add('is-bumping');
    }
    this.targetScore = state.score;

    const stars = state.chaosStars;
    for (let i = 0; i < 5; i += 1) {
      const slot = this.starSlots[i];
      const earned = i < stars;
      const wasEarned = i < this.lastEarnedStars;
      if (earned !== wasEarned || slot.dataset.filled !== String(earned)) {
        slot.dataset.filled = String(earned);
        slot.innerHTML = getStarSvg(earned);
        slot.classList.toggle('is-earned', earned);
        if (earned && !wasEarned) {
          slot.classList.remove('is-popping');
          void slot.offsetWidth;
          slot.classList.add('is-popping');
        }
      }
    }
    this.lastEarnedStars = stars;
  }

  public triggerHornPulse(): void {
    this.hornBtn.classList.remove('is-honking');
    void this.hornBtn.offsetWidth;
    this.hornBtn.classList.add('is-honking');
  }

  private blastHornWithAnimation(): void {
    if (this.controller.triggerHorn()) {
      this.triggerHornPulse();
    }
  }

  private readonly onHornPointerDown = (): void => {
    this.stopHornHold();
    this.blastHornWithAnimation();
    this.hornHoldTimer = window.setInterval(() => {
      this.blastHornWithAnimation();
    }, 520);
  };

  private readonly stopHornHold = (): void => {
    if (this.hornHoldTimer !== null) {
      window.clearInterval(this.hornHoldTimer);
      this.hornHoldTimer = null;
    }
  };

  private createIconButton(opts: {
    className: string;
    svg: string;
    label: string;
    testId: string;
    onClick: () => void;
  }): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = opts.className;
    btn.innerHTML = opts.svg;
    btn.setAttribute('aria-label', opts.label);
    btn.title = opts.label;
    btn.dataset.testid = opts.testId;
    btn.addEventListener('click', opts.onClick);
    return btn;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopHornHold();
    this.hornBtn.removeEventListener('pointerdown', this.onHornPointerDown);
    this.hornBtn.removeEventListener('pointerup', this.stopHornHold);
    this.hornBtn.removeEventListener('pointerleave', this.stopHornHold);
    this.hornBtn.removeEventListener('pointercancel', this.stopHornHold);
    this.unsubscribe();
    this.root.remove();
  }
}
