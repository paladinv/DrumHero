import { EAR_METERS, earMeterGroupings, type EarConfusion, type EarExercise, type EarFeel, type EarFeelDetail, type EarMeter, type EarRudiment } from "@/lib/ear-training";
import type { Instrument, PatternHit, PracticePattern } from "@/lib/types";

const voices: Instrument[] = ["kick", "snare", "hihat", "tom", "crash"];
const rudiments: EarRudiment[] = ["single-stroke", "double-stroke", "paradiddle", "flam", "drag", "buzz-roll"];

function pattern(id: string, name: string, meter: EarMeter, bars: number, hits: PatternHit[], subdivision = 16): PracticePattern {
  const [numerator, denominator] = meter.split("/").map(Number);
  const beats = numerator! * 4 / denominator! * bars;
  return { id, name, level: "Beginner", description: "A focused listening contrast.", beats, subdivision, defaultBpm: 80, tempoRange: [40, 140], hits: [...hits].sort((a, b) => a.step - b.step || a.instrument.localeCompare(b.instrument)) };
}

function simpleBar(name: string, meter: EarMeter, beats: number, seed: number): PracticePattern {
  const hits: PatternHit[] = [{ step: 0, instrument: "kick", accent: true }];
  const backbeat = Math.round(Math.min(Math.max(1, beats - 1), beats >= 4 ? 2 : beats / 2) * 4);
  if (backbeat > 0) hits.push({ step: backbeat, instrument: "snare", accent: true });
  for (let step = 0; step < Math.ceil(beats * 4); step += 2) hits.push({ step, instrument: "hihat" });
  return pattern(`ear-contrast-${seed}-${name}`, name, meter, 1, hits);
}

function parseSwing(value: string): { feel: EarFeel; detail?: EarFeelDetail } {
  const ratio = value.match(/(\d+)\s*:\s*(\d+)/);
  if (ratio) return { feel: "swing", detail: { kind: "swing", value: Math.max(52, Math.min(70, Number(ratio[1]))) } };
  const feel = value === "shuffle" ? "shuffle" : value === "straight" ? "straight" : "swing";
  return { feel };
}

function rudimentPattern(value: EarRudiment, seed: number): PracticePattern {
  const sticking = value === "single-stroke" ? ["R", "L"] : value === "double-stroke" ? ["R", "R", "L", "L"] : ["R", "L", "R", "R", "L", "R", "L", "L"];
  const hits: PatternHit[] = [];
  for (let step = 0; step < 16; step += 1) {
    if (["flam", "drag", "buzz-roll"].includes(value)) {
      if (step % 4 !== 0) continue;
      hits.push({ step, instrument: "snare", sticking: sticking[(step / 4) % sticking.length] as "R" | "L", accent: true, articulation: value === "buzz-roll" ? "buzz" : value === "flam" || value === "drag" ? value : undefined });
    } else hits.push({ step, instrument: "snare", sticking: sticking[step % sticking.length] as "R" | "L", ...(step % 4 === 0 ? { accent: true } : {}) });
  }
  return pattern(`ear-contrast-${seed}-${value}`, value, "4/4", 1, hits);
}

function parseHitLocation(value: string) {
  const match = value.match(/(?:(kick|snare|hihat|tom|crash)\s*·\s*)?bar\s+(\d+)\s*,?\s*step\s+(\d+)/i);
  if (!match) return null;
  return { instrument: (voices.includes(match[1]?.toLowerCase() as Instrument) ? match[1]!.toLowerCase() : "snare") as Instrument, bar: Math.max(1, Math.min(8, Number(match[2]))), step: Math.max(1, Math.min(20, Number(match[3]))) };
}

export function makeEarContrastExercise(pair: EarConfusion, fallbackMeter: EarMeter, seed: number): EarExercise {
  const { skill, expected, chosen } = pair;
  let meter = fallbackMeter;
  let feel: EarFeel = "straight";
  let feelDetail: EarFeelDetail | undefined;
  let grouping: number[] | undefined;
  let choiceMeters: EarMeter[] | undefined;
  let choiceGroupings: Array<number[] | undefined> | undefined;
  let bars = 1;
  let first: PracticePattern;
  let second: PracticePattern;

  if (skill === "meter" && EAR_METERS.includes(expected as EarMeter) && EAR_METERS.includes(chosen as EarMeter)) {
    const a = expected as EarMeter, b = chosen as EarMeter;
    const [aNum, aDen] = a.split("/").map(Number), [bNum, bDen] = b.split("/").map(Number);
    first = simpleBar(`A · ${a}`, a, aNum! * 4 / aDen!, seed);
    second = simpleBar(`B · ${b}`, b, bNum! * 4 / bDen!, seed + 1);
    meter = a; choiceMeters = [a, b];
  } else if (skill === "meter-grouping") {
    const a = expected.split("+").map(Number), b = chosen.split("+").map(Number);
    const numerator = a.reduce((sum, value) => sum + value, 0);
    const targetMeter = `${numerator}/8` as EarMeter;
    if (EAR_METERS.includes(targetMeter) && earMeterGroupings(targetMeter).some(value => value.join("+") === expected) && earMeterGroupings(targetMeter).some(value => value.join("+") === chosen)) {
      meter = targetMeter; grouping = a; choiceGroupings = [a, b];
      const groupPattern = (groups: number[], label: string) => {
        const hits: PatternHit[] = [];
        let cursor = 0;
        for (const group of groups) { hits.push({ step: cursor * 2, instrument: "kick", accent: true, velocityTarget: 112 }); cursor += group; }
        for (let step = 0; step < numerator * 2; step += 2) hits.push({ step, instrument: "hihat" });
        return pattern(`ear-contrast-${seed}-${label}`, `${label} · ${groups.join("+")}`, targetMeter, 1, hits);
      };
      first = groupPattern(a, "A"); second = groupPattern(b, "B");
    } else {
      first = simpleBar(`A · ${expected}`, meter, 4, seed); second = simpleBar(`B · ${chosen}`, meter, 4, seed + 1);
    }
  } else if (skill === "rudiments" && rudiments.includes(expected as EarRudiment) && rudiments.includes(chosen as EarRudiment)) {
    meter = "4/4"; first = rudimentPattern(expected as EarRudiment, seed); second = rudimentPattern(chosen as EarRudiment, seed + 1);
  } else if (skill === "voice-separation" && voices.includes(expected as Instrument) && voices.includes(chosen as Instrument)) {
    const base: PatternHit[] = [
      { step: 0, instrument: "kick", accent: true }, { step: 8, instrument: "kick" },
      { step: 4, instrument: "snare", accent: true }, { step: 12, instrument: "snare", accent: true },
      ...Array.from({ length: 8 }, (_, index) => ({ step: index * 2, instrument: "hihat" as const })),
      { step: 6, instrument: "tom" }, { step: 14, instrument: "crash", accent: true },
    ];
    const changeVoice = (voice: Instrument, label: string) => {
      const index = base.findIndex(hit => hit.instrument === voice && hit.step > 0);
      const fallback = base.findIndex(hit => hit.instrument === voice);
      const targetIndex = index >= 0 ? index : fallback;
      const hits = base.map((hit, hitIndex) => hitIndex === targetIndex ? { ...hit, step: (hit.step + 1) % 16 } : { ...hit });
      return pattern(`ear-contrast-${seed}-${label}`, `${label} · ${voice} changes`, "4/4", 1, hits);
    };
    meter = "4/4"; first = changeVoice(expected as Instrument, "A"); second = changeVoice(chosen as Instrument, "B");
  } else if (skill === "error-detection") {
    const base: PatternHit[] = [{ step: 0, instrument: "kick", accent: true }, { step: 4, instrument: "snare" }, { step: 8, instrument: "kick" }, { step: 12, instrument: "snare" }];
    const changed = base.map(hit => hit.instrument === "snare" && hit.step === 12 ? { ...hit, step: 14 } : { ...hit });
    const expectedChanged = expected === "different";
    meter = "4/4";
    first = pattern(`ear-contrast-${seed}-a`, `A · ${expected}`, meter, 1, expectedChanged ? changed : base);
    second = pattern(`ear-contrast-${seed}-b`, `B · ${chosen}`, meter, 1, expectedChanged ? base : changed);
  } else {
    const a = parseHitLocation(expected), b = parseHitLocation(chosen);
    if (a && b) {
      bars = Math.max(a.bar, b.bar) <= 2 ? 2 : Math.max(a.bar, b.bar) <= 4 ? 4 : 8;
      const numerator = Number(meter.split("/")[0]);
      const denominator = Number(meter.split("/")[1]);
      const beatsPerBar = numerator * 4 / denominator;
      const stepsPerBar = Math.round(beatsPerBar * 4);
      const movedHit = (location: typeof a, label: string) => {
        const step = (location.bar - 1) * stepsPerBar + Math.min(stepsPerBar - 1, location.step - 1);
        const hits: PatternHit[] = Array.from({ length: bars }, (_, index) => ({ step: index * stepsPerBar, instrument: "hihat" }));
        hits.push({ step, instrument: location.instrument, accent: true });
        return pattern(`ear-contrast-${seed}-${label}`, `${label} · ${location.instrument}`, meter, bars, hits);
      };
      first = movedHit(a, "A"); second = movedHit(b, "B");
    } else {
      const make = (step: number, label: string) => pattern(`ear-contrast-${seed}-${label}`, `${label} · ${label === "A" ? expected : chosen}`, "4/4", 1, [{ step: 0, instrument: "kick", accent: true }, { step: 4, instrument: "snare" }, { step, instrument: "snare", accent: true }]);
      first = make(6, "A"); second = make(10, "B"); meter = "4/4";
    }
    if (skill === "pocket") {
      const pocket = expected.match(/(ahead|behind)?\s*(\d+)\s*ms/i);
      const feelValue = pocket ? `${pocket[1] ?? "behind"} ${pocket[2]} ms` : expected;
      const parsed = /ahead/i.test(feelValue) || feelValue === "pushed" ? "pushed" : "laid-back";
      feel = parsed; feelDetail = { kind: "pocket", value: Math.max(18, Math.min(48, Number(feelValue.match(/\d+/)?.[0] ?? 28))) };
    } else if (skill === "swing") {
      const parsed = parseSwing(expected); feel = parsed.feel; feelDetail = parsed.detail;
    }
  }

  // Randomize which notation is correct and remove descriptive names so neither the
  // answer position nor the labels reveal the expected/chosen pair.
  const answer = seed % 2;
  const ordered = answer === 0 ? [first, second] : [second, first];
  const choices = ordered.map((candidate, index) => ({ ...candidate, name: `Option ${String.fromCharCode(65 + index)}` }));
  if (choiceMeters && answer === 1) choiceMeters = [choiceMeters[1]!, choiceMeters[0]!];
  if (choiceGroupings && answer === 1) choiceGroupings = [choiceGroupings[1], choiceGroupings[0]];
  const target = choices[answer]!;
  return { pattern: target, choices, answer, meter, feel, bars: bars as EarExercise["bars"], style: "free", complexity: 1, ...(grouping ? { grouping } : {}), ...(choiceMeters ? { choiceMeters } : {}), ...(choiceGroupings ? { choiceGroupings } : {}), focus: skill, ...(feelDetail ? { feelDetail } : {}), contrast: pair };
}
