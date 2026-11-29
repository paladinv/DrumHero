import type { RatedHit } from "@/lib/types";

type Hand = "R" | "L";

function handSummary(hits: RatedHit[], hand: Hand) {
  const observed = hits.filter(hit => hit.handTarget === hand && hit.handPlayed === hand && hit.rating !== "miss" && hit.rating !== "extra");
  const offsets = observed.flatMap(hit => typeof hit.offsetMs === "number" ? [Math.abs(hit.offsetMs)] : []);
  const velocities = observed.flatMap(hit => typeof hit.velocity === "number" ? [hit.velocity] : []);
  return {
    count: observed.length,
    typicalOffsetMs: offsets.length ? Math.round(offsets.reduce((sum, value) => sum + value, 0) / offsets.length) : null,
    averageVelocity: velocities.length ? Math.round(velocities.reduce((sum, value) => sum + value, 0) / velocities.length) : null,
  };
}

export function TrainerRudimentTechniqueBreakdown({ hits }: { hits: RatedHit[] }) {
  const targets = hits.filter(hit => hit.handTarget && hit.rating !== "extra");
  if (!targets.length) return null;
  const observed = targets.filter(hit => hit.handPlayed);
  const correctHands = observed.filter(hit => hit.handTarget === hit.handPlayed).length;
  const right = handSummary(targets, "R");
  const left = handSummary(targets, "L");
  const ordered = [...targets].sort((a, b) => (a.repetition ?? 0) - (b.repetition ?? 0) || (a.step ?? 0) - (b.step ?? 0));
  const doubleStrokeErrors: number[] = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!, current = ordered[index]!;
    if (previous.handTarget === current.handTarget && previous.repetition === current.repetition && previous.rating !== "miss" && current.rating !== "miss" && typeof previous.offsetMs === "number" && typeof current.offsetMs === "number") {
      doubleStrokeErrors.push(Math.abs(current.offsetMs - previous.offsetMs));
    }
  }
  const averageDoubleStrokeMismatch = doubleStrokeErrors.length
    ? Math.round(doubleStrokeErrors.reduce((sum, value) => sum + value, 0) / doubleStrokeErrors.length)
    : null;
  return <section className="trainer-rudiment-technique" aria-label="Rudiment technique review">
    <h4>Rudiment technique</h4>
    <p>Hand identified on {observed.length}/{targets.length} target strokes · correct hand on {observed.length ? `${Math.round(correctHands / observed.length * 100)}% of identified strokes` : "no identified strokes"}.</p>
    <div className="trainer-rudiment-hand-metrics">
      {(["R", "L"] as const).map(hand => {
        const summary = hand === "R" ? right : left;
        return <div key={hand}><strong>{hand === "R" ? "Right hand" : "Left hand"}</strong><span>{summary.count} matched strokes</span><span>{summary.typicalOffsetMs === null ? "No timing sample" : `${summary.typicalOffsetMs} ms typical timing distance`}</span><span>{summary.averageVelocity === null ? "No velocity data" : `${summary.averageVelocity} average velocity`}</span></div>;
      })}
    </div>
    {averageDoubleStrokeMismatch !== null && <small>For consecutive strokes assigned to the same hand, pair timing differs from the written spacing by {averageDoubleStrokeMismatch} ms on average. This is a timing comparison; it does not assess stick rebound or sound quality.</small>}
    {observed.length < targets.length && <small>Map both hands in MIDI setup to include every target in hand accuracy.</small>}
  </section>;
}
