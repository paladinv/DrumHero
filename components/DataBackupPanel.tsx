"use client";

import { AudioStorageManager } from "./AudioStorageManager";
import { useRef, useState } from "react";
import { createLocalBackup, parseLocalBackup, restoreLocalBackup } from "@/lib/local-backup";
import { createProgressTransfer, mergeProgressTransfer, parsePortableBarSetlists, parsePortableEarTrainingPacks, parseProgressTransfer, PROGRESS_TRANSFER_MAX_BYTES, type PortableBarSetlist, type PortableEarTrainingPack, type PortableProgressTransfer } from "@/lib/progress-transfer";
import { parseTrainerPortableCoachFeedback, parseTrainerPortableCueSequences, parseTrainerState, portableTrainerRound, retainTrainerRoundHistory, trainerStorageKey, updateTrainerPreferredBpm } from "@/lib/trainer";
import { parseSavedTrainerRoutine } from "@/lib/trainer-enhancements";
import { parseSavedTrainerCueSequences } from "@/lib/trainer-cue-sequences";
import { readTrainerTakes } from "@/lib/trainer-take-library";
import { useProgress } from "./ProgressProvider";
import { ProfileDataScope } from "./ProfileDataScope";
import { dailySessionStorageKey, parseDailyPracticeSession } from "@/lib/daily-practice-session";
import { learnerStorageKey } from "@/lib/learner-profiles";
import { WEEKLY_GOAL_KEY, parseWeeklyGoalJson } from "@/lib/weekly-practice-goal";
import { readSongLibrary, writeSongLibrary } from "@/lib/song-library";
import { setlistEntries, normalizeSetlistEntries } from "@/lib/song-library-next";
import { buildSongTimeline } from "@/lib/song-practice";
import { readCustomGrooves, writeCustomGrooves } from "@/lib/custom-grooves";
import { EAR_CHALLENGE_PACKS_KEY, EAR_HISTORY_KEY, parseEarChallengePack, parseEarChallengePacks, parseEarHistory, type EarChallengePack } from "@/lib/ear-training";
import { mergeSightAttempts, parseSightGoal, parseSightHistory, parseSightTemplates, SIGHT_GOAL_KEY, SIGHT_HISTORY_CHANGED_EVENT, SIGHT_HISTORY_KEY, SIGHT_TEMPLATES_KEY } from "@/lib/sight-reading";

type Backup = ReturnType<typeof parseLocalBackup>;
const TRAINER_ROUTINE_KEY = "drum-hero:trainer-routine:v1";
const TRAINER_CUE_SEQUENCES_KEY = "drum-hero:trainer-cue-sequences:v1";
const PORTABLE_EAR_PACKS_KEY = "drum-hero:portable-ear-training-packs:v1";
const PORTABLE_BAR_SETLISTS_KEY = "drum-hero:portable-bar-setlists:v1";

function portableEarTrainingPacks(profileId: string) {
  const passthrough = (() => { try { const value: unknown = JSON.parse(window.localStorage.getItem(learnerStorageKey(PORTABLE_EAR_PACKS_KEY, profileId)) ?? "[]"); return parsePortableEarTrainingPacks(value) ?? []; } catch { return []; } })();
  const webPacks = parseEarChallengePacks(window.localStorage.getItem(learnerStorageKey(EAR_CHALLENGE_PACKS_KEY, profileId)))
    .filter(pack => pack.items.length >= 1)
    .slice(-100)
    .map(pack => ({
      id: pack.id,
      name: pack.name,
      createdAt: pack.createdAt,
      items: pack.items.map(item => ({
        id: item.pattern.id,
        name: item.pattern.name,
        level: item.level,
        description: item.pattern.description,
        beats: item.pattern.beats,
        subdivision: item.pattern.subdivision,
        defaultBpm: item.pattern.defaultBpm,
        meter: item.meter,
        hits: item.pattern.hits.map(hit => ({ step: hit.step, instrument: hit.instrument, ...(hit.accent ? { accent: true } : {}) })),
        feel: item.feel,
        bars: item.bars,
        style: item.style,
        complexity: item.complexity,
        ...(item.grouping ? { grouping: item.grouping } : {}),
        ...(item.tradition ? { tradition: item.tradition } : {}),
        ...(item.traditionNote ? { traditionNote: item.traditionNote } : {}),
        ...(item.traditionSource ? { traditionSource: item.traditionSource } : {}),
      })),
    }));
  const merged = new Map<string, (typeof webPacks)[number] | (typeof passthrough)[number]>();
  for (const pack of webPacks) merged.set(pack.id, pack);
  for (const raw of passthrough) if (raw && typeof raw === "object" && typeof raw.id === "string" && !merged.has(raw.id)) merged.set(raw.id, raw);
  return [...merged.values()].slice(-100);
}

function portableNotationBarSetlists(library: ReturnType<typeof readSongLibrary>, profileId: string) {
  const allowedRepetitions = new Set([1, 2, 4, 8, 16]);
  const webSetlists = library.setlists.flatMap(plan => {
    const entries = setlistEntries(plan);
    if (!entries.length || entries.length > 100 || entries.some(entry => !entry.sectionId || !entry.partId || !Number.isInteger(entry.bar) || !allowedRepetitions.has(entry.repetitions))) return [];
    return [{
      id: plan.id,
      name: plan.name,
      notes: plan.notes,
      entries: entries.map(entry => ({
        id: entry.id,
        songId: entry.songId,
        sectionId: entry.sectionId!,
        partId: entry.partId!,
        bar: entry.bar!,
        bpm: entry.bpm ?? library.songs.find(song => song.id === entry.songId)?.sections.find(section => section.id === entry.sectionId)?.parts.find(part => part.id === entry.partId)?.bpm ?? library.songs.find(song => song.id === entry.songId)?.bpm ?? 80,
        repetitions: entry.repetitions,
        breakSeconds: entry.breakSeconds,
        countInBeats: entry.countInBeats,
        note: entry.note,
      })),
    }];
  });
  const preserved = (() => {
    try {
      const value: unknown = JSON.parse(window.localStorage.getItem(learnerStorageKey(PORTABLE_BAR_SETLISTS_KEY, profileId)) ?? "[]");
      return parsePortableBarSetlists(value) ?? [];
    } catch { return []; }
  })();
  const merged = new Map<string, PortableBarSetlist>();
  for (const setlist of preserved) merged.set(setlist.id, setlist);
  for (const setlist of webSetlists) merged.set(setlist.id, setlist);
  return [...merged.values()].slice(-100);
}

function webPackFromPortable(pack: NonNullable<PortableProgressTransfer["earTrainingPacks"]>[number]): EarChallengePack | null {
  const rawItems = pack.items.map(item => {
    const meterMatch = item.meter.match(/^(\d+)\/(\d+)$/);
    const beatsPerBar = meterMatch ? Number(meterMatch[1]) * 4 / Number(meterMatch[2]) : 0;
    const bars = item.bars ?? Math.round(item.beats / beatsPerBar);
    const level = ["pulse", "rhythm", "triplet", "groove"].includes(item.level ?? "") ? item.level : item.subdivision % 12 === 0 ? "triplet" : item.subdivision <= 8 ? "pulse" : "rhythm";
    return {
      id: item.id,
      level,
      meter: item.meter,
      feel: ["straight", "swing", "shuffle", "pushed", "laid-back"].includes(item.feel ?? "") ? item.feel : "straight",
      bars,
      style: ["free", "rock", "funk", "clave"].includes(item.style ?? "") ? item.style : "free",
      complexity: [1, 2, 3].includes(item.complexity ?? 0) ? item.complexity : 2,
      ...(item.grouping ? { grouping: item.grouping } : {}),
      ...(item.tradition ? { tradition: item.tradition } : {}),
      ...(item.traditionNote ? { traditionNote: item.traditionNote } : {}),
      ...(item.traditionSource ? { traditionSource: item.traditionSource } : {}),
      pattern: {
        id: item.id,
        name: item.name,
        level: item.level ?? "Beginner",
        description: item.description ?? "A shared rhythm challenge.",
        beats: item.beats,
        subdivision: item.subdivision,
        defaultBpm: item.defaultBpm,
        tempoRange: [40, 200],
        hits: item.hits,
      },
    };
  });
  const payload = parseEarChallengePack(JSON.stringify({ version: 1, name: pack.name, items: rawItems }));
  if (!payload) return null;
  return { id: pack.id, createdAt: pack.createdAt ?? new Date().toISOString(), ...payload };
}

export function DataBackupPanel() {
  const { progress, profileId, replaceProgress } = useProgress();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const progressTransferInput = useRef<HTMLInputElement | null>(null);
  const [backup, setBackup] = useState<Backup | null>(null);
  const [progressTransfer, setProgressTransfer] = useState<PortableProgressTransfer | null>(null);
  const [progressTransferName, setProgressTransferName] = useState("");
  const [includeGuidedSession, setIncludeGuidedSession] = useState(true);
  const [includeWeeklyGoal, setIncludeWeeklyGoal] = useState(true);
  const [includeSongs, setIncludeSongs] = useState(true);
  const [includeGrooves, setIncludeGrooves] = useState(true);
  const [includeTrainer, setIncludeTrainer] = useState(true);
  const [includeEarTraining, setIncludeEarTraining] = useState(true);
  const [includeEarTrainingPacks, setIncludeEarTrainingPacks] = useState(true);
  const [includeSetlists, setIncludeSetlists] = useState(true);
  const [includeDetailedTiming, setIncludeDetailedTiming] = useState(false);
  const [includeEarTrainingOnExport, setIncludeEarTrainingOnExport] = useState(false);
  const [includeSightReading, setIncludeSightReading] = useState(true);
  const [includeSightReadingOnExport, setIncludeSightReadingOnExport] = useState(true);
  const [includeDetailedTimingOnExport, setIncludeDetailedTimingOnExport] = useState(false);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const exportProgressTransfer = async () => {
    const guidedPracticeSession = parseDailyPracticeSession(window.localStorage.getItem(dailySessionStorageKey(profileId)));
    const weeklyGoal = parseWeeklyGoalJson(window.localStorage.getItem(learnerStorageKey(WEEKLY_GOAL_KEY, profileId)));
    const library = readSongLibrary();
    const trainerState = parseTrainerState(window.localStorage.getItem(trainerStorageKey(profileId)));
    const earTraining = includeEarTrainingOnExport ? parseEarHistory(window.localStorage.getItem(learnerStorageKey(EAR_HISTORY_KEY, profileId))).slice(-100) : undefined;
    const sightReading = includeSightReadingOnExport ? {
      attempts: parseSightHistory(window.localStorage.getItem(learnerStorageKey(SIGHT_HISTORY_KEY, profileId))),
      goal: parseSightGoal(window.localStorage.getItem(learnerStorageKey(SIGHT_GOAL_KEY, profileId))) ?? undefined,
      templates: parseSightTemplates(window.localStorage.getItem(learnerStorageKey(SIGHT_TEMPLATES_KEY, profileId)))
    } : undefined;
    const routine = parseSavedTrainerRoutine(window.localStorage.getItem(TRAINER_ROUTINE_KEY));
    const cueSequences = parseSavedTrainerCueSequences(window.localStorage.getItem(TRAINER_CUE_SEQUENCES_KEY));
    const takes = await readTrainerTakes().catch(() => []);
    const coachFeedback = parseTrainerPortableCoachFeedback([
      ...(trainerState.coachFeedback ?? []),
      ...takes.flatMap(take => (take.coachReviews ?? []).map((review, index) => ({
        id: `${take.id}:${review.receivedAt}:${index}`, takeId: take.id,
        patternName: review.patternName, bpm: review.bpm, receivedAt: review.receivedAt, comments: review.comments,
      }))),
    ].slice(-100)) ?? [];
    const trainerPractice = {
      rounds: retainTrainerRoundHistory(trainerState.rounds).map(round => portableTrainerRound(round, includeDetailedTimingOnExport)),
      ...(routine ? { routine } : {}),
      ...(cueSequences.length ? { cueSequences } : {}),
      ...(coachFeedback.length ? { coachFeedback } : {}),
    };
    const data = JSON.stringify(createProgressTransfer(progress, new Date().toISOString(), {
      guidedPracticeSession,
      weeklyGoal,
      personalSongs: library.songs.filter(song => song.bundled !== true),
      customGrooves: readCustomGrooves(),
      trainerPractice,
      earTraining,
      earTrainingPacks: portableEarTrainingPacks(profileId),
      setlists: portableNotationBarSetlists(library, profileId),
      sightReading
    }), null, 2);
    if (new TextEncoder().encode(data).byteLength > PROGRESS_TRANSFER_MAX_BYTES) {
      setMessage("This learning archive is larger than 32 MB. Export fewer personal songs or custom grooves and try again.");
      return;
    }
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `drum-hero-learning-archive-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setProgressTransfer(null);
    const timingNote = includeDetailedTimingOnExport ? "detailed Trainer timing" : "Trainer summaries";
    const earNote = includeEarTrainingOnExport ? "ear-training history" : "no ear-training history";
    setMessage(`Learning archive downloaded with ${timingNote}, ${earNote}, and ${includeSightReadingOnExport ? "sight-reading history" : "no sight-reading history"}. It contains no audio recordings or device calibration.`);
  };

  const chooseProgressTransfer = async (file?: File) => {
    setProgressTransfer(null);
    setProgressTransferName("");
    setIncludeGuidedSession(true);
    setIncludeWeeklyGoal(true);
    setIncludeTrainer(true);
    setIncludeEarTraining(true);
    setIncludeSightReading(true);
    setIncludeDetailedTiming(false);
    if (!file) return;
    if (file.size > PROGRESS_TRANSFER_MAX_BYTES) {
      setMessage("This learning archive is larger than 32 MB.");
      return;
    }
    try {
      const parsed = parseProgressTransfer(await file.text());
      setProgressTransfer(parsed);
      setIncludeGuidedSession(Boolean(parsed.guidedPracticeSession));
      setIncludeWeeklyGoal(Boolean(parsed.weeklyGoal));
      setIncludeSongs(Boolean(parsed.personalSongs?.length));
      setIncludeGrooves(Boolean(parsed.customGrooves?.length));
      setIncludeTrainer(Boolean(parsed.trainerPractice));
      setIncludeEarTraining(Boolean(parsed.earTraining?.length));
      setIncludeEarTrainingPacks(Boolean(parsed.earTrainingPacks?.length));
      setIncludeSetlists(Boolean(parsed.setlists?.length));
      setIncludeSightReading(Boolean(parsed.sightReading));
      setIncludeDetailedTiming(Boolean(parsed.trainerPractice?.rounds.some(round => round.hits?.length)));
      setProgressTransferName(file.name);
      setMessage("Review the learning archive below, then merge it into the active learner profile.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read this learning archive.");
    } finally { if (progressTransferInput.current) progressTransferInput.current.value = ""; }
  };

  const mergeImportedProgress = () => {
    if (!progressTransfer) return;
    const result = mergeProgressTransfer(progress, progressTransfer);
    updateTrainerPreferredBpm(progressTransfer.preferredBpm);
    replaceProgress(result.progress);
    let guidedSessionSaved = false;
    let weeklyGoalSaved = false;
    if (includeGuidedSession && progressTransfer.guidedPracticeSession) {
      try {
        window.localStorage.setItem(dailySessionStorageKey(profileId), JSON.stringify(progressTransfer.guidedPracticeSession));
        window.dispatchEvent(new Event("drum-hero:daily-session-change"));
        guidedSessionSaved = true;
      } catch { /* The rest of the progress can still be merged. */ }
    }
    if (includeWeeklyGoal && progressTransfer.weeklyGoal) {
      try {
        window.localStorage.setItem(learnerStorageKey(WEEKLY_GOAL_KEY, profileId), JSON.stringify(progressTransfer.weeklyGoal));
        window.dispatchEvent(new Event("drum-hero:weekly-goal-change"));
        weeklyGoalSaved = true;
      } catch { /* The rest of the progress can still be merged. */ }
    }
    let importedSongs = 0;
    if (includeSongs && progressTransfer.personalSongs?.length) {
      try {
        const library = readSongLibrary();
        const existing = new Set(library.songs.map(song => song.id));
        const additions = progressTransfer.personalSongs.filter(song => !existing.has(song.id));
        if (additions.length) writeSongLibrary({ ...library, songs: [...library.songs, ...additions] });
        importedSongs = additions.length;
      } catch { /* Progress stays merged if the library is locked or storage is unavailable. */ }
    }
    let importedGrooves = 0;
    if (includeGrooves && progressTransfer.customGrooves?.length) {
      try {
        const current = readCustomGrooves();
        const byId = new Map(current.map(groove => [groove.id, groove]));
        for (const groove of progressTransfer.customGrooves) if (!byId.has(groove.id)) byId.set(groove.id, groove);
        if (writeCustomGrooves([...byId.values()])) importedGrooves = Math.max(0, byId.size - current.length);
      } catch { /* Other archive contents remain usable if custom grooves cannot be saved. */ }
    }
    let importedTrainerRounds = 0;
    let importedCueSequences = 0;
    let importedCoachNotes = 0;
    let importedTimingRecords = 0;
    if (includeTrainer && progressTransfer.trainerPractice) {
      try {
        const incoming = progressTransfer.trainerPractice;
        const key = trainerStorageKey(profileId);
        const current = parseTrainerState(window.localStorage.getItem(key));
        const rounds = new Map(current.rounds.map(round => [round.id, round]));
        for (const round of incoming.rounds) {
          const importedRound = includeDetailedTiming ? round : { ...round, hits: undefined };
          if (includeDetailedTiming && importedRound.hits) importedTimingRecords += importedRound.hits.length;
          const existing = rounds.get(round.id);
          if (!existing) { importedTrainerRounds += 1; rounds.set(round.id, importedRound); }
          else if (existing.summaryOnly === true) rounds.set(round.id, importedRound);
        }
        const feedback = new Map((current.coachFeedback ?? []).map(item => [item.id, item]));
        for (const item of incoming.coachFeedback ?? []) {
          if (!feedback.has(item.id)) importedCoachNotes += 1;
          feedback.set(item.id, item);
        }
        const existingCueSequences = parseSavedTrainerCueSequences(window.localStorage.getItem(TRAINER_CUE_SEQUENCES_KEY));
        let mergedCueSequences = current.cueSequences;
        if (incoming.cueSequences) {
          const existingCueIds = new Set(existingCueSequences.map(item => item.id));
          const byId = new Map(incoming.cueSequences.map(item => [item.id, item]));
          for (const item of existingCueSequences) if (!byId.has(item.id)) byId.set(item.id, item);
          mergedCueSequences = parseTrainerPortableCueSequences([...byId.values()].slice(0, 30)) ?? current.cueSequences;
          importedCueSequences = incoming.cueSequences.filter(item => !existingCueIds.has(item.id)).length;
        }
        const next = {
          ...current,
          rounds: retainTrainerRoundHistory([...rounds.values()]),
          ...(incoming.routine ? { routine: incoming.routine } : {}),
          ...(mergedCueSequences ? { cueSequences: mergedCueSequences } : {}),
          coachFeedback: [...feedback.values()].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).slice(-100),
        };
        window.localStorage.setItem(key, JSON.stringify(next));
        if (incoming.routine) window.localStorage.setItem(TRAINER_ROUTINE_KEY, JSON.stringify(incoming.routine));
        if (incoming.cueSequences) {
          window.localStorage.setItem(TRAINER_CUE_SEQUENCES_KEY, JSON.stringify(mergedCueSequences ?? incoming.cueSequences));
        }
        window.dispatchEvent(new Event("drum-hero:trainer-state-import"));
        window.dispatchEvent(new Event("drum-hero:trainer-library-change"));
      } catch { /* Other archive contents remain usable if Trainer storage is unavailable. */ }
    }
    let importedEarTraining = 0;
    if (includeEarTraining && progressTransfer.earTraining?.length) {
      try {
        const key = learnerStorageKey(EAR_HISTORY_KEY, profileId);
        const existing = parseEarHistory(window.localStorage.getItem(key));
        const byId = new Map(existing.map(result => [result.id, result]));
        for (const result of progressTransfer.earTraining) {
          if (!byId.has(result.id)) importedEarTraining += 1;
          byId.set(result.id, result);
        }
        const results = [...byId.values()].sort((a, b) => a.playedAt.localeCompare(b.playedAt)).slice(-100);
        window.localStorage.setItem(key, JSON.stringify({ version: 1, results }));
        window.dispatchEvent(new Event("drum-hero:ear-training-change"));
      } catch { /* Other archive contents remain usable when ear-training storage is unavailable. */ }
    }
    let importedEarTrainingPacks = 0;
    let skippedEarTrainingPacks = 0;
    if (includeEarTrainingPacks && progressTransfer.earTrainingPacks?.length) {
      try {
        const key = learnerStorageKey(EAR_CHALLENGE_PACKS_KEY, profileId);
        const passthroughKey = learnerStorageKey(PORTABLE_EAR_PACKS_KEY, profileId);
        const current = parseEarChallengePacks(window.localStorage.getItem(key));
        const knownIds = new Set(current.map(pack => pack.id));
        const unsupported: PortableEarTrainingPack[] = [];
        const compatible = progressTransfer.earTrainingPacks.flatMap(pack => {
          const parsed = webPackFromPortable(pack);
          if (!parsed) { skippedEarTrainingPacks += 1; unsupported.push(pack); return []; }
          return [parsed];
        });
        const additions = compatible.filter(pack => !knownIds.has(pack.id));
        const accepted = additions.slice(0, Math.max(0, 20 - current.length));
        importedEarTrainingPacks = accepted.length;
        skippedEarTrainingPacks += additions.length - accepted.length;
        window.localStorage.setItem(key, JSON.stringify({ version: 1, packs: [...current, ...accepted] }));
        const existingRaw = (() => { try { const value: unknown = JSON.parse(window.localStorage.getItem(passthroughKey) ?? "[]"); return parsePortableEarTrainingPacks(value) ?? []; } catch { return []; } })();
        const rawById = new Map<string, PortableEarTrainingPack>();
        for (const pack of [...unsupported, ...existingRaw]) if (pack?.id && !rawById.has(pack.id)) rawById.set(pack.id, pack);
        window.localStorage.setItem(passthroughKey, JSON.stringify([...rawById.values()].slice(0, 100)));
        window.dispatchEvent(new Event("drum-hero:ear-training-packs-change"));
        window.dispatchEvent(new Event("drum-hero:ear-training-change"));
      } catch { skippedEarTrainingPacks = progressTransfer.earTrainingPacks.length; }
    }
    let importedSetlists = 0;
    let preservedSetlists = 0;
    if (includeSetlists && progressTransfer.setlists?.length) {
      try {
        const library = readSongLibrary();
        const knownIds = new Set(library.setlists.map(setlist => setlist.id));
        const unresolved: NonNullable<typeof progressTransfer.setlists> = [];
        const candidates = progressTransfer.setlists.flatMap(setlist => {
          if (knownIds.has(setlist.id)) return [];
          const chartAvailable = setlist.entries.every(entry => {
            const song = library.songs.find(item => item.id === entry.songId);
            const section = song?.sections.find(item => item.id === entry.sectionId);
            const part = section?.parts.find(item => item.id === entry.partId);
            if (!song || !section || !part) return false;
            const bars = buildSongTimeline(song, { sectionId: section.id, partId: part.id, allowUnclippedPart: true }).bars;
            return entry.bar < bars.length;
          });
          if (!chartAvailable) { unresolved.push(setlist); return []; }
          const entries = normalizeSetlistEntries(setlist.entries.map(entry => ({
            ...entry,
            breakSeconds: entry.breakSeconds ?? 0,
            countInBeats: entry.countInBeats ?? 4,
            note: entry.note ?? "",
          })));
          if (!entries) { unresolved.push(setlist); return []; }
          return [{ id: setlist.id, name: setlist.name, songIds: entries.map(entry => entry.songId), notes: setlist.notes ?? "", entries }];
        });
        const capacity = Math.max(0, 100 - library.setlists.length);
        const incoming = candidates.slice(0, capacity);
        const overflowIds = new Set(candidates.slice(capacity).map(setlist => setlist.id));
        unresolved.push(...progressTransfer.setlists.filter(setlist => overflowIds.has(setlist.id)));
        if (incoming.length) writeSongLibrary({ ...library, setlists: [...library.setlists, ...incoming] });
        importedSetlists = incoming.length;
        const passthroughKey = learnerStorageKey(PORTABLE_BAR_SETLISTS_KEY, profileId);
        const currentRaw = (() => {
          try {
            const value: unknown = JSON.parse(window.localStorage.getItem(passthroughKey) ?? "[]");
            return parsePortableBarSetlists(value) ?? [];
          } catch { return []; }
        })();
        const savedIds = new Set([...library.setlists, ...incoming].map(setlist => setlist.id));
        const byId = new Map<string, PortableBarSetlist>();
        for (const setlist of [...unresolved, ...currentRaw]) if (!savedIds.has(setlist.id) && !byId.has(setlist.id)) byId.set(setlist.id, setlist);
        const retained = [...byId.values()].slice(0, 100);
        window.localStorage.setItem(passthroughKey, JSON.stringify(retained));
        preservedSetlists = unresolved.length;
      } catch { /* The rest of the archive remains usable if Song Library storage is unavailable. */ }
    }
    let importedSightAttempts = 0;
    let importedSightTemplates = 0;
    let importedSightGoal = false;
    if (includeSightReading && progressTransfer.sightReading) {
      try {
        const historyKey = learnerStorageKey(SIGHT_HISTORY_KEY, profileId);
        const currentHistory = parseSightHistory(window.localStorage.getItem(historyKey));
        const mergedHistory = mergeSightAttempts(currentHistory, progressTransfer.sightReading.attempts);
        importedSightAttempts = Math.max(0, mergedHistory.length - currentHistory.length);
        window.localStorage.setItem(historyKey, JSON.stringify({ version: 1, attempts: mergedHistory }));
        window.dispatchEvent(new Event(SIGHT_HISTORY_CHANGED_EVENT));
        const templateKey = learnerStorageKey(SIGHT_TEMPLATES_KEY, profileId);
        const currentTemplates = parseSightTemplates(window.localStorage.getItem(templateKey));
        const templatesById = new Map(currentTemplates.map(item => [item.id, item]));
        for (const item of progressTransfer.sightReading.templates ?? []) if (!templatesById.has(item.id)) templatesById.set(item.id, item);
        const mergedTemplates = [...templatesById.values()].slice(-40);
        importedSightTemplates = Math.max(0, mergedTemplates.length - currentTemplates.length);
        window.localStorage.setItem(templateKey, JSON.stringify(mergedTemplates));
        if (progressTransfer.sightReading.goal) {
          window.localStorage.setItem(learnerStorageKey(SIGHT_GOAL_KEY, profileId), JSON.stringify(progressTransfer.sightReading.goal));
          importedSightGoal = true;
        }
      } catch { /* Reading progress can be retried independently if local storage is full. */ }
    }
    setProgressTransfer(null);
    setProgressTransferName("");
    const sessionMessage = includeGuidedSession && progressTransfer.guidedPracticeSession ? guidedSessionSaved ? "Guided session moved. " : "Guided session could not be saved on this device. " : "";
    const goalMessage = includeWeeklyGoal && progressTransfer.weeklyGoal ? weeklyGoalSaved ? "Weekly goal moved. " : "Weekly goal could not be saved on this device. " : "";
    setMessage(`Merged ${result.addedLessons} lesson completions and ${result.addedSessions} practice sessions, added ${importedTrainerRounds} Trainer round summaries, ${importedTimingRecords} detailed timing records, ${importedEarTraining} ear-training results, ${importedEarTrainingPacks} compatible listening packs, ${importedSetlists} notation-bar setlists, ${importedCueSequences} cue sequences, ${importedCoachNotes} coach notes, ${importedSongs} personal songs and ${importedGrooves} custom grooves${includeSightReading ? `, ${importedSightAttempts} sight-reading attempts, ${importedSightTemplates} phrase templates${importedSightGoal ? " and a sight-reading goal" : ""}` : ""}. ${skippedEarTrainingPacks ? `${skippedEarTrainingPacks} listening packs could not fit the web format or learner limit. ` : ""}${preservedSetlists ? `${preservedSetlists} setlists need matching saved song charts or room in the Song Library; they are kept in this learner’s archive for later export. ` : ""}${result.ignoredLessons ? `${result.ignoredLessons} lesson IDs from another app version were skipped. ` : ""}${sessionMessage}${goalMessage}Preferred tempo set to ${progressTransfer.preferredBpm} BPM.`);
  };

  const exportBackup = async () => {
    setBusy(true);
    setMessage("Preparing your backup…");
    try {
      const data = await createLocalBackup();
      const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `drum-hero-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("Backup downloaded. Keep it somewhere safe; it contains your private local practice data and audio.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not create the backup.");
    } finally { setBusy(false); }
  };

  const chooseBackup = async (file?: File) => {
    setBackup(null);
    setFileName("");
    setMessage("");
    if (!file) return;
    if (file.size > 128 * 1024 * 1024) {
      setMessage("This file is larger than the 128 MB restore limit.");
      return;
    }
    try {
      const parsed = parseLocalBackup(await file.text());
      setBackup(parsed);
      setFileName(file.name);
      setMessage(`Ready to restore ${Object.keys(parsed.localStorage).length} local data groups, including ${parsed.trainerRecordings?.length ?? 0} Trainer recordings, ${parsed.songRecordings.length} song recordings and ${parsed.customSamples.length} custom audio samples.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read this backup.");
    } finally { if (fileInput.current) fileInput.current.value = ""; }
  };

  const restore = async () => {
    if (!backup || !window.confirm("Restore this backup? It will replace the Drum Hero data currently stored in this browser.")) return;
    setBusy(true);
    setMessage("Restoring your backup…");
    try {
      await restoreLocalBackup(backup);
      window.location.reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not restore this backup.");
      setBusy(false);
    }
  };

  return <section id="data-backup" className="data-backup card" aria-labelledby="data-backup-heading">
    <div><span className="eyebrow">Your data</span><h2 id="data-backup-heading">Back up or move your work</h2><p>Save lessons, practice history, Trainer settings, custom grooves, songs, local samples, and saved song takes and reference audio in one file. The downloaded file is not password-protected, so store and share it carefully.</p></div>
    <details className="portable-progress-transfer">
      <summary>Move a learning archive between web and iOS</summary>
      <p>The archive includes completed lessons, recent scored practice summaries, Trainer round summaries, a personal routine, saved cue sequences, coach feedback notes, best scores, preferred tempo, this profile’s weekly goal and guided session, personal Song Library songs, custom grooves, compatible score-based listening packs, exact-bar Song Library setlists, and sight-reading attempts, goal, and saved phrase templates. Ear-training history and detailed Trainer timing are optional. Web exports include setlists with up to 100 entries when every entry points to a saved song part and bar and uses a supported repetition count (1, 2, 4, 8, or 16). Progress merges into the currently active learner profile; songs, grooves, and reading records with matching IDs are kept. A saved guided session stays paused until resumed. Audio recordings, account credentials, and device-specific calibration remain local; full recovery backups are platform-specific.</p>
      <div className="backup-review" aria-label="Optional learning archive details">
        <label><input type="checkbox" checked={includeEarTrainingOnExport} onChange={(event) => setIncludeEarTrainingOnExport(event.target.checked)} /> Include this learner’s last 100 ear-training results.</label>
        <label><input type="checkbox" checked={includeDetailedTimingOnExport} onChange={(event) => setIncludeDetailedTimingOnExport(event.target.checked)} /> Include up to 600 hit-timing records for each exported Trainer round.</label>
        <label><input type="checkbox" checked={includeSightReadingOnExport} onChange={(event) => setIncludeSightReadingOnExport(event.target.checked)} /> Include this learner’s sight-reading history, goal, and up to 40 saved phrase templates.</label>
        <small>These detailed results can show musical timing and error locations. Review the file before sharing it.</small>
      </div>
      <div className="data-backup-actions">
        <button type="button" className="button-secondary" onClick={() => void exportProgressTransfer()}>Export learning archive</button>
        <input ref={progressTransferInput} type="file" accept=".json,application/json" aria-label="Choose a Drum Hero learning archive" onChange={(event) => void chooseProgressTransfer(event.currentTarget.files?.[0])} />
        <button type="button" className="button-secondary" onClick={() => progressTransferInput.current?.click()}>Choose learning archive</button>
      </div>
      {progressTransfer && <div className="backup-review" aria-label="Learning archive review">
        <h3>Review {progressTransferName}</h3>
        <p>{progressTransfer.completedLessons.length} lesson completions · {progressTransfer.practiceSessions.length} practice sessions · {progressTransfer.trainerPractice?.rounds.length ?? 0} Trainer rounds · {progressTransfer.earTraining?.length ?? 0} ear-training results · {progressTransfer.earTrainingPacks?.length ?? 0} listening packs · {progressTransfer.setlists?.length ?? 0} notation-bar setlists · {progressTransfer.trainerPractice?.rounds.reduce((count, round) => count + (round.hits?.length ?? 0), 0) ?? 0} detailed timing records · {progressTransfer.trainerPractice?.cueSequences?.length ?? 0} cue sequences · {progressTransfer.trainerPractice?.coachFeedback?.length ?? 0} coach notes · {progressTransfer.sightReading?.attempts.length ?? 0} sight-reading attempts · {progressTransfer.sightReading?.templates?.length ?? 0} phrase templates · {Object.keys(progressTransfer.bestScores).length} best scores · {progressTransfer.personalSongs?.length ?? 0} personal songs · {progressTransfer.customGrooves?.length ?? 0} custom grooves · preferred tempo {progressTransfer.preferredBpm} BPM.</p>
        {progressTransfer.guidedPracticeSession && <p>Guided session: {progressTransfer.guidedPracticeSession.completedStepIds.length} completed · {progressTransfer.guidedPracticeSession.skippedStepIds.length} skipped · {progressTransfer.guidedPracticeSession.steps.length} steps.</p>}
        {progressTransfer.weeklyGoal && <p>Weekly goal: {progressTransfer.weeklyGoal.target} {progressTransfer.weeklyGoal.type === "days" ? "practice days" : progressTransfer.weeklyGoal.type === "lessons" ? "lesson completions" : `${progressTransfer.weeklyGoal.focus} sessions`}.</p>}
        <p>This will merge into the active learner profile. Existing lessons and sessions are kept; duplicate session IDs are updated, and history is capped at 50 sessions.</p>
        {progressTransfer.guidedPracticeSession && <label><input type="checkbox" checked={includeGuidedSession} onChange={(event) => setIncludeGuidedSession(event.target.checked)} /> Replace the active profile’s saved guided session with this paused session.</label>}
        {progressTransfer.weeklyGoal && <label><input type="checkbox" checked={includeWeeklyGoal} onChange={(event) => setIncludeWeeklyGoal(event.target.checked)} /> Replace the active profile’s weekly goal with this goal.</label>}
        {progressTransfer.personalSongs?.length ? <label><input type="checkbox" checked={includeSongs} onChange={(event) => setIncludeSongs(event.target.checked)} /> Add personal songs with new IDs to the shared Song Library.</label> : null}
        {progressTransfer.customGrooves?.length ? <label><input type="checkbox" checked={includeGrooves} onChange={(event) => setIncludeGrooves(event.target.checked)} /> Add custom grooves with new IDs to this device.</label> : null}
        {progressTransfer.trainerPractice && <label><input type="checkbox" checked={includeTrainer} onChange={(event) => setIncludeTrainer(event.target.checked)} /> Merge Trainer summaries, routine, cue sequences, and coach notes. Local calibration and recordings stay on this device.</label>}
        {progressTransfer.trainerPractice?.rounds.some(round => round.hits?.length) && <label><input type="checkbox" checked={includeDetailedTiming} onChange={(event) => setIncludeDetailedTiming(event.target.checked)} /> Include the detailed Trainer timing records shown above.</label>}
        {progressTransfer.earTraining?.length ? <label><input type="checkbox" checked={includeEarTraining} onChange={(event) => setIncludeEarTraining(event.target.checked)} /> Merge ear-training results into the active learner profile.</label> : null}
        {progressTransfer.earTrainingPacks?.length ? <label><input type="checkbox" checked={includeEarTrainingPacks} onChange={(event) => setIncludeEarTrainingPacks(event.target.checked)} /> Add compatible score-based listening packs here; keep other packs in this learner’s archive for later export.</label> : null}
        {progressTransfer.setlists?.length ? <label><input type="checkbox" checked={includeSetlists} onChange={(event) => setIncludeSetlists(event.target.checked)} /> Add notation-bar setlists that match saved song charts; keep other setlists in this learner’s archive for later export.</label> : null}
        {progressTransfer.sightReading && <label><input type="checkbox" checked={includeSightReading} onChange={(event) => setIncludeSightReading(event.target.checked)} /> Merge sight-reading history, saved phrase templates, and the optional goal into the active learner profile.</label>}
        <button type="button" className="button" onClick={mergeImportedProgress}>Merge reviewed progress</button>
        <button type="button" className="button-secondary" onClick={() => { setProgressTransfer(null); setProgressTransferName(""); setMessage("Progress transfer cancelled."); }}>Cancel</button>
      </div>}
    </details>
    <div className="data-backup-actions">
      <button type="button" className="button" onClick={() => void exportBackup()} disabled={busy}>{busy ? "Working…" : "Download full backup"}</button>
      <div className="data-backup-restore">
        <input ref={fileInput} type="file" accept=".json,application/json" aria-label="Choose a Drum Hero backup file" onChange={(event) => void chooseBackup(event.currentTarget.files?.[0])} />
        <button type="button" className="button-secondary" onClick={() => fileInput.current?.click()} disabled={busy}>Choose backup to restore</button>
        {backup && <button type="button" className="button" onClick={() => void restore()} disabled={busy}>Restore {fileName}</button>}
      </div>
    </div>
    <ProfileDataScope />
    <AudioStorageManager />
    <p className="data-backup-message" role="status">{message || "Restore replaces the Drum Hero data in this browser. Export a backup first if you want to keep both copies."}</p>
  </section>;
}
