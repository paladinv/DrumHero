"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { EAR_GROOVE_LESSONS } from "@/lib/ear-training";
import { getSongCloudClient } from "@/lib/song-cloud";
import { TrainerNotationView } from "@/components/TrainerNotationView";
import styles from "./EarTrainingClassroomLive.module.css";

type LivePresence = { instanceId: string; userId: string; displayName: string; isTeacher: boolean; lessonId: string | null; bpm: number; updatedAt: number };
type LiveCue = { lessonId: string; bpm: number; startedAt: number; teacherName: string };
type Channel = NonNullable<ReturnType<NonNullable<ReturnType<typeof getSongCloudClient>>["channel"]>>;

function validCue(value: unknown): value is LiveCue {
  if (!value || typeof value !== "object") return false;
  const cue = value as Partial<LiveCue>;
  return typeof cue.lessonId === "string" && EAR_GROOVE_LESSONS.some(lesson => lesson.id === cue.lessonId)
    && Number.isInteger(cue.bpm) && Number(cue.bpm) >= 40 && Number(cue.bpm) <= 200
    && Number.isFinite(cue.startedAt) && typeof cue.teacherName === "string" && cue.teacherName.length <= 60;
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
    && Number.isFinite(presence.updatedAt);
}

export function EarTrainingClassroomLive({ classroomId, autoJoin = false }: { classroomId: string; autoJoin?: boolean }) {
  const [joined, setJoined] = useState(autoJoin);
  const [connected, setConnected] = useState(false);
  const [isTeacher, setIsTeacher] = useState(false);
  const [displayName, setDisplayName] = useState("Drummer");
  const [participants, setParticipants] = useState<LivePresence[]>([]);
  const [cue, setCue] = useState<LiveCue | null>(null);
  const [selectedLesson, setSelectedLesson] = useState(EAR_GROOVE_LESSONS[0]!.id);
  const [bpm, setBpm] = useState(84);
  const [message, setMessage] = useState("");
  const instanceId = useRef(crypto.randomUUID());
  const channelRef = useRef<Channel | null>(null);
  const profileRef = useRef({ userId: "", displayName: "Drummer", isTeacher: false, lessonId: null as string | null, bpm: 84 });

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
      profileRef.current = { userId: user.id, displayName: name, isTeacher: owner, lessonId: null, bpm: 84 };
      setIsTeacher(owner); setDisplayName(name);
      const next = client.channel(`drum-ear-classroom:${classroomId}`, { config: { private: true, presence: { key: instanceId.current }, broadcast: { ack: true, self: false } } });
      channel = next; channelRef.current = next;
      const syncPresence = () => {
        const state = next.presenceState() as Record<string, Array<Partial<LivePresence>>>;
        const rows = Object.values(state).flat().filter(validPresence);
        setParticipants(rows);
        const leader = rows.find(item => item.isTeacher && item.lessonId);
        if (leader && EAR_GROOVE_LESSONS.some(lesson => lesson.id === leader.lessonId)) {
          setCue({ lessonId: leader.lessonId!, bpm: leader.bpm, startedAt: leader.updatedAt, teacherName: leader.displayName });
        } else if (!leader) setCue(null);
      };
      next.on("presence", { event: "sync" }, syncPresence);
      next.on("broadcast", { event: "lesson-cue" }, event => {
        const payload = event.payload as { cue?: unknown; senderId?: unknown } | undefined;
        if (payload?.senderId === instanceId.current) return;
        if (payload?.cue === null) setCue(null);
        else if (validCue(payload?.cue)) setCue(payload.cue);
      });
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error("Classroom live room timed out. Apply the classroom Realtime migration and try again.")), 12_000);
        next.subscribe(async status => {
          if (status === "SUBSCRIBED") {
            clearTimeout(timeout);
            const current = profileRef.current;
            const result = await next.track({ instanceId: instanceId.current, userId: current.userId, displayName: current.displayName, isTeacher: current.isTeacher, lessonId: current.lessonId, bpm: current.bpm, updatedAt: Date.now() } satisfies LivePresence);
            if (result !== "ok") { reject(new Error("The classroom room connected but could not publish presence.")); return; }
            if (active) { setConnected(true); setMessage("Connected. The room shares names, presence, and lesson cues only."); syncPresence(); }
            resolve();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            clearTimeout(timeout); reject(new Error("Could not join the private classroom room. Apply supabase/migrations/202611290001_ear_training_classroom_live.sql, then try again."));
          }
        });
      });
    };
    void connect().catch(error => {
      if (active) { setConnected(false); setMessage(error instanceof Error ? error.message : "The classroom practice room could not connect."); }
      if (channel) void channel.untrack().catch(() => undefined).finally(() => getSongCloudClient()?.removeChannel(channel!));
    });
    return () => {
      active = false; setConnected(false); setParticipants([]); setCue(null);
      if (channelRef.current === channel) channelRef.current = null;
      if (channel) void channel.untrack().catch(() => undefined).finally(() => getSongCloudClient()?.removeChannel(channel!));
    };
  }, [classroomId, joined]);

  const publishCue = async (nextCue: LiveCue | null) => {
    const channel = channelRef.current;
    if (!channel || !isTeacher) return;
    const current = profileRef.current;
    current.lessonId = nextCue?.lessonId ?? null;
    current.bpm = nextCue?.bpm ?? bpm;
    const tracked = await channel.track({ instanceId: instanceId.current, userId: current.userId, displayName: current.displayName, isTeacher: true, lessonId: current.lessonId, bpm: current.bpm, updatedAt: nextCue?.startedAt ?? Date.now() } satisfies LivePresence);
    if (tracked !== "ok") { setMessage("Your lesson cue could not be shared. Check the connection and try again."); return; }
    setCue(nextCue);
    const result = await channel.send({ type: "broadcast", event: "lesson-cue", payload: { senderId: instanceId.current, cue: nextCue } });
    setMessage(result === "ok" ? nextCue ? "Lesson cue shared with connected classroom members." : "The live lesson has ended." : "The lesson cue could not be sent. Check the connection and try again.");
  };

  const lesson = cue ? EAR_GROOVE_LESSONS.find(item => item.id === cue.lessonId) : undefined;
  const sessionHref = lesson ? `/ear-training?lesson=${encodeURIComponent(lesson.id)}&classroomLive=${encodeURIComponent(classroomId)}` : null;
  return <section className={styles.panel} aria-label="Live classroom rhythm practice">
    <div className={styles.heading}><div><strong>Live rhythm practice</strong><p>Join your classroom to see who is practicing and follow the same teacher-selected groove notation.</p></div><button type="button" className="button-secondary" onClick={() => { setMessage(""); setJoined(value => !value); }}>{joined ? "Leave room" : "Join live room"}</button></div>
    {joined ? <>
      <p role="status" aria-live="polite">{message || (connected ? "Connected to the classroom practice room." : "Connecting to the private classroom room…")}</p>
      {connected ? <>
        <p className={styles.presenceLine}><strong>{participants.length}</strong> {participants.length === 1 ? "member" : "members"} in the room · you are {isTeacher ? "the teacher" : displayName}</p>
        {participants.length ? <ul className={styles.participants}>{participants.map(item => <li key={item.instanceId}><span>{item.displayName}{item.isTeacher ? " · teacher" : ""}</span><small>{item.lessonId ? "following the live lesson" : "in the room"}</small></li>)}</ul> : null}
        {isTeacher ? <div className={styles.controls}><label>Lesson notation<select value={selectedLesson} onChange={event => { setSelectedLesson(event.target.value); const selected = EAR_GROOVE_LESSONS.find(item => item.id === event.target.value); if (selected) setBpm(selected.pattern.defaultBpm); }}>{EAR_GROOVE_LESSONS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Tempo · {bpm} BPM<input type="range" min={40} max={140} value={bpm} onChange={event => setBpm(Number(event.target.value))} /></label><button type="button" onClick={() => void publishCue({ lessonId: selectedLesson, bpm, startedAt: Date.now(), teacherName: displayName })}>Share lesson cue</button>{cue ? <button type="button" className="button-secondary" onClick={() => void publishCue(null)}>End live cue</button> : null}</div> : null}
      </> : null}
      {lesson && sessionHref ? <div className={styles.cue}><div><strong>{lesson.name} · {cue!.bpm} BPM</strong><p>{lesson.concept}</p></div><TrainerNotationView pattern={lesson.pattern} meter={lesson.meter} showRhythmStems /><Link className="button" href={sessionHref}>Open shared notation and practice</Link></div> : connected ? <p>No live lesson cue yet. The teacher can choose a groove and share its notation here.</p> : null}
    </> : <small>Opening the room is optional. No microphone audio or individual hit timing is sent.</small>}
  </section>;
}
