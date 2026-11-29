"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createDrumAudio, type DrumAudio } from "@/lib/audio";
import { createPracticeBass, type PracticeBass } from "@/lib/practice-accompaniment";
import { patterns } from "@/lib/curriculum";
import { allSongs, readActiveSongLibrary, readSongLibrary, recordSongScore, songPartPattern, writeSongLibrary } from "@/lib/song-library";
import { classifyOffset, findClosestExpected, stepDurationMs, summarizeHits } from "@/lib/scoring";
import { CUSTOM_GROOVES_EVENT, readCustomGrooves } from "@/lib/custom-grooves";
import { trainerVoiceToKitInstrument, type Instrument, type PracticePattern, type RatedHit, type SessionResult, type TrainerVoice } from "@/lib/types";
import { useProgress } from "./ProgressProvider";
import { DrumKitCanvas, type DrumKitCanvasHandle } from "./DrumKitCanvas";
import { SongLinkedPractice } from "./SongLinkedPractice";
import { useLocalization } from "./LocalizationProvider";
import { localizedPattern } from "@/lib/teaching-pattern-display";
import { TrainerNotationView } from "./TrainerNotationView";

type Mode="idle"|"loading"|"count-in"|"playing"|"paused"|"results";
type ExpectedHit={at:number;instrument:TrainerVoice;matched:boolean};
function preferredTempo(pattern: PracticePattern, bpm: number) { return Math.min(pattern.tempoRange[1], Math.max(pattern.tempoRange[0], bpm)); }
const instruments:Array<{id:TrainerVoice;key:string;code:string;label:string}>=[
  {id:"kick",key:"Space",code:"Space",label:"Kick"},{id:"snare",key:"F",code:"KeyF",label:"Snare"},{id:"hihat",key:"J",code:"KeyJ",label:"Hi-hat"},{id:"tom",key:"K",code:"KeyK",label:"Tom"},{id:"crash",key:"L",code:"KeyL",label:"Crash"},
  {id:"openhat",key:"U",code:"KeyU",label:"Open hat"},{id:"ride",key:"I",code:"KeyI",label:"Ride"},{id:"rimshot",key:"O",code:"KeyO",label:"Rimshot"},
  {id:"tomHigh",key:"1",code:"Digit1",label:"High tom"},{id:"tomLow",key:"2",code:"Digit2",label:"Low tom"},{id:"cowbell",key:"3",code:"Digit3",label:"Cowbell"},{id:"shaker",key:"4",code:"Digit4",label:"Shaker"},{id:"tambourine",key:"5",code:"Digit5",label:"Tambourine"}
];

export function PracticePad({initialPatternId}:{initialPatternId?:string}){
  const {recordSession,progress,setSound,setPreferredBpm,hydrated}=useProgress();
  const [libraryPatterns,setLibraryPatterns]=useState<PracticePattern[]>([]);
  const [librarySongs,setLibrarySongs]=useState<ReturnType<typeof allSongs>>([]);
  const [customGrooves,setCustomGrooves]=useState<PracticePattern[]>([]);
  const availablePatterns=[...patterns,...libraryPatterns,...customGrooves];
  const initial=availablePatterns.find((item)=>item.id===initialPatternId)??patterns[0];
  const [patternId,setPatternId]=useState(initialPatternId??initial.id);
  const pattern=availablePatterns.find((item)=>item.id===patternId)??patterns[0];
  const [bpm,setBpm]=useState(preferredTempo(initial,progress.settings.preferredBpm));
  useEffect(()=>{if(hydrated)setBpm(preferredTempo(pattern,progress.settings.preferredBpm))},[hydrated,pattern.id,progress.settings.preferredBpm]);
  useEffect(()=>{const timer=window.setTimeout(()=>{const songs=allSongs(readActiveSongLibrary());setLibrarySongs(songs);const next=songs.flatMap((song)=>song.sections.flatMap((section)=>section.parts.map((part)=>songPartPattern(song,section,part))));setLibraryPatterns(next);const match=next.find((item)=>item.id===initialPatternId);if(match)setBpm(preferredTempo(match,progress.settings.preferredBpm))},0);return()=>window.clearTimeout(timer)},[initialPatternId,progress.settings.preferredBpm]);
  useEffect(()=>{const load=()=>{const next=readCustomGrooves();setCustomGrooves(next);const match=next.find((item)=>item.id===initialPatternId);if(match)setBpm(preferredTempo(match,progress.settings.preferredBpm))};const timer=window.setTimeout(load,0);window.addEventListener(CUSTOM_GROOVES_EVENT,load);return()=>{window.clearTimeout(timer);window.removeEventListener(CUSTOM_GROOVES_EVENT,load)}},[initialPatternId,progress.settings.preferredBpm]);
  const [mode,setModeState]=useState<Mode>("idle");
  const modeRef=useRef<Mode>("idle");
  const setMode=(next:Mode)=>{modeRef.current=next;setModeState(next)};
  const [playhead,setPlayhead]=useState(-1);
  const [countIn,setCountIn]=useState(4);
  const [rated,setRated]=useState<RatedHit[]>([]);
  const ratedRef=useRef<RatedHit[]>([]);
  const inputModeRef=useRef<"keyboard"|"touch"|"unknown">("unknown");
  const [lastHit,setLastHit]=useState<RatedHit|null>(null);
  const [audioMessage,setAudioMessage]=useState("Audio begins when you press Start.");
  const [bassEnabled,setBassEnabled]=useState(false);
  const [bassMessage,setBassMessage]=useState("");
  const [result,setResult]=useState<SessionResult|null>(null);
  const resultHeadingRef=useRef<HTMLHeadingElement|null>(null);
  const intervalRef=useRef<ReturnType<typeof setInterval>|null>(null);
  const expectedRef=useRef<ExpectedHit[]>([]);
  const startAtRef=useRef(0);
  const pauseAtRef=useRef(0);
  const lastStepRef=useRef(-1);
  const audioRef=useRef<DrumAudio|null>(null);
  const bassRef=useRef<PracticeBass|null>(null);
  const startRequestRef=useRef(0);
  const kitRef=useRef<DrumKitCanvasHandle>(null);
  const {t,formatNumber,locale}=useLocalization();
  const displayedPattern=localizedPattern(pattern,locale);
  const notationPattern=useMemo(()=>({...pattern,name:displayedPattern.name}),[displayedPattern.name,pattern]);
  const totalSteps=pattern.beats*(pattern.subdivision/4);

  const clearClock=useCallback(()=>{if(intervalRef.current){clearInterval(intervalRef.current);intervalRef.current=null}},[]);
  const appendRated=useCallback((hit:RatedHit)=>{ratedRef.current=[...ratedRef.current,hit];setRated(ratedRef.current);setLastHit(hit)},[]);

  const finish=useCallback(()=>{
    clearClock();
    expectedRef.current.forEach((expected)=>{if(!expected.matched){expected.matched=true;appendRated({instrument:expected.instrument,rating:"miss",offsetMs:null})}});
    const summary=summarizeHits(ratedRef.current,pattern.id,pattern.name,bpm);
    setResult(summary);recordSession(summary);if(pattern.id.startsWith("song:")){const [,songId,sectionId,partId]=pattern.id.split(":");writeSongLibrary(recordSongScore(readSongLibrary(),songId,sectionId,summary.score,{partId,bpm,inputMode:inputModeRef.current,engine:"pad"}))}setMode("results");setPlayhead(totalSteps-1);
  },[appendRated,bpm,clearClock,pattern.id,pattern.name,recordSession,totalSteps]);

  const tick=useCallback((now=performance.now())=>{
    const beatMs=60_000/bpm;
    if(now<startAtRef.current){setCountIn(Math.max(1,Math.ceil((startAtRef.current-now)/beatMs)));return}
    if(modeRef.current==="count-in")setMode("playing");
    const stepMs=stepDurationMs(bpm,pattern.subdivision);
    const step=Math.min(totalSteps-1,Math.max(0,Math.floor((now-startAtRef.current)/stepMs)));
    if(step!==lastStepRef.current){lastStepRef.current=step;setPlayhead(step);const stepsPerBeat=pattern.subdivision/4;const beatInBar=Math.floor(step/stepsPerBeat)%4;if(bassEnabled&&pattern.beats%4===0&&(beatInBar===0||beatInBar===2))bassRef.current?.play(beatInBar===0?"root":"fifth");if(progress.settings.sound){if(step%stepsPerBeat===0)audioRef.current?.click(step===0);pattern.hits.filter((hit)=>hit.step===step).forEach((hit)=>audioRef.current?.hit(hit.instrument))}}
    expectedRef.current.forEach((expected)=>{if(!expected.matched&&now-expected.at>100){expected.matched=true;appendRated({instrument:expected.instrument,rating:"miss",offsetMs:null})}});
    if(now>startAtRef.current+totalSteps*stepMs+125)finish();
  },[appendRated,bassEnabled,bpm,finish,pattern.beats,pattern.hits,pattern.subdivision,progress.settings.sound,totalSteps]);

  const startClock=useCallback(()=>{clearClock();intervalRef.current=setInterval(()=>tick(),20)},[clearClock,tick]);

  const reset=useCallback(()=>{startRequestRef.current+=1;clearClock();setMode("idle");setPlayhead(-1);setCountIn(4);ratedRef.current=[];inputModeRef.current="unknown";setRated([]);setLastHit(null);setResult(null);expectedRef.current=[];lastStepRef.current=-1},[clearClock]);
  useEffect(()=>{const stopForProfileChange=()=>reset();window.addEventListener("drum-hero:learner-profile-change",stopForProfileChange);return()=>window.removeEventListener("drum-hero:learner-profile-change",stopForProfileChange)},[reset]);

  const start=async()=>{
    reset();
    const request=startRequestRef.current;
    if(bassEnabled){
      try{bassRef.current??=createPracticeBass();if(!bassRef.current)throw new Error("Web Audio is unavailable.");await bassRef.current.resume();setBassMessage("Bass accompaniment: C and G notes on beats 1 and 3.")}
      catch{setBassMessage("Bass accompaniment is unavailable in this browser.")}
    }
    if(!audioRef.current)audioRef.current=createDrumAudio();
    const audio=audioRef.current;
    if(!audio)setAudioMessage("Web Audio is unavailable; visual timing remains active.");
    else if(progress.settings.sound){
      setAudioMessage("Loading recorded drum sounds…");
      setMode("loading");
      const complete=await audio.ready;
      if(startRequestRef.current!==request)return;
      setAudioMessage(complete?"Recorded drum sounds and metronome are ready.":"Some recorded samples failed to load; unavailable drum voices will be silent.");
    }else setAudioMessage("Sound is muted; visual timing remains active.");
    if(startRequestRef.current!==request)return;
    const beatMs=60_000/bpm;const stepMs=stepDurationMs(bpm,pattern.subdivision);const patternStart=performance.now()+beatMs*4;
    startAtRef.current=patternStart;
    expectedRef.current=pattern.hits.map((hit)=>({at:patternStart+hit.step*stepMs,instrument:hit.instrument,matched:false}));
    setMode("count-in");startClock();
  };

  const pause=()=>{if(modeRef.current!=="playing")return;pauseAtRef.current=performance.now();clearClock();setMode("paused")};
  const resume=()=>{if(modeRef.current!=="paused")return;const shift=performance.now()-pauseAtRef.current;startAtRef.current+=shift;expectedRef.current.forEach((hit)=>{hit.at+=shift});setMode("playing");startClock()};

  const hit=useCallback((instrument:TrainerVoice,source:"keyboard"|"touch"="touch")=>{
    if(modeRef.current!=="playing")return;
    inputModeRef.current=source;
    const now=performance.now();const closest=findClosestExpected(now,expectedRef.current,instrument);
    let value:RatedHit;
    if(closest.index>=0&&Math.abs(closest.offset)<=100){expectedRef.current[closest.index].matched=true;value={instrument,rating:classifyOffset(closest.offset),offsetMs:Math.round(closest.offset)}}
    else value={instrument,rating:"extra",offsetMs:null};
    appendRated(value);kitRef.current?.hit(trainerVoiceToKitInstrument(instrument));if(progress.settings.sound)audioRef.current?.hit(instrument);
  },[appendRated,progress.settings.sound]);

  useEffect(()=>{
    const onKey=(event:KeyboardEvent)=>{if(event.repeat)return;const item=instruments.find((instrument)=>instrument.code===event.code);if(item){event.preventDefault();hit(item.id,"keyboard")}if(event.code==="KeyF"&&event.altKey){event.preventDefault();void(document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen())}};
    window.addEventListener("keydown",onKey);return()=>window.removeEventListener("keydown",onKey);
  },[hit]);
  useEffect(()=>()=>{clearClock();audioRef.current?.close();void bassRef.current?.close()},[clearClock]);
  useEffect(()=>{if(result)resultHeadingRef.current?.focus()},[result]);
  useEffect(()=>{window.render_game_to_text=()=>{const nextTarget=expectedRef.current.find((target)=>!target.matched);return JSON.stringify({coordinateSystem:"time flows left to right across numbered steps",mode:modeRef.current,pattern:pattern.name,bpm,playhead,countIn,expectedHits:pattern.hits.length,recordedHits:ratedRef.current.length,lastHit,nextTargetInMs:nextTarget?Math.round(nextTarget.at-performance.now()):null,controls:{kick:"Space",snare:"F",hihat:"J",tom:"K",crash:"L"}})};window.advanceTime=(ms)=>{startAtRef.current-=ms;expectedRef.current.forEach((target)=>{target.at-=ms});tick()};return()=>{delete window.render_game_to_text;delete window.advanceTime}},[bpm,countIn,lastHit,pattern.hits.length,pattern.name,playhead,tick]);

  const live=summarizeHits(rated,pattern.id,pattern.name,bpm,"live");
  const changePattern=(id:string)=>{reset();const next=availablePatterns.find((item)=>item.id===id)??patterns[0];setPatternId(id);setBpm(preferredTempo(next,progress.settings.preferredBpm));if(next.beats%4!==0&&bassEnabled){setBassEnabled(false);setBassMessage("Bass accompaniment turned off because this pattern is not in complete 4/4 bars.")}};
  const changeBpm=(value:number)=>{reset();const next=preferredTempo(pattern,value);setBpm(next);setPreferredBpm(next)};
  if (pattern.id.startsWith("song:") && librarySongs.some(song => song.id === pattern.id.split(":")[1])) return <SongLinkedPractice patternId={pattern.id} engine="pad" targetBpm={bpm} />;
  return <div className="practice-layout">
    <section className="practice-console" aria-label={t("Practice controls")}>
      <div className="practice-controls"><label>{t("Pattern")}<select value={pattern.id} onChange={(event)=>changePattern(event.target.value)}>{availablePatterns.map((item)=><option value={item.id} key={item.id}>{localizedPattern(item,locale).name} · {t(item.level)}</option>)}</select></label><label>{t("Tempo")} <span>{formatNumber(bpm)} BPM</span><input aria-label={t("Tempo")} type="range" min="40" max="200" value={bpm} onChange={(event)=>changeBpm(Number(event.target.value))}/></label><button className="sound-toggle" aria-pressed={progress.settings.sound} onClick={()=>setSound(!progress.settings.sound)}>{progress.settings.sound?t("Sound on"):t("Sound off")}</button><label className="bass-accompaniment-toggle"><span><input type="checkbox" checked={bassEnabled} disabled={pattern.beats%4!==0} onChange={(event)=>{setBassEnabled(event.target.checked);setBassMessage("")}}/> {t("Add a bass pulse")}</span><small>{pattern.beats%4===0?t("C–G notes on beats 1 and 3 · 4/4 bars"):t("Available for complete 4/4 bars")}</small>{bassMessage&&<small role="status">{bassMessage}</small>}</label></div>
      <div className="practice-stage">
        <div className="stage-top"><div><span className="label">{t(pattern.level)} · {formatNumber(pattern.subdivision)}th notes</span><h2>{displayedPattern.name}</h2></div><div className={`mode-pill mode-${mode}`}>{t(mode)}</div></div>
        <p>{displayedPattern.description}</p>
        <TrainerNotationView pattern={notationPattern} currentStep={(mode === "playing" || mode === "paused") && playhead >= 0 ? playhead : undefined} showRhythmStems />
        <details className="practice-grid-fallback"><summary>{t("Show numbered step grid")}</summary><div className="timeline" role="group" style={{gridTemplateColumns:`repeat(${totalSteps},minmax(30px,1fr))`}} aria-label={t("Pattern timeline")}>{Array.from({length:totalSteps},(_,step)=>{const stepHits=pattern.hits.filter((item)=>item.step===step);const voices=stepHits.map((target)=>t(target.instrument==="hihat"?"Hi-hat":target.instrument[0]!.toUpperCase()+target.instrument.slice(1))).join(", ");return <div role="group" aria-label={`${t("Step")} ${formatNumber(step+1)}: ${voices||t("Rest")}`} className={step===playhead?"timeline-step active":"timeline-step"} key={step}><span>{formatNumber(step+1)}</span>{stepHits.map((target,index)=><i className={`voice-${target.instrument}`} aria-hidden="true" key={`${target.instrument}-${index}`}>{target.instrument.slice(0,1).toUpperCase()}</i>)}</div>})}</div></details>
        <DrumKitCanvas ref={kitRef} compact interactive={false} label="Practice pad 3D drum kit" />
        <div className="transport">{mode==="idle"||mode==="results"?<button id="start-btn" className="button" onClick={(event)=>{event.currentTarget.blur();start()}}>{mode==="results"?t("Try again"):t("Start 4-count")}</button>:null}{mode==="playing"?<button className="button" onClick={pause}>{t("Pause")}</button>:null}{mode==="paused"?<button className="button" onClick={resume}>{t("Resume")}</button>:null}<button className="button-secondary" onClick={reset} disabled={mode==="idle"}>{t("Reset")}</button><span className="audio-status" role="status">{audioMessage}</span></div>
        {mode==="count-in"?<div className="count-in" role="status" aria-live="assertive"><span>{t("Get ready")}</span><strong>{countIn}</strong></div>:null}
      </div>
      <div className="drum-pads" aria-label="Playable drum pads">{instruments.map((instrument)=><button className={`drum-pad pad-${instrument.id}`} key={instrument.id} onPointerDown={()=>hit(instrument.id)} disabled={mode!=="playing"}><span>{instrument.label}</span><kbd>{instrument.key}</kbd></button>)}</div>
    </section>
    <aside className="score-panel" aria-label={t("Live timing score")}><span className="label">{t("Live feedback")}</span><strong className="live-score">{result?.score??live.score}</strong><span>score</span><div className="score-grid"><div><b>{result?.great??live.great}</b><span>{t("Great")}</span></div><div><b>{result?.good??live.good}</b><span>{t("Good")}</span></div><div><b>{result?.miss??live.miss}</b><span>{t("Miss")}</span></div><div><b>{result?.extra??live.extra}</b><span>{t("Extra")}</span></div></div><div className="last-hit" role="status" aria-live="polite">{lastHit?<><strong className={`rating-${lastHit.rating}`}>{t(({great:"Great",good:"Good",miss:"Miss",extra:"Extra"})[lastHit.rating])}</strong><span>{lastHit.offsetMs===null?lastHit.instrument:`${lastHit.offsetMs>0?"+":""}${lastHit.offsetMs} ms · ${lastHit.instrument}`}</span></>:<span>{t("Your latest hit appears here.")}</span>}</div>{result?<div className="result-summary"><h3 ref={resultHeadingRef} tabIndex={-1}>{t("Loop complete")}</h3><p><strong>{result.accuracy}%</strong> {t("accuracy")} · <strong>{result.maxCombo}</strong> max combo</p></div>:null}<p className="scoring-note">{t("Great")} ≤ 50 ms · {t("Good")} ≤ 100 ms. Alt+F toggles fullscreen.</p></aside>
  </div>;
}
