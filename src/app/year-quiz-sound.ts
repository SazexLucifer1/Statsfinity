/**
 * Musik und Töne der Jahresquiz-Show (Wunsch des Users, 04.12.2026: "Quizmusik, Auflösungstöne und
 * Musik, während sich das Artwork aufpixelt"; seit 07.12.2026 deckt sich stattdessen eine Karte
 * auf). Alles wird per Web Audio erzeugt - keine Dateien, keine Lizenzen, kein Nachladen. Läuft
 * nur im Fernseher-Fenster (year-quiz-screen/), das den Ton nach einem Klick freischaltet (Browser
 * spielen vorher nichts).
 *
 * Musik ist eine Schleife aus Takten, die ein Taktgeber knapp vorausplant (Lookahead), damit sie
 * auch bei einem ruckelnden Haupt-Thread gleichmäßig läuft. Gespielt wird immer höchstens eine
 * Schleife; ein Wechsel blendet über die Musik-Lautstärke aus und ein.
 */

export type QuizMusic = 'lobby' | 'think' | 'mystery' | 'artwork' | null;

export type QuizSting =
  'question' | 'reveal' | 'hint' | 'buzz' | 'right' | 'wrong' | 'drum' | 'fanfare' | 'standings';

const MUTE_KEY = 'statsfinity.quizSoundMuted';
const LOOKAHEAD_S = 0.2;
const TICK_MS = 50;

/** Halbtöne über A4 → Frequenz. */
const hz = (semi: number) => 440 * Math.pow(2, semi / 12);

/** Akkorde als Halbtöne relativ zu A4 (Grundton, Terz, Quinte). */
const C = [-9, -5, -2];
const G = [-14, -10, -7];
const Am = [-12, -9, -5];
const F = [-16, -12, -9];
const Dm = [-19, -16, -12];
const E = [-17, -13, -10];

export class QuizSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private music: QuizMusic = null;
  /** 0 … 1, treibt Tempo und Tonhöhe der Musik des Karten-Rätsels. */
  private intensity = 0;
  private ducked = false;
  private nextStep = 0;
  private stepIndex = 0;
  muted = readMuted();

  /** Nach einem Klick aufrufen - erst dann darf der Browser Ton abspielen. */
  unlock(): void {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;
        this.master.connect(this.ctx.destination);
        this.musicBus = this.ctx.createGain();
        this.musicBus.gain.value = 0;
        this.musicBus.connect(this.master);
        this.noise = this.makeNoise();
      }
      void this.ctx.resume();
      if (!this.timer) this.timer = setInterval(() => this.schedule(), TICK_MS);
    } catch {
      this.ctx = null;
    }
  }

  get ready(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // egal
    }
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.05);
    }
  }

  /** Musik wechseln; dieselbe Schleife läuft ohne Neustart weiter. */
  setMusic(music: QuizMusic, intensity = 0): void {
    this.intensity = Math.max(0, Math.min(1, intensity));
    if (music === this.music) return;
    this.music = music;
    const ctx = this.ctx;
    if (!ctx) return;
    this.nextStep = ctx.currentTime + 0.25;
    this.stepIndex = 0;
    this.fadeMusic();
  }

  /** Musik während eines Buzzes leise stellen (die Antwort wird laut gesagt). */
  duck(on: boolean): void {
    if (on === this.ducked) return;
    this.ducked = on;
    this.fadeMusic();
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }

  private fadeMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const target = !this.music ? 0 : this.ducked ? 0.08 : 0.55;
    this.musicBus.gain.cancelScheduledValues(ctx.currentTime);
    this.musicBus.gain.setTargetAtTime(target, ctx.currentTime, 0.25);
  }

  // --- Taktgeber ------------------------------------------------------------------------------

  /** Tempo als Dauer einer Achtelnote in Sekunden. */
  private stepLength(): number {
    switch (this.music) {
      case 'lobby':
        return 60 / 116 / 2;
      case 'think':
        return 60 / 100 / 2;
      case 'mystery':
        return 60 / 84 / 2;
      case 'artwork':
        return 60 / (88 + 44 * this.intensity) / 2;
      default:
        return 0.25;
    }
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.music) return;
    if (this.nextStep < ctx.currentTime) this.nextStep = ctx.currentTime + 0.05;
    while (this.nextStep < ctx.currentTime + LOOKAHEAD_S) {
      this.playStep(this.music, this.stepIndex, this.nextStep);
      this.nextStep += this.stepLength();
      this.stepIndex++;
    }
  }

  /** Eine Achtelnote der jeweiligen Schleife. Ein Takt = 8 Schritte, eine Schleife = 4 Takte. */
  private playStep(music: Exclude<QuizMusic, null>, i: number, t: number): void {
    const bus = this.musicBus!;
    const step = i % 8;
    const bar = Math.floor(i / 8) % 4;
    const len = this.stepLength();
    switch (music) {
      case 'lobby': {
        // Fröhliche Show-Melodie: C – G – Am – F, Bass auf den Vierteln, Arpeggio, Hi-Hat
        const chord = [C, G, Am, F][bar];
        if (step % 2 === 0) this.note(hz(chord[0] - 12), t, len * 1.6, 'triangle', 0.32, bus);
        const arp = [0, 1, 2, 1, 0, 2, 1, 2][step];
        this.note(hz(chord[arp] + 12), t, len * 0.9, 'square', 0.05, bus);
        if (step % 2 === 1) this.hat(t, 0.05, bus);
        if (step === 0 || step === 4) this.kick(t, 0.35, bus);
        if (step === 2 || step === 6) this.snare(t, 0.12, bus);
        if (step === 0) {
          for (const n of chord) this.note(hz(n), t, len * 7, 'sine', 0.04, bus);
        }
        break;
      }
      case 'think': {
        // Nachdenken: Am – F – Dm – E, tickende Uhr, ruhiger Bass
        const chord = [Am, F, Dm, E][bar];
        this.click(t, step % 2 === 0 ? 2400 : 1800, 0.07, bus);
        if (step === 0 || step === 3 || step === 6) {
          this.note(hz(chord[0] - 12), t, len * 2, 'triangle', 0.3, bus);
        }
        if (step === 0) {
          for (const n of chord) this.note(hz(n), t, len * 8, 'sine', 0.035, bus);
        }
        if (step === 4) this.note(hz(chord[2] + 12), t, len * 2, 'triangle', 0.06, bus);
        break;
      }
      case 'mystery': {
        // Wer bin ich: geheimnisvoll, Glocken über einem tiefen Puls
        const chord = [Dm, Am, Dm, E][bar];
        if (step === 0 || step === 4) this.note(hz(chord[0] - 24), t, len * 3.5, 'sine', 0.4, bus);
        if (step === 0) {
          for (const n of chord) this.note(hz(n - 12), t, len * 8, 'triangle', 0.03, bus);
        }
        if (step === 2 || step === 7) {
          const n = chord[(bar + step) % 3] + 12;
          this.bell(hz(n), t, len * 4, 0.06, bus);
        }
        if (step % 2 === 1) this.click(t, 3200, 0.025, bus);
        break;
      }
      case 'artwork': {
        // Spannung: Ostinato, das mit jedem aufgedeckten Kartenteil höher und schneller wird, dazu Herzschlag
        const lift = Math.round(this.intensity * 7);
        const root = -24 + lift;
        const pattern = [0, 12, 3, 12, 0, 12, 5, 7];
        this.note(hz(root + pattern[step]), t, len * 0.9, 'sawtooth', 0.06, bus);
        if (step === 0 || step === 1) this.kick(t, step === 0 ? 0.45 : 0.25, bus);
        if (step % 2 === 1) this.hat(t, 0.03 + 0.04 * this.intensity, bus);
        if (step === 0 && bar % 2 === 0) {
          this.note(hz(root + 24), t, len * 16, 'sine', 0.03, bus);
          this.note(hz(root + 27), t, len * 16, 'sine', 0.02, bus);
        }
        break;
      }
    }
  }

  // --- Einzeltöne ------------------------------------------------------------------------------

  /** Kurzer Effekt über der Musik. */
  sting(kind: QuizSting): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const t = ctx.currentTime + 0.02;
    const out = this.master;
    switch (kind) {
      case 'question': {
        // "Wusch" nach oben plus Akzent
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(180, t);
        osc.frequency.exponentialRampToValueAtTime(1400, t + 0.35);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.12, t + 0.2);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        osc.connect(gain).connect(out);
        osc.start(t);
        osc.stop(t + 0.45);
        this.kick(t + 0.38, 0.5, out);
        this.note(hz(3), t + 0.38, 0.5, 'triangle', 0.15, out);
        this.note(hz(10), t + 0.38, 0.5, 'triangle', 0.1, out);
        break;
      }
      case 'reveal':
        // Kurzer Trommelwirbel, dann Akkord
        for (let i = 0; i < 10; i++) this.snare(t + i * 0.05, 0.04 + i * 0.01, out);
        this.kick(t + 0.52, 0.6, out);
        for (const n of [3, 7, 10, 15]) this.note(hz(n), t + 0.52, 0.9, 'triangle', 0.12, out);
        break;
      case 'hint':
        this.bell(hz(15), t, 0.9, 0.18, out);
        this.bell(hz(22), t + 0.12, 0.9, 0.12, out);
        break;
      case 'buzz':
        this.note(140, t, 0.55, 'sawtooth', 0.3, out);
        this.note(147, t, 0.55, 'square', 0.15, out);
        break;
      case 'right':
        [3, 7, 10, 15].forEach((n, i) =>
          this.note(hz(n), t + i * 0.09, 0.35, 'triangle', 0.25, out),
        );
        this.note(hz(22), t + 0.36, 0.8, 'sine', 0.15, out);
        break;
      case 'wrong':
        this.note(220, t, 0.25, 'square', 0.18, out);
        this.note(185, t + 0.22, 0.5, 'square', 0.18, out);
        break;
      case 'drum':
        for (let i = 0; i < 34; i++) this.snare(t + i * 0.055, 0.03 + i * 0.006, out);
        break;
      case 'fanfare':
        [-2, 3, 7, 10].forEach((n, i) => this.note(hz(n), t + i * 0.12, 0.5, 'sawtooth', 0.1, out));
        for (const n of [15, 19, 22]) this.note(hz(n), t + 0.5, 1.2, 'triangle', 0.14, out);
        this.kick(t + 0.5, 0.6, out);
        break;
      case 'standings':
        // Wirbel, während die Säulen wachsen, dann Tusch
        for (let i = 0; i < 30; i++) this.snare(t + i * 0.06, 0.03 + i * 0.005, out);
        [-2, 3, 7, 10].forEach((n, i) =>
          this.note(hz(n), t + 1.8 + i * 0.1, 0.5, 'sawtooth', 0.1, out),
        );
        for (const n of [15, 19, 22]) this.note(hz(n), t + 2.2, 1.4, 'triangle', 0.14, out);
        this.kick(t + 2.2, 0.6, out);
        break;
    }
  }

  private note(
    freq: number,
    t: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    out: AudioNode,
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private bell(freq: number, t: number, dur: number, vol: number, out: AudioNode): void {
    this.note(freq, t, dur, 'sine', vol, out);
    this.note(freq * 2.76, t, dur * 0.5, 'sine', vol * 0.3, out);
  }

  private kick(t: number, vol: number, out: AudioNode): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.15);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  private noiseHit(t: number, vol: number, dur: number, filterHz: number, out: AudioNode): void {
    const ctx = this.ctx!;
    if (!this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = filterHz;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(gain).connect(out);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private hat(t: number, vol: number, out: AudioNode): void {
    this.noiseHit(t, vol, 0.05, 7000, out);
  }

  private snare(t: number, vol: number, out: AudioNode): void {
    this.noiseHit(t, vol, 0.09, 1500, out);
  }

  private click(t: number, freq: number, vol: number, out: AudioNode): void {
    this.note(freq, t, 0.03, 'square', vol, out);
  }

  private makeNoise(): AudioBuffer {
    const ctx = this.ctx!;
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}
