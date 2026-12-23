import type { PracticePattern } from "./types";
import { roundDurationMs, trainerMeasuresForPattern, trainerStepStartMs } from "./trainer";

export type TrainerBackingStyle = "rock" | "funk" | "shuffle";
export type TrainerBackingNote = { step: number; kind: "bass" | "chord" | "shaker"; frequency: number; duration: number; level: number };

export function trainerBackingNotes(pattern: PracticePattern, style: TrainerBackingStyle): TrainerBackingNote[] {
  const measures = trainerMeasuresForPattern(pattern, pattern.defaultBpm);
  const roots = [55, 65.4, 73.4, 49];
  const notes: TrainerBackingNote[] = [];
  measures.forEach((measure, bar) => {
    const denominator = Number(measure.meter.match(/\d+\s*\/\s*(\d+)/)?.[1] ?? 4);
    const numerator = Number(measure.meter.match(/(\d+)\s*\//)?.[1] ?? 4);
    const pulseSteps = denominator === 8 && numerator % 3 === 0 ? pattern.subdivision * 3 / 8 : pattern.subdivision / denominator;
    const pulseCount = Math.max(1, Math.round(measure.stepCount / pulseSteps));
    const root = roots[bar % roots.length];
    for (let localStep = 0; localStep < measure.stepCount; localStep += 1) {
      const step = measure.startStep + localStep;
      const beat = Math.floor(localStep / pulseSteps);
      const withinBeat = Math.round(localStep - beat * pulseSteps);
      const downbeatBass = (beat === 0 || (pulseCount >= 4 && beat === 2)) && withinBeat === 0;
      const funkPickup = style === "funk" && pulseCount >= 3 && beat === 1 && withinBeat === pulseSteps - 1;
      const chordBeat = pulseCount >= 4 ? beat === 1 || beat === 3 : pulseCount >= 3 ? beat === 1 : beat > 0 && beat % 2 === 1;
      const chordHit = withinBeat === 0 && chordBeat;
      const swungOffbeat = style === "shuffle" && pulseSteps >= 2 && withinBeat === pulseSteps - 1;
      const straightOffbeat = style !== "shuffle" && pulseSteps >= 2 && withinBeat === Math.floor(pulseSteps / 2);
      if (downbeatBass || funkPickup) notes.push({ step, kind: "bass", frequency: beat === 2 ? root * 1.5 : root, duration: 0.22, level: 0.095 });
      if (chordHit) notes.push({ step, kind: "chord", frequency: root * 2, duration: 0.14, level: 0.035 });
      if (swungOffbeat || straightOffbeat) notes.push({ step, kind: "shaker", frequency: 3600, duration: 0.045, level: 0.012 });
    }
  });
  return notes;
}

export function scheduleTrainerBackingWindow(context: AudioContext, pattern: PracticePattern, style: TrainerBackingStyle, bpm: number, startAtMs: number, nowMs: number, windowMs: number, scheduled: Set<number>, activeNodes?: Set<AudioScheduledSourceNode>) {
  const events = trainerBackingNotes(pattern, style);
  const duration = roundDurationMs(pattern, bpm);
  const firstRepetition = Math.max(0, Math.floor((nowMs - startAtMs) / duration));
  const lastRepetition = Math.max(firstRepetition, Math.floor((nowMs + windowMs - startAtMs) / duration));
  for (let repetition = firstRepetition; repetition <= lastRepetition; repetition += 1) {
    events.forEach((event, index) => {
      const atMs = startAtMs + repetition * duration + trainerStepStartMs(pattern, bpm, event.step);
      if (atMs < nowMs - 80 || atMs > nowMs + windowMs) return;
      const key = repetition * Math.max(1, events.length) + index;
      if (scheduled.has(key)) return;
      scheduled.add(key);
      const eventAt = context.currentTime + Math.max(0, (atMs - performance.now()) / 1000);
      const oscillator = context.createOscillator();
      const filter = context.createBiquadFilter();
      const gain = context.createGain();
      oscillator.type = event.kind === "bass" ? "sine" : event.kind === "chord" ? "triangle" : "sawtooth";
      oscillator.frequency.setValueAtTime(event.frequency, eventAt);
      filter.type = event.kind === "shaker" ? "highpass" : "lowpass";
      filter.frequency.setValueAtTime(event.kind === "shaker" ? 4200 : 1200, eventAt);
      gain.gain.setValueAtTime(0.0001, eventAt);
      gain.gain.exponentialRampToValueAtTime(event.level, eventAt + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, eventAt + event.duration);
      oscillator.connect(filter); filter.connect(gain); gain.connect(context.destination);
      if (activeNodes) {
        activeNodes.add(oscillator);
        oscillator.addEventListener("ended", () => activeNodes.delete(oscillator), { once: true });
      }
      oscillator.start(eventAt); oscillator.stop(eventAt + event.duration + 0.01);
    });
  }
}
