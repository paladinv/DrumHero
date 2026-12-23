import { SONG_INSTRUMENTS, TRAINER_VOICES, type Groove, type SongPartHit, type TrainerMeasureMap, type TrainerVoice } from "./types";

export const CUSTOM_GROOVES_KEY = "drum-hero:custom-grooves:v1";
export const CUSTOM_GROOVES_EVENT = "drum-hero:custom-grooves-change";
const voices: readonly TrainerVoice[] = TRAINER_VOICES;

export function createCustomGrooveId() {
  const token = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  return `custom-${token}`;
}

export function parseCustomGrooves(raw: string | null): Groove[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    return value.flatMap((item): Groove[] => {
      if (!item || typeof item !== "object") return [];
      const candidate = item as Partial<Groove>;
      const cells = candidate.beats && candidate.subdivision ? Math.ceil(candidate.beats * candidate.subdivision / 4) : 0;
      const trainerFillStepRanges = candidate.trainerFillStepRanges;
      const validFillRanges = trainerFillStepRanges === undefined || (Array.isArray(trainerFillStepRanges) && trainerFillStepRanges.length <= 16 && trainerFillStepRanges.every((range) => Array.isArray(range) && range.length === 2 && Number.isInteger(range[0]) && Number.isInteger(range[1]) && range[0] >= 0 && range[1] > range[0] && range[1] <= cells));
      const trainerMeasures = candidate.trainerMeasures;
      const validTrainerMeasures = trainerMeasures === undefined || (Array.isArray(trainerMeasures) && trainerMeasures.length > 0 && trainerMeasures.length <= 64 && trainerMeasures.every((measure, index) => measure && Number.isInteger(measure.startStep) && Number.isInteger(measure.stepCount) && measure.stepCount > 0 && measure.startStep === (index === 0 ? 0 : trainerMeasures[index - 1]!.startStep + trainerMeasures[index - 1]!.stepCount) && typeof measure.meter === "string" && /^(?:[1-9]|[12]\d|3[0-2])\/(?:2|4|8|16)$/.test(measure.meter) && Number.isFinite(measure.bpm) && measure.bpm >= 40 && measure.bpm <= 220) && trainerMeasures.reduce((sum, measure) => sum + measure.stepCount, 0) === cells);
      if (typeof candidate.id !== "string" || !candidate.id.startsWith("custom-") || seen.has(candidate.id) ||
          typeof candidate.name !== "string" || !candidate.name.trim() || candidate.name.length > 60 ||
          typeof candidate.description !== "string" || typeof candidate.style !== "string" ||
          typeof candidate.focus !== "string" || !Number.isInteger(candidate.subdivision) || candidate.subdivision! < 4 || candidate.subdivision! > 240 || candidate.subdivision! % 4 !== 0 ||
          !Number.isFinite(candidate.beats) || candidate.beats! <= 0 || cells < 1 || cells > 2048 ||
          !["Beginner", "Intermediate", "Advanced"].includes(candidate.level ?? "") ||
          !Number.isFinite(candidate.defaultBpm) || candidate.defaultBpm! < 40 || candidate.defaultBpm! > 200 ||
          !Array.isArray(candidate.hits) || candidate.hits.length > 2048 || !validFillRanges || !validTrainerMeasures ||
          (candidate.tupletLabel !== undefined && (typeof candidate.tupletLabel !== "string" || candidate.tupletLabel.length > 20)) ||
          (candidate.tupletGroupSteps !== undefined && (!Number.isInteger(candidate.tupletGroupSteps) || candidate.tupletGroupSteps! < 1 || candidate.tupletGroupSteps! > cells))) return [];
      const hits = candidate.hits.filter((hit) => Boolean(hit && Number.isInteger(hit.step) && hit.step >= 0 && hit.step < cells && voices.includes(hit.instrument) && (hit.sticking === undefined || hit.sticking === "R" || hit.sticking === "L") && (hit.articulation === undefined || ["flam", "drag", "buzz"].includes(hit.articulation)) && (hit.grace === undefined || hit.grace === true) && (hit.velocityTarget === undefined || Number.isFinite(hit.velocityTarget) && hit.velocityTarget >= 1 && hit.velocityTarget <= 127) && (hit.tuplet === undefined || hit.tuplet && Number.isInteger(hit.tuplet.actualNotes) && hit.tuplet.actualNotes >= 2 && hit.tuplet.actualNotes <= 32 && Number.isInteger(hit.tuplet.normalNotes) && hit.tuplet.normalNotes >= 1 && hit.tuplet.normalNotes <= 32 && hit.tuplet.actualNotes !== hit.tuplet.normalNotes)))
        .map((hit) => ({ step: hit.step, instrument: hit.instrument, accent: Boolean(hit.accent), ...(hit.sticking ? { sticking: hit.sticking } : {}), ...(hit.articulation ? { articulation: hit.articulation } : {}), ...(typeof hit.velocityTarget === "number" ? { velocityTarget: Math.round(hit.velocityTarget) } : {}), ...(hit.tuplet ? { tuplet: { actualNotes: hit.tuplet.actualNotes, normalNotes: hit.tuplet.normalNotes } } : {}), ...(hit.grace ? { grace: true as const } : {}) }));
      if (hits.length !== candidate.hits.length) return [];
      seen.add(candidate.id);
      const low = Math.max(40, Math.min(200, candidate.tempoRange?.[0] ?? candidate.defaultBpm! - 25));
      const high = Math.max(low, Math.min(200, candidate.tempoRange?.[1] ?? candidate.defaultBpm! + 35));
      return [{
        id: candidate.id,
        name: candidate.name.trim(),
        level: candidate.level!,
        description: candidate.description.slice(0, 240),
        subdivision: candidate.subdivision!,
        beats: candidate.beats!,
        defaultBpm: candidate.defaultBpm!,
        tempoRange: [low, high],
        style: candidate.style.slice(0, 40),
        focus: candidate.focus.slice(0, 120),
        meter: candidate.meter?.slice(0, 20) ?? "4/4",
        feel: candidate.feel === "triplet" ? "triplet" : "straight",
        tags: Array.isArray(candidate.tags) ? candidate.tags.filter((tag): tag is string => typeof tag === "string").slice(0,12).map(tag=>tag.slice(0,40)) : [],
        ...(Array.isArray(trainerFillStepRanges) ? { trainerFillStepRanges: trainerFillStepRanges.map(range => [range[0], range[1]] as [number, number]) } : {}),
        ...(Array.isArray(trainerMeasures) ? { trainerMeasures: trainerMeasures.map((measure): TrainerMeasureMap => ({ ...measure })) } : {}),
        ...(candidate.tupletLabel ? { tupletLabel: candidate.tupletLabel } : {}),
        ...(candidate.tupletGroupSteps ? { tupletGroupSteps: candidate.tupletGroupSteps } : {}),
        songPattern: candidate.songPattern && Array.isArray(candidate.songPattern.hits) && candidate.songPattern.hits.length <= 256 && candidate.songPattern.hits.every(hit => hit && Number.isInteger(hit.step) && hit.step >= 0 && hit.step < cells && SONG_INSTRUMENTS.includes(hit.instrument)) ? { hits: candidate.songPattern.hits.map((hit): SongPartHit => ({ step:hit.step,instrument:hit.instrument,accent:hit.accent===true, velocity: typeof hit.velocity === "number" && Number.isFinite(hit.velocity) ? Math.max(1,Math.min(127,Math.round(hit.velocity))) : undefined,ghost:hit.ghost===true,sticking:hit.sticking==="R"||hit.sticking==="L"?hit.sticking:undefined,articulation:["normal","flam","drag","buzz","roll","choke","foot-splash"].includes(hit.articulation??"")?hit.articulation:undefined,timingOffsetMs:typeof hit.timingOffsetMs==="number"&&Number.isFinite(hit.timingOffsetMs)?Math.max(-1000,Math.min(1000,hit.timingOffsetMs)):undefined })) } : undefined,
        hits
      }];
    }).slice(0, 100);
  } catch {
    return [];
  }
}

export function readCustomGrooves(): Groove[] {
  if (typeof window === "undefined") return [];
  try { return parseCustomGrooves(window.localStorage.getItem(CUSTOM_GROOVES_KEY)); }
  catch { return []; }
}

export function writeCustomGrooves(grooves: Groove[]): boolean {
  if (typeof window === "undefined") return false;
  try {
    const saved = JSON.stringify(grooves.slice(0, 100));
    window.localStorage.setItem(CUSTOM_GROOVES_KEY, saved);
    try {
      const library = JSON.parse(window.localStorage.getItem("drum-hero:song-library:v1") || "null") as { version?: number; [key: string]: unknown } | null;
      if (library?.version === 1) {
        window.localStorage.setItem("drum-hero:song-library:v1", JSON.stringify({ ...library, customGrooves: JSON.parse(saved) }));
        window.dispatchEvent(new Event("drum-hero:song-library-change"));
      }
    } catch { /* The custom pattern library remains available locally if the full library is out of space. */ }
    window.dispatchEvent(new CustomEvent(CUSTOM_GROOVES_EVENT));
    return true;
  } catch {
    return false;
  }
}
