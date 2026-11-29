"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CUSTOM_GROOVES_EVENT, createCustomGrooveId, parseCustomGrooves, readCustomGrooves, writeCustomGrooves } from "@/lib/custom-grooves";
import { canUseFillPractice, compatibleFillPatterns, createGrooveFillTransition } from "@/lib/fill-practice";
import type { Groove, Instrument, PatternHit, Rudiment, TrainerVoice } from "@/lib/types";
import { localizedPattern } from "@/lib/teaching-pattern-display";
import { useLocalization } from "./LocalizationProvider";

const voices: Instrument[] = ["kick", "snare", "hihat", "tom", "crash"];
const voiceLabel: Record<TrainerVoice, string> = { kick: "K", snare: "S", hihat: "H", openhat: "OH", ride: "R", rimshot: "RS", tomHigh: "TH", tom: "T", tomLow: "TL", crash: "C", cowbell: "CB", shaker: "Sh", tambourine: "Tb" };

export function PatternLibrary({ items, kind }: { items: Array<Groove | Rudiment>; kind: "groove" | "rudiment" }) {
  const { locale, t } = useLocalization();
  const [level, setLevel] = useState("All");
  const [query, setQuery] = useState("");
  const [customGrooves, setCustomGrooves] = useState<Groove[]>([]);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [name, setName] = useState("");
  const [style, setStyle] = useState("Custom");
  const [bpm, setBpm] = useState(80);
  const [subdivision, setSubdivision] = useState<8 | 16>(8);
  const [hits, setHits] = useState<PatternHit[]>([]);
  const [builderMessage, setBuilderMessage] = useState("");
  const [transitionBuilderOpen, setTransitionBuilderOpen] = useState(false);
  const [transitionGrooveId, setTransitionGrooveId] = useState(() => items.find(canUseFillPractice)?.id ?? "");
  const [transitionFillId, setTransitionFillId] = useState("");
  const [transitionBars, setTransitionBars] = useState(2);
  const [transitionName, setTransitionName] = useState("");
  const [transitionMessage, setTransitionMessage] = useState("");
  const [meterFilter, setMeterFilter] = useState("All");
  const [tempoFilter, setTempoFilter] = useState("All");
  const [focusFilter, setFocusFilter] = useState("All");

  useEffect(() => {
    const load = () => setCustomGrooves(readCustomGrooves());
    const timer = window.setTimeout(load, 0);
    window.addEventListener(CUSTOM_GROOVES_EVENT, load);
    return () => { window.clearTimeout(timer); window.removeEventListener(CUSTOM_GROOVES_EVENT, load); };
  }, []);

  const libraryItems = useMemo(() => kind === "groove" ? [...items, ...customGrooves] : items, [customGrooves, items, kind]);
  const transitionGrooves = useMemo(() => libraryItems.filter((item) => canUseFillPractice(item) && compatibleFillPatterns(item, items).length > 0), [items, libraryItems]);
  const selectedTransitionGroove = transitionGrooves.find((item) => item.id === transitionGrooveId) ?? transitionGrooves[0];
  const transitionFills = selectedTransitionGroove ? compatibleFillPatterns(selectedTransitionGroove, items) : [];
  const selectedTransitionFill = transitionFills.find((item) => item.id === transitionFillId) ?? transitionFills[0];
  const styles = useMemo(() => [...new Set(libraryItems.flatMap((item) => "style" in item ? [item.style] : []))].sort(), [libraryItems]);
  const meters = useMemo(() => [...new Set(libraryItems.flatMap((item) => "style" in item ? [item.meter ?? `${item.beats}/4`] : []))].sort(), [libraryItems]);
  const focuses = useMemo(() => [...new Set(libraryItems.flatMap((item) => "style" in item ? [item.focus] : []))].sort(), [libraryItems]);
  const [styleFilter, setStyleFilter] = useState("All");
  const filtered = useMemo(() => libraryItems.filter((item) =>
    (level === "All" || item.level === level) &&
    (styleFilter === "All" || ("style" in item && item.style === styleFilter)) &&
    (meterFilter === "All" || ("style" in item && (item.meter ?? `${item.beats}/4`) === meterFilter)) &&
    (focusFilter === "All" || ("style" in item && item.focus === focusFilter)) &&
    (tempoFilter === "All" || ("style" in item && matchesTempoRange(item.tempoRange, tempoFilter))) &&
    (!query.trim() || `${item.name} ${item.description} ${"style" in item ? item.style + " " + item.focus : ""} ${localizedPattern(item, locale).name} ${localizedPattern(item, locale).description}`.toLowerCase().includes(query.trim().toLowerCase()))
  ), [focusFilter, libraryItems, level, locale, meterFilter, query, styleFilter, tempoFilter]);

  const toggleCell = (step: number, instrument: Instrument) => setHits((current) => {
    const old = current.find((hit) => hit.step === step && hit.instrument === instrument);
    if (!old) return [...current, { step, instrument }];
    if (!old.accent) return current.map((hit) => hit === old ? { ...hit, accent: true } : hit);
    return current.filter((hit) => hit !== old);
  });

  const saveCustomGroove = () => {
    const title = name.trim();
    if (!title) { setBuilderMessage("Add a name before saving your groove."); return; }
    if (!hits.length) { setBuilderMessage("Add at least one drum hit to the pattern."); return; }
    const levelForPattern = subdivision === 16 || hits.length > 18 ? "Advanced" : hits.length > 10 ? "Intermediate" : "Beginner";
    const id = createCustomGrooveId();
    const next: Groove = {
      id,
      name: title,
      level: levelForPattern,
      description: `A custom ${subdivision === 8 ? "eighth-note" : "sixteenth-note"} groove created in Drum Hero.`,
      subdivision,
      beats: 4,
      defaultBpm: bpm,
      tempoRange: [Math.max(40, bpm - 25), Math.min(200, bpm + 35)],
      style: style.trim() || "Custom",
      focus: "Keep the pulse steady and shape the accents.",
      meter: "4/4",
      feel: "straight",
      hits: hits.slice().sort((a, b) => a.step - b.step)
    };
    const updated = [...customGrooves, next].slice(-100);
    if (!writeCustomGrooves(updated)) { setBuilderMessage("Could not save this groove in browser storage."); return; }
    setCustomGrooves(updated);
    setLevel("All"); setStyleFilter("All"); setMeterFilter("All"); setTempoFilter("All"); setFocusFilter("All"); setQuery(""); setName(""); setHits([]); setBuilderOpen(false); setBuilderMessage("");
  };

  const deleteCustomGroove = (id: string) => {
    const updated = customGrooves.filter((item) => item.id !== id);
    if (writeCustomGrooves(updated)) setCustomGrooves(updated);
  };

  const saveTransition = () => {
    if (!selectedTransitionGroove || !selectedTransitionFill) { setTransitionMessage("Choose a groove and a compatible fill first."); return; }
    const id = createCustomGrooveId();
    const transition = createGrooveFillTransition(selectedTransitionGroove, selectedTransitionFill, transitionBars, id, transitionName);
    if (!transition) { setTransitionMessage("That groove and fill cannot be combined on the same timing grid."); return; }
    const updated = [...customGrooves, transition].slice(-100);
    if (!writeCustomGrooves(updated)) { setTransitionMessage("Could not save this transition in browser storage."); return; }
    setCustomGrooves(updated); setLevel("All"); setStyleFilter("All"); setMeterFilter("All"); setTempoFilter("All"); setFocusFilter("All"); setQuery(""); setTransitionName(""); setTransitionMessage("Saved. The transition is now available in the Trainer and Practice Pad.");
  };

  return <>
    <section className="groove-library-tools" aria-label={`${kind} library filters`}>
      <div><span className="eyebrow">{kind === "groove" ? `${libraryItems.length} patterns · ${customGrooves.length} custom` : "Technique library"}</span><h2>{kind === "groove" ? "Choose a groove or fill." : "Choose a rudiment."}</h2></div>
      <div className="groove-library-filters">
        <label>Search<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={kind === "groove" ? "Try funk, shuffle, fill, odd meter…" : "Find a rudiment…"} /></label>
        <label>Level<select value={level} onChange={(event) => setLevel(event.target.value)}><option>All</option><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></label>
        {kind === "groove" && <><label>{t("Style")}<select aria-label={t("Style")} value={styleFilter} onChange={(event) => setStyleFilter(event.target.value)}><option>All</option>{styles.map((item) => <option key={item}>{item}</option>)}</select></label><label>{t("Meter")}<select aria-label={t("Meter")} value={meterFilter} onChange={(event) => setMeterFilter(event.target.value)}><option>All</option>{meters.map((item) => <option key={item}>{item}</option>)}</select></label><label>{t("Tempo range")}<select aria-label={t("Tempo range")} value={tempoFilter} onChange={(event) => setTempoFilter(event.target.value)}><option value="All">All</option><option value="under-80">Under 80 BPM</option><option value="80-109">80–109 BPM</option><option value="110-139">110–139 BPM</option><option value="140-plus">140+ BPM</option></select></label><label>{t("Practice focus")}<select aria-label={t("Practice focus")} value={focusFilter} onChange={(event) => setFocusFilter(event.target.value)}><option>All</option>{focuses.map((item) => <option key={item}>{item}</option>)}</select></label></>}
        {kind === "groove" && <><button type="button" className="button" onClick={() => setBuilderOpen((open) => !open)}>{builderOpen ? "Close groove builder" : "Create a groove"}</button><button type="button" className="button-secondary" onClick={() => setTransitionBuilderOpen((open) => !open)}>{transitionBuilderOpen ? "Close transition builder" : "Build a groove + fill"}</button></>}
      </div>
    </section>
    {kind === "groove" && <p className="groove-key" aria-label="Pattern key"><strong>Read each step:</strong> K kick · S snare · H hi-hat guide · T tom · C crash · + simultaneous hits · A accent. In the custom builder, cycle each cell through rest, hit, and accent.</p>}
    {kind === "groove" && builderOpen && <section className="card custom-groove-builder" aria-label="Custom groove builder">
      <div><span className="eyebrow">Make it yours</span><h2>Build a four beat groove.</h2><p>Click a cell to add a hit, click again to accent it, then click once more to clear it. Your grooves stay in this browser and appear in the Trainer.</p></div>
      <div className="custom-groove-fields"><label>Groove name<input maxLength={60} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. My backbeat variation" /></label><label>Style<input maxLength={40} value={style} onChange={(event) => setStyle(event.target.value)} /></label><label>Starting tempo<input type="number" min={40} max={200} value={bpm} onChange={(event) => setBpm(Math.max(40, Math.min(200, Number(event.target.value) || 80)))} /></label><label>Grid<select value={subdivision} onChange={(event) => { setSubdivision(Number(event.target.value) as 8 | 16); setHits([]); }}><option value={8}>Eighth notes · 8 steps</option><option value={16}>Sixteenth notes · 16 steps</option></select></label></div>
      <div className="custom-groove-grid" aria-label={`${subdivision} step groove editor`}>
        <div className="custom-groove-row custom-groove-count" style={{ gridTemplateColumns: `72px repeat(${subdivision}, minmax(28px,1fr))` }}><span>Voice</span>{Array.from({ length: subdivision }, (_, step) => <small key={step}>{step + 1}</small>)}</div>
        {voices.map((instrument) => <div className="custom-groove-row" key={instrument} style={{ gridTemplateColumns: `72px repeat(${subdivision}, minmax(28px,1fr))` }}><strong>{instrument}</strong>{Array.from({ length: subdivision }, (_, step) => {
          const hit = hits.find((item) => item.step === step && item.instrument === instrument);
          const status = !hit ? "rest" : hit.accent ? "accent" : "hit";
          return <button key={step} type="button" className={`custom-groove-cell ${status}`} aria-pressed={Boolean(hit)} aria-label={`Step ${step + 1}, ${instrument}: ${status}. Activate to cycle.`} onClick={() => toggleCell(step, instrument)}>{hit ? voiceLabel[instrument] + (hit.accent ? "A" : "") : "·"}</button>;
        })}</div>)}
      </div>
      <p className="custom-groove-guidance">Difficulty is estimated from the step density and subdivision. Use accents to create a dynamics exercise.</p>
      <div className="transport"><button className="button" type="button" onClick={saveCustomGroove}>Save groove</button><button className="button-secondary" type="button" onClick={() => { setHits([]); setBuilderMessage(""); }}>Clear steps</button></div>
      {builderMessage && <p role="status">{builderMessage}</p>}
    </section>}
    {kind === "groove" && transitionBuilderOpen && <section className="card custom-groove-builder" aria-label="Groove and fill transition builder">
      <div><span className="eyebrow">Phrase builder</span><h2>Practice a groove into a fill.</h2><p>Choose a compatible 4/4 groove and fill on the same timing grid. The transition repeats as one phrase and is saved with your custom patterns.</p></div>
      {transitionGrooves.length ? <>
        <div className="custom-groove-fields">
          <label>Groove<select value={selectedTransitionGroove?.id ?? ""} onChange={(event) => { setTransitionGrooveId(event.target.value); const nextGroove = transitionGrooves.find((item) => item.id === event.target.value); setTransitionFillId(nextGroove ? compatibleFillPatterns(nextGroove, items)[0]?.id ?? "" : ""); setTransitionMessage(""); }}>{transitionGrooves.map((item) => <option key={item.id} value={item.id}>{localizedPattern(item, locale).name}</option>)}</select></label>
          <label>Fill<select value={selectedTransitionFill?.id ?? ""} onChange={(event) => { setTransitionFillId(event.target.value); setTransitionMessage(""); }}>{transitionFills.map((item) => <option key={item.id} value={item.id}>{localizedPattern(item, locale).name} · {t(item.level)}</option>)}</select></label>
          <label>Play groove for<select value={transitionBars} onChange={(event) => setTransitionBars(Number(event.target.value))}><option value={1}>1 bar, then fill</option><option value={2}>2 bars, then fill</option><option value={4}>4 bars, then fill</option></select></label>
          <label>Transition name<input maxLength={60} value={transitionName} onChange={(event) => setTransitionName(event.target.value)} placeholder={`${selectedTransitionGroove?.name ?? "Groove"} + fill`} /></label>
        </div>
        <p className="custom-groove-guidance">The phrase is {transitionBars + 1} bars long. Accent, subdivision, and tempo controls remain available in the Trainer.</p>
        <button type="button" className="button" onClick={saveTransition}>Save transition</button>
      </> : <p>No compatible 4/4 groove and fill pairs are available on the same grid.</p>}
      {transitionMessage && <p role="status">{transitionMessage}</p>}
    </section>}
    {filtered.length ? <section className="card-grid" aria-label={`${kind} patterns`}>{filtered.map((item) => {
      const cells = Math.round(item.beats * (item.subdivision / 4));
      const cellLabels = Array.from({ length: cells }, (_, step) => {
        const stepHits = item.hits.filter((hit) => hit.step === step);
        const label = stepHits.map((hit) => `${voiceLabel[hit.instrument]}${hit.accent ? "A" : ""}`).join("+");
        return { step, label };
      });
      const isCustom = item.id.startsWith("custom-");
      const display = localizedPattern(item, locale);
      return <article className={`card level-${item.level}`} key={item.id}>
        <span className="level-mark">{t(item.level)} · {item.defaultBpm} BPM{isCustom ? ` · ${t("Custom")}` : ""}</span><h3>{display.name}</h3><p>{display.description}</p>
        {"sticking" in item ? <><div className="sticking" aria-label={`Sticking ${item.sticking}`}>{item.sticking}</div><p><strong>Coach:</strong> {"coaching" in display ? display.coaching : item.coaching}</p></> : <>
          <div className="chips"><span className="chip">{"style" in display ? display.style : item.style}</span><span className="chip">{item.meter ?? `${item.beats}/4`}</span><span className="chip">{item.feel === "triplet" ? t("Triplet feel") : `${item.subdivision} ${t("step grid")}`}</span></div>
          <p><strong>{t("Focus:")}</strong> {"focus" in display ? display.focus : item.focus}</p>
          <div className="groove-step-preview" role="img" aria-label={`${display.name} pattern, steps left to right: ${cellLabels.map(({ step, label }) => `${step + 1} ${label || "rest"}`).join(", ")}`} style={{ gridTemplateColumns: `repeat(${cells}, minmax(26px,1fr))` }}>{cellLabels.map(({ step, label }) => <span className={label.includes("A") ? "accented" : ""} key={step}><small>{step + 1}</small><b>{label || "·"}</b></span>)}</div>
        </>}
        <div className="transport"><Link className="button" href={`/trainer?pattern=${item.id}`}>Train {kind}</Link><Link className="button-secondary" href={`/practice?pattern=${item.id}`}>Practice Pad</Link>{isCustom && <button className="button-secondary" type="button" onClick={() => deleteCustomGroove(item.id)} aria-label={`Delete custom groove ${item.name}`}>Delete</button>}</div>
      </article>;
    })}</section> : <div className="empty-state"><h3>No {kind} match that filter</h3><p>Change the search, level, style, meter, tempo range, or practice focus to see more patterns.</p></div>}
  </>;
}

function matchesTempoRange(tempoRange: [number, number], filter: string) {
  const bounds: Record<string, [number, number]> = {
    "under-80": [40, 79],
    "80-109": [80, 109],
    "110-139": [110, 139],
    "140-plus": [140, 300],
  };
  const selected = bounds[filter];
  return selected ? tempoRange[0] <= selected[1] && tempoRange[1] >= selected[0] : true;
}
