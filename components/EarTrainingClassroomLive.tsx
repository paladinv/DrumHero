"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { EAR_GROOVE_LESSONS } from "@/lib/ear-training";
import { getSongCloudClient } from "@/lib/song-cloud";
import { TrainerNotationView } from "@/components/TrainerNotationView";
import styles from "./EarTrainingClassroomLive.module.css";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type EarClassroomRound = { sessionId: string; lessonId: string; bpm: number; startedAt: number; teacherName: string };
export type EarClassroomLatestResult = { id: string; score: number; playedAt: string; lessonId?: string };
type LivePresence = {
  instanceId: string;
  userId: string;
  displayName: string;
  isTeacher: boolean;
  lessonId: string | null;
  bpm: number;
  updatedAt: number;
  roundSessionId?: string | null;
  roundStartedAt?: number | null;
};
type LiveCue = Omit<EarClassroomRound, "sessionId"> & { sessionId?: string };
type RoundScore = { participantId: string; score: number };
type Channel = NonNullable<ReturnType<NonNullable<ReturnType<typeof getSongCloudClient>>["channel"]>>;

function validCue(value: unknown): value is LiveCue {
  if (!value || typeof value !== "object") return false;
  const cue = value as Partial<LiveCue>;
  return typeof cue.lessonId === "string" && EAR_GROOVE_LESSONS.some(lesson => lesson.id === cue.lessonId)
    && Number.isInteger(cue.bpm) && Number(cue.bpm) >= 40 && Number(cue.bpm) <= 200
    && Number.isFinite(cue.startedAt) && typeof cue.teacherName === "string" && cue.teacherName.length <= 60
    && (cue.sessionId === undefined || typeof cue.sessionId === "string" && UUID.test(cue.sessionId));
}

function validPresence(value: unknown): value is LivePresence {
  if (!value || typeof value !== "object") return false;
  const presence = value as Partial<LivePresence>;
  return typeof presence.instanceId === "string" && presence.instanceId.length <= 64
    && typeof presence.userId === "string" && presence.userId.length <= 64
    && typeof presence.displayName === "string" && presence.displayName.length > 0 && presence.displayName.length <= 60
    && typeof presence.isTeacher === "boolean"
    && (presence.lessonId === null || typeof presence.lessonId === "string" && EAR_GROOVE_LESSONS.some(lesson => lesson.id === presence.lessonId))
    && Number.isInteger(presence.bpm) && Number(presence.bpm) >= 40 && Number(presence.bpm) <= 200
    && Number.isFinite(presence.updatedAt)
    && (presence.roundSessionId === undefined || presence.roundSessionId === null || typeof presence.roundSessionId === "string" && UUID.test(presence.roundSessionId))
    && (presence.roundStartedAt === undefined || presence.roundStartedAt === null || Number.isFinite(presence.roundStartedAt));
}

export function EarTrainingClassroomLive({
  classroomId,
  autoJoin = false,
  onRoundStart,
  latestResult,
}: {
  classroomId: string;
  autoJoin?: boolean;
  onRoundStart?: (round: EarClassroomRound) => void;
  latestResult?: EarClassroomLatestResult | null;
}) {
  const [joined, setJoined] = useState(autoJoin);
  const [connected, setConnected] = useState(false);
  const [isTeacher, setIsTeacher] = useState(false);
  const [displayName, setDisplayName] = useState("Drummer");
  const [participants, setParticipants] = useState<LivePresence[]>([]);
  const [cue, setCue] = useState<LiveCue | null>(null);
  const [selectedLesson, setSelectedLesson] = useState(EAR_GROOVE_LESSONS[0]!.id);
  const [bpm, setBpm] = useState(84);
  const [message, setMessage] = useState("");
  const [roomScores, setRoomScores] = useState<RoundScore[]>([]);
  const [clockNow, setClockNow] = useState<number | null>(null);
  const [sharedRoundId, setSharedRoundId] = useState<string | null>(null);
  const instanceId = useRef(crypto.randomUUID());
  const channelRef = useRef<Channel | null>(null);
  const cueRef = useRef<LiveCue | null>(null);
  const onRoundStartRef = useRef(onRoundStart);
  const handledRoundIds = useRef(new Set<string>());
  const sharedRoundIds = useRef(new Set<string>());
  const roundParticipantIds = useRef(new Map<string, string>());
  const scoresByParticipant = useRef(new Map<string, number>());
  const profileRef = useRef({ userId: "", displayName: "Drummer", isTeacher: false, lessonId: null as string | null, bpm: 84, roundSessionId: null as string | null, roundStartedAt: null as number | null });

  useEffect(() => { onRoundStartRef.current = onRoundStart; }, [onRoundStart]);

  const applyCue = (nextCue: LiveCue | null) => {
    if (cueRef.current?.sessionId !== nextCue?.sessionId) {
      scoresByParticipant.current.clear();
      setRoomScores([]);
      setSharedRoundId(null);
    }
    cueRef.current = nextCue;
    setCue(nextCue);
  };

  const notifyRoundStart = (round: LiveCue) => {
    if (!round.sessionId || round.startedAt < Date.now() - 1_000 || round.startedAt > Date.now() + 30_000 || handledRoundIds.current.has(round.sessionId)) return;
    handledRoundIds.current.add(round.sessionId);
    while (handledRoundIds.current.size > 30) handledRoundIds.current.delete(handledRoundIds.current.values().next().value!);
    onRoundStartRef.current?.({ ...round, sessionId: round.sessionId });
  };

  const addRoundScore = (participantId: string, score: number) => {
    scoresByParticipant.current.set(participantId, score);
    setRoomScores([...scoresByParticipant.current.entries()].map(([id, value]) => ({ participantId: id, score: value })));
  };

  useEffect(() => {
    if (!joined || !classroomId) return;
    let active = true;
    let channel: Channel | null = null;
    const connect = async () => {
      const client = getSongCloudClient();
      if (!client) throw new Error("Sign-in is not configured for this app.");
      const [{ data: userData }, roomResult] = await Promise.all([
        client.auth.getUser(),
        client.from("drum_classrooms").select("id,name,owner_id").eq("id", classroomId).maybeSingle(),
      ]);
      const user = userData.user;
      if (!user) throw new Error("Sign in from the Progress page before joining a classroom practice room.");
      if (roomResult.error) throw roomResult.error;
      if (!roomResult.data) throw new Error("This account is not a member of that classroom.");
      const owner = roomResult.data.owner_id === user.id;
      const { data: membership, error: membershipError } = await client.from("drum_classroom_memberships")
        .select("display_name").eq("classroom_id", classroomId).eq("user_id", user.id).maybeSingle();
      if (membershipError) throw membershipError;
      if (!owner && !membership) throw new Error("This account is not a member of that classroom.");
      const name = owner ? "Teacher" : String(membership?.display_name ?? "Learner").slice(0, 60);
      if (!active) return;
      profileRef.current = { userId: user.id, displayName: name, isTeacher: owner, lessonId: null, bpm: 84, roundSessionId: null, roundStartedAt: null };
      setIsTeacher(owner); setDisplayName(name);
      const next = client.channel(`drum-ear-classroom:${classroomId}`, { config: { private: true, presence: { key: instanceId.current }, broadcast: { ack: true, self: false } } });
      channel = next; channelRef.current = next;
      const syncPresence = () => {
        const state = next.presenceState() as Record<string, Array<Partial<LivePresence>>>;
        const rows = Object.values(state).flat().filter(validPresence);
        setParticipants(rows);
        const leader = rows.find(item => item.isTeacher && item.lessonId);
        if (leader?.lessonId) {
          const liveCue: LiveCue = {
            lessonId: leader.lessonId,
            bpm: leader.bpm,
            startedAt: leader.roundStartedAt ?? leader.updatedAt,
            teacherName: leader.displayName,
            ...(leader.roundSessionId ? { sessionId: leader.roundSessionId } : {}),
          };
          applyCue(liveCue);
          notifyRoundStart(liveCue);
        } else if (!leader) applyCue(null);
      };
      next.on("presence", { event: "sync" }, syncPresence);
      next.on("broadcast", { event: "lesson-cue" }, event => {
        const payload = event.payload as { cue?: unknown; senderId?: unknown } | undefined;
        if (payload?.senderId === instanceId.current) return;
        if (payload?.cue === null) applyCue(null);
        else if (validCue(payload?.cue)) {
          applyCue(payload.cue);
          notifyRoundStart(payload.cue);
        }
      });
      next.on("broadcast", { event: "round-start" }, event => {
        const payload = event.payload as { round?: unknown; senderId?: unknown } | undefined;
        if (payload?.senderId === instanceId.current || !validCue(payload?.round)) return;
        applyCue(payload.round);
        notifyRoundStart(payload.round);
      });
      next.on("broadcast", { event: "round-result" }, event => {
        const payload = event.payload as { sessionId?: unknown; participantId?: unknown; score?: unknown } | undefined;
        if (!payload || payload.sessionId !== cueRef.current?.sessionId || typeof payload.participantId !== "string" || !UUID.test(payload.participantId)
          || typeof payload.score !== "number" || !Number.isInteger(payload.score) || payload.score < 0 || payload.score > 100) return;
        addRoundScore(payload.participantId, Number(payload.score));
      });
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error("Classroom live room timed out. Apply the classroom Realtime migration and try again.")), 12_000);
        next.subscribe(async status => {
          if (status === "SUBSCRIBED") {
            clearTimeout(timeout);
            const current = profileRef.current;
            const result = await next.track({ instanceId: instanceId.current, userId: current.userId, displayName: current.displayName, isTeacher: current.isTeacher, lessonId: current.lessonId, bpm: current.bpm, updatedAt: Date.now(), roundSessionId: current.roundSessionId, roundStartedAt: current.roundStartedAt } satisfies LivePresence);
            if (result !== "ok") { reject(new Error("The classroom room connected but could not publish presence.")); return; }
            if (active) { setConnected(true); setMessage("Connected. Names and presence are visible; scores are shared only when you choose."); syncPresence(); }
            resolve();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            clearTimeout(timeout); reject(new Error("Could not join the private classroom room. Apply supabase/migrations/202611170005_classroom_groups.sql, supabase/migrations/202611290001_ear_training_classroom_live.sql, and supabase/migrations/202612020001_ear_training_classroom_round_results.sql in order, then try again."));
          }
        });
      });
    };
    void connect().catch(error => {
      if (active) { setConnected(false); setMessage(error instanceof Error ? error.message : "The classroom practice room could not connect."); }
      if (channel) void channel.untrack().catch(() => undefined).finally(() => getSongCloudClient()?.removeChannel(channel!));
    });
    return () => {
      active = false; setConnected(false); setParticipants([]); applyCue(null);
      if (channelRef.current === channel) channelRef.current = null;
      if (channel) void channel.untrack().catch(() => undefined).finally(() => getSongCloudClient()?.removeChannel(channel!));
    };
  }, [classroomId, joined]);

  useEffect(() => {
    if (!joined || !cue?.sessionId) return;
    const timer = window.setInterval(() => setClockNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [joined, cue?.sessionId]);

  const publishCue = async (nextCue: LiveCue | null) => {
    const channel = channelRef.current;
    if (!channel || !isTeacher) return;
    const current = profileRef.current;
    current.lessonId = nextCue?.lessonId ?? null;
    current.bpm = nextCue?.bpm ?? bpm;
    current.roundSessionId = nextCue?.sessionId ?? null;
    current.roundStartedAt = nextCue?.sessionId ? nextCue.startedAt : null;
    const tracked = await channel.track({ instanceId: instanceId.current, userId: current.userId, displayName: current.displayName, isTeacher: true, lessonId: current.lessonId, bpm: current.bpm, updatedAt: nextCue?.startedAt ?? Date.now(), roundSessionId: current.roundSessionId, roundStartedAt: current.roundStartedAt } satisfies LivePresence);
    if (tracked !== "ok") { setMessage("Your lesson cue could not be shared. Check the connection and try again."); return; }
    applyCue(nextCue);
    const cueSent = await channel.send({ type: "broadcast", event: "lesson-cue", payload: { senderId: instanceId.current, cue: nextCue } });
    const roundSent = nextCue?.sessionId
      ? await channel.send({ type: "broadcast", event: "round-start", payload: { senderId: instanceId.current, round: nextCue } })
      : "ok";
    const sent = cueSent === "ok" && roundSent === "ok";
    if (sent && nextCue?.sessionId) notifyRoundStart(nextCue);
    setMessage(sent ? nextCue ? nextCue.sessionId ? "Synchronized round scheduled. Everyone in the room can hear the same count-in." : "Lesson cue shared with connected classroom members." : "The live lesson has ended." : "The lesson cue could not be sent. Check the connection and try again.");
  };

  const shareLatestResult = async () => {
    const channel = channelRef.current;
    const currentCue = cueRef.current;
    if (!channel || !currentCue?.sessionId || !latestResult || latestResult.lessonId !== currentCue.lessonId || sharedRoundIds.current.has(currentCue.sessionId)) return;
    const participantId = roundParticipantIds.current.get(currentCue.sessionId) ?? crypto.randomUUID();
    roundParticipantIds.current.set(currentCue.sessionId, participantId);
    while (roundParticipantIds.current.size > 100) roundParticipantIds.current.delete(roundParticipantIds.current.keys().next().value!);
    const payload = { sessionId: currentCue.sessionId, participantId, score: latestResult.score };
    sharedRoundIds.current.add(currentCue.sessionId);
    addRoundScore(payload.participantId, payload.score);
    const sent = await channel.send({ type: "broadcast", event: "round-result", payload });
    if (sent !== "ok") {
      sharedRoundIds.current.delete(currentCue.sessionId);
      setSharedRoundId(null);
      scoresByParticipant.current.delete(payload.participantId);
      setRoomScores([...scoresByParticipant.current.entries()].map(([participantId, score]) => ({ participantId, score })));
      setMessage("Your score could not be shared. Try again when the room connection is restored.");
    } else { setSharedRoundId(currentCue.sessionId); setMessage("Your score was added to this round’s anonymous class summary."); }
  };

  const lesson = cue ? EAR_GROOVE_LESSONS.find(item => item.id === cue.lessonId) : undefined;
  const sessionHref = lesson ? `/ear-training?lesson=${encodeURIComponent(lesson.id)}&bpm=${cue!.bpm}&classroomLive=${encodeURIComponent(classroomId)}` : null;
  const secondsToRound = cue?.sessionId && clockNow !== null ? Math.max(0, Math.ceil((cue.startedAt - clockNow) / 1000)) : null;
  const canShare = Boolean(cue?.sessionId && latestResult && latestResult.lessonId === cue.lessonId && sharedRoundId !== cue.sessionId);
  const averageRoomScore = roomScores.length ? Math.round(roomScores.reduce((sum, item) => sum + item.score, 0) / roomScores.length) : 0;

  return <section className={styles.panel} aria-label="Live classroom rhythm practice">
    <div className={styles.heading}><div><strong>Live rhythm practice</strong><p>Join your classroom to see who is practicing and follow the same teacher-selected groove notation.</p></div><button type="button" className="button-secondary" onClick={() => { setMessage(""); setJoined(value => !value); }}>{joined ? "Leave room" : "Join live room"}</button></div>
    {joined ? <>
      <p role="status" aria-live="polite">{message || (connected ? "Connected to the classroom practice room." : "Connecting to the private classroom room…")}</p>
      {connected ? <>
        <p className={styles.presenceLine}><strong>{participants.length}</strong> {participants.length === 1 ? "member" : "members"} in the room · you are {isTeacher ? "the teacher" : displayName}</p>
        {participants.length ? <ul className={styles.participants}>{participants.map(item => <li key={item.instanceId}><span>{item.displayName}{item.isTeacher ? " · teacher" : ""}</span><small>{item.lessonId ? "following the live lesson" : "in the room"}</small></li>)}</ul> : null}
        {isTeacher ? <div className={styles.controls}><label>Lesson notation<select value={selectedLesson} onChange={event => { setSelectedLesson(event.target.value); const selected = EAR_GROOVE_LESSONS.find(item => item.id === event.target.value); if (selected) setBpm(selected.pattern.defaultBpm); }}>{EAR_GROOVE_LESSONS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Tempo · {bpm} BPM<input type="range" min={40} max={140} value={bpm} onChange={event => setBpm(Number(event.target.value))} /></label><button type="button" onClick={() => void publishCue({ lessonId: selectedLesson, bpm, startedAt: Date.now(), teacherName: displayName })}>Share lesson cue</button><button type="button" onClick={() => void publishCue({ sessionId: crypto.randomUUID(), lessonId: selectedLesson, bpm, startedAt: Date.now() + 15_000, teacherName: displayName })}>Start synchronized round · 15s</button>{cue ? <button type="button" className="button-secondary" onClick={() => void publishCue(null)}>End live cue</button> : null}</div> : null}
      </> : null}
      {cue?.sessionId && secondsToRound !== null ? <div className={styles.roundStatus} role="status" aria-live="polite">{secondsToRound ? `Synchronized round starts in ${secondsToRound} seconds.` : "Synchronized round is underway."}</div> : null}
      {lesson && sessionHref ? <div className={styles.cue}><div><strong>{lesson.name} · {cue!.bpm} BPM</strong><p>{lesson.concept}</p></div><TrainerNotationView pattern={lesson.pattern} meter={lesson.meter} showRhythmStems /><Link className="button" href={sessionHref}>Open shared notation and practice</Link>{cue?.sessionId ? <><p className={styles.privacyNote}>Sharing a score is optional. The score summary shows only a count and average and does not include names, hit timing, or audio.</p>{roomScores.length ? <p className={styles.scoreSummary} aria-live="polite">{roomScores.length} anonymous {roomScores.length === 1 ? "score" : "scores"} · class average {averageRoomScore}%</p> : <p className={styles.scoreSummary}>No scores shared yet.</p>}{canShare ? <button type="button" className="button-secondary" onClick={() => void shareLatestResult()}>Share my score anonymously</button> : null}</> : null}</div> : connected ? <p>No live lesson cue yet. The teacher can choose a groove and share its notation here.</p> : null}
    </> : <small>Opening the room is optional. No microphone audio or individual hit timing is sent.</small>}
  </section>;
}
