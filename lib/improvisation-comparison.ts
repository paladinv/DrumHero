import { backbeatPulseIndices, improvisationPhraseSettings, meterParts, nearestTimingPosition, phraseDuration, playerPhraseStart, stepDuration, type ImprovisationTake } from "./improvisation";

export type ImprovisationTakeMetrics = {
  noteCount: number;
  timingDistanceMs: number | null;
  entryOffsetMs: number | null;
  backbeats: { matched: number; total: number } | null;
};

export function improvisationTakeMetrics(take: ImprovisationTake, phrase: number): ImprovisationTakeMetrics {
  const settings = improvisationPhraseSettings(take.settings, phrase);
  const start = playerPhraseStart(take.settings, phrase);
  const end = start + phraseDuration(settings);
  const hits = take.hits.filter(hit => hit.atMs >= start && hit.atMs < end);
  const distances = hits.map(hit => Math.abs((hit.atMs - start) - nearestTimingPosition(settings, hit.atMs - start)));
  const entry = settings.entry === "none" ? null : hits
    .filter(hit => hit.instrument === settings.entry && hit.atMs - start < 60000 / settings.bpm)
    .sort((a, b) => a.atMs - b.atMs)[0];
  const result: ImprovisationTakeMetrics = {
    noteCount: hits.length,
    timingDistanceMs: distances.length ? Math.round(distances.reduce((sum, value) => sum + value, 0) / distances.length) : null,
    entryOffsetMs: entry ? Math.round(entry.atMs - start) : null,
    backbeats: null,
  };
  if (settings.prompt === "backbeat") {
    const { numerator, stepsPerPulse, stepsPerBar } = meterParts(settings);
    const targets = Array.from({ length: settings.bars }, (_, bar) => backbeatPulseIndices(settings).map(beat => (bar * stepsPerBar + beat * stepsPerPulse) * stepDuration(settings))).flat();
    const used = new Set<number>();
    const windowMs = Math.min(125, 60000 / settings.bpm / 4);
    let matched = 0;
    for (const target of targets) {
      let best = -1, bestDistance = Infinity;
      hits.forEach((hit, index) => {
        const distance = Math.abs(hit.atMs - start - target);
        if (!used.has(index) && hit.instrument === "snare" && distance <= windowMs && distance < bestDistance) { best = index; bestDistance = distance; }
      });
      if (best >= 0) { used.add(best); matched += 1; }
    }
    result.backbeats = { matched, total: targets.length || numerator };
  }
  return result;
}
