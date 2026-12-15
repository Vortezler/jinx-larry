// Small synthesized sounds, made with the Web Audio API. There are no audio files
// to license or load. Nothing plays until the player has touched the page, and
// the mute switch is remembered.
const KEY = 'jinx-larry-muted';

type Note = { freq: number; at: number; length: number; type?: OscillatorType; gain?: number; slideTo?: number };

export class Sound {
  private context: AudioContext | null = null;
  muted: boolean;

  constructor() {
    let stored = false;
    try { stored = localStorage.getItem(KEY) === '1'; } catch { /* storage may be blocked in a frame */ }
    this.muted = stored;
    const unlock = () => { this.ensure(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  setMuted(value: boolean) {
    this.muted = value;
    try { localStorage.setItem(KEY, value ? '1' : '0'); } catch { /* ignore */ }
  }

  private ensure(): AudioContext | null {
    if (this.context) return this.context;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try { this.context = new Ctor(); } catch { return null; }
    return this.context;
  }

  private play(notes: Note[]) {
    if (this.muted) return;
    const context = this.ensure();
    if (!context) return;
    if (context.state === 'suspended') void context.resume();
    const start = context.currentTime + 0.01;
    for (const note of notes) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = note.type ?? 'sine';
      oscillator.frequency.setValueAtTime(note.freq, start + note.at);
      if (note.slideTo) oscillator.frequency.exponentialRampToValueAtTime(note.slideTo, start + note.at + note.length);
      const peak = note.gain ?? 0.12;
      gain.gain.setValueAtTime(0.0001, start + note.at);
      gain.gain.exponentialRampToValueAtTime(peak, start + note.at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + note.at + note.length);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start + note.at);
      oscillator.stop(start + note.at + note.length + 0.05);
    }
  }

  /** Last seconds of a question. */
  tick(urgent = false) { this.play([{ freq: urgent ? 1040 : 880, at: 0, length: 0.07, type: 'square', gain: urgent ? 0.07 : 0.04 }]); }
  /** An answer was locked in. */
  lock() { this.play([{ freq: 520, at: 0, length: 0.06, type: 'triangle' }, { freq: 780, at: 0.05, length: 0.09, type: 'triangle' }]); }
  /** The reveal begins. */
  reveal() { this.play([{ freq: 220, at: 0, length: 0.5, type: 'sawtooth', gain: 0.05, slideTo: 440 }, { freq: 660, at: 0.45, length: 0.2, type: 'triangle' }]); }
  /** Larry got a match, or you matched him. */
  jinx() { this.play([{ freq: 990, at: 0, length: 0.4, type: 'sine', gain: 0.1 }, { freq: 1320, at: 0.08, length: 0.5, type: 'sine', gain: 0.07 }, { freq: 330, at: 0, length: 0.5, type: 'triangle', gain: 0.06 }]); }
  /** Safe. */
  safe() { this.play([{ freq: 440, at: 0, length: 0.1, type: 'triangle' }, { freq: 660, at: 0.1, length: 0.16, type: 'triangle' }]); }
  /** Match over. */
  win() { this.play([523, 659, 784, 1047].map((freq, index) => ({ freq, at: index * 0.13, length: 0.3, type: 'triangle' as OscillatorType, gain: 0.1 }))); }
}
