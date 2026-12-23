export type Level = "Beginner" | "Intermediate" | "Advanced";
export type Instrument = "kick" | "snare" | "hihat" | "tom" | "crash";
export const TRAINER_VOICES = ["kick", "snare", "hihat", "openhat", "ride", "rimshot", "tomHigh", "tom", "tomLow", "crash", "cowbell", "shaker", "tambourine"] as const;
export type TrainerVoice = typeof TRAINER_VOICES[number];
/** Closest core-kit mesh used for the 3D strike animation of an expanded Trainer voice. */
export function trainerVoiceToKitInstrument(voice: TrainerVoice): Instrument {
  if (voice === "openhat" || voice === "ride" || voice === "shaker" || voice === "tambourine") return "hihat";
  if (voice === "rimshot") return "snare";
  if (voice === "tomHigh" || voice === "tomLow") return "tom";
  if (voice === "cowbell") return "crash";
  return voice;
}
export type SongInstrument = TrainerVoice | "custom1" | "custom2" | "custom3" | "custom4" | "custom5" | "custom6" | "custom7" | "custom8";
export const SONG_INSTRUMENTS: SongInstrument[] = [...TRAINER_VOICES, "custom1", "custom2", "custom3", "custom4", "custom5", "custom6", "custom7", "custom8"];
export type SongHitArticulation = "normal" | "flam" | "drag" | "buzz" | "roll" | "choke" | "foot-splash";
export type SongHitCondition = "always" | "first-repeat" | "last-repeat" | "odd-repeats" | "even-repeats" | "every-2" | "every-3" | "every-4";
export type MidiArticulation = "closed-hat" | "open-hat" | "pedal-hat" | "foot-splash" | "ride" | "crash" | "rimshot" | "side-stick";
export type SongPartHit = Omit<PatternHit, "instrument" | "articulation" | "tuplet" | "grace"> & { instrument: SongInstrument; velocity?: number; ghost?: boolean; articulation?: SongHitArticulation; sticking?: "R" | "L"; timingOffsetMs?: number; probability?: number; condition?: SongHitCondition; ratchet?: 2 | 3 | 4 };

export type PatternHit = {
  step: number;
  instrument: TrainerVoice;
  /** Optional right/left hand target, used by rudiment practice and notation. */
  sticking?: "R" | "L";
  accent?: boolean;
  /** Target MIDI-like strike strength for a Trainer dynamics exercise. */
  velocityTarget?: number;
  /** Optional engraving override used by notation-first rhythm dictation. */
  flagCount?: number;
  articulation?: "flam" | "drag" | "buzz";
  /** MusicXML tuplet ratio retained for exact score rendering and export. */
  tuplet?: { actualNotes: number; normalNotes: number };
  /** A MusicXML grace stroke, kept separate from its principal note. */
  grace?: true;
  /** MIDI kit articulation required for this hit when articulation scoring is enabled. */
  midiArticulationTarget?: MidiArticulation;
  /** Grid used by this event when a sight-reading phrase mixes rhythmic subdivisions. */
  sightSubdivision?: 4 | 8 | 12 | 16 | 20 | 28;
};

export type PracticePattern = {
  id: string;
  name: string;
  level: Level;
  description: string;
  /** Grid divisions per whole note. Trainer imports may use denser grids for exact tuplets. */
  subdivision: number;
  beats: number;
  defaultBpm: number;
  tempoRange: [number, number];
  hits: PatternHit[];
  /** Per-measure meter and tempo retained from score imports and tempo-map drills. */
  trainerMeasures?: TrainerMeasureMap[];
  /** Section ranges that should be scored and summarized as fills. */
  trainerFillStepRanges?: Array<[number, number]>;
  /** Score-derived tuplet ratio and visual grouping for notation-first display. */
  tupletLabel?: string;
  tupletGroupSteps?: number;
};

export type TrainerMeasureMap = { startStep: number; stepCount: number; meter: string; bpm: number };

export type Lesson = {
  id: string;
  order: number;
  level: Level;
  title: string;
  duration: number;
  summary: string;
  goals: string[];
  practicePatternId?: string;
};

export type Rudiment = PracticePattern & { sticking: string; coaching: string };
export type Groove = PracticePattern & { style: string; focus: string; meter?: string; feel?: "straight" | "triplet"; tags?: string[]; songPattern?: { hits: SongPartHit[] } };

export type HitRating = "great" | "good" | "miss" | "extra";
export type RatedHit = {
  instrument: TrainerVoice;
  rating: HitRating;
  offsetMs: number | null;
  velocity?: number;
  /** Target strike strength when the round uses a dynamics exercise. */
  velocityTarget?: number;
  accentTarget?: boolean;
  articulation?: "flam" | "drag" | "buzz";
  /** Source note engraving retained for portable Trainer history. */
  tuplet?: { actualNotes: number; normalNotes: number };
  grace?: true;
  /** Tempo-aware grace-note spacing target for flam and drag strokes. */
  articulationSpacingMs?: number;
  /** Marks a deliberate return to the groove after the final fill. */
  transition?: "landing";
  /** Musical role of the target, used to report timing by feel zone. */
  feelZone?: "straight" | "offbeat" | "backbeat" | "fill";
  /** MIDI pad articulation when the connected kit reports separate notes. */
  midiArticulation?: MidiArticulation;
  /** Required MIDI articulation when this hit was a scored target. */
  midiArticulationTarget?: MidiArticulation;
  /** Offset from the start of a round, including early grace-note taps. */
  atMs?: number;
  sustainMs?: number;
  /** Grid step and repetition identify a weak spot for targeted drills. */
  step?: number;
  repetition?: number;
  /** Hand target and hand key used during optional keyboard rudiment checking. */
  handTarget?: "R" | "L";
  handPlayed?: "R" | "L";
};

export type SessionResult = {
  id: string;
  patternId: string;
  patternName: string;
  bpm: number;
  playedAt: string;
  score: number;
  accuracy: number;
  great: number;
  good: number;
  miss: number;
  extra: number;
  maxCombo: number;
};

export type ProgressState = {
  version: 1;
  completedLessons: string[];
  lessonCompletedAt?: Record<string, string>;
  sessions: SessionResult[];
  bestScores: Record<string, number>;
  practiceDates: string[];
  settings: { sound: boolean; preferredBpm: number };
};
