# Cross-platform transfer and sync

Drum Hero provides a portable learning archive, optional account sync, and a separate coach-review exchange. Each path has a different purpose and includes a review step before imported data is applied.

## Learning archive

Web, native iOS, and Android use the JSON format `drum-hero-learning-archive-v1`. Web, iOS, and Android continue to accept the legacy `drum-hero-progress-transfer-v1` progress-only file. The maximum file size is 32 MB.

The archive can contain:

- Completed lesson IDs and completion dates
- Up to 50 scored Practice Pad sessions, best scores, and preferred tempo
- Up to 1,000 Trainer round summaries, with detailed per-hit timing retained for the 50 most recent rounds (up to 600 hits per round), plus the personal routine, saved cue sequences, and coach feedback text
- Up to 100 optional ear-training results
- A paused guided session and the active profile's weekly goal
- Up to 200 personal Song Library songs
- Up to 100 custom grooves
- Android score-based ear-training packs and notation-bar setlists

Web lets learners include or omit ear-training history and detailed Trainer timing, and choose whether those fields are merged on import. Compatible score-based listening packs are converted into web challenge packs; packs with unsupported voices, meters, phrase lengths, or profile capacity are retained as opaque profile data for later export. Notation-bar setlists with matching saved songs, sections, parts, and bars are imported as editable Song Library entries and launch the selected bar in notation-first practice. Setlists whose charts are missing or do not fit the web library limit stay in the active profile's archive for later export. iOS preserves listening packs and setlists as opaque archive data for a return trip to Android; it does not edit or practice those structures. Android records its score-led Trainer rounds as portable summaries and merges them with imported Trainer rounds; it also retains optional ear-training, song, groove, guided-session, and weekly-goal fields for a later web or iOS export. Matching session and Trainer round IDs are updated; matching song and groove IDs keep the copy already on the destination. A supplied routine replaces the personal routine, cue sequences merge by ID, preferred tempo is applied, and the optional guided session and weekly goal replace their destination copies only when included in the archive. Unknown lesson or pattern IDs are skipped with a review summary. iOS also names and skips personal songs it cannot decode or play with its supported voices; it preserves custom-groove JSON fields while loading playable patterns into the native Trainer and Practice screen.

The learning archive contains no audio recordings, reference tracks, samples, device calibration, or account credentials. Android-created listening packs and score-bar setlists now travel through web and iOS archives; the web practices compatible packs and imported setlist bars, while iOS preserves these records for another Android export. Android also has a separate reviewed full local ZIP backup that includes recording audio, Trainer favorites, and the reminder schedule; its device-specific MIDI and velocity calibration values are intentionally excluded. Other full recovery backups remain platform-specific. Use the platform backup on the Progress page to preserve platform-local data.

## Optional account sync

The web, iOS, and Android Progress screens can sync the same learner profile through the existing Supabase practice snapshot table. Android syncs lesson progress, Practice Pad scores, Trainer summaries, and retained ear-training/sight-reading history; web and iOS also edit the broader ear-training and Trainer data. Separately, iOS Song Library can explicitly append compatible songs to or import missing songs from an editable web library; see [Song Library account exchange](SONG_LIBRARY_SYNC.md#ios-song-library-account-exchange). The learner must sign in with the same account and use the same profile code. Sync is manual: review the cloud revision, then merge it locally or merge local and cloud progress and upload that result with revision conflict protection. Device profiles, MIDI maps, latency calibration, per-hit timing, and audio remain local; older snapshots are sanitized when loaded and are not re-uploaded in that form.

On iOS, set `DRUM_HERO_SUPABASE_URL` and `DRUM_HERO_SUPABASE_PUBLISHABLE_KEY` in the Xcode build environment and apply migration `202610210001_practice_snapshots.sql`. The key is the public Supabase publishable key; authorization is enforced by the signed-in user and database policies. Create the account through the web sign-in flow if needed.

The native iOS sync uploads lesson completions, Practice Pad sessions, Trainer round summaries, best scores, preferred tempo, and the portable Trainer assets described above. It does not upload local audio, hit timing, or device calibration. Use the learning archive when you want to move the same portable data by file instead of through the signed-in snapshot. Account sync is not a substitute for a learning archive or local recovery backup.

## Trainer catalog publishing

The authenticated editorial catalog uses `supabase/migrations/202611170004_trainer_catalog_publishing.sql`. It keeps submitted revisions and reviews private to signed-in editorial members, exposes only published catalog rows, requires source attribution and rights metadata, blocks authors from reviewing their own revision, and requires two independent approvals plus an editor or admin publish action. Assign `reviewer`, `editor`, or `admin` membership directly through a trusted Supabase admin session; the app has no self-service role assignment. See `docs/TRAINER_CATALOG_PUBLISHING.md` before enabling the workflow.

## Coach take review

From a saved web Trainer take, choose **Export for coach**. That file includes the selected recording and timing markers, so it leaves the device only when the learner shares it. A coach opens the file locally, adds timestamped comments, and exports a feedback JSON without audio. The learner imports the response to attach the comments to the matching saved take and can jump the recording to each note. No account upload is involved.

## Local reminders and Android

iOS practice reminders are repeating local notifications. Their schedule stays on the device and does not include practice history or profile data. Android offers an optional daily local notification around a chosen local time; only the schedule is saved, notification permission is requested on Android 13+, and the reminder is restored after reboot or a clock/time-zone change. Android recalculates the next local-time alarm after delivery. Reminders are excluded from learning archives and account sync.

The Android Compose app reuses shared lessons, grooves, notation cues, and drum sounds for offline Learn and a score-led Trainer with repetition counts, single-voice focus, touch or General MIDI USB/Bluetooth input, and saved score summaries. Android offers up to 12 local learner profiles, each with an isolated progress database, authored songs, setlists, listening packs, and recording metadata. The Songs screen reviews MusicXML and Standard MIDI imports before saving, and exports individual song arrangements in both formats. Recording takes can link to a song, section, part, score bar, tempo, and practice note; playback offers a slow-speed option. Its permission-gated single-voice mic mode measures room noise and detects amplitude changes in memory without saving audio. The Songs tab creates and edits local personal charts, previews notation while editing, and opens a selected bar in Trainer. More includes custom score-based listening packs, setlists made from notation bars, local microphone recording/playback, and native Sight Reading. Optional manual account sync uses the same revisioned `drum_practice_snapshots` store as web and iOS for lesson progress, Practice Pad scores, and Trainer summaries. Account changes require a review and stale revisions are rejected; sign-in tokens stay encrypted on the device. Audio, per-hit timing, microphone data, and device calibration remain local. Android account sync needs the existing publishable-key configuration and `202610210001_practice_snapshots.sql` migration. Room/DataStore migration, full feature parity, TalkBack, and physical MIDI, microphone, recording, reminder, editor, and sync validation remain open.
