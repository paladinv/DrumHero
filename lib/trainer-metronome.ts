import type { TrainerMeasureMap } from "./types";

export type TrainerClickMode = "all" | "backbeat" | "subdivisions" | "sparse-bars" | "progressive-silence";

export function shouldPlayTrainerClick(
  pattern: { beats: number; subdivision: number },
  step: number,
  mode: TrainerClickMode,
  repetitionIndex = 0,
  barsPerPattern = 1,
  trainerMeasures?: TrainerMeasureMap[],
) {
  const stepsPerBeat = pattern.subdivision / 4;
  const safeBars = Math.max(1, Math.floor(barsPerPattern));
  const mappedIndex = trainerMeasures?.findIndex(measure => step >= measure.startStep && step < measure.startStep + measure.stepCount) ?? -1;
  const measure = mappedIndex >= 0 ? trainerMeasures![mappedIndex]! : undefined;
  const stepsPerBar = measure?.stepCount ?? pattern.beats * stepsPerBeat / safeBars;
  const localStep = measure ? step - measure.startStep : step % stepsPerBar;
  const signature = measure?.meter.match(/(\d+)\s*\/\s*(\d+)/);
  const numerator = Number(signature?.[1] ?? 4), denominator = Number(signature?.[2] ?? 4);
  const pulseSteps = measure
    ? denominator === 8 && numerator % 3 === 0 ? pattern.subdivision * 3 / 8 : pattern.subdivision / denominator
    : stepsPerBeat;
  const beatInBar = Math.floor(localStep / pulseSteps) + 1;
  const isBeat = localStep % pulseSteps === 0;
  if (mode === "all") return isBeat;
  if (mode === "backbeat") return isBeat && (beatInBar === 2 || beatInBar === 4);
  if (mode === "subdivisions") return stepsPerBeat === 1 || !isBeat;

  const barInPhrase = measure ? mappedIndex : Math.floor(step / stepsPerBar);
  if (mode === "sparse-bars") return (barInPhrase + 1) % 2 === 1 && isBeat;

  // Keep two bars of click, then drop it for two bars. Carry the cycle across
  // phrase repetitions so one-bar grooves still get meaningful silent bars.
  const barInRound = repetitionIndex * safeBars + barInPhrase;
  const clickBar = Math.floor(barInRound / 2) % 2 === 0;
  return clickBar && isBeat;
}
