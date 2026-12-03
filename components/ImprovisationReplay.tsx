"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { createDrumAudio, type DrumAudio } from '@/lib/audio';
import { barDuration, demonstrationPhrase, improvisationAudioEvents, improvisationPhraseSettings, improvisationScoreGrid, improvisationSoundInstrument, meterParts, notationFlagCount, phraseDuration, playerPhraseStart, promptForPhrase, stepDuration, virtualDrummerResponse, type ImprovisationBookmark, type ImprovisationSettings, type ImprovisationTake } from '@/lib/improvisation';
import { ImprovisationTimingReview } from './ImprovisationTimingReview';
import { DrumStaffNotation, type DrumNotationEvent, type DrumNotationFrame } from './TrainerNotationView';
import { createImprovisationMidi } from '@/lib/improvisation-midi';
import { createPracticeBass, type PracticeBass } from '@/lib/practice-accompaniment';
import { useLocalization } from './LocalizationProvider';
import styles from './ImprovisationStudio.module.css';

type Material = ImprovisationTake & { demo?: boolean };
type ReplayTeacherAnnotation = { phrase_index: number | null; bar_index: number | null; beat_index: number | null; subdivision_index: number | null; voice: string | null; body: string };
function monotonicNow() { return performance.now(); }
export function ImprovisationReplay({ take, disabled, onSave, onSendToSongBuilder, onRetakeBar, onBookmarksChange, teacherAnnotations = [], saved }: { take: Material; disabled: boolean; saved: boolean; onSave: (name: string) => void; onSendToSongBuilder?: (take: ImprovisationTake) => void; onRetakeBar?: (take: ImprovisationTake, phrase: number, bar: number) => void; onBookmarksChange?: (take: ImprovisationTake, bookmarks: ImprovisationBookmark[]) => void; teacherAnnotations?: ReplayTeacherAnnotation[] }) {
  const { t } = useLocalization();
  const [phrase, setPhrase] = useState(() => take.focus?.phrase ?? 0), [bar, setBar] = useState(() => take.focus?.bar ?? 0), [speed, setSpeed] = useState(1), [loopBar, setLoopBar] = useState(false), [name, setName] = useState(take.name);
  const [withClick, setWithClick] = useState(false), [withBass, setWithBass] = useState(false), [withDrummer, setWithDrummer] = useState(false), [clickLevel, setClickLevel] = useState(0.35), [bassLevel, setBassLevel] = useState(0.35), [drummerLevel, setDrummerLevel] = useState(0.4);
  const [bookmarks, setBookmarks] = useState<ImprovisationBookmark[]>(take.bookmarks ?? []), [bookmarkLabel, setBookmarkLabel] = useState('');
  const [playing, setPlaying] = useState(false), [exporting, setExporting] = useState(false), [status, setStatus] = useState('');
  const [part, setPart] = useState('');
  const [playback, setPlayback] = useState<{ segment: number; atMs: number } | null>(null);
  const audio = useRef<DrumAudio | null>(null), bass = useRef<PracticeBass | null>(null), token = useRef(0), timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = useCallback(() => {
    token.current++; if (timer.current) clearInterval(timer.current); timer.current = null;
    audio.current?.close(); audio.current = null;
    void bass.current?.close(); bass.current = null;
  }, []);
  useEffect(() => {
    const generation = token;
    const hidden = () => { if (document.hidden) { stop(); setPlayback(null); setPlaying(false); setPart(''); setStatus(t('Replay paused because the page was hidden.')); } };
    document.addEventListener('visibilitychange', hidden);
    return () => { generation.current++; document.removeEventListener('visibilitychange', hidden); stop(); };
  }, [stop, t]);
  useEffect(() => { if (disabled) { const task = setTimeout(() => { stop(); setPlayback(null); setPlaying(false); }, 0); return () => clearTimeout(task); } }, [disabled, stop]);
  const phraseSettings = improvisationPhraseSettings(take.settings, phrase);
  const duration = phraseDuration(phraseSettings), barMs = barDuration(phraseSettings), rangeStartMs = bar ? (bar - 1) * barMs : 0, segmentDurationMs = bar ? barMs : duration, start = playerPhraseStart(take.settings, phrase);
  const response = take.hits.filter(hit => hit.atMs >= start && hit.atMs < start + duration).map(hit => ({ ...hit, atMs: hit.atMs - start }));
  const referenceLabel = take.settings.mode === 'guided' || take.settings.mode === 'ensemble' ? 'Example phrase' : 'Virtual drummer';
  const responseLabel = take.settings.mode === 'duet' ? (phrase % 2 === 0 ? take.settings.playerOneName : take.settings.playerTwoName) : take.settings.mode === 'ensemble' ? take.settings.ensemblePlayers[phrase % take.settings.ensemblePlayers.length]?.name ?? 'Workshop player' : 'Your response';
  const previousStart = phrase > 0 ? playerPhraseStart(take.settings, phrase - 1) : -1;
  const previousSettings = phrase > 0 ? improvisationPhraseSettings(take.settings, phrase - 1) : phraseSettings;
  const previousDuration = phraseDuration(previousSettings);
  const previousHits = phrase > 0 ? take.hits.filter(hit => hit.atMs >= previousStart && hit.atMs < previousStart + previousDuration).map(hit => ({ ...hit, atMs: (hit.atMs - previousStart) / stepDuration(previousSettings) * stepDuration(phraseSettings) })) : [];
  const referenceHits = take.settings.mode === 'guided' || take.settings.mode === 'ensemble' ? demonstrationPhrase({ ...phraseSettings, prompt: promptForPhrase(take.settings, phrase) }) : take.settings.mode === 'trading' ? virtualDrummerResponse(phrase, take.drummerSettings?.[phrase] ?? phraseSettings, previousHits) : [];
  const drummerSettings = take.drummerSettings?.[phrase] ?? phraseSettings;
  const pocketMs = take.settings.mode === 'trading' && drummerSettings.challenge === 'none' ? drummerSettings.pocketMs : 0;
  const partner = referenceHits.map(hit => ({ instrument: hit.instrument, atMs: Math.max(0, Math.min(duration - 1, hit.step * stepDuration(phraseSettings) + pocketMs)), velocity: hit.velocityTarget }));
  const { stepsPerBar, stepsPerPulse } = meterParts(phraseSettings);
  const totalSteps = phraseSettings.bars * stepsPerBar;
  const grid = improvisationScoreGrid(phraseSettings);
  const frameFor = (label: string, notes: typeof referenceHits | typeof response, played: boolean, activeSegment: number, annotations: ReplayTeacherAnnotation[] = []) => {
    const events: DrumNotationEvent[] = notes.map(note => {
      const step = 'step' in note ? note.step + (played ? 0 : pocketMs / stepDuration(phraseSettings)) : note.atMs / stepDuration(phraseSettings);
      const safeStep = Math.max(0, Math.min(totalSteps - 0.001, step));
      return { step: safeStep, instrument: note.instrument, source: played ? 'played' : 'reference', flagCount: notationFlagCount(phraseSettings, safeStep), velocity: 'velocity' in note ? note.velocity : undefined, velocityTarget: 'velocityTarget' in note ? note.velocityTarget : undefined, articulation: 'articulation' in note ? note.articulation : undefined };
    });
    const current = playback && playback.segment === activeSegment ? playback.atMs / stepDuration(phraseSettings) : undefined;
    const scoreAnnotations = annotations.map(annotation => {
      const bar = annotation.bar_index === null ? 0 : Math.max(0, Math.min(phraseSettings.bars - 1, annotation.bar_index - 1));
      const beat = annotation.beat_index === null ? 0 : Math.max(0, Math.min(meterParts(phraseSettings).numerator - 1, annotation.beat_index - 1));
      const subdivision = annotation.subdivision_index === null ? 0 : Math.max(0, Math.min(stepsPerPulse - 1, annotation.subdivision_index - 1));
      return { step: bar * stepsPerBar + beat * stepsPerPulse + subdivision, body: annotation.body, ...(annotation.voice ? { voice: annotation.voice } : {}) };
    });
    const frame: DrumNotationFrame = { name: label, meter: phraseSettings.meter, bars: phraseSettings.bars, stepsPerBar, totalSteps, stepsPerPulse, flagCount: phraseSettings.subdivision === 'sixteenth' ? 2 : 1, grid, events, ...(scoreAnnotations.length ? { annotations: scoreAnnotations } : {}), showRests: true, ...(current === undefined ? {} : { playheadStep: current, playheadTransitionMs: 0 }), autoFollow: current !== undefined, emptyCountLabel: t('No note at this count') };
    return frame;
  };
  const handlePlay = async (which: 'partner' | 'response' | 'compare') => {
    stop(); const request = token.current; setPlayback(null); setPlaying(true); setStatus(t('Loading replay…'));
    try {
    const player = createDrumAudio(take.settings.kitMix, undefined, () => { stop(); setPlaying(false); setStatus(t('Replay audio was interrupted. Start it again when ready.')); }); audio.current = player;
    if (!player || !await player.ready) { if (request === token.current) { stop(); setPlaying(false); setStatus(t('Replay sounds could not load. Try again.')); } return; }
    if (request !== token.current) return;
    if (withBass) { bass.current = createPracticeBass(); bass.current?.setLevel(bassLevel); await bass.current?.resume(); }
    if (request !== token.current) return;
    player.setClickLevel(clickLevel);
    player.setTargetLevel(drummerLevel);
    const fullSegments = which === 'compare' ? [partner, response] : [which === 'partner' ? partner : response];
    const segments = fullSegments.map(segment => bar ? segment.filter(note => note.atMs >= rangeStartMs && note.atMs < rangeStartMs + segmentDurationMs).map(note => ({ ...note, atMs: note.atMs - rangeStartMs })) : segment);
    const notes = segments.flatMap((segment, i) => segment.map(note => ({ ...note, atMs: (i * (segmentDurationMs + 600) + note.atMs) / speed })));
    const contextSettings: ImprovisationSettings = { ...phraseSettings, mode: 'guided', phrases: 1, openEnded: false, exchangePlan: [], sectionLoop: null, prompt: phraseSettings.prompt, clickTraining: 'steady', clickDropoutBars: [], bass: withBass };
    const context = improvisationAudioEvents(contextSettings, 0, 1).filter(event => event.kind === 'click' ? withClick : withBass && (event.kind === 'bass' || event.kind === 'chord'));
    const contextEvents = segments.flatMap((_, segmentIndex) => context.filter(event => event.atMs >= rangeStartMs && event.atMs < rangeStartMs + segmentDurationMs).map(event => ({ ...event, atMs: (segmentIndex * (segmentDurationMs + 600) + (event.atMs - rangeStartMs)) / speed })));
    const drummerEvents = segments.flatMap((_, segmentIndex) => {
      const responseSegment = which === 'response' ? segmentIndex === 0 : which === 'compare' && segmentIndex === 1;
      return withDrummer && responseSegment ? partner.filter(note => note.atMs >= rangeStartMs && note.atMs < rangeStartMs + segmentDurationMs).map(note => ({ ...note, atMs: (segmentIndex * (segmentDurationMs + 600) + (note.atMs - rangeStartMs)) / speed })) : [];
    });
    const scheduledNotes = new Set<number>(), scheduledContext = new Set<number>(), scheduledDrummer = new Set<number>();
    let epoch = monotonicNow() + 80;
    const total = (segments.length * segmentDurationMs + (segments.length - 1) * 600) / speed;
    setStatus(t('Replay uses synthesized drum sounds; no microphone audio was recorded.'));
    let lastVisualUpdate = 0;
    const tick = () => {
      if (request !== token.current) return;
      const now = performance.now();
      const segment = which === 'compare' && now - epoch >= (segmentDurationMs + 600) / speed ? 1 : 0;
      const atMs = Math.max(0, (now - epoch) * speed - (segment ? segmentDurationMs + 600 : 0));
      setPart(t(segment === 1 || which === 'response' ? take.demo ? 'Demonstration' : responseLabel : referenceLabel));
      if (now - lastVisualUpdate >= 90) { lastVisualUpdate = now; setPlayback({ segment: which === 'partner' ? -1 : which === 'response' ? 1 : segment, atMs: rangeStartMs + (which === 'partner' ? (now - epoch) * speed : atMs) }); }
      notes.forEach((note, index) => {
        const at = epoch + note.atMs;
        if (scheduledNotes.has(index) || at < now - 30 || at > now + 120) return;
        scheduledNotes.add(index); player.scheduleHit(improvisationSoundInstrument(note), at, false, note.velocity);
      });
      contextEvents.forEach((event, index) => {
        const at = epoch + event.atMs;
        if (scheduledContext.has(index) || at < now - 30 || at > now + 120) return;
        scheduledContext.add(index);
        if (event.kind === 'click') player.scheduleClick(at, event.accent);
        else if (event.kind === 'bass') bass.current?.schedule(event.bassPart!, at, event.frequency);
        else if (event.kind === 'chord') bass.current?.scheduleChord(event.frequencies ?? [], at);
      });
      drummerEvents.forEach((note, index) => {
        const at = epoch + note.atMs;
        if (scheduledDrummer.has(index) || at < now - 30 || at > now + 120) return;
        scheduledDrummer.add(index); player.scheduleTargetHit(improvisationSoundInstrument(note), at, false, note.velocity);
      });
      if (now >= epoch + total + 250) {
        if (bar > 0 && loopBar) { epoch = now + 80; scheduledNotes.clear(); scheduledContext.clear(); scheduledDrummer.clear(); setPlayback(null); }
        else { stop(); setPlayback(null); setPlaying(false); setPart(''); setStatus(t('Replay complete.')); }
      }
    };
    tick(); timer.current = setInterval(tick, 20);
    } catch { if (request === token.current) { stop(); setPlaying(false); setStatus(t('Replay sounds could not load. Try again.')); } }
  };
  const exportMidi = () => {
    const bytes = createImprovisationMidi(take);
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type: 'audio/midi' }));
    const link = document.createElement('a'); link.href = url; link.download = `${take.name.trim().replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'improvisation'}.mid`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(t('MIDI file exported. It contains drum notes and no microphone audio.'));
  };
  const exportNotation = async (format: 'pdf' | 'musicxml') => {
    if (exporting) return;
    setExporting(true); setStatus(t('Preparing phrase notation…'));
    try {
      const [{ arrangementMusicXml, canvasesPdf, drawNotationPage, paginateNotation }, { buildArrangementBars }, { createImprovisationSongProject }] = await Promise.all([
        import('@/lib/song-builder-export'), import('@/lib/song-builder'), import('@/lib/improvisation-song-builder'),
      ]);
      const project = createImprovisationSongProject(take);
      const bars = buildArrangementBars(project.song);
      const blob = format === 'musicxml'
        ? arrangementMusicXml(bars, take.name, 'Drum Hero practice', project.midiNotes, project.notation)
        : canvasesPdf(Array.from({ length: paginateNotation(bars, project.notation).length }, (_, page) => drawNotationPage(project.song, bars, 'staff', page, null, project.notation)), project.notation);
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      const fileName = take.name.trim().replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'improvisation';
      link.href = url; link.download = `${fileName}.${format === 'musicxml' ? 'musicxml' : 'pdf'}`; document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(t('Exported the captured player phrases as {format} notation. No microphone audio is included.', { format: format === 'pdf' ? 'PDF' : 'MusicXML' }));
    } catch (error) {
      setStatus(t(error instanceof Error ? error.message : 'Could not export notation.'));
    } finally { setExporting(false); }
  };
  const partnerFrame = frameFor(take.settings.mode === 'guided' || take.settings.mode === 'ensemble' ? t('Example phrase') : t('Virtual drummer'), referenceHits, false, -1);
  const responseAnnotations = teacherAnnotations.filter(annotation => annotation.phrase_index === null || annotation.phrase_index === phrase + 1);
  const responseFrame = frameFor(take.demo ? t('Demonstration') : responseLabel, response, true, 1, responseAnnotations);
  const partnerPlayback = playback && (playback.segment === -1 || playback.segment === 0) ? playback.atMs / stepDuration(phraseSettings) : undefined;
  if (partnerPlayback !== undefined) { partnerFrame.playheadStep = partnerPlayback; partnerFrame.playheadTransitionMs = 0; partnerFrame.autoFollow = true; }
  const responsePlayback = playback?.segment === 1 ? playback.atMs / stepDuration(phraseSettings) : undefined;
  if (responsePlayback !== undefined) { responseFrame.playheadStep = responsePlayback; responseFrame.playheadTransitionMs = 0; responseFrame.autoFollow = true; }
  const updateBookmarks = (next: ImprovisationBookmark[]) => { setBookmarks(next); onBookmarksChange?.(take, next); };
  const addBookmark = () => {
    if (bar < 1) return;
    const label = bookmarkLabel.trim() || t('Bar {bar} note', { bar });
    updateBookmarks([...bookmarks.filter(mark => mark.phrase !== phrase || mark.bar !== bar), { id: crypto.randomUUID(), phrase, bar, label }].slice(-100));
    setBookmarkLabel('');
  };

  return <section id="improvisation-replay" className="card" aria-label={t('Phrase replay')}>
    <h2 tabIndex={-1}>{t(take.demo ? 'Listen to the idea' : 'Listen and compare')}</h2>
    <p>{t('Replay is available for this visit. Saving a take is optional and stores drum events locally. Acoustic practice has no captured response.')}</p>
    <fieldset disabled={playing || disabled || exporting} className={styles.settings}><legend>{t('Replay controls')}</legend>
      <label>{t('Replay phrase')}<select value={phrase} onChange={event => { const next = Number(event.target.value); setPhrase(next); if (bar > improvisationPhraseSettings(take.settings, next).bars) { setBar(0); setLoopBar(false); } }}>{Array.from({ length: take.phrases }, (_, i) => <option value={i} key={i}>{i + 1}</option>)}</select></label>
      <label>{t('Replay range')}<select value={bar} onChange={event => { const next = Number(event.target.value); setBar(next); if (next === 0) setLoopBar(false); }}><option value={0}>{t('Full phrase')}</option>{Array.from({ length: phraseSettings.bars }, (_, i) => <option value={i + 1} key={i}>{t('Bar {bar}', { bar: i + 1 })}</option>)}</select></label>
      <label>{t('Replay speed')}<select value={speed} onChange={event => setSpeed(Number(event.target.value))}>{[0.5, 0.75, 1].map(value => <option value={value} key={value}>{value * 100}%</option>)}</select></label>
      <label className={styles.check}><input type="checkbox" checked={loopBar} disabled={bar === 0} onChange={event => setLoopBar(event.target.checked)} />{t('Loop selected bar')}</label>
      <label className={styles.check}><input type="checkbox" checked={withClick} onChange={event => setWithClick(event.target.checked)} />{t('Replay with metronome')}</label>
      <label>{t('Replay click volume')}<input type="range" min="0" max="1" step="0.05" value={clickLevel} onChange={event => setClickLevel(Number(event.target.value))} /></label>
      <label className={styles.check}><input type="checkbox" checked={withBass} onChange={event => setWithBass(event.target.checked)} />{t('Replay with bass or chords')}</label>
      <label>{t('Replay accompaniment volume')}<input type="range" min="0" max="1" step="0.05" value={bassLevel} onChange={event => setBassLevel(Number(event.target.value))} /></label>
      <label className={styles.check}><input type="checkbox" checked={withDrummer} onChange={event => setWithDrummer(event.target.checked)} />{t('Play the virtual drummer under my response')}</label>
      <label>{t('Virtual drummer volume')}<input type="range" min="0" max="1" step="0.05" value={drummerLevel} onChange={event => setDrummerLevel(Number(event.target.value))} /></label>
    </fieldset>
    {!take.demo && <fieldset disabled={playing || disabled || exporting} className={styles.settings}><legend>{t('Phrase bookmarks')}</legend>
      <label>{t('Bookmark label')}<input maxLength={80} value={bookmarkLabel} onChange={event => setBookmarkLabel(event.target.value)} placeholder={t('e.g. good fill or rushed entry')} /></label>
      <button type="button" className="button-secondary" disabled={bar === 0} onClick={addBookmark}>{t('Bookmark selected bar')}</button>
      {bookmarks.length > 0 ? <ul className={styles.history}>{bookmarks.map(mark => <li key={mark.id}><strong>{mark.label}</strong> · {t('Phrase {phrase}', { phrase: mark.phrase + 1 })} · {t('Bar {bar}', { bar: mark.bar })}<div className={styles.transport}><button type="button" className="button-secondary" onClick={() => { setPhrase(mark.phrase); setBar(mark.bar); setLoopBar(false); }}>{t('Open bookmark')}</button><button type="button" className="button-secondary" onClick={() => updateBookmarks(bookmarks.filter(item => item.id !== mark.id))}>{t('Delete bookmark')}</button></div></li>)}</ul> : <p>{t('Choose a phrase and bar to save a listening note.')}</p>}
    </fieldset>}
    {!take.demo && take.settings.mode !== 'duet' && take.settings.mode !== 'ensemble' && <DrumStaffNotation frame={partnerFrame} showRhythmStems improvisationControls />}
    <DrumStaffNotation frame={responseFrame} showRhythmStems improvisationControls />
    {!take.demo && <ImprovisationTimingReview settings={take.settings} phrase={phrase} hits={response} sessionHits={take.hits} sessionPhraseCount={take.phrases} />}
    <div className={styles.transport}>
      {!take.demo && take.settings.mode !== 'duet' && take.settings.mode !== 'ensemble' && <button className="button-secondary" disabled={playing || disabled} onClick={() => void handlePlay('partner')}>{t(take.settings.mode === 'guided' ? 'Play example' : 'Play partner')}</button>}
      <button className="button-secondary" disabled={playing || disabled || !response.length} onClick={() => void handlePlay('response')}>{t(take.demo ? 'Play demonstration' : take.settings.mode === 'duet' || take.settings.mode === 'ensemble' ? 'Play phrase' : 'Play response')}</button>
      {!take.demo && take.settings.mode !== 'duet' && take.settings.mode !== 'ensemble' && <button className="button-secondary" disabled={playing || disabled || !response.length} onClick={() => void handlePlay('compare')}>{t('Compare phrases')}</button>}
      {!take.demo && bar > 0 && <button className="button-secondary" disabled={playing || disabled || !onRetakeBar} onClick={() => onRetakeBar?.(take, phrase, bar)}>{t('Retake this bar')}</button>}
      {!take.demo && <button className="button-secondary" disabled={disabled || !take.hits.length} onClick={exportMidi}>{t('Export take as MIDI')}</button>}
      {!take.demo && <button className="button-secondary" disabled={disabled || exporting || !take.hits.length} onClick={() => void exportNotation('pdf')}>{t(exporting ? 'Preparing notation…' : 'Export player notation as PDF')}</button>}
      {!take.demo && <button className="button-secondary" disabled={disabled || exporting || !take.hits.length} onClick={() => void exportNotation('musicxml')}>{t('Export player notation as MusicXML')}</button>}
      {playing && <button className="button-secondary" onClick={() => { stop(); setPlayback(null); setPlaying(false); setPart(''); setStatus(t('Replay stopped.')); }}>{t('Stop replay')}</button>}
    </div><p role="status">{playing ? `${part} · ${status}` : status}</p>
    {!take.demo && onRetakeBar && <small>{t('A completed retake replaces this bar in a new take. The source take stays unchanged.')}</small>}
    {!take.demo && <div className={styles.settings}><label>{t('Take name')}<input maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label><button className="button-secondary" disabled={disabled || saved || !name.trim() || !take.hits.length || take.hits.length > 10000} onClick={() => onSave(name.trim())}>{t(saved ? 'Take saved' : 'Save this take')}</button><button className="button-secondary" disabled={disabled || !take.hits.length} onClick={() => onSendToSongBuilder?.(take)}>{t('Edit this take in Song Builder')}</button></div>}
  </section>;
}
