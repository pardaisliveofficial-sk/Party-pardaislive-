import { resolveMediaUrl } from './apiClient';

export interface LiveDpEmojiItem {
  id: string;
  emoji: string;
  label: string;
  anim: 'shake' | 'cry' | 'pulse' | 'bounce' | 'spin' | 'pop';
}

export const LIVE_DP_EMOJIS: LiveDpEmojiItem[] = [
  { id: 'laugh', emoji: '😂', label: 'Laugh', anim: 'shake' },
  { id: 'rofl', emoji: '🤣', label: 'ROFL', anim: 'spin' },
  { id: 'cry', emoji: '😭', label: 'Cry', anim: 'cry' },
  { id: 'sad', emoji: '😢', label: 'Sad', anim: 'cry' },
  { id: 'love', emoji: '😍', label: 'Love', anim: 'pulse' },
  { id: 'kiss', emoji: '😘', label: 'Kiss', anim: 'pop' },
  { id: 'angry', emoji: '😡', label: 'Angry', anim: 'shake' },
  { id: 'party', emoji: '🥳', label: 'Party', anim: 'bounce' },
  { id: 'cool', emoji: '😎', label: 'Cool', anim: 'pop' },
  { id: 'shock', emoji: '🤯', label: 'OMG', anim: 'shake' },
  { id: 'shy', emoji: '🙈', label: 'Shy', anim: 'bounce' },
  { id: 'sleep', emoji: '😴', label: 'Sleepy', anim: 'pulse' },
  { id: 'clap', emoji: '👏', label: 'Clap', anim: 'bounce' },
  { id: 'fire', emoji: '🔥', label: 'Fire', anim: 'pulse' },
  { id: 'heartbreak', emoji: '💔', label: 'Broken', anim: 'cry' },
  { id: 'crown', emoji: '👑', label: 'Royal', anim: 'pop' },
];

export interface FunnySoundRecord {
  id: string;
  name: string;
  emoji: string;
  category: 'Comedy' | 'Applause' | 'Drama' | 'Vibe';
  audioUrl: string;
  synthPreset: string;
  volume: number;
  displayOrder: number;
  active: boolean;
}

export const FALLBACK_FUNNY_SOUNDS: FunnySoundRecord[] = [
  { id: 'sound-laugh', name: 'Hahaha Laugh', emoji: '😂', category: 'Comedy', audioUrl: '', synthPreset: 'laugh', volume: 0.9, displayOrder: 1, active: true },
  { id: 'sound-clap', name: 'Applause', emoji: '👏', category: 'Applause', audioUrl: '', synthPreset: 'clap', volume: 0.9, displayOrder: 2, active: true },
  { id: 'sound-badumtss', name: 'Ba-Dum-Tss', emoji: '🥁', category: 'Comedy', audioUrl: '', synthPreset: 'badumtss', volume: 0.9, displayOrder: 3, active: true },
  { id: 'sound-airhorn', name: 'Party Horn', emoji: '🎺', category: 'Vibe', audioUrl: '', synthPreset: 'airhorn', volume: 0.85, displayOrder: 4, active: true },
  { id: 'sound-sad', name: 'Sad Wah-Wah', emoji: '🎻', category: 'Drama', audioUrl: '', synthPreset: 'sad_trombone', volume: 0.85, displayOrder: 5, active: true },
  { id: 'sound-omg', name: 'OMG Shock', emoji: '😱', category: 'Drama', audioUrl: '', synthPreset: 'shock', volume: 0.85, displayOrder: 6, active: true },
  { id: 'sound-kiss', name: 'Mwah Kiss', emoji: '💋', category: 'Vibe', audioUrl: '', synthPreset: 'kiss', volume: 0.9, displayOrder: 7, active: true },
  { id: 'sound-cheer', name: 'Woohoo!', emoji: '🎉', category: 'Applause', audioUrl: '', synthPreset: 'cheer', volume: 0.9, displayOrder: 8, active: true },
];

let sharedAudioCtx: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => undefined);
  }
  return sharedAudioCtx;
}

function playNoiseBurst(ctx: AudioContext, start: number, duration: number, vol: number, freq: number, q = 1.5) {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * duration));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.45));
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(freq, start);
  filter.Q.setValueAtTime(q, start);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(start);
  src.stop(start + duration + 0.02);
}

export function playSynthFunnyPreset(preset: string, volume = 0.85): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const vol = Math.min(1, Math.max(0.08, Number(volume) || 0.85)) * 0.38;
  const now = ctx.currentTime + 0.01;
  const p = String(preset || 'laugh').toLowerCase();

  if (p === 'laugh') {
    // Bouncy comedic "Ha-ha-ha-ha!" vocal formant pulses
    const freqs = [520, 470, 430, 390, 355];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.14;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f * 1.15, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.82, t + 0.11);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(vol, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.13);
    });
    return;
  }

  if (p === 'clap') {
    // Crisp crowd applause burst
    for (let i = 0; i < 11; i++) {
      const offset = i * 0.075 + Math.random() * 0.02;
      playNoiseBurst(ctx, now + offset, 0.09, vol * (0.7 + Math.random() * 0.5), 1150 + Math.random() * 650, 1.4);
    }
    return;
  }

  if (p === 'badumtss') {
    // Classic comedy punchline: Tom 1 -> Tom 2 -> Cymbal splash
    const hitDrum = (t: number, startF: number, endF: number) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startF, t);
      osc.frequency.exponentialRampToValueAtTime(endF, t + 0.14);
      g.gain.setValueAtTime(vol * 1.3, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.17);
    };
    hitDrum(now, 210, 88);
    hitDrum(now + 0.16, 155, 62);
    playNoiseBurst(ctx, now + 0.34, 0.55, vol * 0.9, 5800, 0.7);
    return;
  }

  if (p === 'airhorn') {
    // Classic DJ Party Airhorn ("BWA-BWA-BWAAAA!")
    const blast = (t: number, dur: number) => {
      [440, 554.37, 659.25].forEach((freq) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(vol * 0.45, t + 0.02);
        g.gain.setValueAtTime(vol * 0.42, t + dur - 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      });
    };
    blast(now, 0.14);
    blast(now + 0.17, 0.14);
    blast(now + 0.34, 0.46);
    return;
  }

  if (p === 'sad_trombone') {
    // Iconic "Wah-wah-wah-waaaah" descending brass
    const notes = [
      { f: 311.13, t: 0, d: 0.24 },
      { f: 293.66, t: 0.26, d: 0.24 },
      { f: 277.18, t: 0.52, d: 0.24 },
      { f: 261.63, t: 0.78, d: 0.52, slide: 238 },
    ];
    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(920, now + n.t);
      osc.frequency.setValueAtTime(n.f, now + n.t);
      if (n.slide) osc.frequency.linearRampToValueAtTime(n.slide, now + n.t + n.d);
      g.gain.setValueAtTime(0.001, now + n.t);
      g.gain.linearRampToValueAtTime(vol * 0.75, now + n.t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
      osc.connect(filter);
      filter.connect(g);
      g.connect(ctx.destination);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.02);
    });
    return;
  }

  if (p === 'shock') {
    // Dramatic rising "Gasp / OMG!" stinger
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(960, now + 0.22);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.45);
    g.gain.setValueAtTime(vol * 0.85, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.5);
    return;
  }

  if (p === 'kiss') {
    // Playful "Mwah!" pop + sparkle chime
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.09);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
    playNoiseBurst(ctx, now + 0.08, 0.12, vol * 0.55, 2800, 2);
    return;
  }

  // Default: 'cheer' bright celebration arpeggio
  [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
    const t = now + i * 0.08;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.28);
  });
}

export function playFunnySoundReaction(opts: {
  audioUrl?: string;
  synthPreset?: string;
  volume?: number;
}): void {
  const vol = Math.min(1, Math.max(0.05, Number(opts.volume ?? 0.9)));
  const url = String(opts.audioUrl || '').trim();
  if (url) {
    try {
      const audio = new Audio(resolveMediaUrl(url));
      audio.volume = vol;
      void audio.play().catch(() => {
        playSynthFunnyPreset(opts.synthPreset || 'laugh', vol);
      });
      return;
    } catch {
      // fall back to synth
    }
  }
  playSynthFunnyPreset(opts.synthPreset || 'laugh', vol);
}
