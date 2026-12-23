"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CHALLENGE_LABELS, adaptDrummerSettings, challengeInstruction, improvisationSoundInstrument, suggestImprovisationPractice, virtualDrummerResponse, sessionPhraseCount } from '@/lib/improvisation';
import { ImprovisationAssignments } from './ImprovisationAssignments';
import { ImprovisationCloudAssignments, type CloudFeedback } from './ImprovisationCloudAssignments';
import { useCallback, useEffect, useEffectEvent, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createDrumAudio, type DrumAudio } from '@/lib/audio';
import { createPracticeBass, type PracticeBass } from '@/lib/practice-accompaniment';
import { DEFAULT_IMPROVISATION_SETTINGS, IMPROVISATION_KEY, IMPROVISATION_METERS, IMPROVISATION_PROMPTS, IMPROVISATION_STYLES, IMPROVISATION_WORKSPACE_KEY, IMPROVISATION_TAKES_KEY, IMPROVISATION_MIDI_SEATS_KEY, IMPROVISATION_TOUCH_DYNAMICS_KEY, IMPROVISATION_PATH, PROMPT_LABELS, ImprovisationTransport, improvisationAudioEvents, normalizeImprovisationSettings, parseImprovisationHistory, parseImprovisationTakes, parseImprovisationWorkspace, summarizeImprovisation, adaptiveTempoBpm, improvisationPosition, isSwing, barDuration, phraseDuration, improvisationPhraseSettings, playerPhraseStart, completedPlayerPhrases, phraseSourceIndex, promptForPhrase, repeatPhraseSettings, learningStepSettings, demonstrationPhrase, barCountIn, meterParts, stepDuration, type ImprovisationHit, type ImprovisationInput, type ImprovisationPosition, type ImprovisationSettings, type ImprovisationSummary, type ImprovisationPrompt, type ImprovisationTake, type ImprovisationWorkspace, type ImprovisationBookmark } from '@/lib/improvisation';
import { learnerStorageKey } from '@/lib/learner-profiles';
import { getTrainerDeviceProfile, midiNoteFromMessage, midiVelocityFromMessage, normalizeMidiPadVelocity, parseTrainerState, trainerStorageKey } from '@/lib/trainer';
import { trainerVoiceToKitInstrument, type Instrument, type MidiArticulation, type TrainerVoice } from '@/lib/types';
import { useProgress } from './ProgressProvider';
import { useLocalization } from './LocalizationProvider';
import styles from './ImprovisationStudio.module.css';
import { ImprovisationLearning } from './ImprovisationLearning';
import { ImprovisationReplay } from './ImprovisationReplay';
import { ImprovisationTakeCompare } from './ImprovisationTakeCompare';
import { ImprovisationOverdub } from './ImprovisationOverdub';
import { ImprovisationPhraseShape } from './ImprovisationPhraseShape';
import { ImprovisationRecap } from './ImprovisationRecap';
import { ImprovisationLibrary } from './ImprovisationLibrary';
import { ImprovisationNotation } from './ImprovisationNotation';
import { ImprovisationPhrasePreview } from './ImprovisationPhrasePreview';
import { createImprovisationResponsePack } from '@/lib/improvisation-response-pack';
import { ImprovisationChallengeBuilder } from './ImprovisationChallengeBuilder';
import { ImprovisationBackingTrack } from './ImprovisationBackingTrack';
import { ImprovisationSongForm } from './ImprovisationSongForm';
import { ImprovisationRemoteDuet, type RemoteDuetHandle, type RemotePlayer } from './ImprovisationRemoteDuet';
import { ImprovisationKitEditor } from './ImprovisationKitEditor';
import { ImprovisationVocabulary } from './ImprovisationVocabulary';
import { ImprovisationMotifNotebook, type SavedImprovisationMotif } from './ImprovisationMotifNotebook';
import { ImprovisationReviewQueue } from './ImprovisationReviewQueue';
import { ImprovisationAcousticInput } from './ImprovisationAcousticInput';
import { ImprovisationLiveLooper } from './ImprovisationLiveLooper';
import { ImprovisationTakeComp } from './ImprovisationTakeComp';
import { ImprovisationGoals } from './ImprovisationGoals';
import { createImprovisationSongProject, IMPROVISATION_SONG_TRANSFER_KEY } from '@/lib/improvisation-song-builder';


const pads: Array<{ instrument: Instrument; label: string; code: string; key: string }> = [
  { instrument: 'kick', label: 'Kick', code: 'Space', key: 'Space' }, { instrument: 'snare', label: 'Snare', code: 'KeyF', key: 'F' }, { instrument: 'hihat', label: 'Hi-hat', code: 'KeyJ', key: 'J' }, { instrument: 'tom', label: 'Tom', code: 'KeyK', key: 'K' }, { instrument: 'crash', label: 'Crash', code: 'KeyL', key: 'L' }
];
function pressureVelocity(pressure: number, range: TouchPressureRange) {
  if (!Number.isFinite(pressure) || pressure <= 0 || range.hard <= range.soft) return undefined;
  const normalized = Math.max(0, Math.min(1, (pressure - range.soft) / (range.hard - range.soft)));
  return Math.round(30 + normalized * 94);
}
type TouchPressureRange = { soft: number; hard: number };
type TouchPressureCalibration = { phase: 'soft' | 'hard'; soft?: number };
type CalibrationRun = { targets: number[]; used: Set<number>; offsets: number[]; source: ImprovisationInput; deviceId?: string };
type MidiDynamicsRun = { deviceId: string; pads: Array<{ note: number; instrument: TrainerVoice }>; index: number; phase: 'soft' | 'hard'; softVelocity?: number; ranges: Record<number, { soft: number; hard: number }> };
const idlePosition: ImprovisationPosition = { phase: 'idle', elapsedMs: 0, phrase: 0, bar: 1, beat: 1, prompt: 'free', warning: false, activePlayer: null };

export function ImprovisationStudio() {
  const { profileId, hydrated } = useProgress();
  const { t } = useLocalization();
  return hydrated ? <ImprovisationSession key={profileId} profileId={profileId} /> : <p role="status">{t('Loading improvisation…')}</p>;
}

function ImprovisationSession({ profileId }: { profileId: string }) {
  const { t, formatNumber, locale } = useLocalization();
  const router = useRouter();
  const [settings, setSettings] = useState<ImprovisationSettings>(DEFAULT_IMPROVISATION_SETTINGS);
  const [focused, setFocused] = useState(false), [checking, setChecking] = useState(false), [checkLoading, setCheckLoading] = useState(false);
  const [checkHit, setCheckHit] = useState<{ instrument: TrainerVoice; velocity?: number; latency: number; articulation?: MidiArticulation } | null>(null);
  const [calibration, setCalibration] = useState<{ active: boolean; count: number; result?: string } | null>(null);
  const [midiDynamicsCalibration, setMidiDynamicsCalibration] = useState<{ active: boolean; index: number; total: number; phase: 'soft' | 'hard'; note: number; instrument: TrainerVoice; result?: string } | null>(null);
  const [assignment, setAssignment] = useState<{ id: string; stepId: string } | null>(null);
  const roundAssignment = useRef<{ id: string; stepId: string } | null>(null);
  const [input, setInput] = useState<ImprovisationInput>('keyboard');
  const [microphoneReady, setMicrophoneReady] = useState(false), [acousticVoice, setAcousticVoice] = useState<TrainerVoice>('snare');
  const [remotePlayer, setRemotePlayer] = useState<RemotePlayer | null>(null);
  const remoteDuet = useRef<RemoteDuetHandle>(null), remotePrepared = useRef(false), remoteStartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [position, setPosition] = useState(idlePosition);
  const [message, setMessage] = useState('');
  const [devices, setDevices] = useState<Array<{ id: string; name: string }>>([]);
  const [midiOutputs, setMidiOutputs] = useState<Array<{ id: string; name: string }>>([]), [midiClockOutputId, setMidiClockOutputId] = useState(''), [midiClockEnabled, setMidiClockEnabled] = useState(false), [showTimingOverlay, setShowTimingOverlay] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState(''), [selectedDuetDevice, setSelectedDuetDevice] = useState('');
  const [ensembleMidiDevices, setEnsembleMidiDevices] = useState<Record<number, string>>({}), [ensembleMidiDevicesLoaded, setEnsembleMidiDevicesLoaded] = useState(false);
  const [touchDynamicsEnabled, setTouchDynamicsEnabled] = useState(true), [touchPressureRange, setTouchPressureRange] = useState<TouchPressureRange>({ soft: 0.12, hard: 0.88 }), [touchPressureCalibration, setTouchPressureCalibration] = useState<TouchPressureCalibration | null>(null), [touchDynamicsLoaded, setTouchDynamicsLoaded] = useState(false);
  const [history, setHistory] = useState<ImprovisationSummary[]>([]);
  const [teacherFeedback, setTeacherFeedback] = useState<CloudFeedback[]>([]);
  const [result, setResult] = useState<ImprovisationSummary | null>(null);
  const [hitCount, setHitCount] = useState(0);
  const [liveHits, setLiveHits] = useState<ImprovisationHit[]>([]);
  const [adaptiveDisplay, setAdaptiveDisplay] = useState<{ phrase: number; settings: ImprovisationSettings; direction: 'steady' | 'simpler' | 'more-challenging' }>({ phrase: -1, settings: DEFAULT_IMPROVISATION_SETTINGS, direction: 'steady' });
  const [workspace, setWorkspace] = useState<ImprovisationWorkspace>({ presets: [], completedSteps: [] });
  const [takes, setTakes] = useState<ImprovisationTake[]>([]);
  const [reviewTake, setReviewTake] = useState<(ImprovisationTake & { demo?: boolean }) | null>(null);
  const [pathStep, setPathStep] = useState<number | null>(null), [finishedStep, setFinishedStep] = useState<number | null>(null);
  const pathRound = useRef<number | null>(null), inputContexts = useRef(new Set<string>());
  const adaptiveSettingsRef = useRef<ImprovisationSettings>(DEFAULT_IMPROVISATION_SETTINGS);
  const adaptivePhraseRef = useRef(-1);
  const drummerSettingsRef = useRef<ImprovisationSettings[]>([]);
  const spoken = useRef('');
  const lastHapticMarker = useRef('');
  const transport = useRef<ImprovisationTransport | null>(null);
  const hits = useRef<ImprovisationHit[]>([]);
  const pendingRetake = useRef<{ take: ImprovisationTake; phrase: number; bar: number } | null>(null);
  const unscoredUsed = useRef(false);
  const calibrationRun = useRef<CalibrationRun | null>(null), calibrationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const midiDynamicsRun = useRef<MidiDynamicsRun | null>(null);
  const touchPressureCalibrationRef = useRef<TouchPressureCalibration | null>(null);
  useEffect(() => { touchPressureCalibrationRef.current = touchPressureCalibration; }, [touchPressureCalibration]);
  const pressureFallbackAnnounced = useRef(false);
  const audio = useRef<DrumAudio | null>(null), bass = useRef<PracticeBass | null>(null);
  const scheduled = useRef(new Set<string>());
  const midi = useRef<MIDIAccess | null>(null);
  const midiClockTimer = useRef<number | null>(null), midiClockOutputIdRef = useRef(''), midiClockEnabledRef = useRef(false);
  useEffect(() => { midiClockOutputIdRef.current = midiClockOutputId; midiClockEnabledRef.current = midiClockEnabled; }, [midiClockOutputId, midiClockEnabled]);
  const midiGeneration = useRef(0), generation = useRef(0);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const historyRef = useRef<ImprovisationSummary[]>([]);
  const storageKey = learnerStorageKey(IMPROVISATION_KEY, profileId);
  const active = ['loading', 'count-in', 'partner', 'player', 'paused'].includes(position.phase);
  const running = ['count-in', 'partner', 'player'].includes(position.phase);
  const remoteInputLocked = remotePlayer !== null && active && position.phase !== 'paused';

  const setMicrophoneActive = useCallback((enabled: boolean) => {
    setMicrophoneReady(enabled);
    setInput(current => enabled ? 'microphone' : current === 'microphone' ? 'keyboard' : current);
  }, []);
  useEffect(() => {
    if (!settings.haptics || !running || !('vibrate' in navigator)) {
      if ('vibrate' in navigator) navigator.vibrate(0);
      lastHapticMarker.current = '';
      return;
    }
    const marker = `${position.phase}:${position.phrase}:${position.bar}:${position.beat}`;
    if (marker === lastHapticMarker.current) return;
    const priorPhase = lastHapticMarker.current.split(':')[0];
    const handoff = priorPhase && priorPhase !== position.phase;
    navigator.vibrate(handoff ? [65, 35, 25] : position.beat === 1 ? 40 : 16);
    lastHapticMarker.current = marker;
  }, [settings.haptics, running, position.phase, position.phrase, position.bar, position.beat]);

  useEffect(() => { if (!focused) return; const exit = (event: KeyboardEvent) => { if (event.key === 'Escape') setFocused(false); }; window.addEventListener('keydown', exit); return () => window.removeEventListener('keydown', exit); }, [focused]);

  const stopMidiClock = useCallback(() => {
    if (midiClockTimer.current !== null) window.clearTimeout(midiClockTimer.current);
    midiClockTimer.current = null;
    if (!midiClockEnabledRef.current || !midiClockOutputIdRef.current) return;
    try { midi.current?.outputs.get(midiClockOutputIdRef.current)?.send([0xfc]); } catch { /* The selected output may have disconnected. */ }
  }, []);
  const startMidiClock = useCallback((bpm: number, startAt: number, continuePlayback = false) => {
    stopMidiClock();
    if (!midiClockEnabledRef.current || !midiClockOutputIdRef.current) return;
    const output = midi.current?.outputs.get(midiClockOutputIdRef.current);
    if (!output || output.state === 'disconnected') { setMessage(t('Choose a connected MIDI output to send clock.')); return; }
    try { output.send([continuePlayback ? 0xfb : 0xfa], startAt); }
    catch { setMessage(t('The selected MIDI clock output could not start.')); return; }
    let nextPulseAt = startAt + 60_000 / Math.max(40, bpm) / 24;
    const schedule = () => {
      const activeOutput = midi.current?.outputs.get(midiClockOutputIdRef.current);
      if (!activeOutput || activeOutput.state === 'disconnected') { stopMidiClock(); setMessage(t('The MIDI clock output disconnected.')); return; }
      const horizon = performance.now() + 90;
      try {
        while (nextPulseAt < horizon) {
          activeOutput.send([0xf8], nextPulseAt);
          const current = transport.current?.position(nextPulseAt);
          const phraseSettings = current ? improvisationPhraseSettings(transport.current!.settings, current.phrase) : null;
          nextPulseAt += 60_000 / Math.max(40, phraseSettings?.bpm ?? bpm) / 24;
        }
      } catch { stopMidiClock(); setMessage(t('MIDI clock sending stopped because the output is unavailable.')); return; }
      midiClockTimer.current = window.setTimeout(schedule, 20);
    };
    midiClockTimer.current = window.setTimeout(schedule, 0);
  }, [stopMidiClock, t]);
  const silence = useCallback(() => { if (typeof window !== 'undefined') { window.speechSynthesis?.cancel(); if ('vibrate' in navigator) navigator.vibrate(0); } spoken.current = ''; audio.current?.silence(); bass.current?.silence(); scheduled.current.clear(); }, []);
  const closeAudio = useCallback(() => { stopMidiClock(); silence(); audio.current?.close(); audio.current = null; void bass.current?.close(); bass.current = null; }, [silence, stopMidiClock]);
  const cancelCalibration = useCallback((notice?: string) => {
    if (calibrationTimer.current) clearTimeout(calibrationTimer.current);
    calibrationTimer.current = null; calibrationRun.current = null; setCalibration(null); closeAudio();
    if (notice) setMessage(notice);
  }, [closeAudio]);
  const completeCalibration = useCallback(() => {
    if (calibrationTimer.current) clearTimeout(calibrationTimer.current);
    calibrationTimer.current = null;
    const run = calibrationRun.current; calibrationRun.current = null;
    if (!run) return;
    closeAudio();
    if (run.offsets.length < 4) {
      setCalibration({ active: false, count: run.offsets.length, result: t('Calibration needs at least four clear taps. No timing setting was changed.') });
      setMessage(t('Calibration needs at least four clear taps. Try again in a quiet moment.'));
      return;
    }
    const values = [...run.offsets].sort((a, b) => a - b), middle = Math.floor(values.length / 2);
    const median = Math.round(values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2);
    const spread = Math.round(values[values.length - 1] - values[0]);
    const profileKey = run.source === 'midi' ? `midi:${run.deviceId ?? ''}` : run.source;
    try {
      const saved = parseTrainerState(localStorage.getItem(trainerStorageKey(profileId))), profile = getTrainerDeviceProfile(saved, profileKey);
      const deviceProfile = { ...profile, latencyMs: Math.max(-200, Math.min(200, median)), latencyCalibrated: true, latencySpreadMs: Math.min(240, spread), latencyCalibratedAt: new Date().toISOString() };
      localStorage.setItem(trainerStorageKey(profileId), JSON.stringify({ ...saved, version: 2, deviceProfiles: { ...saved.deviceProfiles, [profileKey]: deviceProfile } }));
      const resultText = t('Timing correction saved: {offset} ms · spread {spread} ms · {count} taps.', { offset: median, spread, count: run.offsets.length });
      setCalibration({ active: false, count: run.offsets.length, result: resultText }); setMessage(resultText);
    } catch {
      setCalibration({ active: false, count: run.offsets.length, result: t('Could not save the calibration. Your previous timing setting is unchanged.') });
      setMessage(t('Could not save the calibration. Your previous timing setting is unchanged.'));
    }
  }, [closeAudio, profileId, t]);
  const cancelMidiDynamicsCalibration = useCallback((notice?: string) => {
    midiDynamicsRun.current = null;
    setMidiDynamicsCalibration(null);
    if (notice) setMessage(notice);
  }, []);
  const completeMidiDynamicsCalibration = useCallback((run: MidiDynamicsRun) => {
    midiDynamicsRun.current = null;
    try {
      const saved = parseTrainerState(localStorage.getItem(trainerStorageKey(profileId))), key = `midi:${run.deviceId}`;
      const profile = getTrainerDeviceProfile(saved, key);
      const updated = { ...profile, midiVelocityRanges: { ...profile.midiVelocityRanges, ...run.ranges } };
      localStorage.setItem(trainerStorageKey(profileId), JSON.stringify({ ...saved, version: 2, deviceProfiles: { ...saved.deviceProfiles, [key]: updated } }));
      const resultText = t('Pad dynamics calibrated for {count} MIDI notes. The saved soft-to-hard ranges normalize velocity feedback for this kit.', { count: Object.keys(run.ranges).length });
      setMidiDynamicsCalibration({ active: false, index: run.pads.length, total: run.pads.length, phase: 'hard', note: run.pads.at(-1)?.note ?? 0, instrument: run.pads.at(-1)?.instrument ?? 'kick', result: resultText });
      setMessage(resultText);
    } catch {
      setMidiDynamicsCalibration(null);
      setMessage(t('Could not save the pad calibration. Your previous velocity settings are unchanged.'));
    }
  }, [profileId, t]);
  const disconnectMidi = useCallback(() => {
    stopMidiClock();
    midiGeneration.current++;
    if (midi.current) { midi.current.onstatechange = null; midi.current.inputs.forEach(device => { device.onmidimessage = null; }); }
    midi.current = null;
  }, [stopMidiClock]);
  const persist = useCallback((next: ImprovisationSummary[]) => {
    historyRef.current = next; setHistory(next);
    try { localStorage.setItem(storageKey, JSON.stringify({ version: 1, sessions: next })); }
    catch { setMessage(t('This history could not be saved. You can keep practicing.')); }
  }, [storageKey, t]);
  const workspaceKey = learnerStorageKey(IMPROVISATION_WORKSPACE_KEY, profileId), takesKey = learnerStorageKey(IMPROVISATION_TAKES_KEY, profileId), midiSeatsKey = learnerStorageKey(IMPROVISATION_MIDI_SEATS_KEY, profileId), touchDynamicsKey = learnerStorageKey(IMPROVISATION_TOUCH_DYNAMICS_KEY, profileId);
  const persistTouchDynamics = (enabled: boolean, range = touchPressureRange) => {
    setTouchDynamicsEnabled(enabled); setTouchPressureRange(range);
    if (!touchDynamicsLoaded) return;
    try { localStorage.setItem(touchDynamicsKey, JSON.stringify({ version: 1, enabled, range })); }
    catch { setMessage(t('Touch dynamics settings could not be saved on this device.')); }
  };
  const persistWorkspace = (next: ImprovisationWorkspace) => {
    setWorkspace(next);
    try { localStorage.setItem(workspaceKey, JSON.stringify({ version: 1, ...next })); }
    catch { setMessage(t('This setup could not be saved. You can keep practicing.')); }
  };
  const persistTakes = (next: ImprovisationTake[]) => {
    setTakes(next);
    try { localStorage.setItem(takesKey, JSON.stringify({ version: 1, takes: next })); return true; }
    catch { setMessage(t('This take could not be saved. Download a full backup after freeing space.')); return false; }
  };
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = parseImprovisationHistory(localStorage.getItem(storageKey)); historyRef.current = saved; setHistory(saved); setWorkspace(parseImprovisationWorkspace(localStorage.getItem(workspaceKey))); setTakes(parseImprovisationTakes(localStorage.getItem(takesKey)));
        const seatData: unknown = JSON.parse(localStorage.getItem(midiSeatsKey) ?? '{}');
        if (seatData && typeof seatData === 'object' && !Array.isArray(seatData)) setEnsembleMidiDevices(Object.fromEntries(Object.entries(seatData).filter(([key, value]) => /^[0-3]$/.test(key) && typeof value === 'string').map(([key, value]) => [Number(key), value as string])));
        const touchData: unknown = JSON.parse(localStorage.getItem(touchDynamicsKey) ?? 'null');
        if (touchData && typeof touchData === 'object' && !Array.isArray(touchData)) {
          const value = touchData as { enabled?: unknown; range?: Partial<TouchPressureRange> };
          if (typeof value.enabled === 'boolean') setTouchDynamicsEnabled(value.enabled);
          if (Number.isFinite(value.range?.soft) && Number.isFinite(value.range?.hard) && value.range!.hard! > value.range!.soft!) setTouchPressureRange({ soft: value.range!.soft!, hard: value.range!.hard! });
        }
      }
      catch { setMessage(t('Local history is unavailable. You can still practice.')); }
      setEnsembleMidiDevicesLoaded(true);
      setTouchDynamicsLoaded(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [storageKey, workspaceKey, takesKey, midiSeatsKey, touchDynamicsKey, t]);

  const pause = useCallback((broadcast = true) => {
    const clock = transport.current;
    if (!clock) return;
    if (broadcast && remotePlayer) remoteDuet.current?.sendControl('pause');
    const now = performance.now(); clock.pause(now); stopMidiClock(); silence(); setPosition(clock.position(now));
  }, [silence, remotePlayer, stopMidiClock]);
  const pauseCurrent = useEffectEvent(pause);
  const prepareRemoteAudio = async () => {
    try {
      if (!audio.current) audio.current = createDrumAudio(settings.kitMix, undefined, pause);
      if (!audio.current) return false;
      audio.current.setClickSound('woodblock'); audio.current.setClickLevel(settings.clickLevel);
      if (!bass.current) bass.current = createPracticeBass();
      bass.current?.setLevel(settings.bassLevel); await bass.current?.resume();
      const ready = await audio.current.ready;
      remotePrepared.current = ready;
      if (!ready) closeAudio();
      return ready;
    } catch { closeAudio(); remotePrepared.current = false; return false; }
  };
  useEffect(() => {
    const generationRef = generation;
    const hidden = () => {
      if (!document.hidden) return;
      generation.current++; setChecking(false); setCheckLoading(false);
      if (calibrationRun.current) cancelCalibration(t('Timing calibration paused because the page was hidden.'));
      if (midiDynamicsRun.current) cancelMidiDynamicsCalibration(t('Pad calibration stopped because the page was hidden. No partial calibration was saved.'));
      if (touchPressureCalibrationRef.current) { touchPressureCalibrationRef.current = null; setTouchPressureCalibration(null); setMessage(t('Touch-pressure calibration stopped because the page was hidden. The previous range is unchanged.')); }
      if (transport.current) pauseCurrent();
      else { closeAudio(); setPosition(current => current.phase === 'loading' ? { ...current, phase: 'stopped' } : current); }
    };
    document.addEventListener('visibilitychange', hidden);
    return () => { generationRef.current++; document.removeEventListener('visibilitychange', hidden); if (calibrationTimer.current) clearTimeout(calibrationTimer.current); calibrationRun.current = null; midiDynamicsRun.current = null; closeAudio(); disconnectMidi(); };
  }, [closeAudio, disconnectMidi, cancelCalibration, cancelMidiDynamicsCalibration, t]);
  const resultId = result?.id;
  useEffect(() => { if (resultId) resultHeading.current?.focus(); }, [resultId]);

  const receiveHit = useCallback((instrument: TrainerVoice, source: ImprovisationInput, deviceId?: string, velocity?: number, timestamp = performance.now(), articulation?: MidiArticulation, midiNote?: number) => {
    const clock = transport.current;
    if (source !== input || (!clock && !checking && !calibrationRun.current && !midiDynamicsRun.current)) return;
    let latency = 0, map = '', profile: ReturnType<typeof getTrainerDeviceProfile> | null = null;
    try {
      const saved = parseTrainerState(localStorage.getItem(trainerStorageKey(profileId)));
      profile = getTrainerDeviceProfile(saved, source === 'midi' ? `midi:${deviceId}` : source); latency = profile.latencyMs; map = source === 'midi' ? JSON.stringify([profile.midiMap, profile.midiArticulations, profile.midiVelocityRanges]) : source === 'touch' && touchDynamicsEnabled ? JSON.stringify(touchPressureRange) : source === 'microphone' ? acousticVoice : '';
    } catch { /* Unavailable storage uses an uncorrected timestamp. */ }
    if (source === 'midi') {
      const sharedMode = clock?.settings.mode === 'duet' || clock?.settings.mode === 'ensemble' || (!clock && (settings.mode === 'duet' || settings.mode === 'ensemble'));
      const activePlayer = clock?.position(timestamp - latency).activePlayer;
      const sessionSettings = clock?.settings ?? settings;
      const calibrationOwnsDevice = calibrationRun.current?.deviceId === deviceId || midiDynamicsRun.current?.deviceId === deviceId;
      const assignedDevices = midiDevicesForSettings(sessionSettings, remotePlayer, selectedDevice, selectedDuetDevice, ensembleMidiDevices);
      const seatDevice = sessionSettings.mode === 'ensemble' && remotePlayer === null && activePlayer != null ? ensembleMidiDevices[activePlayer - 1] : undefined;
      const ownsDevice = calibrationOwnsDevice || (checking && sharedMode ? assignedDevices.includes(deviceId ?? '') : remotePlayer !== null && sharedMode ? activePlayer === remotePlayer && deviceId === selectedDevice : sessionSettings.mode === 'ensemble' && remotePlayer === null ? deviceId === seatDevice : deviceId === (sharedMode && activePlayer === 2 ? selectedDuetDevice : selectedDevice));
      if (!ownsDevice) return;
    }
    const calibrating = calibrationRun.current;
    if (calibrating) {
      if (calibrating.source !== source || (source === 'midi' && calibrating.deviceId !== deviceId)) return;
      let best = -1, distance = Infinity;
      calibrating.targets.forEach((target, index) => {
        const delta = Math.abs(timestamp - target);
        if (!calibrating.used.has(index) && delta < distance) { best = index; distance = delta; }
      });
      if (best >= 0 && distance <= 60000 / settings.bpm * 0.45) {
        calibrating.used.add(best); calibrating.offsets.push(Math.round(timestamp - calibrating.targets[best]));
        setCalibration({ active: true, count: calibrating.offsets.length });
        if (calibrating.offsets.length >= calibrating.targets.length) completeCalibration();
      }
      return;
    }
    const midiRun = midiDynamicsRun.current;
    if (midiRun) {
      if (source !== 'midi' || deviceId !== midiRun.deviceId || midiNote === undefined) return;
      const expected = midiRun.pads[midiRun.index];
      if (!expected) return;
      if (midiNote !== expected.note) { setMessage(t('Strike {voice} · MIDI note {note} is expected.', { voice: t(expected.instrument), note: expected.note })); return; }
      if (velocity === undefined) { setMessage(t('That MIDI note did not include a usable velocity. Try another strike.')); return; }
      if (midiRun.phase === 'soft') {
        midiRun.softVelocity = velocity; midiRun.phase = 'hard';
        setMidiDynamicsCalibration({ active: true, index: midiRun.index, total: midiRun.pads.length, phase: 'hard', note: expected.note, instrument: expected.instrument });
        setMessage(t('Now strike the same pad firmly.'));
        return;
      }
      if (midiRun.softVelocity === undefined || velocity < midiRun.softVelocity + 4) { setMessage(t('The firm strike must be at least 4 velocity points stronger. Strike the pad firmly again.')); return; }
      midiRun.ranges[expected.note] = { soft: midiRun.softVelocity, hard: velocity };
      if (midiRun.index >= midiRun.pads.length - 1) completeMidiDynamicsCalibration(midiRun);
      else {
        midiRun.index++; midiRun.phase = 'soft'; midiRun.softVelocity = undefined;
        const next = midiRun.pads[midiRun.index];
        setMidiDynamicsCalibration({ active: true, index: midiRun.index, total: midiRun.pads.length, phase: 'soft', note: next.note, instrument: next.instrument });
        setMessage(t('Next, strike {voice} softly.', { voice: t(next.instrument) }));
      }
      return;
    }
    if (checking) { setCheckHit({ instrument, velocity, latency, articulation }); audio.current?.hit(trainerVoiceToKitInstrument(improvisationSoundInstrument({ instrument, articulation })), false, velocity); return; }
    if (!clock) return;
    const player = clock.position(timestamp - latency).activePlayer;
    if (remotePlayer !== null && (clock.settings.mode === 'duet' || clock.settings.mode === 'ensemble') && player !== remotePlayer) return;
    if (clock.settings.mode === 'ensemble' && player !== null) {
      const role = clock.settings.ensemblePlayers[player - 1]?.role;
      if (role === 'listen' || (role && role !== 'open' && role !== instrument)) return;
    }
    const hitVelocity = source === 'midi' && midiNote !== undefined && velocity !== undefined ? normalizeMidiPadVelocity(velocity, profile?.midiVelocityRanges?.[midiNote]) : velocity;
    const captured = clock.capture(instrument, timestamp, latency, hitVelocity);
    if (!captured) return;
    if (hits.current.length >= 100000) { clock.pause(performance.now()); silence(); setPosition(clock.position(performance.now())); setMessage(t('This session reached its capture limit. Finish the completed phrases before starting another session.')); return; }
    inputContexts.current.add(contextFingerprint(source, deviceId ?? '', latency, map));
    const recorded = articulation ? { ...captured, articulation } : captured;
    hits.current.push(recorded); setHitCount(hits.current.length); setLiveHits(previous => [...previous, recorded].slice(-384));
    if (remotePlayer !== null && player === remotePlayer) remoteDuet.current?.sendHit({ ...recorded, player: remotePlayer });
    audio.current?.hit(trainerVoiceToKitInstrument(improvisationSoundInstrument(recorded)), false, hitVelocity);
  }, [input, selectedDevice, selectedDuetDevice, ensembleMidiDevices, profileId, silence, t, checking, settings, remotePlayer, touchDynamicsEnabled, touchPressureRange, acousticVoice, completeCalibration, completeMidiDynamicsCalibration]);
  const handleTouchStrike = (instrument: Instrument, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (touchPressureCalibration) {
      if (event.pointerType !== 'touch' && event.pointerType !== 'pen') { setMessage(t('Use a pressure-sensitive touchscreen or pen to calibrate; mouse input does not report touch pressure.')); return; }
      if (!Number.isFinite(event.pressure) || event.pressure <= 0) { setTouchPressureCalibration(null); setMessage(t('This device did not report pressure. Touch hits will use the standard velocity.')); return; }
      if (touchPressureCalibration.phase === 'soft') {
        setTouchPressureCalibration({ phase: 'hard', soft: event.pressure });
        setMessage(t('Now press a drum pad firmly to finish touch-dynamics calibration.'));
      } else if (touchPressureCalibration.soft === undefined || event.pressure < touchPressureCalibration.soft + 0.05) {
        setMessage(t('Press noticeably harder than the soft calibration tap, or cancel calibration.'));
      } else {
        persistTouchDynamics(touchDynamicsEnabled, { soft: touchPressureCalibration.soft, hard: event.pressure }); setTouchPressureCalibration(null);
        setMessage(t('Touch dynamics calibrated. Light and firm touches now use different drum velocities.'));
      }
      return;
    }
    const velocity = touchDynamicsEnabled ? pressureVelocity(event.pressure, touchPressureRange) : undefined;
    if (touchDynamicsEnabled && velocity === undefined && !pressureFallbackAnnounced.current) {
      pressureFallbackAnnounced.current = true;
      setMessage(t('Touch pressure is unavailable on this device; drum pads use their standard velocity.'));
    }
    receiveHit(instrument, 'touch', undefined, velocity);
  };
  const receiveHitRef = useRef(receiveHit);
  useEffect(() => { receiveHitRef.current = receiveHit; }, [receiveHit]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || target?.closest('input, select, textarea, [contenteditable], a, summary') || (target?.closest('button') && !target.closest('[data-improvisation-pad]'))) return;
      const pad = pads.find(pad => pad.code === event.code);
      if (pad && (checking || Boolean(calibrationRun.current) || transport.current?.position(performance.now()).phase === 'player')) { if (input === 'keyboard') event.preventDefault(); receiveHit(pad.instrument, 'keyboard'); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [input, receiveHit, checking]);

  const warnUnmapped = useRef<(id: string, note: number) => void>(() => {});
  useEffect(() => { warnUnmapped.current = (id, note) => { if (input === 'midi' && midiDevicesForSettings(settings, remotePlayer, selectedDevice, selectedDuetDevice, ensembleMidiDevices).includes(id)) setMessage(t('MIDI note {note} has no saved mapping. Map it in Trainer before practicing.', { note })); }; }, [input, selectedDevice, selectedDuetDevice, ensembleMidiDevices, settings, remotePlayer, t]);

  const connectMidi = async () => {
    if (!navigator.requestMIDIAccess) { setMessage(t('Web MIDI is unavailable. Choose keyboard, touch, or unscored practice; external MIDI clock is unavailable.')); return; }
    disconnectMidi(); const token = midiGeneration.current;
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      if (token !== midiGeneration.current) return;
      midi.current = access;
      const bind = (initial = false) => {
        const connected = [...access.inputs.values()].filter(device => device.state === 'connected');
        const outputs = [...access.outputs.values()].filter(device => device.state === 'connected');
        setDevices(connected.map(device => ({ id: device.id, name: device.name || t('MIDI input') })));
        setMidiOutputs(outputs.map(device => ({ id: device.id, name: device.name || t('MIDI output') })));
        setMidiClockOutputId(current => outputs.some(device => device.id === current) ? current : initial ? outputs[0]?.id ?? '' : '');
        setSelectedDevice(current => connected.some(device => device.id === current) ? current : initial ? connected[0]?.id ?? '' : '');
        setSelectedDuetDevice(current => connected.some(device => device.id === current) ? current : initial ? connected[1]?.id ?? connected[0]?.id ?? '' : '');
        access.inputs.forEach(device => {
          device.onmidimessage = device.state !== 'connected' ? null : event => {
            if (!event.data) return;
            const note = midiNoteFromMessage(event.data); if (note === null) return;
            let instrument: TrainerVoice | null = null, articulation: MidiArticulation | null = null;
            try { const profile = getTrainerDeviceProfile(parseTrainerState(localStorage.getItem(trainerStorageKey(profileId))), `midi:${device.id}`); instrument = profile.midiMap[note] ?? null; articulation = profile.midiArticulations[note] ?? null; } catch { return; }
            if (!instrument) warnUnmapped.current(device.id, note);
      if (instrument) receiveHitRef.current(instrument, 'midi', device.id, midiVelocityFromMessage(event.data) ?? undefined, event.timeStamp || performance.now(), articulation ?? undefined, note);
          };
        });
      };
      bind(true);
      access.onstatechange = event => {
        const port = event.port;
        if (port?.type === 'input' && port.state === 'disconnected') midiDisconnectedRef.current(port.id);
        if (port?.type === 'output' && port.state === 'disconnected' && port.id === midiClockOutputIdRef.current) { stopMidiClock(); setMidiClockOutputId(''); setMessage(t('The MIDI clock output disconnected.')); }
        bind();
      };
      setMessage(t('MIDI connected. Saved Trainer mappings and timing corrections are used.'));
    } catch { setMessage(t('MIDI connection failed. Reconnect or choose another input.')); }
  };
  const midiDisconnected = useCallback((id: string) => {
    if (input === 'midi' && midiDevicesForSettings(settings, remotePlayer, selectedDevice, selectedDuetDevice, ensembleMidiDevices).includes(id)) {
      if (calibrationRun.current?.deviceId === id) cancelCalibration(t('MIDI disconnected during calibration. No timing setting was changed.'));
      if (midiDynamicsRun.current?.deviceId === id) cancelMidiDynamicsCalibration(t('MIDI disconnected during pad calibration. No partial calibration was saved.'));
      if (!transport.current) { generation.current++; setChecking(false); setCheckLoading(false); closeAudio(); setPosition({ ...idlePosition, phase: 'stopped' }); }
      else pause();
      setMessage(t('Your MIDI input disconnected. Reconnect, or choose another input while paused.')); }
  }, [input, selectedDevice, selectedDuetDevice, ensembleMidiDevices, settings, remotePlayer, pause, closeAudio, cancelCalibration, cancelMidiDynamicsCalibration, t]);
  const midiDisconnectedRef = useRef(midiDisconnected);
  useEffect(() => { midiDisconnectedRef.current = midiDisconnected; }, [midiDisconnected]);

  const stop = (broadcast = true) => {
    pendingRetake.current = null;
    if (calibrationRun.current || calibration?.active) cancelCalibration();
    if (midiDynamicsRun.current) cancelMidiDynamicsCalibration(t('Pad calibration stopped. No partial calibration was saved.'));
    if (remoteStartTimer.current) clearTimeout(remoteStartTimer.current); remoteStartTimer.current = null;
    if (broadcast && remotePlayer) remoteDuet.current?.sendControl('stop');
    remotePrepared.current = false;
    generation.current++; setChecking(false); setCheckLoading(false); setFocused(false);
    const now = performance.now(); transport.current?.stop(now); closeAudio(); hits.current = []; setLiveHits([]);
    setPosition(transport.current?.position(now) ?? { ...idlePosition, phase: 'stopped' });
    setMessage(t('Stopped. Incomplete sessions are not saved.'));
  };
  const start = async (override?: ImprovisationSettings, localStartAtEpoch?: number) => {
    const wasRetake = pendingRetake.current !== null;
    const reject = (notice: string) => { if (wasRetake) pendingRetake.current = null; setMessage(notice); if (localStartAtEpoch !== undefined) remoteDuet.current?.sendControl('stop'); };
    if (input === 'microphone' && !microphoneReady) { reject(t('Enable microphone scoring before starting.')); return; }
    if (touchPressureCalibration) { reject(t('Finish or cancel touch-pressure calibration before starting.')); return; }
    if (calibrationRun.current || calibration?.active) { reject(t('Finish or stop input calibration before starting.')); return; }
    const requested = normalizeImprovisationSettings(override ?? settings);
    const requestedMidiDevices = input === 'midi' ? midiDevicesForSettings(requested, remotePlayer, selectedDevice, selectedDuetDevice, ensembleMidiDevices) : [];
    if (requestedMidiDevices.some(id => !devices.some(device => device.id === id))) { reject(t('Connect and select MIDI inputs for each active player before starting.')); return; }
    if (input === 'midi' && requested.mode === 'ensemble' && remotePlayer === null && new Set(requestedMidiDevices).size !== requestedMidiDevices.length) { reject(t('Assign a different MIDI input to each active workshop player.')); return; }
    if (requested.challenge !== 'none' && requested.mode !== 'trading') { reject(t('Call-and-response challenges use trading mode. Choose trading or open improvisation.')); return; }
    if (requested.challenge !== 'none' && requested.prompt !== 'free') { reject(t('Choose Free exploration for a call-and-response challenge so its targets stay consistent.')); return; }
    if (requested.challenge !== 'none' && requested.exchangePlan.some(exchange => exchange.prompt && exchange.prompt !== 'free')) { reject(t('Use Free exploration for every exchange in a call-and-response challenge.')); return; }
    if (requested.challenge !== 'none' && requested.exchangePlan.some(exchange => exchange.meter || exchange.bars)) { reject(t('Clear per-section meter and bar overrides before using a call-and-response challenge.')); return; }
    if (requested.challenge === 'custom' && !requested.customChallenge.hits.length && !requested.customChallenge.rests.length && requested.customChallenge.allowed.length === pads.length) { reject(t('Add a target, mark a rest, or restrict the allowed drums before starting this custom challenge.')); return; }
    if ((requested.prompt === 'two-voices' || ((requested.mode === 'guided' || requested.mode === 'ensemble') && requested.cyclePrompts && ['free', 'backbeat', 'two-voices', 'space'].includes(requested.prompt))) && !['kick', 'snare', 'none'].includes(requested.entry)) { reject(t('Choose kick, snare, or no required entry for the kick/snare-only prompt.')); return; }
    setChecking(false); setCheckLoading(false);
    roundAssignment.current = !override && assignment && workspace.assignments?.some(a => a.id === assignment.id && a.steps.some(step => step.id === assignment.stepId && JSON.stringify(normalizeImprovisationSettings(step.settings)) === JSON.stringify(requested))) ? assignment : null;
    generation.current++; const token = generation.current;
    adaptiveSettingsRef.current = requested;
    adaptivePhraseRef.current = -1;
    drummerSettingsRef.current = [];
    const keepPreparedAudio = localStartAtEpoch !== undefined && remotePrepared.current && audio.current !== null;
    if (!keepPreparedAudio) closeAudio();
    transport.current = null; hits.current = []; setLiveHits([]); setHitCount(0); setAdaptiveDisplay({ phrase: -1, settings: requested, direction: 'steady' }); setResult(null); setReviewTake(null); setFinishedStep(null); setMessage('');
    const lessonSettings = pathStep === null ? null : learningStepSettings(pathStep);
    pathRound.current = !override && lessonSettings && (['mode', 'prompt', 'response', 'bars', 'challenge'] as const).every(key => requested[key] === lessonSettings[key]) ? pathStep : null;
    inputContexts.current.clear();
    setPosition({ ...idlePosition, phase: 'loading' });
    const config = requested; setSettings(config); if (config.audibleCues && !window.speechSynthesis) setMessage(t('Spoken cues are unavailable in this browser. Follow the visual handoff cues.')); unscoredUsed.current = input === 'unscored';
    try {
      const savedTrainer = parseTrainerState(localStorage.getItem(trainerStorageKey(profileId)));
      const sessionDevices = input === 'midi' ? requestedMidiDevices : [''];
      for (const deviceId of sessionDevices) {
        const profile = getTrainerDeviceProfile(savedTrainer, input === 'midi' ? `midi:${deviceId}` : input);
        inputContexts.current.add(contextFingerprint(input, input === 'midi' ? deviceId : '', profile.latencyMs, input === 'midi' ? JSON.stringify([profile.midiMap, profile.midiArticulations]) : input === 'microphone' ? acousticVoice : ''));
      }
    } catch { inputContexts.current.add(contextFingerprint(input, '', 0, '')); }
    try {
      if (!keepPreparedAudio) audio.current = createDrumAudio(config.kitMix, undefined, pause);
      if (!audio.current) throw new Error('Audio unavailable');
      audio.current.setClickSound('woodblock'); audio.current.setClickLevel(config.clickLevel);
      if (config.bass && !bass.current) bass.current = createPracticeBass();
      bass.current?.setLevel(config.bassLevel); if (config.bass) await bass.current?.resume();
      const ready = keepPreparedAudio ? true : await audio.current.ready;
      if (token !== generation.current) return;
      if (!ready) throw new Error('Samples unavailable');
      const launch = () => {
        if (token !== generation.current) return;
        const clock = new ImprovisationTransport(config), scheduledStart = performance.now() + 50; clock.start(scheduledStart); transport.current = clock;
        startMidiClock(config.bpm, scheduledStart);
        setPosition(clock.position(performance.now())); remotePrepared.current = false;
      };
      const delay = localStartAtEpoch === undefined ? 0 : Math.max(0, localStartAtEpoch - Date.now());
      if (delay > 0) { remoteStartTimer.current = setTimeout(launch, delay); setMessage(t('Remote duet synchronized. Count-in begins shortly.')); }
      else launch();
    } catch {
      if (token !== generation.current) return;
      if (wasRetake) pendingRetake.current = null;
      closeAudio(); remotePrepared.current = false; if (localStartAtEpoch !== undefined) remoteDuet.current?.sendControl('stop'); setPosition({ ...idlePosition, phase: 'stopped' }); setMessage(t('Drum sounds could not load. Check your audio connection and try again.'));
    }
  };
  const resume = (localStartAtEpoch?: number, broadcast = true) => {
    if (input === 'midi' && midiDevicesForSettings(settings, remotePlayer, selectedDevice, selectedDuetDevice, ensembleMidiDevices).some(id => !devices.some(device => device.id === id))) { setMessage(t('Reconnect MIDI or choose another input before resuming.')); return; }
    if (broadcast && remotePlayer && localStartAtEpoch === undefined) { remoteDuet.current?.sendResume(); localStartAtEpoch = Date.now() + 1500; }
    silence(); audio.current?.setClickLevel(settings.clickLevel); const now = localStartAtEpoch === undefined ? performance.now() + 50 : performance.now() + 50 + Math.max(0, localStartAtEpoch - Date.now()); transport.current?.resume(now); startMidiClock(settings.bpm, now, true); setPosition(transport.current?.position(performance.now()) ?? idlePosition); setMessage('');
  };
  const finish = useCallback(() => {
    const clock = transport.current; if (!clock) return;
    const elapsed = clock.position(performance.now()).elapsedMs;
    const count = completedPlayerPhrases(clock.settings, elapsed);
    if (!count) { setMessage(t('Complete one player phrase before finishing.')); return; }
    const sessionInput = unscoredUsed.current ? 'unscored' : input;
    const phraseSummaries = summarizeImprovisation(clock.settings, hits.current, sessionInput, count);
    const summary: ImprovisationSummary = { version: 1, engineVersion: 2, id: crypto.randomUUID(), playedAt: new Date().toISOString(), settings: clock.settings, input: sessionInput, inputContext: [...inputContexts.current].sort().join('|'), phrases: phraseSummaries, ...(roundAssignment.current ? { assignment: roundAssignment.current } : {}) };
    const end = playerPhraseStart(clock.settings, count - 1) + phraseDuration(improvisationPhraseSettings(clock.settings, count - 1));
    const completedHits = hits.current.filter(hit => hit.atMs < end);
    const retakeTarget = pendingRetake.current; pendingRetake.current = null;
    if (sessionInput !== 'unscored') {
      if (retakeTarget) {
        const sourceSettings = improvisationPhraseSettings(retakeTarget.take.settings, retakeTarget.phrase);
        const barMs = barDuration(sourceSettings), replaceStart = playerPhraseStart(retakeTarget.take.settings, retakeTarget.phrase) + (retakeTarget.bar - 1) * barMs, replaceEnd = replaceStart + barMs;
        const replacement = completedHits.filter(hit => hit.atMs < barDuration(clock.settings)).map(hit => ({ ...hit, atMs: replaceStart + hit.atMs }));
        const bookmarks: ImprovisationBookmark[] = [...(retakeTarget.take.bookmarks ?? []).filter(mark => mark.phrase !== retakeTarget.phrase || mark.bar !== retakeTarget.bar), { id: crypto.randomUUID(), phrase: retakeTarget.phrase, bar: retakeTarget.bar, label: t('Retake of bar') }].slice(-100);
        const combinedTake: ImprovisationTake = {
          id: crypto.randomUUID(), name: `${retakeTarget.take.name} · ${t('retake')}`.slice(0, 80), createdAt: summary.playedAt, settings: retakeTarget.take.settings, phrases: retakeTarget.take.phrases,
          hits: [...retakeTarget.take.hits.filter(hit => hit.atMs < replaceStart || hit.atMs >= replaceEnd), ...replacement].sort((a, b) => a.atMs - b.atMs),
          ...(retakeTarget.take.drummerSettings ? { drummerSettings: retakeTarget.take.drummerSettings } : {}), bookmarks, focus: { phrase: retakeTarget.phrase, bar: retakeTarget.bar },
        };
        setReviewTake(combinedTake); setSettings(retakeTarget.take.settings);
      } else {
        setReviewTake({ id: summary.id, name: t('Improvisation take'), createdAt: summary.playedAt, settings: clock.settings, phrases: count, hits: completedHits, ...(clock.settings.mode === 'trading' ? { drummerSettings: drummerSettingsRef.current.slice(0, count) } : {}) });
      }
    }
    hits.current = []; setLiveHits([]); closeAudio(); transport.current = null; setFocused(false);
    persist([...historyRef.current, summary].slice(-50)); setResult(summary); setFinishedStep(pathRound.current);
    const nextTempo = sessionInput === 'unscored' || retakeTarget ? null : adaptiveTempoBpm(clock.settings, phraseSummaries);
    if (nextTempo !== null) { setSettings(current => ({ ...current, bpm: nextTempo })); setMessage(t('Timing evidence set the next session tempo to {bpm} BPM.', { bpm: nextTempo })); }
    const finalPhrase = retakeTarget?.phrase ?? count - 1;
    const finalPhraseSettings = retakeTarget ? improvisationPhraseSettings(retakeTarget.take.settings, retakeTarget.phrase) : improvisationPhraseSettings(clock.settings, finalPhrase);
    setPosition({ ...clock.position(performance.now()), phase: 'complete', phrase: finalPhrase, prompt: promptForPhrase(retakeTarget?.take.settings ?? clock.settings, finalPhrase), bar: retakeTarget?.bar ?? finalPhraseSettings.bars, beat: barCountIn(finalPhraseSettings) });
  }, [input, closeAudio, persist, t]);
  const finishCurrent = useEffectEvent(finish);

  useEffect(() => {
    if (!running) return;
    const clock = transport.current; if (!clock) return;
    let chunk = -1, events: ReturnType<typeof improvisationAudioEvents> = [];
    const tick = () => {
      const now = performance.now(), next = clock.position(now);
      const countInSettings = improvisationPhraseSettings(clock.settings, next.phrase);
      const { stepsPerPulse } = meterParts(countInSettings), pulseMs = stepDuration(countInSettings) * stepsPerPulse;
      if (next.phase === 'complete') { finishCurrent(); return; }
      if (next.phrase >= 1000) { clock.pause(now); silence(); setPosition(clock.position(now)); setMessage(t('Finish these completed phrases before starting another session.')); return; }
      if (chunk !== next.phrase) {
        chunk = next.phrase;
        const drummerSettingsForPhrase = (phrase: number) => {
          const planned = improvisationPhraseSettings(adaptiveSettingsRef.current, phrase);
          let adapted: ReturnType<typeof adaptDrummerSettings> = { settings: planned, direction: 'steady' };
          if (phrase === next.phrase && adaptivePhraseRef.current !== phrase) {
            if (clock.settings.adaptiveDrummer && input !== 'unscored' && !unscoredUsed.current && phrase >= 2) {
              adapted = adaptDrummerSettings(planned, summarizeImprovisation(clock.settings, hits.current, input, phrase).slice(-2));
              adaptiveSettingsRef.current = { ...adaptiveSettingsRef.current, density: adapted.settings.density, difficulty: adapted.settings.difficulty };
            }
            adaptivePhraseRef.current = phrase;
            if (clock.settings.mode === 'trading') drummerSettingsRef.current[phrase] = adapted.settings;
            setAdaptiveDisplay({ phrase, ...adapted });
          }
          return adapted.settings;
        };
        const drummerPhraseForPhrase = (phrase: number, phraseSettings: ImprovisationSettings) => {
          const previousStart = phrase > 0 ? playerPhraseStart(clock.settings, phrase - 1) : -1;
          const previousSettings = phrase > 0 ? improvisationPhraseSettings(clock.settings, phrase - 1) : phraseSettings;
          const previousDuration = phraseDuration(previousSettings);
          const previousHits = phrase > 0 ? hits.current.filter(hit => hit.atMs >= previousStart && hit.atMs < previousStart + previousDuration).map(hit => ({ ...hit, atMs: (hit.atMs - previousStart) / stepDuration(previousSettings) * stepDuration(phraseSettings) })) : [];
          return virtualDrummerResponse(phrase, phraseSettings, previousHits);
        };
        events = improvisationAudioEvents(clock.settings, chunk, 2, drummerSettingsForPhrase, drummerPhraseForPhrase);
      }
      setPosition(previous => previous.phase === next.phase && previous.phrase === next.phrase && previous.bar === next.bar && previous.beat === next.beat && previous.warning === next.warning ? previous : next);
      const cue = `${next.phase}:${next.phrase}:${next.warning}`;
      if (clock.settings.audibleCues && spoken.current !== cue && ['partner', 'player'].includes(next.phase)) {
        spoken.current = cue;
        const text = next.warning ? next.phase === 'partner' ? t('Your turn in one bar') : t('Last bar') : next.phase === 'player' ? t('Your turn') : t('Virtual drummer');
        if (window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined') { window.speechSynthesis.cancel(); const utterance = new SpeechSynthesisUtterance(text); utterance.lang = locale; utterance.rate = 1.1; window.speechSynthesis.speak(utterance); }
      }
      const end = now + 120;
      for (let beat = 0; beat < barCountIn(countInSettings); beat++) {
        const at = clock.countStart + beat * pulseMs, key = `count:${beat}`;
        if (at >= now - 25 && at <= end && !scheduled.current.has(key)) { scheduled.current.add(key); audio.current?.scheduleClick(at, beat === 0); }
      }
      events.forEach(event => {
        const at = clock.epoch + event.atMs, key = `event:${event.atMs}:${event.kind}:${event.instrument ?? ''}`;
        if (at < clock.gate || at < now - 25 || at > end || scheduled.current.has(key)) return;
        scheduled.current.add(key);
        if (event.kind === 'click') { audio.current?.setClickLevel(clock.settings.clickLevel * (event.level ?? 1)); audio.current?.scheduleClick(at, event.accent); }
        else if (event.kind === 'bass') bass.current?.schedule(event.bassPart!, at, event.frequency);
        else if (event.kind === 'chord') bass.current?.scheduleChord(event.frequencies ?? [], at);
        else audio.current?.scheduleHit(event.instrument!, at, false, event.velocity);
      });
    };
    tick(); const timer = window.setInterval(tick, 20);
    return () => clearInterval(timer);
  }, [running, locale, silence, t, input]);

  const change = (update: Partial<ImprovisationSettings>) => setSettings(current => normalizeImprovisationSettings({ ...current, ...update }));
  const updateEnsembleMidiDevice = (seat: number, deviceId: string) => {
    const next = { ...ensembleMidiDevices };
    if (deviceId) next[seat] = deviceId; else delete next[seat];
    setEnsembleMidiDevices(next);
    try { localStorage.setItem(midiSeatsKey, JSON.stringify(next)); }
    catch { setMessage(t('Could not save the local MIDI player assignments.')); }
  };
  const updateExchangePlan = (index: number, key: 'prompt' | 'groove' | 'bpm' | 'meter' | 'bars', value: ImprovisationPrompt | ImprovisationSettings['groove'] | ImprovisationSettings['meter'] | number | undefined) => {
    const plan = [...settings.exchangePlan];
    while (plan.length <= index) plan.push({});
    const entry = { ...plan[index] };
    if (value === undefined) delete entry[key];
    else Object.assign(entry, { [key]: value });
    plan[index] = entry;
    change({ exchangePlan: plan });
  };
  const activeEnsemble = position.activePlayer === null ? undefined : settings.ensemblePlayers[position.activePlayer - 1];
  const activeEnsembleName = activeEnsemble?.name ?? t('Player {number}', { number: position.activePlayer ?? 1 });
  const roleLabel = activeEnsemble?.role === 'listen' ? t('listening') : activeEnsemble?.role === 'open' ? t('open kit') : activeEnsemble?.role ? t(activeEnsemble.role) : '';
  const stage = position.phase === 'partner' ? t('Virtual drummer') : position.phase === 'player' && settings.mode === 'duet' ? t('{name} turn', { name: position.activePlayer === 1 ? settings.playerOneName : settings.playerTwoName }) : position.phase === 'player' && settings.mode === 'ensemble' ? t('{name} · {role}', { name: activeEnsembleName, role: roleLabel }) : position.phase === 'player' ? t('Your turn') : position.phase === 'count-in' ? t('Count-in') : position.phase === 'paused' ? t('Paused') : position.phase === 'complete' ? t('Session complete') : position.phase === 'loading' ? t('Loading drum sounds…') : t('Ready to improvise');
  const activeSectionName = settings.exchangePlan[phraseSourceIndex(settings, position.phrase)]?.name;
  const lastPhrase = !settings.openEnded && position.phrase + 1 === sessionPhraseCount(settings);
  const nextLabel = position.phase === 'player' && lastPhrase ? t('Session ends in one bar') : settings.mode === 'ensemble' ? t('Next player in one bar: {name}', { name: settings.ensemblePlayers[(position.phrase + 1) % settings.ensemblePlayers.length]?.name ?? t('Player {number}', { number: 1 }) }) : settings.mode === 'guided' ? t('Next prompt in one bar: {prompt}', { prompt: t(PROMPT_LABELS[promptForPhrase(settings, position.phrase + 1)]) }) : settings.mode === 'duet' ? t('Next player in one bar: {name}', { name: position.activePlayer === 1 ? settings.playerTwoName : settings.playerOneName }) : position.phase === 'partner' ? t('Your turn in one bar') : t('Virtual drummer returns in one bar');
  const updateResult = (updated: ImprovisationSummary) => {
    if (result?.id === updated.id) setResult(updated);
    persist(historyRef.current.map(item => item.id === updated.id ? updated : item));
  };
  const exportResponsePack = () => {
    if (!result || !reviewTake || !reviewTake.hits.length) return;
    try {
      const savedAssignment = result.assignment && workspace.assignments?.find(item => item.id === result.assignment?.id);
      const assignment = savedAssignment ?? (!result.settings.openEnded ? { id: result.assignment?.id ?? crypto.randomUUID(), name: t('Improvisation response'), steps: [{ id: result.assignment?.stepId ?? crypto.randomUUID(), name: t('Session setup'), settings: result.settings }] } : undefined);
      const contents = createImprovisationResponsePack(result, reviewTake, assignment);
      const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' })), link = document.createElement('a');
      link.href = url; link.download = `${result.settings.playerOneName.trim().replace(/[^a-z0-9-_]+/gi, '-') || 'improvisation'}-response.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(t('Response pack exported. Review its contents before sharing.'));
    } catch (error) { setMessage(t(error instanceof Error ? error.message : 'Could not export this response pack.')); }
  };
  const loadSetup = (next: ImprovisationSettings) => { cancelCalibration(); setAssignment(null); generation.current++; setChecking(false); setCheckLoading(false); closeAudio(); setSettings(normalizeImprovisationSettings(next)); setPosition(idlePosition); setPathStep(null); setFinishedStep(null); setMessage(t('Setup loaded. Start when you are ready.')); };
  const beginBarRetake = (take: ImprovisationTake, phrase: number, bar: number) => {
    const phraseSettings = improvisationPhraseSettings(take.settings, phrase);
    pendingRetake.current = { take, phrase, bar };
    setPathStep(null);
    void start(normalizeImprovisationSettings({ ...phraseSettings, mode: 'guided', phrases: 1, bars: 1, openEnded: false, exchangePlan: [], sectionLoop: null, challenge: 'none', cyclePrompts: false, entry: bar === 1 ? phraseSettings.entry : 'none', clickTraining: 'steady', clickDropoutBars: [] }));
  };
  const changeTakeBookmarks = (target: ImprovisationTake, bookmarks: ImprovisationBookmark[]) => {
    setReviewTake(current => current?.id === target.id ? { ...current, bookmarks } : current);
    if (takes.some(take => take.id === target.id)) persistTakes(takes.map(take => take.id === target.id ? { ...take, bookmarks } : take));
  };
  const selectStep = (step: number | null) => { setReviewTake(null); setPathStep(step); setFinishedStep(null); if (step !== null) setSettings(learningStepSettings(step)); };
  const demo = () => {
    const config = { ...settings, mode: 'guided' as const, openEnded: false, phrases: 1 as const };
    setReviewTake({ id: 'demo', demo: true, name: t('Lesson example'), createdAt: new Date().toISOString(), settings: config, phrases: 1, hits: demonstrationPhrase(config).map(hit => ({ instrument: hit.instrument, atMs: hit.step * 60000 / config.bpm / 4, velocity: hit.velocityTarget })) });
  };
  const nextStep = () => {
    if (pathStep === null) return;
    persistWorkspace({ ...workspace, completedSteps: [...new Set([...workspace.completedSteps, IMPROVISATION_PATH[pathStep].id])] });
    if (pathStep === IMPROVISATION_PATH.length - 1) { setPathStep(null); setMessage(t('Learning path complete. Explore your own musical ideas.')); }
    else selectStep(pathStep + 1);
  };


  const suggestion = suggestImprovisationPractice(history);
  const { stepsPerBar } = meterParts(settings);
  const grooveSteps = stepsPerBar * settings.customGroove.bars;
  const adaptation = adaptiveDisplay.phrase === position.phrase ? adaptiveDisplay : { settings, direction: 'steady' as const };
  const adaptationLabel = adaptation.direction === 'simpler' ? 'The drummer simplified its phrase after your recent turns.' : adaptation.direction === 'more-challenging' ? 'The drummer added complexity after your recent turns.' : 'The drummer is holding its current difficulty until there is enough evidence.';
  const grooveVoices: Array<{ instrument: 'kick' | 'snare' | 'hihat'; label: string }> = [{ instrument: 'kick', label: 'Kick' }, { instrument: 'snare', label: 'Snare' }, { instrument: 'hihat', label: 'Hi-hat' }];
  const toggleGrooveStep = (instrument: 'kick' | 'snare' | 'hihat', step: number) => change({ customGroove: { ...settings.customGroove, [instrument]: settings.customGroove[instrument].includes(step) ? settings.customGroove[instrument].filter(value => value !== step) : [...settings.customGroove[instrument], step].sort((a, b) => a - b) } });
  const soundCheck = async () => {
    generation.current++; const token = generation.current; closeAudio(); transport.current = null; setCheckHit(null); setChecking(false); setCheckLoading(true); setMessage(t('Loading sound check…'));
    try { const player = createDrumAudio(settings.kitMix, undefined, () => { generation.current++; setChecking(false); setCheckLoading(false); closeAudio(); setMessage(t('Sound check interrupted. Start it again when ready.')); }); audio.current = player;
      if (!player || !await player.ready) throw new Error('Audio unavailable');
      if (generation.current !== token) return;
      setCheckLoading(false); setChecking(true); setMessage(t('Sound check ready. Test each pad or play your selected input. Timing is not scored.'));
    } catch { if (generation.current === token) { closeAudio(); setChecking(false); setCheckLoading(false); setMessage(t('Sound check could not load. Try again.')); } }
  };
  const calibrateInput = async (deviceOverride?: string) => {
    if (input === 'unscored') return;
    if (input === 'microphone' && !microphoneReady) { setMessage(t('Enable microphone scoring before calibrating.')); return; }
    const deviceId = input === 'midi' ? deviceOverride ?? selectedDevice : undefined;
    if (input === 'midi' && !devices.some(device => device.id === deviceId)) { setMessage(t('Connect and select a MIDI input before calibrating.')); return; }
    generation.current++; const token = generation.current; cancelCalibration(); setChecking(false); setCheckLoading(false); setCalibration({ active: true, count: 0 }); setMessage(t('Follow the eight clicks and strike once on each.'));
    try {
      const player = createDrumAudio(settings.kitMix, undefined, () => { if (generation.current === token) cancelCalibration(t('Calibration audio was interrupted. Try again.')); }); audio.current = player;
      if (!player || !await player.ready || generation.current !== token) { if (generation.current === token) cancelCalibration(t('Calibration sounds could not load. Try again.')); return; }
      const beatMs = 60000 / settings.bpm, epoch = performance.now() + 1000, targets = Array.from({ length: 8 }, (_, beat) => epoch + beat * beatMs);
      calibrationRun.current = { targets, used: new Set(), offsets: [], source: input, ...(deviceId ? { deviceId } : {}) };
      targets.forEach((at, beat) => player.scheduleClick(at, beat === 0));
      calibrationTimer.current = setTimeout(completeCalibration, Math.max(0, epoch - performance.now() + targets.length * beatMs + 120));
    } catch { if (generation.current === token) cancelCalibration(t('Calibration sounds could not load. Try again.')); }
  };
  const calibrateMidiDynamics = (deviceOverride?: string) => {
    const deviceId = deviceOverride ?? selectedDevice;
    if (input !== 'midi' || !devices.some(device => device.id === deviceId)) { setMessage(t('Connect and select a MIDI kit before calibrating pad dynamics.')); return; }
    try {
      const saved = parseTrainerState(localStorage.getItem(trainerStorageKey(profileId))), profile = getTrainerDeviceProfile(saved, `midi:${deviceId}`);
      const mappedPads = Object.entries(profile.midiMap).flatMap(([note, voice]) => voice ? [{ note: Number(note), instrument: voice }] : []).sort((a, b) => a.note - b.note);
      if (!mappedPads.length) { setMessage(t('Map MIDI notes to drum voices in Trainer before calibrating pad dynamics.')); return; }
      const run: MidiDynamicsRun = { deviceId, pads: mappedPads, index: 0, phase: 'soft', ranges: {} };
      midiDynamicsRun.current = run;
      const first = mappedPads[0];
      setMidiDynamicsCalibration({ active: true, index: 0, total: mappedPads.length, phase: 'soft', note: first.note, instrument: first.instrument });
      setMessage(t('Strike {voice} softly · MIDI note {note}.', { voice: t(first.instrument), note: first.note }));
    } catch { setMessage(t('Could not read the selected kit mapping. Open Trainer and save the MIDI map again.')); }
  };
    const receivePeerHit = (hit: { instrument: TrainerVoice; atMs: number; player: RemotePlayer; velocity?: number; articulation?: MidiArticulation }, roomId: string) => {
    const clock = transport.current;
    if (!clock || remotePlayer === null || hit.player === remotePlayer || hits.current.length >= 100000) return false;
    const elapsed = clock.position(performance.now()).elapsedMs;
    if (hit.atMs < elapsed - 2500 || hit.atMs > elapsed + 2500) return false;
    const expected = improvisationPosition({ ...clock.settings, openEnded: true }, hit.atMs);
    if (expected.phase !== 'player' || expected.activePlayer !== hit.player) return false;
    const recorded: ImprovisationHit = { instrument: hit.instrument, atMs: hit.atMs, ...(hit.velocity === undefined ? {} : { velocity: hit.velocity }), ...(hit.articulation ? { articulation: hit.articulation } : {}) };
    hits.current.push(recorded); setHitCount(hits.current.length); setLiveHits(previous => [...previous, recorded].slice(-384));
    inputContexts.current.add(contextFingerprint(input, `remote:${roomId}`, 0, 'live-duet'));
    const delay = hit.atMs - elapsed;
    if (delay < -150) audio.current?.hit(trainerVoiceToKitInstrument(improvisationSoundInstrument(recorded)), false, hit.velocity);
    else audio.current?.scheduleHit(trainerVoiceToKitInstrument(improvisationSoundInstrument(recorded)), performance.now() + Math.max(0, delay), false, hit.velocity);
    return delay < -150;
  };
  return <div className={`${styles.studio} ${focused ? styles.focused : ''}`}>
    <button className={`button-secondary ${styles.focusToggle}`} aria-pressed={focused} onClick={() => setFocused(!focused)}>{t(focused ? 'Exit performance view' : 'Performance view')}</button>
    {suggestion && <section className="card" aria-label={t('Suggested practice')}><h2>{t('Try this next')}</h2><p>{t(suggestion.reason)}</p><button className="button-secondary" disabled={active || checkLoading || checking} onClick={() => loadSetup(suggestion.settings)}>{t('Apply practice suggestion')}</button></section>}
    <ImprovisationReviewQueue profileId={profileId} history={history} disabled={active || checking || checkLoading || Boolean(calibration?.active)} onPractice={next => { setPathStep(null); void start(next); }} onLoadSetup={next => { setPathStep(null); loadSetup(next); }} />
    <ImprovisationGoals profileId={profileId} history={history} disabled={active || checking || checkLoading} onPractice={next => { setPathStep(null); void start(next); }} />

    <ImprovisationLearning step={pathStep} completed={workspace.completedSteps} disabled={active} canAdvance={finishedStep !== null && finishedStep === pathStep} onSelect={selectStep} onDemo={demo} onNext={nextStep} />
    <ImprovisationVocabulary settings={settings} disabled={active || checkLoading || checking} onApply={loadSetup} />
    <ImprovisationSongForm settings={settings} disabled={active || checkLoading || checking} onApply={loadSetup} />
    <section className="card" aria-label={t('Improvisation setup')}>
      <div className={styles.quickSetups} role="group" aria-label={t('Quick-start setups')}>
        <strong>{t('Start with a setup')}</strong>
        <button type="button" className="button-secondary" disabled={active || calibration?.active} onClick={() => loadSetup({ ...DEFAULT_IMPROVISATION_SETTINGS, mode: 'trading', bpm: 80, bars: 4, phrases: 4, prompt: 'free', entry: 'kick' })}>{t('First trade')}</button>
        <button type="button" className="button-secondary" disabled={active || calibration?.active} onClick={() => loadSetup({ ...DEFAULT_IMPROVISATION_SETTINGS, mode: 'trading', bpm: 90, bars: 4, phrases: 4, prompt: 'backbeat', entry: 'kick' })}>{t('Steady backbeat')}</button>
        <button type="button" className="button-secondary" disabled={active || calibration?.active} onClick={() => loadSetup({ ...DEFAULT_IMPROVISATION_SETTINGS, mode: 'guided', bpm: 80, bars: 4, phrases: 4, prompt: 'two-voices', entry: 'kick', cyclePrompts: true })}>{t('Two-voice ideas')}</button>
      </div>
      <fieldset className={styles.settings} disabled={active || calibration?.active || midiDynamicsCalibration?.active || remotePlayer !== null}>
        <legend>{t('Session setup')}</legend>
        <label>{t('Mode')}<select value={settings.mode} onChange={event => { const mode = event.target.value as ImprovisationSettings['mode']; change({ mode, ...(mode === 'trading' ? {} : { challenge: 'none', developmentOffset: 0 }) }); }}><option value="trading">{t('Trading fours')}</option><option value="guided">{t('Guided improvisation')}</option><option value="duet">{t('Two-player duet')}</option><option value="ensemble">{t('Ensemble workshop')}</option></select></label>
        <label>{t('Meter')}<select value={settings.meter} onChange={event => change({ meter: event.target.value as ImprovisationSettings['meter'] })}>{IMPROVISATION_METERS.map(meter => <option value={meter} key={meter}>{meter}</option>)}</select></label>
        <label>{t('Tempo')} · {formatNumber(settings.bpm)} BPM<input type="range" min="40" max="200" value={settings.bpm} onChange={event => change({ bpm: Number(event.target.value) })} /><small>{t('Quarter-note tempo; eighth-note meters count each eighth in the display.')}</small></label>
        <label>{settings.mode === 'trading' ? t('Exchanges') : settings.mode === 'duet' ? t('Duet turns') : t(settings.bars === 4 ? 'Four-bar phrases' : 'Player phrases')}<select disabled={settings.openEnded} value={settings.phrases} onChange={event => change({ phrases: Number(event.target.value) as ImprovisationSettings['phrases'] })}>{Array.from({ length: 8 }, (_, index) => index + 1).map(value => <option key={value}>{value}</option>)}</select></label>
        <details className={styles.advanced}><summary>{t('Plan each exchange')}</summary><p>{t('Set a prompt, meter, phrase length, groove, or tempo for each section. A loop repeats the selected section with its complete settings.')}</p>{settings.openEnded ? <p>{t('Close the open-ended session option to plan a fixed set of sections.')}</p> : <div className={styles.settings}>{Array.from({ length: settings.phrases }, (_, index) => {
          const plan = settings.exchangePlan[index] ?? {};
          const label = settings.mode === 'trading' ? t('Exchange {exchange}', { exchange: index + 1 }) : settings.mode === 'duet' ? t('Duet turn {exchange}', { exchange: index + 1 }) : settings.mode === 'ensemble' ? t('Workshop phrase {exchange}', { exchange: index + 1 }) : t('Phrase {exchange}', { exchange: index + 1 });
          return <fieldset key={index} className={styles.settings}><legend>{label}</legend>
            <label>{t('Prompt')}<select value={plan.prompt ?? ''} onChange={event => updateExchangePlan(index, 'prompt', event.target.value ? event.target.value as ImprovisationPrompt : undefined)}><option value="">{t('Follow setup')}</option>{IMPROVISATION_PROMPTS.map(prompt => <option value={prompt} key={prompt}>{t(PROMPT_LABELS[prompt])}</option>)}</select></label>
            <label>{t('Groove')}<select value={plan.groove ?? ''} onChange={event => updateExchangePlan(index, 'groove', event.target.value ? event.target.value as ImprovisationSettings['groove'] : undefined)}><option value="">{t('Follow setup')}</option><option value="style">{t('Style groove')}</option><option value="straight">{t('Straight backbeat')}</option><option value="half-time">{t('Half-time')}</option><option value="four-on-floor">{t('Four-on-the-floor')}</option><option value="custom">{t('Custom groove')}</option></select></label>
            <label>{t('Tempo · BPM')}<input type="number" min="40" max="200" value={plan.bpm ?? ''} placeholder={String(settings.bpm)} onChange={event => updateExchangePlan(index, 'bpm', event.target.value === '' ? undefined : Math.max(40, Math.min(200, Math.round(Number(event.target.value) || 40))))} /></label>
            <label>{t('Meter')}<select disabled={settings.challenge !== 'none'} value={plan.meter ?? ''} onChange={event => updateExchangePlan(index, 'meter', event.target.value ? event.target.value as ImprovisationSettings['meter'] : undefined)}><option value="">{t('Follow setup')}</option>{IMPROVISATION_METERS.map(meter => <option value={meter} key={meter}>{meter}</option>)}</select></label>
            <label>{t('Bars')}<select disabled={settings.challenge !== 'none'} value={plan.bars ?? ''} onChange={event => updateExchangePlan(index, 'bars', event.target.value ? Number(event.target.value) : undefined)}><option value="">{t('Follow setup')}</option>{[2, 4, 8].map(bars => <option value={bars} key={bars}>{bars}</option>)}</select></label>
          </fieldset>;
        })}</div>}</details>
        {!settings.openEnded && <div className={styles.loopControls}>
          <label className={styles.check}><input type="checkbox" disabled={settings.phrases >= 8 && settings.sectionLoop === null} checked={settings.sectionLoop !== null} onChange={event => change({ sectionLoop: event.target.checked ? { section: 0, repeats: 1 } : null })} />{t('Loop a section')}</label>
          {settings.sectionLoop && <><label>{t('Section to repeat')}<select value={settings.sectionLoop.section} onChange={event => change({ sectionLoop: { ...settings.sectionLoop!, section: Number(event.target.value) } })}>{Array.from({ length: settings.phrases }, (_, index) => <option key={index} value={index}>{t('Section {number}', { number: index + 1 })}</option>)}</select></label><label>{t('Extra repeats')}<select value={settings.sectionLoop.repeats} onChange={event => change({ sectionLoop: { ...settings.sectionLoop!, repeats: Number(event.target.value) } })}>{Array.from({ length: Math.max(1, 8 - settings.phrases) }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label></>}
        </div>}
        <label>{t('Bars per turn')}<select value={settings.bars} onChange={event => change({ bars: Number(event.target.value) as ImprovisationSettings['bars'] })}>{[1, 2, 4, 8].map(bars => <option value={bars} key={bars}>{bars}</option>)}</select></label>
        <label className={styles.check}><input type="checkbox" checked={settings.openEnded} onChange={event => change({ openEnded: event.target.checked, ...(event.target.checked ? { exchangePlan: [], sectionLoop: null } : {}) })} />{t('Open-ended session')}</label>
        <label>{t('Drummer style')}<select value={settings.style} onChange={event => change({ style: event.target.value as ImprovisationSettings['style'] })}>{IMPROVISATION_STYLES.map(style => <option value={style} key={style}>{t(style === 'rock' ? 'Rock' : style === 'funk' ? 'Funk' : style === 'shuffle' ? 'Shuffle' : style === 'blues' ? 'Blues' : 'Jazz')}</option>)}</select></label>
        {settings.mode === 'duet' && <><label>{t('Player 1 name')}<input maxLength={32} value={settings.playerOneName} onChange={event => change({ playerOneName: event.target.value })} /></label><label>{t('Player 2 name')}<input maxLength={32} value={settings.playerTwoName} onChange={event => change({ playerTwoName: event.target.value })} /></label></>}
        {settings.mode === 'ensemble' && <fieldset className={styles.ensembleRoster}><legend>{t('Workshop players and roles')}</legend><label>{t('Number of players')}<select value={settings.ensemblePlayers.length} onChange={event => { const count = Number(event.target.value); const players: ImprovisationSettings['ensemblePlayers'] = settings.ensemblePlayers.slice(0, count); while (players.length < count) players.push({ name: t('Player {number}', { number: players.length + 1 }), role: 'open' }); change({ ensemblePlayers: players }); }}><option value="2">2</option><option value="3">3</option><option value="4">4</option></select></label>{settings.ensemblePlayers.map((player, index) => <div className={styles.rosterRow} key={index}><label>{t('Player {number}', { number: index + 1 })}<input maxLength={32} value={player.name} onChange={event => change({ ensemblePlayers: settings.ensemblePlayers.map((entry, entryIndex) => entryIndex === index ? { ...entry, name: event.target.value } : entry) })} /></label><label>{t('Assigned role')}<select value={player.role} onChange={event => change({ ensemblePlayers: settings.ensemblePlayers.map((entry, entryIndex) => entryIndex === index ? { ...entry, role: event.target.value as typeof entry.role } : entry) })}><option value="open">{t('Open kit')}</option><option value="listen">{t('Listen only')}</option>{pads.map(pad => <option value={pad.instrument} key={pad.instrument}>{t(pad.label)}</option>)}</select></label></div>)}<small>{t('Players take turns one phrase at a time. A voice assignment limits captured input to that drum.')}</small></fieldset>}
        <details className={styles.advanced}><summary>{t('Drummer and handoff options')}</summary><div className={styles.settings}><label>{t('Drummer difficulty')}<select value={settings.difficulty} onChange={event => change({ difficulty: event.target.value as ImprovisationSettings['difficulty'] })}><option value="beginner">{t('Beginner')}</option><option value="intermediate">{t('Intermediate')}</option><option value="advanced">{t('Advanced')}</option></select></label>
        <label>{t('Drummer feel')}<select value={settings.density} onChange={event => change({ density: event.target.value as ImprovisationSettings['density'] })}><option value="sparse">{t('Sparse pocket')}</option><option value="balanced">{t('Steady groove')}</option><option value="busy">{t('Busy groove')}</option></select></label>
        <label>{t('Response exercise')}<select value={settings.response} onChange={event => change({ response: event.target.value as ImprovisationSettings['response'] })}><option value="copy">{t('Copy the idea')}</option><option value="vary">{t('Answer with a variation')}</option><option value="contrast">{t('Contrast the phrase')}</option></select></label>
        <label>{t('Drummer variation seed')}<input type="number" min="0" max="1000000" step="1" value={settings.variationSeed} onChange={event => change({ variationSeed: Math.max(0, Math.min(1000000, Math.round(Number(event.target.value) || 0))) })} /><small>{t('The same seed and setup reproduce the same drummer phrases.')}</small></label>
        <label className={styles.check}><input type="checkbox" checked={settings.fills} onChange={event => change({ fills: event.target.checked })} />{t('Add a short ending fill')}</label>
        <label>{t('Drummer pocket')} · {settings.pocketMs === 0 ? t('On the beat') : settings.pocketMs < 0 ? t('{ms} ms ahead', { ms: Math.abs(settings.pocketMs) }) : t('{ms} ms behind', { ms: settings.pocketMs })}<input type="range" min="-40" max="40" step="5" disabled={settings.mode !== 'trading' || settings.challenge !== 'none'} value={settings.pocketMs} onChange={event => change({ pocketMs: Number(event.target.value) })} /><small>{t('Shifts only the virtual drummer; player timing and metronome remain anchored.')}</small></label>
        <label>{t('Swing ratio')} · {settings.swingRatio}%<input type="range" min="50" max="75" step="1" disabled={!isSwing(settings) || settings.groove === 'custom'} value={settings.swingRatio} onChange={event => change({ swingRatio: Number(event.target.value) })} /><small>{t('50% is even eighths; larger values delay the second subdivision.')}</small></label>
        <label className={styles.check}><input type="checkbox" checked={settings.adaptiveTempo} onChange={event => change({ adaptiveTempo: event.target.checked })} />{t('Adapt next session tempo')}</label>
        <small>{t('After three or more phrases with timing evidence, adjust the next session by 3 BPM. This uses timing only; unscored sessions and creative choices do not change the tempo.')}</small>
        <label>{t('Required entry')}<select value={settings.entry} onChange={event => change({ entry: event.target.value as ImprovisationSettings['entry'] })}><option value="none">{t('No required entry')}</option>{pads.map(pad => <option value={pad.instrument} key={pad.instrument}>{t(pad.label)}</option>)}</select></label>
        <label className={styles.check}><input type="checkbox" checked={settings.audibleCues} onChange={event => change({ audibleCues: event.target.checked })} />{t('Spoken handoff cues')}</label>
        <label className={styles.check}><input type="checkbox" checked={settings.haptics} onChange={event => change({ haptics: event.target.checked })} />{t('Haptic pulse and handoff cues')}</label>
        <small>{t('Supported mobile devices vibrate on beats and use a distinct pattern at turn changes. Vibration stops when practice pauses or the page is hidden.')}</small>
        <label className={styles.check}><input type="checkbox" checked={settings.adaptiveDrummer} disabled={settings.mode !== 'trading' || settings.challenge !== 'none'} onChange={event => change({ adaptiveDrummer: event.target.checked })} />{t('Adaptive virtual drummer')}</label>
        <small>{t('After two scored player turns, the drummer adjusts one difficulty or density step for the next exchange. No evidence leaves it unchanged.')}</small></div></details>
        <details className={styles.advanced}><summary>{t('Groove and subdivision builder')}</summary><div className={styles.settings}>
          <label>{t('Groove pattern')}<select value={settings.groove} onChange={event => change({ groove: event.target.value as ImprovisationSettings['groove'] })}><option value="style">{t('Style groove')}</option><option value="straight">{t('Straight backbeat')}</option><option value="half-time">{t('Half-time')}</option><option value="four-on-floor">{t('Four-on-the-floor')}</option><option value="custom">{t('Build a custom groove')}</option></select></label>
          {settings.groove !== 'custom' && <label>{t('Hi-hat subdivision')}<select value={settings.subdivision} onChange={event => change({ subdivision: event.target.value as ImprovisationSettings['subdivision'] })}><option value="eighth">{t('Eighth notes')}</option><option value="sixteenth">{t('Sixteenth notes')}</option><option value="triplet">{t('Triplets')}</option></select></label>}
          {settings.groove === 'custom' && <><label>{t('Custom phrase length')}<select value={settings.customGroove.bars} onChange={event => change({ customGroove: { ...settings.customGroove, bars: Number(event.target.value) as 1 | 2 | 4 } })}>{[1, 2, 4].map(count => <option value={count} key={count}>{count}</option>)}</select></label><div className={styles.grooveBuilder}><p>{t('Build a {bars}-bar phrase with sixteenth-note steps. Longer patterns repeat if the drummer turn has more bars. Save it as a practice setup to reuse it.', { bars: settings.customGroove.bars })}</p>{grooveVoices.map(voice => <div className={styles.grooveRow} style={{ gridTemplateColumns: `5rem repeat(${grooveSteps}, minmax(1.8rem, 1fr))` }} key={voice.instrument}><strong>{t(voice.label)}</strong>{Array.from({ length: grooveSteps }, (_, step) => <button type="button" key={step} aria-label={t('Toggle {voice} on bar {bar}, step {step}', { voice: t(voice.label), bar: Math.floor(step / stepsPerBar) + 1, step: step % stepsPerBar + 1 })} aria-pressed={settings.customGroove[voice.instrument].includes(step)} className={`${settings.customGroove[voice.instrument].includes(step) ? styles.grooveOn : ''} ${step > 0 && step % stepsPerBar === 0 ? styles.grooveBarStart : ''}`} onClick={() => toggleGrooveStep(voice.instrument, step)}>{step % stepsPerBar + 1}</button>)}</div>)}</div></>}
        </div></details>
        <label>{t('Musical prompt')}<select value={settings.prompt} onChange={event => change({ prompt: event.target.value as ImprovisationPrompt })}>{IMPROVISATION_PROMPTS.map(prompt => <option value={prompt} key={prompt}>{t(PROMPT_LABELS[prompt])}</option>)}</select></label>
        <label>{t('Live score reveal')}<select value={settings.scoreReveal} onChange={event => change({ scoreReveal: event.target.value as ImprovisationSettings['scoreReveal'] })}><option value="full">{t('Show the full phrase')}</option><option value="one-bar">{t('Reveal one bar ahead')}</option><option value="live">{t('Reveal as it is heard')}</option></select><small>{t('Reveal controls apply to the virtual drummer. Player improvisation stays open.')}</small></label>
        {(settings.mode === 'guided' || settings.mode === 'ensemble') && <label className={styles.check}><input type="checkbox" checked={settings.cyclePrompts} onChange={event => change({ cyclePrompts: event.target.checked })} />{t(settings.bars === 4 ? 'Change prompt every four bars' : 'Change prompt each phrase')}</label>}
        <label className={styles.check}><input type="checkbox" checked={settings.bass} onChange={event => change({ bass: event.target.checked })} />{t('Synthesized accompaniment')}</label>
        <label>{t('Practice intention')}<input maxLength={200} placeholder={t('e.g. Develop one idea and leave space')} value={settings.intention} onChange={e => change({ intention: e.target.value })} /></label>
        <details className={styles.advanced}><summary>{t('Challenges and accompaniment')}</summary><div className={styles.settings}>
          <label>{t('Call-and-response challenge')}<select value={settings.challenge} onChange={e => change({ challenge: e.target.value as ImprovisationSettings['challenge'], motifTask: undefined, mode: 'trading', developmentOffset: 0, prompt: 'free', cyclePrompts: false, exchangePlan: [], entry: 'none', adaptiveDrummer: e.target.value === 'none' ? settings.adaptiveDrummer : false, ...(e.target.value === 'development' ? { phrases: 4, openEnded: false } : {}) })}>{Object.entries(CHALLENGE_LABELS).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
          {settings.challenge === 'custom' && <ImprovisationChallengeBuilder settings={settings} onChange={next => setSettings(normalizeImprovisationSettings(next))} />}
          <label>{t('Answer drum')}<select value={settings.answerVoice} onChange={e => change({ answerVoice: e.target.value as Instrument })}>{pads.map(pad => <option key={pad.instrument} value={pad.instrument}>{t(pad.label)}</option>)}</select></label>
          <label>{t('Metronome support')}<select value={settings.clickTraining} onChange={e => change({ clickTraining: e.target.value as ImprovisationSettings['clickTraining'] })}><option value="steady">{t('Every bar')}</option><option value="alternate">{t('One bar on, one bar off')}</option><option value="fade">{t('Full bar, quiet bar, two silent bars')}</option></select></label>
          <div className={styles.customRestGrid} role="group" aria-label={t('Metronome dropout bars')}><strong>{t('Drop the click during these player bars')}</strong>{Array.from({ length: settings.bars }, (_, index) => <button type="button" key={index} aria-pressed={settings.clickDropoutBars.includes(index)} className={settings.clickDropoutBars.includes(index) ? styles.grooveOn : ''} onClick={() => change({ clickDropoutBars: settings.clickDropoutBars.includes(index) ? settings.clickDropoutBars.filter(bar => bar !== index) : [...settings.clickDropoutBars, index].sort((a, b) => a - b) })}>{t('Bar {bar}', { bar: index + 1 })}</button>)}</div>
          {settings.clickDropoutBars.length > 0 && <small>{t('The click stays audible in the partner turn and drops out only on the selected player bars. Your hits remain measured against the session clock.')}</small>}
          <label>{t('Chord progression')}<select value={settings.progression} onChange={e => change({ progression: e.target.value as ImprovisationSettings['progression'] })}><option value="style">{t('Follow musical style')}</option><option value="one-chord">{t('One-chord groove')}</option><option value="blues">{t('12-bar blues')}</option><option value="pop">{t('Pop · I–V–vi–IV')}</option><option value="jazz">{t('Jazz · ii–V–I–vi')}</option></select></label>
          <label>{t('Key')}<select value={settings.key} onChange={e => change({ key: e.target.value as ImprovisationSettings['key'] })}>{(['C', 'D', 'F', 'G', 'Bb'] as const).map(key => <option value={key} key={key}>{key}</option>)}</select></label>
          <label>{t('Accompaniment texture')}<select value={settings.accompaniment} onChange={e => change({ accompaniment: e.target.value as ImprovisationSettings['accompaniment'] })}><option value="bass">Bass line</option><option value="chords">Chord voicings</option><option value="bass-and-chords">Bass and chords</option></select></label>
          <label>{t('Accompaniment volume')}<input type="range" min="0" max="1" step="0.05" value={settings.bassLevel} onChange={e => change({ bassLevel: Number(e.target.value) })} /></label>
          <label className={styles.check}><input type="checkbox" checked={settings.leaveSpace} onChange={e => change({ leaveSpace: e.target.checked })} />{t('Sparse bass during player turns')}</label>
        </div></details>
        <label>{t('Metronome volume')}<input type="range" min="0" max="1" step="0.05" value={settings.clickLevel} onChange={event => change({ clickLevel: Number(event.target.value) })} /></label>
        <ImprovisationKitEditor mix={settings.kitMix} disabled={active || checking || checkLoading || Boolean(calibration?.active)} onChange={kitMix => change({ kitMix })} />
      </fieldset>
      <ImprovisationPhrasePreview settings={settings} disabled={active || checking || checkLoading || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} />
      <div className={styles.settings}>
        <label>{t('Input')}<select disabled={remoteInputLocked || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active) || Boolean(touchPressureCalibration) || (active && position.phase !== 'paused')} value={input} onChange={event => {
          const next = event.target.value as ImprovisationInput;
          if (next === 'microphone' && !microphoneReady) { setMessage(t('Enable microphone scoring below before selecting it.')); return; }
          if (checking || checkLoading || calibration?.active || midiDynamicsCalibration?.active) { generation.current++; setChecking(false); setCheckLoading(false); cancelCalibration(); cancelMidiDynamicsCalibration(); closeAudio(); }
          setCheckHit(null);
          if (next !== 'microphone' && microphoneReady) setMicrophoneReady(false);
          // Switching a paused session to acoustic practice discards captured evidence.
          if (next === 'unscored') { unscoredUsed.current = true; hits.current = []; setLiveHits([]); setHitCount(0); setMessage(t('This session will be saved as unscored practice.')); }
          setInput(next);
        }}><option value="keyboard">{t('Keyboard')}</option><option value="touch">{t('Touch pads')}</option><option value="midi">{t('MIDI kit')}</option><option value="microphone" disabled={!microphoneReady}>{t('Acoustic microphone scoring')}</option><option value="unscored">{t('Acoustic / unscored')}</option></select></label>
        <ImprovisationAcousticInput active={input === 'microphone'} disabled={active && position.phase !== 'paused'} voice={acousticVoice} onVoiceChange={setAcousticVoice} onActiveChange={setMicrophoneActive} onHit={(instrument, timestamp, velocity) => receiveHit(instrument, 'microphone', undefined, velocity, timestamp)} />
        {input === 'touch' && <fieldset className={styles.settings}><legend>{t('Touch-pad dynamics')}</legend>
          <label className={styles.check}><input type="checkbox" checked={touchDynamicsEnabled} disabled={!touchDynamicsLoaded || active || Boolean(touchPressureCalibration)} onChange={event => persistTouchDynamics(event.target.checked)} />{t('Use touch pressure for note accents')}</label>
          <p>{t('When the screen reports pressure, softer and firmer taps produce different velocities. Devices without pressure data keep the standard touch-pad velocity.')}</p>
          {touchPressureCalibration ? <div className={styles.transport}><p role="status" aria-live="polite">{t(touchPressureCalibration.phase === 'soft' ? 'Tap any drum pad softly to set the low end.' : 'Now tap a drum pad firmly to set the high end.')}</p><button type="button" className="button-secondary" onClick={() => { setTouchPressureCalibration(null); setMessage(t('Touch calibration cancelled. The previous range is unchanged.')); }}>{t('Cancel touch calibration')}</button></div> : <button type="button" className="button-secondary" disabled={active || !touchDynamicsEnabled} onClick={() => { setTouchPressureCalibration({ phase: 'soft' }); setMessage(t('Tap any drum pad softly to begin touch-dynamics calibration.')); }}>{t('Calibrate touch pressure')}</button>}
        </fieldset>}
        {input === 'midi' && <><button className="button-secondary" type="button" onClick={() => void connectMidi()} disabled={remoteInputLocked || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active) || (active && position.phase !== 'paused')}>{t('Connect MIDI')}</button>{!(settings.mode === 'ensemble' && remotePlayer === null) && <label>{settings.mode === 'duet' && remotePlayer === null ? t('Player 1 MIDI input') : t('MIDI input')}<select value={selectedDevice} disabled={remoteInputLocked || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active) || (active && position.phase !== 'paused')} onChange={event => setSelectedDevice(event.target.value)}><option value="">{t('Choose a MIDI input')}</option>{devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>}{settings.mode === 'duet' && remotePlayer === null && <><label>{t('Player 2 MIDI input')}<select value={selectedDuetDevice} disabled={Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active) || (active && position.phase !== 'paused')} onChange={event => setSelectedDuetDevice(event.target.value)}><option value="">{t('Choose a MIDI input')}</option>{devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label><div className={styles.transport}><button className="button-secondary" type="button" disabled={!selectedDuetDevice || !devices.some(device => device.id === selectedDuetDevice) || active || checking || checkLoading || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onClick={() => void calibrateInput(selectedDuetDevice)}>{t('Calibrate Player 2 timing')}</button><button className="button-secondary" type="button" disabled={!selectedDuetDevice || !devices.some(device => device.id === selectedDuetDevice) || active || checking || checkLoading || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onClick={() => calibrateMidiDynamics(selectedDuetDevice)}>{t('Calibrate Player 2 pad dynamics')}</button></div></>}
          {settings.mode === 'ensemble' && remotePlayer === null && <fieldset className={styles.ensembleRoster}><legend>{t('Workshop MIDI seats')}</legend><p>{t('Assign one connected controller to each active player. Timing corrections are saved separately for each MIDI device.')}</p>{settings.ensemblePlayers.map((player, index) => {
            if (player.role === 'listen') return <p key={index}>{player.name} · {t('Listen only')}</p>;
            const selected = ensembleMidiDevices[index] ?? '';
            const usedElsewhere = new Set(Object.entries(ensembleMidiDevices).filter(([seat, id]) => Number(seat) !== index && settings.ensemblePlayers[Number(seat)]?.role !== 'listen').map(([, id]) => id));
            const options = devices.filter(device => device.id === selected || !usedElsewhere.has(device.id));
            return <div className={styles.rosterRow} key={index}><label>{t('{name} MIDI input', { name: player.name })}<select value={selected} disabled={!ensembleMidiDevicesLoaded || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active) || (active && position.phase !== 'paused')} onChange={event => updateEnsembleMidiDevice(index, event.target.value)}><option value="">{t('Choose a MIDI input')}</option>{options.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label><div className={styles.transport}><button className="button-secondary" type="button" disabled={!selected || !devices.some(device => device.id === selected) || active || checking || checkLoading || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onClick={() => void calibrateInput(selected)}>{t('Calibrate {name} timing', { name: player.name })}</button><button className="button-secondary" type="button" disabled={!selected || !devices.some(device => device.id === selected) || active || checking || checkLoading || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onClick={() => calibrateMidiDynamics(selected)}>{t('Calibrate pad dynamics')}</button></div></div>;
          })}</fieldset>}
        </>}
      </div>
      <fieldset className={styles.settings}>
        <legend>{t('External MIDI clock')}</legend>
        {input !== 'midi' && <button className="button-secondary" type="button" onClick={() => void connectMidi()} disabled={active || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)}>{t('Connect MIDI for clock output')}</button>}
        <label>{t('MIDI clock output')}<select value={midiClockOutputId} disabled={active || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onChange={event => setMidiClockOutputId(event.target.value)}><option value="">{t('Choose a MIDI output')}</option>{midiOutputs.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
        <label className={styles.check}><input type="checkbox" checked={midiClockEnabled} disabled={!midiClockOutputId || active} onChange={event => setMidiClockEnabled(event.target.checked)} />{t('Send MIDI clock to external gear')}</label>
        <small>{t('Clock sends MIDI Start or Continue, 24 pulses per quarter note, and Stop. It follows planned phrase tempo changes; connect your external gear before starting.')}</small>
      </fieldset>
      <p className={styles.note}>{t('{meter} · one-bar count-in. Choose your entry and develop your own musical idea. Shuffle, blues, and jazz use triplet timing targets.', { meter: settings.meter })}</p>
      {input === 'unscored' ? <p>{t('Play your acoustic kit along with the session. No microphone is used and no automated feedback is saved.')}</p> : input === 'microphone' ? <p>{t('Microphone onsets are analyzed locally and scored as {voice}. No audio is recorded or saved.', { voice: t(acousticVoice) })}</p> : <p>{t('Saved Trainer note maps and input timing corrections apply.')} <Link href="/trainer?setup=1">{t('Calibrate input in Trainer')}</Link></p>}
      {(settings.mode === 'duet' || settings.mode === 'ensemble') && <ImprovisationRemoteDuet ref={remoteDuet} settings={settings} disabled={active || checkLoading || checking || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onRoleChange={player => { setRemotePlayer(player); if (player === null) { const wasPrepared = remotePrepared.current; remotePrepared.current = false; if (wasPrepared) closeAudio(); } }} onPrepare={prepareRemoteAudio} onStart={(next, at) => void start(next, at)} onPeerHit={receivePeerHit} onControl={(control, at) => { if (control === 'pause') pause(false); else if (control === 'stop') stop(false); else resume(at, false); }} />}
      <ImprovisationBackingTrack phase={position.phase} elapsedMs={position.elapsedMs} sessionBpm={improvisationPhraseSettings(settings, position.phrase).bpm} sessionMeter={improvisationPhraseSettings(settings, position.phrase).meter} profileId={profileId} disabled={active || checkLoading || checking} />
      <details className={styles.preflight}><summary>{t('Pre-session sound and input check')}</summary>
      <p>{t('Use headphones or speakers at a comfortable level. Test every drum and calibrate input timing. MIDI kits can also save a soft-to-hard velocity range for each mapped pad.')}</p>
        <div className={styles.transport}><button className="button-secondary" disabled={active || checkLoading || checking || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active) || (input === 'midi' && midiDevicesForSettings(settings, remotePlayer, selectedDevice, selectedDuetDevice, ensembleMidiDevices).some(id => !devices.some(device => device.id === id)))} onClick={() => void soundCheck()}>{t('Start sound check')}</button>{!(input === 'midi' && settings.mode === 'ensemble' && remotePlayer === null) && <button className="button-secondary" type="button" disabled={active || checking || checkLoading || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active) || input === 'unscored'} onClick={() => void calibrateInput()}>{t(calibration?.active ? 'Calibrating… {count}/8' : 'Calibrate input timing', { count: calibration?.count ?? 0 })}</button>}{calibration?.active && <button className="button-secondary" type="button" onClick={() => cancelCalibration(t('Calibration stopped. No setting was changed.'))}>{t('Stop calibration')}</button>}{input === 'midi' && !(settings.mode === 'ensemble' && remotePlayer === null) && <button className="button-secondary" type="button" disabled={active || checking || checkLoading || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onClick={() => calibrateMidiDynamics()}>{t('Calibrate MIDI pad dynamics')}</button>}{midiDynamicsCalibration?.active && <button className="button-secondary" type="button" onClick={() => cancelMidiDynamicsCalibration(t('Pad calibration stopped. No partial calibration was saved.'))}>{t('Stop pad calibration')}</button>}{checking && <button className="button-secondary" onClick={() => { generation.current++; setChecking(false); setCheckLoading(false); closeAudio(); setMessage(t('Sound check ended.')); }}>{t('End sound check')}</button>}</div>
        {calibration?.active && <p role="status" aria-live="polite">{t('Strike once with each click: {count} of 8 captured.', { count: calibration.count })}</p>}{calibration?.result && <p role="status">{calibration.result}</p>}
        {midiDynamicsCalibration?.active && <p role="status" aria-live="polite">{t('Pad {current} of {total} · MIDI note {note} mapped to {voice}. Strike it {phase}.', { current: midiDynamicsCalibration.index + 1, total: midiDynamicsCalibration.total, note: midiDynamicsCalibration.note, voice: t(midiDynamicsCalibration.instrument), phase: t(midiDynamicsCalibration.phase) })}</p>}{midiDynamicsCalibration?.result && <p role="status">{midiDynamicsCalibration.result}</p>}
        {checkHit && <p role="status">{t('Received {voice}{articulation} · velocity {velocity} · saved correction {latency} ms', { voice: t(pads.find(p => p.instrument === checkHit.instrument)?.label ?? checkHit.instrument), articulation: checkHit.articulation ? ` · ${t(checkHit.articulation)}` : '', velocity: checkHit.velocity ?? '—', latency: checkHit.latency })}</p>}
        {checking && <div className={styles.pads}>{pads.map(pad => <button key={pad.instrument} onClick={() => { setCheckHit({ instrument: pad.instrument, latency: 0 }); audio.current?.hit(pad.instrument); }}>{t('Test {voice} sound', { voice: t(pad.label) })}</button>)}</div>}
      </details>
      <div className={styles.transport}>
        {!active && <button className="button" type="button" disabled={remotePlayer !== null || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active) || Boolean(touchPressureCalibration)} onClick={() => void start()}>{t(position.phase === 'complete' ? 'Repeat session' : 'Start session')}</button>}
        {running && <button className="button-secondary" type="button" onClick={() => pause()}>{t('Pause')}</button>}
        {position.phase === 'paused' && <button className="button" type="button" onClick={() => resume()}>{t('Resume with count-in')}</button>}
        {active && settings.openEnded && <button className="button" type="button" onClick={finish}>{t('Finish session')}</button>}
        {active && <button className="button-secondary" type="button" onClick={() => stop()}>{t('Stop')}</button>}
      </div>
      <p role="status">{message}</p>
    </section>
    <section className={styles.stage} aria-label={t('Live improvisation')}>
      <div className={styles.liveTransport}>{!active && <button className="button-secondary" disabled={remotePlayer !== null || Boolean(touchPressureCalibration)} onClick={() => void start()}>{t('Start practice')}</button>}{running && <button className="button-secondary" onClick={() => pause()}>{t('Pause practice')}</button>}{position.phase === 'paused' && <button className="button-secondary" onClick={() => resume()}>{t('Resume practice')}</button>}{active && settings.openEnded && <button className="button-secondary" onClick={() => finish()}>{t('Finish practice')}</button>}{active && <button className="button-secondary" onClick={() => stop()}>{t('Stop practice')}</button>}</div>
      {focused && <p role="status">{message}</p>}
      <h2 aria-live="polite" aria-atomic="true">{stage}</h2>
      <p aria-live={position.phase === 'count-in' ? 'polite' : 'off'} aria-atomic="true">{position.phase === 'count-in' ? t('Count-in beat {beat} of {total}', { beat: formatNumber(position.beat), total: formatNumber(barCountIn(improvisationPhraseSettings(settings, position.phrase))) }) : settings.openEnded ? t('Phrase {phrase}', { phrase: formatNumber(position.phrase + 1) }) : t('Phrase {phrase} of {total}', { phrase: formatNumber(position.phrase + 1), total: formatNumber(sessionPhraseCount(settings)) })}</p>
      {activeSectionName && <p aria-live="polite">{t('Song section: {name}', { name: activeSectionName })}</p>}
      <p aria-live="polite" aria-atomic="true"><strong>{t(PROMPT_LABELS[active || position.phase === 'complete' ? position.prompt : settings.prompt])}</strong></p>
      {settings.intention && <p><strong>{t('Intention')}: {settings.intention}</strong></p>}
      {settings.challenge !== 'none' && <p aria-live="polite"><strong>{t(challengeInstruction(settings, position.phrase))}</strong> {t('Answer drum')}: {t(pads.find(p => p.instrument === settings.answerVoice)?.label ?? 'Tom')}</p>}
      <p>{settings.entry === 'none' ? t('No required entry — choose your own opening.') : t('Enter on beat 1 with {voice}.', { voice: t(pads.find(pad => pad.instrument === settings.entry)?.label ?? 'Kick') })}</p>
      {settings.mode === 'ensemble' && position.activePlayer !== null && <p aria-live="polite">{t('Current player')}: <strong>{activeEnsembleName}</strong> · {t('Role')}: {t(roleLabel)}</p>}
      {settings.challenge === 'none' && <p>{t(settings.response === 'copy' ? 'Listen for the idea and echo it in your response.' : settings.response === 'contrast' ? 'Answer with a contrasting rhythm, register, or density.' : 'Keep an idea from the drummer and change one part of it.')}</p>}
      <p aria-live="polite">{running && position.warning ? nextLabel : ''}</p>
      <p>{t('Captured player hits: {count}', { count: formatNumber(hitCount) })}</p>
      <label className={styles.timingToggle}><input type="checkbox" checked={showTimingOverlay} disabled={input === 'unscored'} onChange={event => setShowTimingOverlay(event.target.checked)} />{t('Show live timing on the score')}</label>
      {showTimingOverlay && <p className={styles.reviewLegend}>{t('Colored notes and signed offsets show distance from the nearest timing position. The overlay is descriptive and does not score creative choices.')}</p>}
      <ImprovisationNotation settings={settings} drummerSettings={adaptation.settings} position={position} hits={liveHits} completedTake={reviewTake} showTimingOverlay={showTimingOverlay} teacherAnnotations={teacherFeedback.filter(comment => reviewTake && comment.session_played_at === reviewTake.createdAt && (comment.phrase_index === null || comment.phrase_index === position.phrase + 1)).map(comment => ({ bar_index: comment.bar_index, beat_index: comment.beat_index, subdivision_index: comment.subdivision_index, voice: comment.voice, body: comment.body }))} />
      {settings.adaptiveDrummer && settings.mode === 'trading' && <p>{position.phase === 'partner' && position.phrase >= 2 ? t(adaptationLabel) : t('The virtual drummer uses your last two scored turns to shape a later phrase.')}</p>}
      <div className={styles.pads} role="group" aria-label={t('Drum pads')}>{pads.map(pad => <button data-improvisation-pad type="button" key={pad.instrument} disabled={(!checking && !calibration?.active && !touchPressureCalibration && (position.phase !== 'player' || remotePlayer !== null && position.activePlayer !== remotePlayer || settings.mode === 'ensemble' && (activeEnsemble?.role === 'listen' || activeEnsemble?.role !== undefined && activeEnsemble.role !== 'open' && activeEnsemble.role !== pad.instrument))) || (input !== 'keyboard' && input !== 'touch')} onPointerDown={event => { if (input === 'touch') handleTouchStrike(pad.instrument, event); }} onClick={event => { if (input === 'keyboard' || event.detail === 0) receiveHit(pad.instrument, input === 'touch' ? 'touch' : 'keyboard'); }}><span>{t(pad.label)}</span><kbd>{pad.key}</kbd></button>)}</div>
    </section>
    {result && <ImprovisationRecap result={result} headingRef={resultHeading} disabled={active} canExportPack={Boolean(reviewTake?.hits.length && result.input !== 'unscored' && result.id === reviewTake.id)} onExportPack={exportResponsePack} onUpdate={updateResult} onRepeat={(phrase, slower) => { setPathStep(null); void start(repeatPhraseSettings(result.settings, phrase, slower)); }} />}
    {reviewTake && <ImprovisationReplay key={reviewTake.id} take={reviewTake} disabled={active || checkLoading || checking} saved={takes.some(take => take.id === reviewTake.id)} onRetakeBar={input === 'unscored' ? undefined : beginBarRetake} onBookmarksChange={changeTakeBookmarks} teacherAnnotations={teacherFeedback.filter(comment => comment.session_played_at === reviewTake.createdAt).map(comment => ({ phrase_index: comment.phrase_index, bar_index: comment.bar_index, beat_index: comment.beat_index, subdivision_index: comment.subdivision_index, voice: comment.voice, body: comment.body }))} onSendToSongBuilder={take => {
      try { sessionStorage.setItem(IMPROVISATION_SONG_TRANSFER_KEY, JSON.stringify(createImprovisationSongProject(take))); router.push('/song-builder?fromImprovisation=1'); }
      catch (error) { setMessage(error instanceof Error ? error.message : t('Could not prepare this take for Song Builder.')); }
    }} onSave={name => {
      if (takes.length >= 12 || takes.reduce((total, take) => total + take.hits.length, 0) + reviewTake.hits.length > 50000) { setMessage(t('Delete a saved take before saving more drum events.')); return; }
      persistTakes([...takes, { id: reviewTake.id, name, createdAt: reviewTake.createdAt, settings: reviewTake.settings, phrases: reviewTake.phrases, hits: reviewTake.hits, ...(reviewTake.drummerSettings ? { drummerSettings: reviewTake.drummerSettings } : {}), ...(reviewTake.bookmarks ? { bookmarks: reviewTake.bookmarks } : {}), ...(reviewTake.focus ? { focus: reviewTake.focus } : {}) }]);
    }} />}
    {reviewTake && !reviewTake.demo && <ImprovisationPhraseShape key={reviewTake.id} take={reviewTake} phrase={Math.min(position.phrase, reviewTake.phrases - 1)} />}
    <ImprovisationTakeCompare takes={[...takes, ...(reviewTake && !reviewTake.demo && reviewTake.hits.length && !takes.some(take => take.id === reviewTake.id) ? [reviewTake] : [])]} />
    <ImprovisationLiveLooper takes={[...takes, ...(reviewTake && !reviewTake.demo && reviewTake.hits.length && !takes.some(take => take.id === reviewTake.id) ? [reviewTake] : [])]} disabled={active || checking || checkLoading} onPreparePass={loadSetup} />
    <ImprovisationTakeComp takes={[...takes, ...(reviewTake && !reviewTake.demo && reviewTake.hits.length && !takes.some(take => take.id === reviewTake.id) ? [reviewTake] : [])]} disabled={active || checking || checkLoading} onSave={take => {
      if (take.hits.length > 10000) { setMessage(t('This comp exceeds the per-take event limit. Choose source phrases with fewer hits.')); return; }
      if (takes.length >= 12 || takes.reduce((total, saved) => total + saved.hits.length, 0) + take.hits.length > 50000) { setMessage(t('Delete a saved take before saving more drum events.')); return; }
      if (persistTakes([...takes, take])) { setReviewTake(take); setMessage(t('Comp saved as a new take. Its source takes remain unchanged.')); }
    }} />
    <ImprovisationOverdub profileId={profileId} takes={[...takes, ...(reviewTake && !reviewTake.demo && reviewTake.hits.length && !takes.some(take => take.id === reviewTake.id) ? [reviewTake] : [])]} onPreparePass={loadSetup} />
    <ImprovisationAssignments workspace={workspace} settings={settings} history={history} disabled={active || checkLoading || checking || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} activeAssignment={assignment} onSave={persistWorkspace} onLoad={(next, selected) => { loadSetup(next); setAssignment(selected); setMessage(t('Playlist step loaded. Start when ready; changing its setup removes completion credit.')); }} />
    <ImprovisationCloudAssignments workspace={workspace} history={history} disabled={active || checkLoading || checking || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onSave={persistWorkspace} onFeedbackLoaded={setTeacherFeedback} />
    <ImprovisationLibrary history={history} takes={takes} workspace={workspace} settings={settings} disabled={active || Boolean(calibration?.active) || Boolean(midiDynamicsCalibration?.active)} onWorkspace={persistWorkspace} onLoad={loadSetup} onReview={take => { setReviewTake(take); requestAnimationFrame(() => document.querySelector<HTMLElement>('#improvisation-replay h2')?.focus()); }} onDeleteTake={id => { persistTakes(takes.filter(take => take.id !== id)); if (reviewTake?.id === id) setReviewTake(null); }} onUpdate={updateResult} onDeleteSession={id => { persist(historyRef.current.filter(entry => entry.id !== id)); if (result?.id === id) setResult(null); if (reviewTake?.id === id && !takes.some(take => take.id === id)) setReviewTake(null); }} />
    <ImprovisationMotifNotebook profileId={profileId} takes={takes} currentTake={reviewTake} onPracticeMotif={(motif: SavedImprovisationMotif) => loadSetup({ ...settings, mode: 'trading', meter: motif.meter, bars: motif.bars, phrases: 4, openEnded: false, prompt: 'free', cyclePrompts: false, challenge: 'development', developmentOffset: 0, motifTask: { name: motif.name, meter: motif.meter, bars: motif.bars, hits: motif.hits }, exchangePlan: [], sectionLoop: null, entry: 'none', adaptiveDrummer: false })} />
  </div>;
}

function contextFingerprint(input: ImprovisationInput, device: string, latency: number, mapping: string) {
  const text = JSON.stringify([input, device, latency, mapping]); let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `${input}:${hash >>> 0}`;
}

function midiDevicesForSettings(settings: ImprovisationSettings, remotePlayer: RemotePlayer | null, selectedDevice: string, selectedDuetDevice: string, ensembleDevices: Record<number, string>) {
  if (settings.mode === 'ensemble' && remotePlayer === null) return settings.ensemblePlayers.flatMap((player, index) => player.role === 'listen' ? [] : [ensembleDevices[index] ?? '']);
  if (settings.mode === 'duet' && remotePlayer === null) return [selectedDevice, selectedDuetDevice];
  return [selectedDevice];
}
