import type { PhysicsModeId, ThrottleLevel, TrainConsistId } from '../core/types';

export type SoundVoiceBank = 'heavy_iron' | 'cartoon_chaos';

export type SoundVoiceCategory =
  | 'horn'
  | 'rail_clack'
  | 'steam_chuff'
  | 'impact'
  | 'derail_screech'
  | 'collapse'
  | 'glass_shatter'
  | 'explosion'
  | 'coupler_snap'
  | 'cargo_burst'
  | 'airborne_launch'
  | 'splash'
  | 'switch_clank'
  | 'star_chime'
  | 'hotspot_pop';

export interface SoundUpdateState {
  launched: boolean;
  speedMps: number;
  onRail: boolean;
  throttle: ThrottleLevel;
  consistId: TrainConsistId;
  mode: PhysicsModeId;
  timeScale: number;
  wheelAngleRad: number;
}

export interface SoundEngineOptions {
  initialMuted?: boolean;
  maxVoices?: number;
  masterVolume?: number;
}

export interface SoundEngineStats {
  backend: 'webaudio' | 'headless';
  activeVoices: number;
  maxVoices: number;
  hornCount: number;
  railClackCount: number;
  steamChuffCount: number;
  impactCount: number;
  derailScreechCount: number;
  collapseCount: number;
  glassShatterCount: number;
  explosionCount: number;
  couplerSnapCount: number;
  cargoBurstCount: number;
  airborneLaunchCount: number;
  splashCount: number;
  switchClankCount: number;
  starChimeCount: number;
  hotspotPopCount: number;
  droppedByPolyphonyCount: number;
  mutedSkippedCount: number;
  lastHornSignature: string | null;
  lastVoiceBank: SoundVoiceBank | null;
}

const DEFAULT_MAX_VOICES = 16;
const RAIL_JOINT_SPACING_M = 12.0;

interface ActiveVoiceToken {
  category: SoundVoiceCategory;
  endsAtMs: number;
}

const CATEGORY_COOLDOWN_MS: Readonly<Record<SoundVoiceCategory, number>> = {
  horn: 120,
  rail_clack: 140,
  steam_chuff: 75,
  impact: 45,
  derail_screech: 160,
  collapse: 140,
  glass_shatter: 120,
  explosion: 55,
  coupler_snap: 70,
  cargo_burst: 90,
  airborne_launch: 220,
  splash: 120,
  switch_clank: 60,
  star_chime: 90,
  hotspot_pop: 50,
};

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Pure WebAudio API procedural synthesizer:
 * - Zero external audio files; works seamlessly with headless fallback in Node/Vitest
 * - Master DynamicsCompressorNode + rate-limited polyphony prevent clipping during chain reactions
 * - Distinct Heavy Iron vs Cartoon Chaos voice banks + consist-specific Train Horn & Steam Whistle
 */
export class SoundEngine {
  private readonly maxVoices: number;
  private readonly masterVolume: number;

  private ctx: AudioContext | null = null;
  private voiceMixGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous propulsion loop nodes
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private rocketNoiseSource: AudioBufferSourceNode | null = null;
  private rocketFilter: BiquadFilterNode | null = null;
  private rocketGain: GainNode | null = null;

  private muted: boolean;
  private currentTimeScale = 1.0;
  private railDistanceAccumM = 0;
  private lastSteamQuarterTurn = 0;
  private logicalClockMs = 0;

  private readonly activeVoices: ActiveVoiceToken[] = [];
  private readonly lastTriggerMs = new Map<SoundVoiceCategory, number>();

  private gestureTarget: EventTarget | null = null;
  private readonly onUserGesture = (): void => {
    this.unlock();
  };

  private stats: SoundEngineStats;
  private disposed = false;

  public constructor(options: SoundEngineOptions = {}) {
    this.muted = options.initialMuted ?? false;
    this.maxVoices = Math.max(4, options.maxVoices ?? DEFAULT_MAX_VOICES);
    this.masterVolume = Math.max(0, Math.min(1, options.masterVolume ?? 0.82));

    this.stats = {
      backend: getAudioContextConstructor() ? 'webaudio' : 'headless',
      activeVoices: 0,
      maxVoices: this.maxVoices,
      hornCount: 0,
      railClackCount: 0,
      steamChuffCount: 0,
      impactCount: 0,
      derailScreechCount: 0,
      collapseCount: 0,
      glassShatterCount: 0,
      explosionCount: 0,
      couplerSnapCount: 0,
      cargoBurstCount: 0,
      airborneLaunchCount: 0,
      splashCount: 0,
      switchClankCount: 0,
      starChimeCount: 0,
      hotspotPopCount: 0,
      droppedByPolyphonyCount: 0,
      mutedSkippedCount: 0,
      lastHornSignature: null,
      lastVoiceBank: null,
    };
  }

  public get isHeadless(): boolean {
    return getAudioContextConstructor() === null;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.02,
      );
    }
    if (muted) {
      this.silenceContinuousLoop();
    }
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public getStats(): Readonly<SoundEngineStats> {
    this.pruneExpiredVoices();
    return {
      ...this.stats,
      activeVoices: this.activeVoices.length,
    };
  }

  public attachGestureUnlock(target: EventTarget): void {
    this.detachGestureUnlock();
    this.gestureTarget = target;
    target.addEventListener('pointerdown', this.onUserGesture, { passive: true });
    target.addEventListener('keydown', this.onUserGesture, { passive: true });
  }

  public detachGestureUnlock(): void {
    if (!this.gestureTarget) return;
    this.gestureTarget.removeEventListener('pointerdown', this.onUserGesture);
    this.gestureTarget.removeEventListener('keydown', this.onUserGesture);
    this.gestureTarget = null;
  }

  /**
   * Ensures WebAudio context is constructed and resumed (safe no-op in headless Node).
   */
  public unlock(): boolean {
    if (this.disposed) return false;
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
      this.stats.backend = 'headless';
      return false;
    }

    if (!this.ctx) {
      try {
        const ctx = new AudioCtx();
        const voiceMix = ctx.createGain();
        voiceMix.gain.value = 1.0;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 14;
        compressor.ratio.value = 8;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.18;

        const masterGain = ctx.createGain();
        masterGain.gain.value = this.muted ? 0 : this.masterVolume;

        voiceMix.connect(compressor);
        compressor.connect(masterGain);
        masterGain.connect(ctx.destination);

        this.ctx = ctx;
        this.voiceMixGain = voiceMix;
        this.compressor = compressor;
        this.masterGain = masterGain;
        this.noiseBuffer = this.createNoiseBuffer(ctx, 2.0);
        this.stats.backend = 'webaudio';
        this.initContinuousPropulsion(ctx, voiceMix);
      } catch {
        this.stats.backend = 'headless';
        return false;
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return true;
  }

  /**
   * Interactive Train Horn / Steam Whistle / Cartoon Squeeze-Honk!
   */
  public triggerHorn(
    consistId: TrainConsistId,
    mode: PhysicsModeId,
    durationS = 0.72,
  ): boolean {
    if (this.disposed) return false;
    this.unlock();

    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    const dur = Math.max(0.25, Math.min(2.0, durationS));
    if (!this.tryAcquireVoice('horn', dur * 1000, mode)) {
      return false;
    }

    this.stats.hornCount += 1;

    if (mode === 'cartoon_chaos') {
      this.stats.lastHornSignature = 'cartoon_squeeze_slide_honk';
      this.synthCartoonHorn(dur);
      return true;
    }

    if (consistId === 'steam_northern') {
      this.stats.lastHornSignature = 'steam_northern_whistle';
      this.synthSteamWhistle(dur);
    } else if (consistId === 'bullet_express') {
      this.stats.lastHornSignature = 'bullet_dual_tone_horn';
      this.synthAirHorn([392.0, 493.88], dur, 0.24);
    } else {
      this.stats.lastHornSignature = 'diesel_chorded_air_horn';
      // Rich North American 4-chime Leslie/Nathan chord
      this.synthAirHorn([233.08, 293.66, 349.23, 466.16], dur, 0.22);
    }
    return true;
  }

  /**
   * Updates continuous engine/rocket loop and distance-synced rail clacks & steam chuffs.
   */
  public update(realDtSeconds: number, state: SoundUpdateState): void {
    if (this.disposed) return;
    const dt = Number.isFinite(realDtSeconds) && realDtSeconds > 0 ? Math.min(realDtSeconds, 0.1) : 0;
    const clockAdvanceMs =
      Number.isFinite(realDtSeconds) && realDtSeconds > 0
        ? Math.min(realDtSeconds, 1.0) * 1000
        : 16;
    this.logicalClockMs += Math.max(16, clockAdvanceMs);
    this.pruneExpiredVoices();

    const timeScale = Math.max(0.15, Math.min(1.5, state.timeScale || 1.0));
    this.currentTimeScale = timeScale;

    if (this.muted) {
      this.silenceContinuousLoop();
      return;
    }

    // 1. Speed-synced rail joint clack-clack
    const absSpeed = Math.abs(state.speedMps);
    if (state.onRail && absSpeed > 1.2) {
      this.railDistanceAccumM += absSpeed * dt * timeScale;
      if (this.railDistanceAccumM >= RAIL_JOINT_SPACING_M) {
        this.railDistanceAccumM %= RAIL_JOINT_SPACING_M;
        this.playRailClack(Math.min(1, absSpeed / 36));
      }
    }

    // 2. Steam locomotive wheel-synced chuff
    if (state.consistId === 'steam_northern' && state.launched && absSpeed > 0.8) {
      const quarterTurns = Math.floor(Math.abs(state.wheelAngleRad) / (Math.PI * 0.5));
      if (quarterTurns !== this.lastSteamQuarterTurn) {
        this.lastSteamQuarterTurn = quarterTurns;
        this.playSteamChuff(Math.min(1, 0.35 + absSpeed / 25));
      }
    }

    // 3. Continuous diesel / bullet / rocket bed
    this.updateContinuousPropulsion(state, timeScale);
  }

  public playImpact(intensity01: number, mode: PhysicsModeId): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    const clamped = Math.max(0.1, Math.min(1.0, intensity01));
    if (!this.tryAcquireVoice('impact', 360, mode)) {
      return false;
    }
    this.stats.impactCount += 1;

    if (mode === 'cartoon_chaos') {
      this.synthCartoonBoing(clamped);
    } else {
      this.synthMetallicCrunch(clamped);
    }
    return true;
  }

  public playDerailScreech(intensity01: number, mode: PhysicsModeId): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    const clamped = Math.max(0.15, Math.min(1.0, intensity01));
    if (!this.tryAcquireVoice('derail_screech', 620, mode)) {
      return false;
    }
    this.stats.derailScreechCount += 1;

    if (mode === 'cartoon_chaos') {
      this.synthSlideTone(680, 260, 0.42, 0.22, 'triangle');
    } else {
      this.synthFlangeScreech(clamped);
    }
    return true;
  }

  public playAirborneLaunch(mode: PhysicsModeId): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    if (!this.tryAcquireVoice('airborne_launch', 680, mode)) {
      return false;
    }
    this.stats.airborneLaunchCount += 1;

    if (mode === 'cartoon_chaos') {
      // Classic cartoon slide-whistle upward launch
      this.synthSlideTone(420, 1480, 0.56, 0.24, 'sine');
    } else {
      this.synthNoiseBurst(0.28, 320, 1.1, 0.22);
    }
    return true;
  }

  public playCollapse(intensity01: number, mode: PhysicsModeId): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    const clamped = Math.max(0.2, Math.min(1.0, intensity01));
    if (!this.tryAcquireVoice('collapse', 850, mode)) {
      return false;
    }
    this.stats.collapseCount += 1;

    this.synthCollapseRumble(clamped, mode === 'cartoon_chaos');
    return true;
  }

  public playGlassShatter(intensity01 = 0.85): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    const clamped = Math.max(0.2, Math.min(1.0, intensity01));
    if (!this.tryAcquireVoice('glass_shatter', 480, 'heavy_iron')) {
      return false;
    }
    this.stats.glassShatterCount += 1;
    this.synthGlassShatter(clamped);
    return true;
  }

  public playExplosion(intensity01: number, mode: PhysicsModeId): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    const clamped = Math.max(0.25, Math.min(1.0, intensity01));
    if (!this.tryAcquireVoice('explosion', 920, mode)) {
      return false;
    }
    this.stats.explosionCount += 1;
    this.synthExplosionBoom(clamped, mode === 'cartoon_chaos');
    return true;
  }

  public playCouplerSnap(mode: PhysicsModeId): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    if (!this.tryAcquireVoice('coupler_snap', 340, mode)) {
      return false;
    }
    this.stats.couplerSnapCount += 1;

    if (mode === 'cartoon_chaos') {
      // Elastic slinky twang
      this.synthCartoonBoing(0.85, 290, 620);
    } else {
      this.synthMetallicCrunch(0.72);
    }
    return true;
  }

  public playCargoBurst(mode: PhysicsModeId): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    if (!this.tryAcquireVoice('cargo_burst', 500, mode)) {
      return false;
    }
    this.stats.cargoBurstCount += 1;

    if (mode === 'cartoon_chaos') {
      this.synthBowlingStrikeClatter();
    } else {
      this.synthNoiseBurst(0.24, 420, 0.9, 0.2);
    }
    return true;
  }

  public playSplash(intensity01 = 0.85): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    if (!this.tryAcquireVoice('splash', 420, 'heavy_iron')) {
      return false;
    }
    this.stats.splashCount += 1;
    this.synthNoiseBurst(0.38, 950, 1.2, 0.25 * Math.max(0.2, intensity01));
    return true;
  }

  public playSwitchClank(): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    if (!this.tryAcquireVoice('switch_clank', 160, 'heavy_iron')) {
      return false;
    }
    this.stats.switchClankCount += 1;
    this.synthSlideTone(480, 190, 0.09, 0.2, 'square');
    return true;
  }

  /**
   * Joyful ascending bell chime when a new Golden Crash Star (1..5) is earned.
   */
  public playStarChime(starLevel: number): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    if (!this.tryAcquireVoice('star_chime', 380, 'cartoon_chaos')) {
      return false;
    }
    this.stats.starChimeCount += 1;
    const pentatonicHz = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    const idx = Math.max(0, Math.min(pentatonicHz.length - 1, Math.round(starLevel) - 1));
    const rootHz = pentatonicHz[idx];
    if (this.ctx && this.voiceMixGain) {
      const now = this.ctx.currentTime;
      const notes = [rootHz, rootHz * 1.25];
      for (let i = 0; i < notes.length; i += 1) {
        const t = now + i * 0.065;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(notes[i], t);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.24, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
        osc.connect(gain);
        gain.connect(this.voiceMixGain);
        osc.start(t);
        osc.stop(t + 0.36);
      }
    }
    return true;
  }

  /**
   * Bright toy-pop SFX when placing or cycling a 3D hotspot obstacle.
   */
  public playHotspotPop(): boolean {
    if (this.disposed) return false;
    if (this.muted) {
      this.stats.mutedSkippedCount += 1;
      return false;
    }
    if (!this.tryAcquireVoice('hotspot_pop', 140, 'cartoon_chaos')) {
      return false;
    }
    this.stats.hotspotPopCount += 1;
    this.synthSlideTone(310, 680, 0.08, 0.18, 'sine');
    return true;
  }

  public resetTransient(): void {
    this.railDistanceAccumM = 0;
    this.lastSteamQuarterTurn = 0;
    this.activeVoices.length = 0;
    this.lastTriggerMs.clear();
    this.silenceContinuousLoop();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachGestureUnlock();
    this.resetTransient();
    if (this.engineOscA) {
      try {
        this.engineOscA.stop();
      } catch {}
    }
    if (this.engineOscB) {
      try {
        this.engineOscB.stop();
      } catch {}
    }
    if (this.rocketNoiseSource) {
      try {
        this.rocketNoiseSource.stop();
      } catch {}
    }
    this.voiceMixGain?.disconnect();
    this.compressor?.disconnect();
    this.masterGain?.disconnect();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.voiceMixGain = null;
    this.compressor = null;
    this.masterGain = null;
  }

  private playRailClack(intensity01: number): void {
    if (!this.tryAcquireVoice('rail_clack', 160, 'heavy_iron')) return;
    this.stats.railClackCount += 1;
    const pitch = this.pitchScale();
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const vol = 0.08 + 0.1 * intensity01;
    this.scheduleClickTap(now, 320 * pitch, vol);
    this.scheduleClickTap(now + 0.075 / Math.max(0.25, this.currentTimeScale), 275 * pitch, vol * 0.85);
  }

  private playSteamChuff(intensity01: number): void {
    if (!this.tryAcquireVoice('steam_chuff', 140, 'heavy_iron')) return;
    this.stats.steamChuffCount += 1;
    this.synthNoiseBurst(0.11, 520 * this.pitchScale(), 1.4, 0.12 * intensity01);
  }

  private tryAcquireVoice(
    category: SoundVoiceCategory,
    durationMs: number,
    bank: SoundVoiceBank,
  ): boolean {
    this.logicalClockMs += 1;
    this.pruneExpiredVoices();

    const lastAt = this.lastTriggerMs.get(category);
    const cooldown = CATEGORY_COOLDOWN_MS[category];
    if (lastAt !== undefined && this.logicalClockMs - lastAt < cooldown) {
      return false;
    }

    if (this.activeVoices.length >= this.maxVoices) {
      this.stats.droppedByPolyphonyCount += 1;
      return false;
    }

    this.lastTriggerMs.set(category, this.logicalClockMs);
    this.stats.lastVoiceBank = bank;
    this.activeVoices.push({
      category,
      endsAtMs: this.logicalClockMs + durationMs,
    });
    return true;
  }

  private pruneExpiredVoices(): void {
    const now = this.logicalClockMs;
    for (let i = this.activeVoices.length - 1; i >= 0; i -= 1) {
      if (this.activeVoices[i].endsAtMs <= now) {
        this.activeVoices.splice(i, 1);
      }
    }
  }

  private pitchScale(): number {
    return 0.45 + 0.55 * this.currentTimeScale;
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const ch = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      ch[i] = white * 0.72 + last * 1.4;
    }
    return buffer;
  }

  private initContinuousPropulsion(ctx: AudioContext, out: AudioNode): void {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 180;
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 46;

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 92;

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    oscA.start();
    oscB.start();

    this.engineOscA = oscA;
    this.engineOscB = oscB;
    this.engineFilter = filter;
    this.engineGain = gain;

    if (this.noiseBuffer) {
      const rSrc = ctx.createBufferSource();
      rSrc.buffer = this.noiseBuffer;
      rSrc.loop = true;

      const rFilter = ctx.createBiquadFilter();
      rFilter.type = 'bandpass';
      rFilter.frequency.value = 620;
      rFilter.Q.value = 0.7;

      const rGain = ctx.createGain();
      rGain.gain.value = 0;

      rSrc.connect(rFilter);
      rFilter.connect(rGain);
      rGain.connect(out);
      rSrc.start();

      this.rocketNoiseSource = rSrc;
      this.rocketFilter = rFilter;
      this.rocketGain = rGain;
    }
  }

  private updateContinuousPropulsion(state: SoundUpdateState, timeScale: number): void {
    if (!this.ctx || !this.engineGain || !this.engineOscA || !this.engineOscB || !this.engineFilter) {
      return;
    }
    const now = this.ctx.currentTime;
    const speedNorm = Math.min(1, Math.abs(state.speedMps) / 42);
    const pitch = 0.45 + 0.55 * timeScale;

    if (!state.launched && speedNorm < 0.04) {
      this.engineGain.gain.setTargetAtTime(0.018, now, 0.08);
      this.engineOscA.frequency.setTargetAtTime(38 * pitch, now, 0.08);
      this.engineOscB.frequency.setTargetAtTime(76 * pitch, now, 0.08);
      this.engineFilter.frequency.setTargetAtTime(120, now, 0.08);
      if (this.rocketGain) {
        this.rocketGain.gain.setTargetAtTime(0, now, 0.06);
      }
      return;
    }

    const isBullet = state.consistId === 'bullet_express';
    const baseFreq = isBullet ? 110 + speedNorm * 165 : 44 + speedNorm * 58 + state.throttle * 6;
    this.engineOscA.type = isBullet ? 'triangle' : 'sawtooth';
    this.engineOscA.frequency.setTargetAtTime(baseFreq * pitch, now, 0.06);
    this.engineOscB.frequency.setTargetAtTime(baseFreq * (isBullet ? 1.5 : 2.0) * pitch, now, 0.06);
    this.engineFilter.frequency.setTargetAtTime((isBullet ? 680 : 210 + speedNorm * 320) * pitch, now, 0.06);
    this.engineGain.gain.setTargetAtTime(0.045 + speedNorm * 0.08, now, 0.06);

    if (this.rocketGain && this.rocketFilter) {
      const rocketActive = state.launched && state.throttle === 4;
      this.rocketGain.gain.setTargetAtTime(rocketActive ? 0.24 : 0, now, 0.06);
      this.rocketFilter.frequency.setTargetAtTime((640 + speedNorm * 420) * pitch, now, 0.06);
    }
  }

  private silenceContinuousLoop(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.engineGain) this.engineGain.gain.setTargetAtTime(0, now, 0.03);
    if (this.rocketGain) this.rocketGain.gain.setTargetAtTime(0, now, 0.03);
  }

  private synthAirHorn(freqs: number[], dur: number, peakGain: number): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1650 * pitch, now);
    filter.Q.value = 1.8;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakGain, now + 0.045);
    env.gain.setValueAtTime(peakGain * 0.92, now + Math.max(0.06, dur - 0.14));
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    filter.connect(env);
    env.connect(this.voiceMixGain);

    for (let i = 0; i < freqs.length; i += 1) {
      const osc = this.ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freqs[i] * pitch, now);
      osc.detune.setValueAtTime((i - 1.5) * 4.5, now);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }
  }

  private synthSteamWhistle(dur: number): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();
    const freqs = [311.13, 392.0, 466.16, 587.33, 698.46];

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.22, now + 0.06);
    env.gain.setValueAtTime(0.19, now + Math.max(0.08, dur - 0.16));
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    env.connect(this.voiceMixGain);

    const vib = this.ctx.createOscillator();
    const vibGain = this.ctx.createGain();
    vib.frequency.value = 6.2;
    vibGain.gain.value = 4.5;
    vib.connect(vibGain);
    vib.start(now);
    vib.stop(now + dur + 0.03);

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f * pitch, now);
      vibGain.connect(osc.frequency);
      osc.connect(env);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    // Airy steam hiss edge
    this.synthNoiseBurst(dur * 0.85, 2100 * pitch, 2.2, 0.09);
  }

  private synthCartoonHorn(dur: number): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(980 * pitch, now);
    filter.Q.value = 2.4;

    const env = this.ctx.createGain();
    const mid = now + dur * 0.36;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.28, now + 0.025);
    env.gain.exponentialRampToValueAtTime(0.03, mid);
    env.gain.linearRampToValueAtTime(0.32, mid + 0.03);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    filter.connect(env);
    env.connect(this.voiceMixGain);

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(620 * pitch, mid);
    osc.frequency.setValueAtTime(490 * pitch, mid + 0.02);
    osc.frequency.exponentialRampToValueAtTime(300 * pitch, now + dur);

    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 16;
    lfoGain.gain.value = 28;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    osc.connect(filter);
    lfo.start(now);
    osc.start(now);
    lfo.stop(now + dur + 0.03);
    osc.stop(now + dur + 0.03);
  }

  private synthMetallicCrunch(intensity01: number): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(58 * pitch, now + 0.22);

    gain.gain.setValueAtTime(0.28 * intensity01, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

    osc.connect(gain);
    gain.connect(this.voiceMixGain);
    osc.start(now);
    osc.stop(now + 0.27);

    this.synthNoiseBurst(0.22, 1150 * pitch, 1.4, 0.24 * intensity01);
  }

  private synthCartoonBoing(intensity01: number, fLow = 185, fHigh = 480): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fLow * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(fHigh * pitch, now + 0.14);
    osc.frequency.exponentialRampToValueAtTime(fLow * 1.15 * pitch, now + 0.34);

    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 22;
    lfoGain.gain.value = 34;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    gain.gain.setValueAtTime(0.28 * intensity01, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

    osc.connect(gain);
    gain.connect(this.voiceMixGain);
    lfo.start(now);
    osc.start(now);
    lfo.stop(now + 0.38);
    osc.stop(now + 0.38);
  }

  private synthFlangeScreech(intensity01: number): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200 * pitch, now);
    filter.Q.value = 8.0;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.22 * intensity01, now + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);

    filter.connect(env);
    env.connect(this.voiceMixGain);

    for (const freq of [1950, 2680]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.78 * pitch, now + 0.54);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + 0.58);
    }
  }

  private synthCollapseRumble(intensity01: number, isCartoon: boolean): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isCartoon ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime((isCartoon ? 115 : 68) * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(28 * pitch, now + 0.72);

    gain.gain.setValueAtTime(0.32 * intensity01, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);

    osc.connect(gain);
    gain.connect(this.voiceMixGain);
    osc.start(now);
    osc.stop(now + 0.8);

    this.synthNoiseBurst(0.68, 220 * pitch, 0.85, 0.3 * intensity01);
  }

  private synthGlassShatter(intensity01: number): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();
    const freqs = [3250, 4420, 5680, 7120];
    for (let i = 0; i < freqs.length; i += 1) {
      const t = now + i * 0.028;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i] * pitch, t);
      gain.gain.setValueAtTime(0.11 * intensity01, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
      osc.connect(gain);
      gain.connect(this.voiceMixGain);
      osc.start(t);
      osc.stop(t + 0.28);
    }
    this.synthNoiseBurst(0.28, 4200 * pitch, 1.5, 0.16 * intensity01);
  }

  private synthExplosionBoom(intensity01: number, isCartoon: boolean): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isCartoon ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime((isCartoon ? 180 : 72) * pitch, now);
    osc.frequency.exponentialRampToValueAtTime((isCartoon ? 42 : 24) * pitch, now + 0.65);

    gain.gain.setValueAtTime(0.42 * intensity01, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
    osc.connect(gain);
    gain.connect(this.voiceMixGain);
    osc.start(now);
    osc.stop(now + 0.75);

    this.synthNoiseBurst(0.75, (isCartoon ? 520 : 280) * pitch, 0.75, 0.36 * intensity01);
  }

  private synthBowlingStrikeClatter(): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();
    for (let i = 0; i < 4; i += 1) {
      const t = now + i * 0.048;
      this.scheduleClickTap(t, (640 + i * 95) * pitch, 0.22 - i * 0.03);
    }
  }

  private synthSlideTone(
    startHz: number,
    endHz: number,
    dur: number,
    peakGain: number,
    type: OscillatorType,
  ): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.pitchScale();
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startHz * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, endHz * pitch), now + dur);

    gain.gain.setValueAtTime(peakGain, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(this.voiceMixGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private synthNoiseBurst(dur: number, centerHz: number, q: number, peakGain: number): void {
    if (!this.ctx || !this.voiceMixGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(Math.max(40, centerHz), now);
    filter.Q.value = q;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(peakGain, now);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(env);
    env.connect(this.voiceMixGain);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  private scheduleClickTap(startTime: number, freqHz: number, peakGain: number): void {
    if (!this.ctx || !this.voiceMixGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freqHz, startTime);
    osc.frequency.exponentialRampToValueAtTime(freqHz * 0.48, startTime + 0.055);
    gain.gain.setValueAtTime(peakGain, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.065);
    osc.connect(gain);
    gain.connect(this.voiceMixGain);
    osc.start(startTime);
    osc.stop(startTime + 0.075);
  }
}
