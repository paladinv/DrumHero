import { createCustomGrooveId } from "./custom-grooves";
import { previewMidiImport, type MidiImportPreview } from "./song-builder-import";
import { TRAINER_VOICES, type Groove, type TrainerVoice, type PatternHit, type PracticePattern, type RatedHit } from "./types";
import { roundDurationMs, trainerMeasuresForPattern, trainerPatternForTempoMap, trainerStepAtElapsedMs, trainerStepStartMs, type TrainerRound } from "./trainer";

const DEFAULT_NOTE_MAP: Record<number, TrainerVoice | null> = {
  35: "kick", 36: "kick", 37: "rimshot", 38: "snare", 40: "snare",
  41: "tomLow", 42: "hihat", 43: "tomLow", 44: "hihat", 45: "tom", 46: "openhat",
  47: "tom", 48: "tomHigh", 49: "crash", 50: "tomHigh", 51: "ride", 52: "crash",
  53: "ride", 54: "tambourine", 55: "crash", 56: "cowbell", 57: "crash", 59: "ride", 82: "shaker",
};

function trainerVoice(value: unknown): TrainerVoice | null {
  return TRAINER_VOICES.includes(value as TrainerVoice) ? value as TrainerVoice : null;
}

function meterInfo(meter: string) {
  const match = meter.match(/(\d+)\s*\/\s*(\d+)/);
  const numerator = Number(match?.[1] ?? 4);
  const denominator = Number(match?.[2] ?? 4);
  if (numerator < 1 || numerator > 32 || ![2, 4, 8, 16].includes(denominator)) {
    throw new Error("This MIDI time signature cannot be represented in a Trainer groove.");
  }
  return { meter: `${numerator}/${denominator}`, quarterNotesPerBar: numerator * 4 / denominator };
}

export function trainerMidiPreview(buffer: ArrayBuffer, title: string): MidiImportPreview {
  if (buffer.byteLength > 2_000_000) throw new Error("Trainer MIDI files must be smaller than 2 MB.");
  return previewMidiImport(buffer, title);
}

export function createTrainerPatternFromMidi(preview: MidiImportPreview, options: {
  name: string;
  mapping: Record<number, TrainerVoice | null>;
  level?: Groove["level"];
}): Groove {
  if (preview.notes.length > 20_000) throw new Error("This file has too many note events for a Trainer groove.");
  const meterValues = [...new Set(preview.meters.map(item => item.meter))];
  const tempoValues = [...new Set(preview.tempos.map(item => item.bpm))];
  if (meterValues.length > 1 || tempoValues.length > 1) {
    throw new Error("Trainer grooves use one time signature and tempo. Simplify MIDI files with tempo or meter changes before importing.");
  }
  const meter = meterInfo(meterValues[0] ?? "4/4");
  const bpm = Math.max(40, Math.min(200, Math.round(preview.tempos[0]?.bpm ?? 80)));
  const mapped = preview.notes.flatMap(note => {
    const voice = options.mapping[note.note] === undefined
      ? trainerVoice(DEFAULT_NOTE_MAP[note.note])
      : trainerVoice(options.mapping[note.note]);
    return voice ? [{ ...note, voice }] : [];
  });
  if (!mapped.length) throw new Error("Map at least one MIDI pitch to a Trainer drum voice.");

  const validSubdivisions = ([4, 8, 12, 16] as const).filter(value => Number.isInteger(meter.quarterNotesPerBar * value / 4));
  const subdivision = validSubdivisions.reduce((best, candidate) => {
    const quantizationError = (value: number) => mapped.reduce((sum, note) => {
      const exact = note.tick * value / (preview.ppq * 4);
      return sum + Math.abs(exact - Math.round(exact));
    }, 0);
    const difference = quantizationError(candidate) - quantizationError(best);
    return difference < -0.0001 || (Math.abs(difference) <= 0.0001 && candidate < best) ? candidate : best;
  }, validSubdivisions[0] ?? 16);
  const lastNoteTick = mapped.reduce((latest, note) => Math.max(latest, note.tick), 0);
  const barCount = Math.max(1, Math.ceil(lastNoteTick / (preview.ppq * meter.quarterNotesPerBar)));
  const beats = barCount * meter.quarterNotesPerBar;
  const stepCount = Math.round(beats * subdivision / 4);
  if (stepCount > 512) throw new Error("This MIDI pattern is too long for the Trainer grid. Split it into shorter grooves.");
  const hits = mapped.map(note => {
    const step = Math.round(note.tick * subdivision / (preview.ppq * 4));
    return { step: Math.max(0, Math.min(stepCount - 1, step)), instrument: note.voice, accent: note.velocity >= 108, velocityTarget: note.velocity };
  });
  if (hits.length > 256) throw new Error("This MIDI pattern has more than 256 mapped hits. Split it into shorter grooves.");
  const name = options.name.trim().slice(0, 60);
  if (!name) throw new Error("Give the imported Trainer pattern a name.");
  const low = Math.max(40, bpm - 25), high = Math.min(200, bpm + 35);
  return {
    id: createCustomGrooveId(), name, level: options.level ?? "Intermediate",
    description: `Imported from MIDI · ${barCount} bar${barCount === 1 ? "" : "s"} · ${hits.length} mapped hits. Review the voice mapping and grid before practising.`,
    subdivision, beats, defaultBpm: bpm, tempoRange: [low, Math.max(low, high)], hits,
    style: "MIDI import", focus: "Imported drum pattern", meter: meter.meter,
    tags: ["midi import", `${subdivision === 4 ? "quarter" : subdivision === 8 ? "eighth" : subdivision === 12 ? "triplet" : "sixteenth"}-note grid`],
  };
}

function variableLength(value: number) {
  let current = Math.max(0, Math.floor(value));
  const bytes = [current & 0x7f];
  while ((current >>= 7) > 0) bytes.unshift((current & 0x7f) | 0x80);
  return bytes;
}

function uint32(value: number) {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

export function trainerPatternMidi(pattern: PracticePattern, bpm: number) {
  const noteFor: Record<TrainerVoice, number> = { kick: 36, snare: 38, hihat: 42, openhat: 46, ride: 51, rimshot: 37, tomHigh: 50, tom: 47, tomLow: 43, crash: 49, cowbell: 56, shaker: 82, tambourine: 54 };
  const measures = trainerMeasuresForPattern(pattern, bpm);
  const encoder = new TextEncoder();
  const title = [...encoder.encode(pattern.name.slice(0, 100))];
  const events: Array<{ tick: number; priority: number; bytes: number[] }> = [];
  measures.forEach(measure => {
    const tick = Math.max(0, Math.round(measure.startStep * 480 * 4 / pattern.subdivision));
    const micros = Math.round(60_000_000 / Math.max(40, Math.min(220, measure.bpm)));
    const [numeratorText, denominatorText] = meterInfo(measure.meter).meter.split("/");
    const numerator = Number(numeratorText), denominator = Number(denominatorText);
    const exponent = Math.max(0, Math.round(Math.log2(denominator)));
    events.push({ tick, priority: -2, bytes: [0xff, 0x51, 0x03, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff] });
    events.push({ tick, priority: -1, bytes: [0xff, 0x58, 0x04, numerator & 0xff, exponent, 24, 8] });
  });
  pattern.hits.forEach(hit => {
    const tick = Math.max(0, Math.round(hit.step * 480 * 4 / pattern.subdivision));
    const velocity = Math.max(1, Math.min(127, Math.round(hit.velocityTarget ?? (hit.accent ? 112 : 86))));
    const duration = Math.max(1, Math.round(480 * 4 / pattern.subdivision * 0.45));
    events.push({ tick, priority: 1, bytes: [0x99, noteFor[hit.instrument], velocity] });
    events.push({ tick: tick + duration, priority: 0, bytes: [0x89, noteFor[hit.instrument], 0] });
  });
  events.sort((a, b) => a.tick - b.tick || a.priority - b.priority);
  const track: number[] = [0, 0xff, 0x03, ...variableLength(title.length), ...title];
  let previousTick = 0;
  for (const event of events) {
    track.push(...variableLength(event.tick - previousTick), ...event.bytes);
    previousTick = event.tick;
  }
  track.push(0, 0xff, 0x2f, 0);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0];
  const file = [...header, 0x4d, 0x54, 0x72, 0x6b, ...uint32(track.length), ...track];
  return new Blob([new Uint8Array(file)], { type: "audio/midi" });
}

export const TRAINER_MIDI_NOTES: Record<TrainerVoice, number> = { kick: 36, snare: 38, hihat: 42, openhat: 46, ride: 51, rimshot: 37, tomHigh: 50, tom: 47, tomLow: 43, crash: 49, cowbell: 56, shaker: 82, tambourine: 54 };

/** Export only strikes the player actually performed; missed targets stay in the recap, not the MIDI take. */
export function trainerPerformanceMidi(round: TrainerRound, source?: PracticePattern) {
  const hits = (round.hits ?? []).filter((hit): hit is RatedHit & { atMs: number } => Number.isFinite(hit.atMs));
  if (!hits.length) throw new Error("This round has no timestamped played hits to export.");
  if (hits.length > 50_000) throw new Error("This performance is too large to export as one MIDI file.");
  const safeBpm = Math.max(40, Math.min(220, Math.round(round.bpm)));
  const events: Array<{ tick: number; priority: number; bytes: number[] }> = [];
  const scorePattern = source ? trainerPatternForTempoMap(source, round.bpm, round.tempoMap) : null;
  if (scorePattern) {
    const measures = trainerMeasuresForPattern(scorePattern, round.bpm);
    const patternDuration = Math.max(1, roundDurationMs(scorePattern, round.bpm));
    const measureDurations = measures.map(measure => measure.stepCount * 60_000 / measure.bpm * 4 / scorePattern.subdivision);
    const measureTickStarts: number[] = [];
    let patternTicks = 0;
    measures.forEach(measure => {
      measureTickStarts.push(patternTicks);
      patternTicks += Math.round(measure.stepCount * 480 * 4 / scorePattern.subdivision);
    });
    const measureStartMs = measures.map(measure => trainerStepStartMs(scorePattern, round.bpm, measure.startStep));
    const maxAt = hits.reduce((maximum, hit) => Math.max(maximum, hit.atMs), 0);
    const passCount = Math.min(2000, Math.max(1, Math.floor(Math.max(0, maxAt) / patternDuration) + 1));
    for (let pass = 0; pass < passCount; pass += 1) {
      measures.forEach((measure, index) => {
        const tick = pass * patternTicks + measureTickStarts[index]!;
        const micros = Math.round(60_000_000 / Math.max(40, Math.min(220, measure.bpm)));
        const [numeratorText, denominatorText] = meterInfo(measure.meter).meter.split("/");
        const numerator = Number(numeratorText), denominator = Number(denominatorText);
        events.push({ tick, priority: -2, bytes: [0xff, 0x51, 0x03, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff] });
        events.push({ tick, priority: -1, bytes: [0xff, 0x58, 0x04, numerator & 0xff, Math.max(0, Math.round(Math.log2(denominator))), 24, 8] });
      });
    }
    hits.forEach(hit => {
      const elapsed = Math.max(0, hit.atMs);
      const pass = Math.min(passCount - 1, Math.floor(elapsed / patternDuration));
      const withinPattern = Math.max(0, Math.min(patternDuration - 1, elapsed - pass * patternDuration));
      let measureIndex = measures.length - 1;
      for (let index = 0; index < measures.length - 1; index += 1) {
        if (withinPattern < measureStartMs[index + 1]!) { measureIndex = index; break; }
      }
      const measure = measures[measureIndex]!;
      const localMs = Math.max(0, Math.min(measureDurations[measureIndex]! - 0.01, withinPattern - measureStartMs[measureIndex]!));
      const tick = Math.max(0, Math.round(pass * patternTicks + measureTickStarts[measureIndex]! + localMs * measure.bpm * 480 / 60_000));
      const velocity = Math.max(1, Math.min(127, Math.round(hit.velocity ?? (hit.accentTarget ? 108 : 82))));
      const duration = Math.max(12, Math.round(55 * measure.bpm * 480 / 60_000));
      const note = TRAINER_MIDI_NOTES[hit.instrument];
      events.push({ tick, priority: 1, bytes: [0x99, note, velocity] });
      events.push({ tick: tick + duration, priority: 0, bytes: [0x89, note, 0] });
    });
  } else {
    const micros = Math.round(60_000_000 / safeBpm);
    const [meterNumeratorText, meterDenominatorText] = meterInfo(round.meter ?? "4/4").meter.split("/");
    const meterNumerator = Number(meterNumeratorText), meterDenominator = Number(meterDenominatorText);
    const meterExponent = Math.max(0, Math.round(Math.log2(meterDenominator)));
    const minAt = hits.reduce((minimum, hit) => Math.min(minimum, hit.atMs), 0);
    events.push({ tick: 0, priority: -2, bytes: [0xff, 0x51, 0x03, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff] });
    events.push({ tick: 0, priority: -1, bytes: [0xff, 0x58, 0x04, meterNumerator & 0xff, meterExponent, 24, 8] });
    hits.forEach(hit => {
      const tick = Math.max(0, Math.round((hit.atMs - minAt) * safeBpm * 480 / 60_000));
      const note = TRAINER_MIDI_NOTES[hit.instrument];
      const velocity = Math.max(1, Math.min(127, Math.round(hit.velocity ?? (hit.accentTarget ? 108 : 82))));
      const duration = Math.max(12, Math.round(55 * safeBpm * 480 / 60_000));
      events.push({ tick, priority: 1, bytes: [0x99, note, velocity] });
      events.push({ tick: tick + duration, priority: 0, bytes: [0x89, note, 0] });
    });
  }
  events.sort((a, b) => a.tick - b.tick || a.priority - b.priority);
  const encoder = new TextEncoder();
  const name = [...encoder.encode(`${round.patternName} · played take`.slice(0, 100))];
  const track: number[] = [
    0, 0xff, 0x03, ...variableLength(name.length), ...name,
  ];
  let previousTick = 0;
  for (const event of events) {
    track.push(...variableLength(event.tick - previousTick), ...event.bytes);
    previousTick = event.tick;
  }
  track.push(0, 0xff, 0x2f, 0);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0];
  return new Blob([new Uint8Array([...header, 0x4d, 0x54, 0x72, 0x6b, ...uint32(track.length), ...track])], { type: "audio/midi" });
}

/** Quantize one played pass onto the source score grid as a new editable Trainer groove. */
export function trainerPerformanceGroove(round: TrainerRound, source: PracticePattern, passNumber = 1): Groove {
  const takePattern = trainerPatternForTempoMap(source, round.bpm, round.tempoMap);
  const duration = Math.max(1, roundDurationMs(takePattern, round.bpm));
  const passIndex = Math.max(0, Math.min(Math.max(0, (round.repetitions ?? 1) - 1), Math.floor(passNumber) - 1));
  const recorded = (round.hits ?? []).filter((hit): hit is RatedHit & { atMs: number } =>
    typeof hit.atMs === "number" && Number.isFinite(hit.atMs) && hit.rating !== "miss" && (hit.repetition ?? Math.floor(Math.max(0, hit.atMs) / duration)) === passIndex);
  if (!recorded.length) throw new Error("This pass has no played strikes to save as a groove.");
  if (recorded.length > 256) throw new Error("This pass has more than 256 strikes. Save a shorter pass as a groove.");
  const totalSteps = Math.max(1, Math.round(source.beats * source.subdivision / 4));
  const hits: PatternHit[] = recorded.map(hit => {
    const elapsed = Math.max(0, Math.min(duration - 1, hit.atMs - passIndex * duration));
    const lower = trainerStepAtElapsedMs(takePattern, round.bpm, elapsed);
    const before = trainerStepStartMs(takePattern, round.bpm, lower);
    const after = trainerStepStartMs(takePattern, round.bpm, Math.min(totalSteps, lower + 1));
    const step = elapsed - before > after - elapsed ? Math.min(totalSteps - 1, lower + 1) : lower;
    const velocityTarget = Math.round(Math.max(1, Math.min(127, hit.velocity ?? hit.velocityTarget ?? (hit.accentTarget ? 112 : 86))));
    return {
      step,
      instrument: hit.instrument,
      accent: hit.velocity !== undefined ? hit.velocity >= 100 : Boolean(hit.accentTarget),
      velocityTarget,
      ...(hit.handPlayed || hit.handTarget ? { sticking: hit.handPlayed ?? hit.handTarget } : {}),
      ...(hit.articulation ? { articulation: hit.articulation } : {}),
      ...(hit.midiArticulation ? { midiArticulationTarget: hit.midiArticulation } : {}),
      ...(hit.tuplet ? { tuplet: { ...hit.tuplet } } : {}),
      ...(hit.grace ? { grace: true as const } : {}),
    };
  });
  const name = (source.name + " · Take " + (passIndex + 1)).slice(0, 60);
  const low = Math.max(40, Math.min(200, round.bpm - 25));
  const high = Math.max(low, Math.min(200, round.bpm + 35));
  return {
    id: createCustomGrooveId(),
    name,
    level: source.level,
    description: "Quantized from pass " + (passIndex + 1) + " of a played Trainer round. Edit this groove to refine the take.",
    subdivision: source.subdivision,
    beats: source.beats,
    defaultBpm: round.bpm,
    tempoRange: [low, high],
    hits,
    trainerMeasures: trainerMeasuresForPattern(takePattern, round.bpm),
    style: "Trainer take",
    focus: "Your recorded drum performance",
    meter: "meter" in source && typeof source.meter === "string" ? source.meter : round.meter ?? "4/4",
    tags: ["recorded take", "editable groove", round.source],
  };
}

function xmlEscape(value: string) {
  return value.replace(/[&<>\"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&apos;" })[character]!);
}

/** Export the Trainer's active score as a percussion MusicXML part. */
export function trainerPatternMusicXml(pattern: PracticePattern, bpm: number) {
  const measures = trainerMeasuresForPattern(pattern, bpm);
  const bars = measures.length;
  const divisions = pattern.subdivision;
  const stepDuration = 4;
  const notes: Record<TrainerVoice, { gm: number; step: string; octave: number; label: string }> = {
    kick: { gm: 36, step: "C", octave: 3, label: "Bass Drum" },
    snare: { gm: 38, step: "E", octave: 4, label: "Acoustic Snare" },
    hihat: { gm: 42, step: "G", octave: 5, label: "Closed Hi-Hat" },
    openhat: { gm: 46, step: "A", octave: 5, label: "Open Hi-Hat" },
    ride: { gm: 51, step: "C", octave: 6, label: "Ride Cymbal 1" },
    rimshot: { gm: 37, step: "D", octave: 3, label: "Side Stick / Rimshot" },
    tomHigh: { gm: 50, step: "D", octave: 5, label: "High Tom" },
    tomLow: { gm: 43, step: "G", octave: 4, label: "Low Floor Tom" },
    crash: { gm: 49, step: "F", octave: 5, label: "Crash Cymbal 1" },
    cowbell: { gm: 56, step: "G", octave: 6, label: "Cowbell" },
    shaker: { gm: 82, step: "A", octave: 6, label: "Shaker" },
    tambourine: { gm: 54, step: "F", octave: 6, label: "Tambourine" },
    tom: { gm: 47, step: "D", octave: 4, label: "Low-Mid Tom" },
  };
  const usedVoices = [...new Set(pattern.hits.map(hit => hit.instrument))];
  const instrumentId = (voice: TrainerVoice) => `P1-I${usedVoices.indexOf(voice) + 1}`;
  const scoreInstruments = usedVoices.map(voice => `<score-instrument id="${instrumentId(voice)}"><instrument-name>${notes[voice].label}</instrument-name></score-instrument><midi-instrument id="${instrumentId(voice)}"><midi-channel>10</midi-channel><midi-program>1</midi-program><midi-unpitched>${notes[voice].gm + 1}</midi-unpitched></midi-instrument>`).join("");
  const ratioFromLabel = pattern.tupletLabel?.match(/^(\d+):(\d+)$/);
  const globalTuplet = ratioFromLabel ? { actualNotes: Number(ratioFromLabel[1]), normalNotes: Number(ratioFromLabel[2]) } : null;
  const noteTypeForNormalCount = (count?: number) => count === 1 ? "quarter" : count === 2 ? "eighth" : count === 4 ? "16th" : count === 8 ? "32nd" : count === 16 ? "64th" : pattern.subdivision === 4 ? "quarter" : pattern.subdivision <= 12 ? "eighth" : "16th";
  const noteTypeForHit = (hit: PatternHit, tuplet?: { actualNotes: number; normalNotes: number } | null) => {
    const flagTypes = ["quarter", "eighth", "16th", "32nd", "64th"] as const;
    return hit.flagCount === undefined ? noteTypeForNormalCount(tuplet?.normalNotes) : flagTypes[Math.max(0, Math.min(flagTypes.length - 1, hit.flagCount))] ?? "quarter";
  };
  const timeModification = (ratio?: { actualNotes: number; normalNotes: number } | null) => ratio
    ? `<time-modification><actual-notes>${ratio.actualNotes}</actual-notes><normal-notes>${ratio.normalNotes}</normal-notes></time-modification>`
    : "";
  const hitByStep = new Map<number, typeof pattern.hits>();
  for (const hit of pattern.hits) hitByStep.set(hit.step, [...(hitByStep.get(hit.step) ?? []), hit]);
  const globalTupletGroupSteps = Math.max(1, pattern.tupletGroupSteps ?? pattern.subdivision / 4);
  const tupletBracket = (start: boolean, end: boolean) => `${start ? '<tuplet type="start" number="1"/>' : ""}${end ? '<tuplet type="stop" number="1"/>' : ""}`;
  const measureXml = Array.from({ length: bars }, (_, bar) => {
    const measure = measures[bar]!;
    const signature = meterInfo(measure.meter).meter.split("/");
    const numerator = Number(signature[0]), denominator = Number(signature[1]);
    const measureBpm = Math.max(40, Math.min(220, Math.round(measure.bpm)));
    const body = Array.from({ length: measure.stepCount }, (_, localStep) => {
      const step = measure.startStep + localStep;
      const group = (hitByStep.get(step) ?? []).filter(hit => usedVoices.includes(hit.instrument));
      if (!group.length) {
        const start = Boolean(globalTuplet && step % globalTupletGroupSteps === 0);
        const end = Boolean(globalTuplet && (step + 1) % globalTupletGroupSteps === 0);
        const notations = start || end ? `<notations>${tupletBracket(start, end)}</notations>` : "";
        return `<note><rest/><duration>${stepDuration}</duration><voice>1</voice><type>${noteTypeForNormalCount(globalTuplet?.normalNotes)}</type>${timeModification(globalTuplet)}${notations}</note>`;
      }
      const graceGroup = group.filter(hit => hit.grace);
      const principalGroup = group.filter(hit => !hit.grace);
      const graceXml = graceGroup.map((hit, index) => {
        const note = notes[hit.instrument];
        const tuplet = hit.tuplet ?? globalTuplet;
        const tupletGroupSteps = Math.max(1, hit.tuplet ? pattern.tupletGroupSteps ?? hit.tuplet.actualNotes : globalTupletGroupSteps);
        const tupletStart = Boolean(tuplet && step % tupletGroupSteps === 0 && index === 0);
        const tupletEnd = Boolean(tuplet && (step + 1) % tupletGroupSteps === 0 && index === graceGroup.length - 1 && principalGroup.length === 0);
        const accents = hit.accent ? "<articulations><accent/></articulations>" : "";
        const sticking = hit.sticking ? `<technical><other-technical>${hit.sticking}</other-technical></technical>` : "";
        const notations = accents || sticking || tupletStart || tupletEnd ? `<notations>${accents}${sticking}${tupletBracket(tupletStart, tupletEnd)}</notations>` : "";
        return `<note>${index ? "<chord/>" : ""}<grace slash="yes"/><unpitched><display-step>${note.step}</display-step><display-octave>${note.octave}</display-octave></unpitched><instrument id="${instrumentId(hit.instrument)}"/><voice>1</voice><type>${noteTypeForHit(hit, tuplet)}</type>${timeModification(tuplet)}<stem>${hit.instrument === "kick" || hit.instrument === "snare" || hit.instrument === "tom" ? "down" : "up"}</stem>${notations}</note>`;
      }).join("");
      const principalXml = principalGroup.map((hit, index) => {
        const note = notes[hit.instrument];
        const tuplet = hit.tuplet ?? globalTuplet;
        const tupletGroupSteps = Math.max(1, hit.tuplet ? pattern.tupletGroupSteps ?? hit.tuplet.actualNotes : globalTupletGroupSteps);
        const tupletStart = Boolean(tuplet && step % tupletGroupSteps === 0 && index === 0 && graceGroup.length === 0);
        const tupletEnd = Boolean(tuplet && (step + 1) % tupletGroupSteps === 0 && index === principalGroup.length - 1);
        const accents = hit.accent ? "<articulations><accent/></articulations>" : "";
        const sticking = hit.sticking ? `<technical><other-technical>${hit.sticking}</other-technical></technical>` : "";
        const articulation = hit.articulation ? `<other-notation type="single">${xmlEscape(hit.articulation)}</other-notation>` : "";
        const articulationText = hit.midiArticulationTarget ? `<other-notation type="single">${xmlEscape(hit.midiArticulationTarget.replaceAll("-", " "))}</other-notation>` : "";
        const tupletNotation = tupletBracket(tupletStart, tupletEnd);
        const notations = accents || sticking || articulation || articulationText || tupletNotation
          ? `<notations>${accents}${sticking}${articulation}${articulationText}${tupletNotation}</notations>` : "";
        return `<note>${index ? "<chord/>" : ""}<unpitched><display-step>${note.step}</display-step><display-octave>${note.octave}</display-octave></unpitched><instrument id="${instrumentId(hit.instrument)}"/><duration>${stepDuration}</duration><voice>1</voice><type>${noteTypeForHit(hit, tuplet)}</type>${timeModification(tuplet)}<stem>${hit.instrument === "kick" || hit.instrument === "snare" || hit.instrument === "tom" ? "down" : "up"}</stem>${notations}</note>`;
      }).join("");
      const graceOnlyRest = graceGroup.length > 0 && principalGroup.length === 0
        ? `<note><rest/><duration>${stepDuration}</duration><voice>1</voice><type>${noteTypeForNormalCount(globalTuplet?.normalNotes)}</type>${timeModification(globalTuplet)}</note>`
        : "";
      return graceXml + principalXml + graceOnlyRest;
    }).join("");
    const attributes = `<attributes><divisions>${divisions}</divisions><time><beats>${numerator}</beats><beat-type>${denominator}</beat-type></time><clef><sign>percussion</sign><line>2</line></clef></attributes>`;
    const direction = `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${measureBpm}</per-minute></metronome></direction-type><sound tempo="${measureBpm}"/></direction>`;
    return `<measure number="${bar + 1}">${attributes}${direction}${body}</measure>`;
  }).join("");
  const partList = `<part-list><score-part id="P1"><part-name>Drum Set</part-name>${scoreInstruments}</score-part></part-list>`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>${xmlEscape(pattern.name)}</work-title></work><identification><creator type="composer">Drum Hero Trainer</creator></identification>${partList}<part id="P1">${measureXml}</part></score-partwise>`;
  return new Blob([xml], { type: "application/vnd.recordare.musicxml+xml" });
}
