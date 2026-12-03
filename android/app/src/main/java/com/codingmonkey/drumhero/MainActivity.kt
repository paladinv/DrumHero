package com.codingmonkey.drumhero

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.media.AudioAttributes
import android.media.SoundPool
import android.app.TimePickerDialog
import android.text.format.DateFormat
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.Calendar
import java.text.SimpleDateFormat
import java.util.Date
import java.util.TimeZone
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToInt

private val Teal = Color(0xFF166456)
private val Paper = Color(0xFFF7F5EF)
internal val Voices = listOf("kick", "snare", "hihat", "tom", "crash")
private val VoiceNames = mapOf("kick" to "Kick", "snare" to "Snare", "hihat" to "Hi-hat", "tom" to "Tom", "crash" to "Crash")

private fun formatPracticeReminderTime(context: Context, hour: Int, minute: Int): String {
    val time = Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, hour.coerceIn(0, 23))
        set(Calendar.MINUTE, minute.coerceIn(0, 59))
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }
    return DateFormat.getTimeFormat(context).format(time.time)
}

internal data class PatternHit(val step: Int, val voice: String, val accent: Boolean)
internal data class DrumPattern(
    val id: String,
    val name: String,
    val level: String,
    val description: String,
    val beats: Double,
    val subdivision: Int,
    val bpm: Int,
    val meter: String,
    val hits: List<PatternHit>
) {
    val steps: Int get() = (beats * subdivision / 4).roundToInt()
}
private data class Target(val at: Long, val voice: String, val step: Int, var rating: String? = null, var offset: Long = 0)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { DrumHeroApp() }
    }
}

internal class DrumSounds(context: android.content.Context) {
    private val pool = SoundPool.Builder().setMaxStreams(12).setAudioAttributes(
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    ).build()
    private val sounds = Voices.associateWith { voice -> runCatching { pool.load(context.assets.openFd("$voice-1.wav"), 1) }.getOrNull() }
    fun play(voice: String, velocity: Int = 100) {
        sounds[voice]?.let { pool.play(it, velocity / 127f, velocity / 127f, 1, 0, 1f) }
    }
    fun release() { pool.release() }
}

private fun loadPatterns(context: android.content.Context): Pair<List<JSONObject>, List<DrumPattern>> {
    val root = JSONObject(context.assets.open("drum-content.json").bufferedReader().use { it.readText() })
    val lessons = (0 until root.getJSONArray("lessons").length()).map { root.getJSONArray("lessons").getJSONObject(it) }
    val patterns = listOf("rudiments", "grooves").flatMap { key ->
        val array = root.getJSONArray(key)
        (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            val hitsArray = item.getJSONArray("hits")
            DrumPattern(
                id = item.getString("id"), name = item.getString("name"), level = item.optString("level", "Beginner"),
                description = item.optString("description", "Practice this rhythm steadily."), beats = item.optDouble("beats", 4.0),
                subdivision = item.optInt("subdivision", 8), bpm = item.optInt("defaultBpm", 80),
                meter = item.optString("meter", "4/4"), hits = (0 until hitsArray.length()).map { hit ->
                    val note = hitsArray.getJSONObject(hit)
                    PatternHit(note.getInt("step"), note.getString("instrument"), note.optBoolean("accent"))
                }
            )
        }
    }
    return lessons to patterns
}

private fun importedCustomGroovePatterns(rows: List<JSONObject>): List<DrumPattern> = rows.take(100).mapNotNull { item ->
    runCatching {
        val id = item.optString("id")
        val name = item.optString("name").trim()
        val beats = item.optDouble("beats", Double.NaN)
        val subdivision = item.optInt("subdivision", -1)
        val hits = item.optJSONArray("hits") ?: error("missing hits")
        require(id.startsWith("custom-") && name.isNotBlank() && name.length <= 60 && beats.isFinite() && beats in 0.5..32.0 && beats * 2 % 1.0 == 0.0 &&
            subdivision in 4..240 && subdivision % 4 == 0 && beats * subdivision / 4.0 % 1.0 == 0.0 && beats * subdivision / 4.0 <= 2048 && hits.length() <= 2048)
        val parsedHits = (0 until hits.length()).map { index ->
            val hit = hits.getJSONObject(index)
            val voice = hit.optString("instrument")
            val step = hit.optInt("step", -1)
            require(voice in Voices && step in 0 until (beats * subdivision / 4.0).toInt())
            PatternHit(step, voice, hit.optBoolean("accent"))
        }
        val meter = item.optString("meter", "4/4").substringAfterLast("·").trim().ifBlank { "4/4" }
        DrumPattern(id, name, item.optString("level", "Beginner"), item.optString("description", "Imported personal groove."), beats, subdivision,
            item.optInt("defaultBpm", 80).coerceIn(40, 200), meter, parsedHits)
    }.getOrNull()
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DrumHeroApp() {
    val context = LocalContext.current
    val content = remember { runCatching { loadPatterns(context) }.getOrNull() }
    val drumSounds = remember(context) { DrumSounds(context) }
    var learnerProfiles by remember(context) { mutableStateOf(ensureAndroidLocalLearnerProfiles(context)) }
    var activeLearnerProfileId by remember(context) { mutableStateOf(activeAndroidLocalLearnerProfileId(context)) }
    val progressStore = remember(context, activeLearnerProfileId) { DrumProgressStore(context, activeLearnerProfileId) }
    val midiInput = remember(context) { AndroidMidiInput(context) }
    val micInput = remember(context) { AndroidMicInput(context) }
    val scope = rememberCoroutineScope()
    var tab by remember { mutableIntStateOf(0) }
    var moreTool by remember { mutableStateOf("") }
    var completed by remember { mutableStateOf(emptySet<String>()) }
    var recentSessions by remember { mutableStateOf(emptyList<AndroidPracticeSession>()) }
    var trainerRoundCount by remember { mutableIntStateOf(0) }
    var personalSongs by remember { mutableStateOf(emptyList<JSONObject>()) }
    val sightRepertoire = remember(personalSongs) { portableSongSightPatterns(personalSongs) }
    var customGroovePatterns by remember { mutableStateOf(emptyList<DrumPattern>()) }
    var requestedSongPattern by remember { mutableStateOf<DrumPattern?>(null) }
    var requestedTrainerBpm by remember { mutableIntStateOf(80) }
    var requestedTrainerRepetitions by remember { mutableIntStateOf(4) }
    var requestedPatternRequestId by remember { mutableIntStateOf(0) }
    var activeSetlist by remember { mutableStateOf<JSONObject?>(null) }
    var activeSetlistIndex by remember { mutableIntStateOf(0) }
    var pendingSetlistCompletion by remember { mutableStateOf(false) }
    var expectedSetlistPatternId by remember { mutableStateOf("") }
    var preferredBpm by remember { mutableIntStateOf(80) }
    var practiceReminder by remember(context) { mutableStateOf(readLocalPracticeReminder(context)) }
    var archiveMessage by remember { mutableStateOf("") }
    var pendingArchiveReview by remember { mutableStateOf<AndroidArchiveReview?>(null) }
    var pendingLocalBackupReview by remember { mutableStateOf<AndroidLocalBackupReview?>(null) }
    var pendingRecordingExport by remember { mutableStateOf<JSONObject?>(null) }
    var pendingSongImportReview by remember { mutableStateOf<JSONObject?>(null) }
    var pendingSongExport by remember { mutableStateOf<JSONObject?>(null) }
    var songExchangeMessage by remember { mutableStateOf("") }
    LaunchedEffect(progressStore) {
        val snapshot = withContext(Dispatchers.IO) { Triple(progressStore.completedLessons(), progressStore.recentSessions(), progressStore.preferredBpm()) }
        completed = snapshot.first
        recentSessions = snapshot.second
        preferredBpm = snapshot.third
        trainerRoundCount = withContext(Dispatchers.IO) { progressStore.trainerRoundCount() }
        personalSongs = withContext(Dispatchers.IO) { progressStore.personalSongs() }
        customGroovePatterns = importedCustomGroovePatterns(withContext(Dispatchers.IO) { progressStore.customGrooves() })
    }
    val exportArchive = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) scope.launch {
            archiveMessage = try {
                val raw = withContext(Dispatchers.IO) { progressStore.exportArchive(preferredBpm) }
                withContext(Dispatchers.IO) {
                    val output = context.contentResolver.openOutputStream(uri) ?: error("The selected file could not be opened for writing.")
                    output.bufferedWriter(Charsets.UTF_8).use { it.write(raw) }
                }
                "Learning archive exported. It includes this profile’s progress, songs, grooves, listening packs, and score-bar setlists, and preserves other imported web/iOS data." 
            } catch (error: Exception) { "Could not export the learning archive: ${error.localizedMessage ?: "file write failed"}" }
        }
    }
    val importArchive = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            pendingArchiveReview = null
            archiveMessage = try {
                val raw = withContext(Dispatchers.IO) {
                    context.contentResolver.openInputStream(uri)?.use(::readAndroidArchive)
                        ?: error("The selected file could not be opened.")
                }
                val lessonIds = content?.first?.map { it.optString("id") }?.toSet().orEmpty()
                val patternIds = content?.second?.map { it.id }?.toSet().orEmpty() + portableSongPatternIds(JSONArray(personalSongs))
                val review = withContext(Dispatchers.IO) { parseAndroidArchive(raw, lessonIds, patternIds) }
                pendingArchiveReview = review
                "Archive ready for review. Nothing has been merged yet."
            } catch (error: Exception) { "Could not import the learning archive: ${error.localizedMessage ?: "file is unsupported"}" }
        }
    }
    val exportLocalBackup = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
        if (uri != null) scope.launch {
            archiveMessage = "Creating a full local backup…"
            try {
                withContext(Dispatchers.IO) {
                    val output = context.contentResolver.openOutputStream(uri) ?: error("The selected file could not be opened for writing.")
                    output.use { writeAndroidLocalBackup(it, context, progressStore, preferredBpm) }
                }
                archiveMessage = "Full local backup exported with supported progress, songs, setlists, ear-training packs, and saved recordings."
            } catch (error: Exception) { archiveMessage = "Could not export the full local backup: ${error.localizedMessage ?: "file write failed"}" }
        }
    }
    val importLocalBackup = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            pendingLocalBackupReview?.let(::discardAndroidLocalBackup)
            pendingLocalBackupReview = null
            archiveMessage = "Reviewing the full local backup…"
            try {
                val review = withContext(Dispatchers.IO) {
                    val input = context.contentResolver.openInputStream(uri) ?: error("The selected file could not be opened.")
                    input.use {
                        readAndroidLocalBackup(
                            it,
                            context,
                            content?.first?.map { row -> row.optString("id") }?.toSet().orEmpty(),
                            content?.second?.map { it.id }?.toSet().orEmpty() + customGroovePatterns.map { it.id } + portableSongPatternIds(JSONArray(personalSongs)),
                        )
                    }
                }
                pendingLocalBackupReview = review
                archiveMessage = "Full local backup is ready for review. Nothing has been merged yet."
            } catch (error: Exception) { archiveMessage = "Could not review the full local backup: ${error.localizedMessage ?: "file is unsupported"}" }
        }
    }
    val exportRecording = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("audio/mp4")) { uri ->
        val selected = pendingRecordingExport
        pendingRecordingExport = null
        if (uri != null && selected != null) scope.launch {
            archiveMessage = try {
                val source = recordingFile(context, selected.optString("id")) ?: error("The recording file name is invalid.")
                withContext(Dispatchers.IO) {
                    require(source.isFile) { "The recording audio file is missing." }
                    val output = context.contentResolver.openOutputStream(uri) ?: error("The selected file could not be opened for writing.")
                    source.inputStream().buffered().use { input -> output.buffered().use { target -> input.copyTo(target) } }
                }
                "Exported ‘${selected.optString("title", "practice take")}’ as an audio file."
            } catch (error: Exception) { "Could not export recording: ${error.localizedMessage ?: "file write failed"}" }
        }
    }
    val importSongMusicXml = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            songExchangeMessage = "Reviewing MusicXML score…"
            try {
                val bytes = withContext(Dispatchers.IO) {
                    val input = context.contentResolver.openInputStream(uri) ?: error("The selected file could not be opened.")
                    input.use(::readSongExchangeInput)
                }
                pendingSongImportReview = withContext(Dispatchers.IO) { importAndroidSongMusicXml(bytes.toString(Charsets.UTF_8)) }
                songExchangeMessage = "MusicXML score is ready to review. Nothing has been saved yet."
            } catch (error: Exception) {
                pendingSongImportReview = null
                songExchangeMessage = "Could not read the MusicXML score: ${error.localizedMessage ?: "unsupported file"}"
            }
        }
    }
    val importSongMidi = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            songExchangeMessage = "Reviewing MIDI arrangement…"
            try {
                val bytes = withContext(Dispatchers.IO) {
                    val input = context.contentResolver.openInputStream(uri) ?: error("The selected file could not be opened.")
                    input.use(::readSongExchangeInput)
                }
                pendingSongImportReview = withContext(Dispatchers.IO) { importAndroidSongMidi(bytes) }
                songExchangeMessage = "MIDI arrangement is ready to review. Nothing has been saved yet."
            } catch (error: Exception) {
                pendingSongImportReview = null
                songExchangeMessage = "Could not read the MIDI arrangement: ${error.localizedMessage ?: "unsupported file"}"
            }
        }
    }
    val exportSongMusicXml = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/vnd.recordare.musicxml+xml")) { uri ->
        val song = pendingSongExport
        pendingSongExport = null
        if (uri != null && song != null) scope.launch {
            songExchangeMessage = try {
                val xml = withContext(Dispatchers.IO) { exportAndroidSongMusicXml(song) }
                withContext(Dispatchers.IO) {
                    val output = context.contentResolver.openOutputStream(uri) ?: error("The selected file could not be opened for writing.")
                    output.bufferedWriter(Charsets.UTF_8).use { it.write(xml) }
                }
                "Exported ${song.optString("title")} as MusicXML."
            } catch (error: Exception) { "Could not export MusicXML: ${error.localizedMessage ?: "write failed"}" }
        }
    }
    val exportSongMidi = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("audio/midi")) { uri ->
        val song = pendingSongExport
        pendingSongExport = null
        if (uri != null && song != null) scope.launch {
            songExchangeMessage = try {
                val midi = withContext(Dispatchers.IO) { exportAndroidSongMidi(song) }
                withContext(Dispatchers.IO) {
                    val output = context.contentResolver.openOutputStream(uri) ?: error("The selected file could not be opened for writing.")
                    output.use { it.write(midi) }
                }
                "Exported ${song.optString("title")} as Standard MIDI."
            } catch (error: Exception) { "Could not export MIDI: ${error.localizedMessage ?: "write failed"}" }
        }
    }
    val reminderPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            practiceReminder = practiceReminder.copy(enabled = true)
            saveLocalPracticeReminder(context, practiceReminder)
            archiveMessage = "Daily practice reminder enabled. It stays on this device."
        } else {
            archiveMessage = "Notifications were not allowed, so the practice reminder remains off."
        }
    }
    LaunchedEffect(context) { scheduleLocalPracticeReminder(context, practiceReminder) }
    val mergePendingArchive: () -> Unit = {
        val review = pendingArchiveReview
        if (review != null) scope.launch {
            archiveMessage = "Merging the reviewed archive…"
            try {
                withContext(Dispatchers.IO) { progressStore.mergeArchive(review) }
                val snapshot = withContext(Dispatchers.IO) { Triple(progressStore.completedLessons(), progressStore.recentSessions(), progressStore.preferredBpm()) }
                completed = snapshot.first; recentSessions = snapshot.second; preferredBpm = snapshot.third
                trainerRoundCount = withContext(Dispatchers.IO) { progressStore.trainerRoundCount() }
                personalSongs = withContext(Dispatchers.IO) { progressStore.personalSongs() }
                customGroovePatterns = importedCustomGroovePatterns(withContext(Dispatchers.IO) { progressStore.customGrooves() })
                archiveMessage = "Merged ${review.completedLessons.size} lesson records and ${review.sessions.size} practice sessions. ${review.passthrough.optJSONArray("personalSongs")?.length() ?: 0} song charts are available in Songs. Preserved ${review.preservedEarResults} ear-training results, ${review.passthrough.optJSONArray("earTrainingPacks")?.length() ?: 0} listening packs, ${review.passthrough.optJSONArray("setlists")?.length() ?: 0} setlists, ${review.preservedTrainerRounds} Trainer rounds, and ${review.preservedSightAttempts} sight-reading attempts for later export.${if (review.ignoredLessons + review.ignoredSessions > 0) " Skipped ${review.ignoredLessons + review.ignoredSessions} records for content this app version does not know." else ""}"
                pendingArchiveReview = null
            } catch (error: Exception) {
                archiveMessage = "Could not merge the learning archive: ${error.localizedMessage ?: "merge failed"}"
            }
        }
    }
    val mergePendingLocalBackup: () -> Unit = {
        val review = pendingLocalBackupReview
        if (review != null) scope.launch {
            archiveMessage = "Merging the reviewed full local backup…"
            try {
                val restoredRecordings = withContext(Dispatchers.IO) {
                    progressStore.mergeArchive(review.archive)
                    restoreAndroidLocalBackup(context, progressStore, review)
                }
                completed = withContext(Dispatchers.IO) { progressStore.completedLessons() }
                recentSessions = withContext(Dispatchers.IO) { progressStore.recentSessions() }
                preferredBpm = withContext(Dispatchers.IO) { progressStore.preferredBpm() }
                trainerRoundCount = withContext(Dispatchers.IO) { progressStore.trainerRoundCount() }
                personalSongs = withContext(Dispatchers.IO) { progressStore.personalSongs() }
                customGroovePatterns = importedCustomGroovePatterns(withContext(Dispatchers.IO) { progressStore.customGrooves() })
                practiceReminder = readLocalPracticeReminder(context)
                val reminderNote = if (review.settings.optJSONObject("practiceReminder")?.optBoolean("enabled") == true && !practiceReminder.enabled) {
                    " The saved reminder time was restored, but notifications are not allowed, so the reminder remains off."
                } else ""
                archiveMessage = "Restored supported progress, ${review.archive.passthrough.optJSONArray("personalSongs")?.length() ?: 0} song charts, ${review.archive.passthrough.optJSONArray("setlists")?.length() ?: 0} setlists, ${review.archive.passthrough.optJSONArray("earTrainingPacks")?.length() ?: 0} ear-training packs, and $restoredRecordings audio takes. Existing records were merged.$reminderNote"
                pendingLocalBackupReview = null
            } catch (error: Exception) {
                archiveMessage = "Could not restore the full local backup: ${error.localizedMessage ?: "restore failed"}"
            }
        }
    }
    val launchSetlistEntry: (JSONObject, Int) -> Unit = { setlist, index ->
        val entries = setlist.optJSONArray("entries")
        val entry = entries?.optJSONObject(index)
        val pattern = entry?.let { resolveSetlistEntry(personalSongs, it) }
        if (entry == null || pattern == null) {
            archiveMessage = "This setlist score is unavailable. Restore its personal song chart before continuing."
            moreTool = "setlists"
            tab = 4
        } else {
            activeSetlist = JSONObject(setlist.toString())
            activeSetlistIndex = index
            expectedSetlistPatternId = pattern.id
            pendingSetlistCompletion = true
            requestedSongPattern = pattern
            requestedTrainerBpm = entry.optInt("bpm", pattern.bpm).coerceIn(40, 200)
            requestedTrainerRepetitions = entry.optInt("repetitions", 4).coerceIn(1, 16)
            requestedPatternRequestId += 1
            moreTool = "setlists"
            tab = 3
        }
    }
    val confirmLocalBackup: () -> Unit = mergePendingLocalBackup
    LaunchedEffect(tab, moreTool) {
        if (tab != 3 && !(tab == 4 && moreTool == "sight")) {
            midiInput.clearListeners()
            midiInput.disconnect()
            micInput.stop()
        }
    }
    DisposableEffect(drumSounds, midiInput, micInput) { onDispose { midiInput.close(); micInput.close(); drumSounds.release() } }
    DisposableEffect(progressStore) { onDispose { progressStore.close() } }

    MaterialTheme(colorScheme = MaterialTheme.colorScheme.copy(primary = Teal, secondary = Color(0xFFE77655), background = Paper, surface = Color.White)) {
        Scaffold(
            topBar = { TopAppBar(title = { Text("Drum Hero", fontWeight = FontWeight.Bold) }) },
            bottomBar = {
                NavigationBar {
                    listOf("Home", "Learn", "Songs", "Trainer", "More", "Progress").forEachIndexed { index, label ->
                        NavigationBarItem(selected = tab == index, onClick = { tab = index }, icon = { Text(listOf("⌂", "▤", "♫", "◉", "⋯", "▥")[index]) }, label = { Text(label) })
                    }
                }
            }
        ) { padding ->
            Surface(color = Paper, modifier = Modifier.fillMaxSize().padding(padding)) {
                when (tab) {
                    1 -> if (content != null) LearnScreen(content.first, completed.toList()) { id ->
                        completed = completed + id
                        scope.launch(Dispatchers.IO) { progressStore.completeLesson(id) }
                    } else ErrorScreen()
                    2 -> SongLibraryScreen(
                        songs = personalSongs,
                        recentSessions = recentSessions,
                        onOpenProgress = { tab = 5 },
                        onPracticeBar = { pattern -> requestedSongPattern = pattern; requestedTrainerBpm = pattern.bpm; requestedTrainerRepetitions = 4; requestedPatternRequestId += 1; tab = 3 },
                        pendingImport = pendingSongImportReview,
                        exchangeMessage = songExchangeMessage,
                        onImportMusicXml = { importSongMusicXml.launch(arrayOf("application/vnd.recordare.musicxml+xml", "application/vnd.recordare.musicxml", "application/xml", "text/xml", "application/octet-stream")) },
                        onImportMidi = { importSongMidi.launch(arrayOf("audio/midi", "audio/x-midi", "audio/mid", "application/x-midi", "application/octet-stream")) },
                        onExportSong = { song, format ->
                            pendingSongExport = JSONObject(song.toString())
                            val safeName = song.optString("title", "drum-hero-song").replace(Regex("[^A-Za-z0-9 _-]"), " ").trim().take(80).ifBlank { "drum-hero-song" }
                            if (format == "midi") exportSongMidi.launch("$safeName.mid") else exportSongMusicXml.launch("$safeName.musicxml")
                        },
                        onSaveImportedSong = { song ->
                            withContext(Dispatchers.IO) { progressStore.savePersonalSong(song) }
                            personalSongs = withContext(Dispatchers.IO) { progressStore.personalSongs() }
                            pendingSongImportReview = null
                            songExchangeMessage = "Imported ${song.optString("title")} into this learner profile."
                        },
                        onCancelSongImport = { pendingSongImportReview = null; songExchangeMessage = "Song import cancelled. No chart was saved." },
                        onSaveSong = { song ->
                            withContext(Dispatchers.IO) { progressStore.savePersonalSong(song) }
                            personalSongs = withContext(Dispatchers.IO) { progressStore.personalSongs() }
                            archiveMessage = "Saved ${song.optString("title", "song")} to this device."
                        },
                        onDeleteSong = { songId ->
                            withContext(Dispatchers.IO) { progressStore.deletePersonalSong(songId) }
                            personalSongs = withContext(Dispatchers.IO) { progressStore.personalSongs() }
                            archiveMessage = "Deleted the personal song from this device."
                        },
                    )
                    3 -> if (content != null) PracticeScreen(listOfNotNull(requestedSongPattern) + customGroovePatterns + content.second, recentSessions, drumSounds, midiInput, micInput, progressStore, requestedSongPattern?.id, requestedPatternRequestId, requestedTrainerBpm, requestedTrainerRepetitions) { session, trainerRound ->
                        recentSessions = (listOf(session) + recentSessions.filterNot { it.id == session.id }).take(50)
                        scope.launch {
                            val count = withContext(Dispatchers.IO) { progressStore.saveSession(session); progressStore.saveTrainerRound(trainerRound) }
                            trainerRoundCount = count
                        }
                        if (pendingSetlistCompletion && session.patternId == expectedSetlistPatternId) {
                            pendingSetlistCompletion = false
                            val total = activeSetlist?.optJSONArray("entries")?.length() ?: 0
                            activeSetlistIndex = (activeSetlistIndex + 1).coerceAtMost(total)
                            moreTool = "setlists"
                            tab = 4
                            archiveMessage = if (activeSetlistIndex >= total) "Setlist rehearsal complete. Review the last score or start another run." else "Score saved. Continue the setlist when you are ready for the next part."
                        }
                    } else ErrorScreen()
                    4 -> when (moreTool) {
                        "ear" -> AndroidEarTrainingScreen((customGroovePatterns + content?.second.orEmpty()).distinctBy { it.id }, progressStore, drumSounds) { moreTool = "" }
                        "sight" -> SightReadingScreen(
                            drumSounds = drumSounds,
                            midiInput = midiInput,
                            progressStore = progressStore,
                            repertoirePatterns = sightRepertoire,
                            onBack = { moreTool = "" },
                            onAttemptSaved = { attempt -> scope.launch(Dispatchers.IO) { progressStore.saveSightReadingAttempt(attempt) } },
                        )
                        "setlists" -> AndroidSetlistsScreen(
                            songs = personalSongs,
                            store = progressStore,
                            onBack = { moreTool = "" },
                            activeSetlistId = activeSetlist?.optString("id"),
                            activeIndex = activeSetlistIndex,
                            onStart = { setlist -> launchSetlistEntry(setlist, 0) },
                            onContinue = launchSetlistEntry,
                            onStop = { activeSetlist = null; activeSetlistIndex = 0; pendingSetlistCompletion = false; expectedSetlistPatternId = "" },
                            onPracticeEntry = { pattern, bpm, repetitions ->
                                activeSetlist = null; pendingSetlistCompletion = false; expectedSetlistPatternId = ""
                                requestedSongPattern = pattern; requestedTrainerBpm = bpm; requestedTrainerRepetitions = repetitions
                                requestedPatternRequestId += 1; tab = 3
                            },
                        )
                        "recordings" -> AndroidRecordingsScreen(personalSongs, progressStore, { recording ->
                            pendingRecordingExport = JSONObject(recording.toString())
                            exportRecording.launch("${recording.optString("title", "drum-hero-take")}.m4a")
                        }) { moreTool = "" }
                        else -> MoreToolsHomeScreen { moreTool = it }
                    }
                    5 -> ProgressScreen(completed.size, recentSessions, trainerRoundCount, archiveMessage, pendingArchiveReview, pendingLocalBackupReview, practiceReminder,
                        preferredBpm = preferredBpm,
                        progressStore = progressStore,
                        learnerProfiles = learnerProfiles,
                        activeLearnerProfileId = activeLearnerProfileId,
                        lessonIds = content?.first?.map { it.optString("id") }?.filter(String::isNotBlank)?.toSet().orEmpty(),
                        patternIds = content?.second?.map { it.id }?.toSet().orEmpty() + customGroovePatterns.map { it.id } + portableSongPatternIds(JSONArray(personalSongs)),
                        onCloudMerged = {
                            completed = withContext(Dispatchers.IO) { progressStore.completedLessons() }
                            recentSessions = withContext(Dispatchers.IO) { progressStore.recentSessions() }
                            preferredBpm = withContext(Dispatchers.IO) { progressStore.preferredBpm() }
                            trainerRoundCount = withContext(Dispatchers.IO) { progressStore.trainerRoundCount() }
                            personalSongs = withContext(Dispatchers.IO) { progressStore.personalSongs() }
                            customGroovePatterns = importedCustomGroovePatterns(withContext(Dispatchers.IO) { progressStore.customGrooves() })
                        },
                        onSelectLearnerProfile = { id ->
                            if (id != activeLearnerProfileId) {
                                selectAndroidLocalLearnerProfile(context, id)
                                activeLearnerProfileId = id
                                activeSetlist = null; activeSetlistIndex = 0; pendingSetlistCompletion = false; expectedSetlistPatternId = ""
                                requestedSongPattern = null
                                pendingArchiveReview = null
                                pendingLocalBackupReview?.let { review -> scope.launch(Dispatchers.IO) { discardAndroidLocalBackup(review) } }
                                pendingLocalBackupReview = null
                                pendingSongImportReview = null
                                songExchangeMessage = ""
                                archiveMessage = "Switched learner profile. Local progress and personal content are separate."
                            }
                        },
                        onCreateLearnerProfile = { profile ->
                            learnerProfiles = ensureAndroidLocalLearnerProfiles(context)
                            selectAndroidLocalLearnerProfile(context, profile.id)
                            activeLearnerProfileId = profile.id
                            activeSetlist = null; activeSetlistIndex = 0; pendingSetlistCompletion = false; expectedSetlistPatternId = ""
                            requestedSongPattern = null
                            pendingArchiveReview = null
                            pendingLocalBackupReview?.let { review -> scope.launch(Dispatchers.IO) { discardAndroidLocalBackup(review) } }
                            pendingLocalBackupReview = null
                            pendingSongImportReview = null
                            songExchangeMessage = ""
                            archiveMessage = "Created and switched to ${profile.name}."
                        },
                        onExport = { exportArchive.launch("drum-hero-learning-archive-${SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())}.json") },
                        onImport = { importArchive.launch(arrayOf("application/json", "text/json")) },
                        onConfirmImport = mergePendingArchive,
                        onCancelImport = { pendingArchiveReview = null; archiveMessage = "Import cancelled. No archive data was merged." },
                        onExportLocalBackup = { exportLocalBackup.launch("drum-hero-android-backup-${SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())}.zip") },
                        onImportLocalBackup = { importLocalBackup.launch(arrayOf("application/zip", "application/octet-stream")) },
                        onConfirmLocalBackup = confirmLocalBackup,
                        onCancelLocalBackup = {
                            val review = pendingLocalBackupReview
                            pendingLocalBackupReview = null
                            if (review != null) scope.launch(Dispatchers.IO) { discardAndroidLocalBackup(review) }
                            archiveMessage = "Full backup restore cancelled. No backup data was merged."
                        },
                        onReminderEnabledChange = { enabled ->
                            if (!enabled) {
                                practiceReminder = practiceReminder.copy(enabled = false)
                                saveLocalPracticeReminder(context, practiceReminder)
                                archiveMessage = "Daily practice reminder turned off."
                            } else if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                                reminderPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            } else {
                                practiceReminder = practiceReminder.copy(enabled = true)
                                saveLocalPracticeReminder(context, practiceReminder)
                                archiveMessage = "Daily practice reminder enabled. It stays on this device."
                            }
                        },
                        onReminderTimeChange = { hour, minute ->
                            practiceReminder = practiceReminder.copy(hour = hour, minute = minute)
                            saveLocalPracticeReminder(context, practiceReminder)
                            archiveMessage = if (practiceReminder.enabled) "Daily reminder updated to ${formatPracticeReminderTime(context, hour, minute)} local time." else "Reminder time saved for when you enable it."
                        })
                    else -> HomeScreen(completed.size, content?.first?.size ?: 0) { tab = 3 }
                }
            }
        }
    }
}

@Composable
private fun HomeScreen(completed: Int, total: Int, practice: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("Build the beat. Own the pocket.", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text("Clear lessons, playable patterns, and timing feedback. Your progress stays on this device.")
        Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Continue learning", fontWeight = FontWeight.Bold)
                Text("$completed of $total lessons completed")
                Button(onClick = practice) { Text("Start a practice round") }
            }
        }
        Text("Choose a session", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text("Practice follows the drum score with a moving playhead. Touch pads work without an account or network connection.")
    }
}

internal fun portableSongBarPattern(song: JSONObject, section: JSONObject, part: JSONObject, bar: Int): DrumPattern? {
    val meter = part.optString("meter").ifBlank { section.optString("meter").ifBlank { song.optString("meter", "4/4") } }
    val totalBeats = part.optDouble("beats", 4.0).coerceIn(0.25, 256.0)
    val beats = portableSongMeterBeats(meter, totalBeats)
    val subdivision = part.optInt("subdivision", 16).takeIf { it in setOf(4, 8, 12, 16, 20) } ?: 16
    val stepsPerBar = (beats * subdivision / 4.0).roundToInt().coerceAtLeast(1)
    val hits = part.optJSONArray("hits") ?: return null
    val voiceMap = mapOf("openhat" to "hihat", "ride" to "crash", "rimshot" to "snare", "cowbell" to "hihat", "shaker" to "hihat", "tambourine" to "hihat")
    val notes = buildList {
        for (index in 0 until hits.length()) {
            val hit = hits.optJSONObject(index) ?: continue
            val step = hit.optInt("step", -1)
            if (step !in (bar * stepsPerBar) until ((bar + 1) * stepsPerBar)) continue
            val sourceVoice = hit.optString("instrument")
            val customLabel = song.optJSONObject("voiceLabels")?.optString(sourceVoice, "")?.lowercase(Locale.ROOT).orEmpty()
            val labeledVoice = when {
                "kick" in customLabel || "bass drum" in customLabel -> "kick"
                "snare" in customLabel || "rim" in customLabel -> "snare"
                "hat" in customLabel -> "hihat"
                "tom" in customLabel -> "tom"
                "crash" in customLabel || "ride" in customLabel || "cymbal" in customLabel -> "crash"
                else -> null
            }
            val voice = if (sourceVoice in Voices) sourceVoice else voiceMap[sourceVoice] ?: labeledVoice ?: "snare"
            add(PatternHit(step - bar * stepsPerBar, voice, hit.optBoolean("accent") || hit.optInt("velocity", 0) >= 110))
        }
    }
    val songId = song.optString("id")
    val sectionId = section.optString("id")
    val partId = part.optString("id")
    if (songId.isBlank() || sectionId.isBlank() || partId.isBlank()) return null
    val bpm = part.optInt("bpm", section.optInt("bpm", song.optInt("bpm", 80))).coerceIn(40, 200)
    return DrumPattern(
        id = portableSongPatternId(songId, sectionId, partId, bar),
        name = "${song.optString("title", "Imported song")} · ${section.optString("name", "Section")} · ${part.optString("name", "Part")} · Bar ${bar + 1}",
        level = song.optString("difficulty", "Beginner"),
        description = "Imported song notation · ${section.optString("name", "Section")} · ${part.optString("name", "Part")} · bar ${bar + 1}. Voices outside the five-pad Trainer are mapped to the closest available pad for scoring.",
        beats = beats, subdivision = subdivision, bpm = bpm, meter = meter, hits = notes,
    )
}

internal fun portableSongSightPatterns(songs: List<JSONObject>): List<DrumPattern> = songs.flatMap { song ->
    val sections = song.optJSONArray("sections") ?: return@flatMap emptyList()
    buildList {
        for (sectionIndex in 0 until sections.length()) {
            val section = sections.optJSONObject(sectionIndex) ?: continue
            val parts = section.optJSONArray("parts") ?: continue
            for (partIndex in 0 until parts.length()) {
                val part = parts.optJSONObject(partIndex) ?: continue
                val count = portableSongPartBarCount(song, section, part)
                val first = portableSongBarPattern(song, section, part, 0) ?: continue
                if (first.meter !in setOf("2/4", "3/4", "4/4", "5/4", "6/8", "7/8", "9/8", "12/8") ||
                    first.subdivision !in setOf(4, 8, 12, 16) || first.meter.endsWith("/8") && first.subdivision % 8 != 0) continue
                val bars = (0 until count).mapNotNull { bar -> portableSongBarPattern(song, section, part, bar) }
                if (bars.size != count) continue
                val hits = bars.flatMapIndexed { bar, pattern -> pattern.hits.map { it.copy(step = it.step + bar * first.steps) } }
                if (hits.isEmpty()) continue
                val stableId = UUID.nameUUIDFromBytes("${song.optString("id")}|${section.optString("id")}|${part.optString("id")}".toByteArray(Charsets.UTF_8))
                add(first.copy(
                    id = "song-sight-$stableId",
                    name = "${song.optString("title", "Imported song")} · ${section.optString("name", "Section")} · ${part.optString("name", "Part")}",
                    description = "Contiguous excerpt from your personal song chart.",
                    beats = first.beats * count,
                    hits = hits,
                ))
            }
        }
    }
}.take(80)

@Composable
private fun SongLibraryScreen(
    songs: List<JSONObject>,
    recentSessions: List<AndroidPracticeSession>,
    onOpenProgress: () -> Unit,
    onPracticeBar: (DrumPattern) -> Unit,
    pendingImport: JSONObject?,
    exchangeMessage: String,
    onImportMusicXml: () -> Unit,
    onImportMidi: () -> Unit,
    onExportSong: (JSONObject, String) -> Unit,
    onSaveImportedSong: suspend (JSONObject) -> Unit,
    onCancelSongImport: () -> Unit,
    onSaveSong: suspend (JSONObject) -> Unit,
    onDeleteSong: suspend (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val latestSessionByPattern = remember(recentSessions) {
        recentSessions.groupBy { it.patternId }.mapValues { (_, sessions) -> sessions.first() }
    }
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var editingSong by remember { mutableStateOf<JSONObject?>(null) }
    var importSaveMessage by remember { mutableStateOf("") }
    val filtered = remember(songs, query) {
        songs.filter { song ->
            val searchable = "${song.optString("title")} ${song.optString("artist")} ${song.optString("tags")}".lowercase(Locale.ROOT)
            query.isBlank() || searchable.contains(query.trim().lowercase(Locale.ROOT))
        }
    }
    LazyColumn(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Text("Song Library", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text("Create or edit personal charts on this device. Read the notation, then send a bar to Trainer for a focused repetition.", color = Color.DarkGray)
            Text("Trainer scoring uses five core drum voices. Other imported voices are mapped to the closest available pad for practice; the original chart remains unchanged.", fontSize = 12.sp, color = Teal)
            OutlinedTextField(value = query, onValueChange = { query = it }, label = { Text("Search songs") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onImportMusicXml) { Text(stringResource(R.string.song_import_musicxml)) }
                Button(onClick = onImportMidi) { Text(stringResource(R.string.song_import_midi)) }
                Button(onClick = { editingSong = newAndroidSong() }) { Text(stringResource(R.string.song_create)) }
            }
            if (exchangeMessage.isNotBlank()) Text(exchangeMessage, color = Teal, modifier = Modifier.semantics { contentDescription = exchangeMessage; liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite })
            if (importSaveMessage.isNotBlank()) Text(importSaveMessage, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { contentDescription = importSaveMessage; liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite })
            pendingImport?.let { imported ->
                val sections = imported.optJSONArray("sections") ?: JSONArray()
                val sectionCount = sections.length()
                val partCount = (0 until sections.length()).sumOf { index -> sections.optJSONObject(index)?.optJSONArray("parts")?.length() ?: 0 }
                Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(stringResource(R.string.song_review_import), fontWeight = FontWeight.Bold)
                        Text(imported.optString("title", "Imported score"), style = MaterialTheme.typography.titleMedium)
                        Text("$sectionCount sections · $partCount score parts · ${imported.optString("meter", "4/4")} · ${imported.optInt("bpm", 80)} BPM")
                        Text(imported.optString("notes"), fontSize = 12.sp, color = Color.DarkGray)
                        val firstSection = sections.optJSONObject(0)
                        val previewParts = firstSection?.optJSONArray("parts")
                        if (firstSection != null && previewParts != null && previewParts.length() > 0) {
                            Text(stringResource(R.string.song_import_notation_preview), fontWeight = FontWeight.SemiBold)
                            for (partIndex in 0 until previewParts.length()) {
                                val part = previewParts.optJSONObject(partIndex) ?: continue
                                val score = portableSongBarPattern(imported, firstSection, part, 0) ?: continue
                                Text(part.optString("name", "Part"), fontSize = 12.sp, color = Color.DarkGray)
                                Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
                                    RhythmStaff(score, -1, 0, Modifier.width((score.steps * 34 + 16).coerceIn(320, 840).dp).height(130.dp))
                                }
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = {
                                scope.launch {
                                    importSaveMessage = ""
                                    runCatching { onSaveImportedSong(JSONObject(imported.toString())) }
                                        .onFailure { importSaveMessage = it.localizedMessage ?: "Could not save the imported score." }
                                }
                            }) { Text(stringResource(R.string.song_add_import)) }
                            Button(onClick = onCancelSongImport) { Text(stringResource(R.string.song_cancel_import)) }
                        }
                    }
                }
            }
        }
        if (filtered.isEmpty()) {
            item {
                Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(if (songs.isEmpty()) "No personal songs on this device yet." else "No songs match your search.", fontWeight = FontWeight.Bold)
                        if (songs.isEmpty()) {
                            Text("Import a Drum Hero learning archive that includes personal songs. The import review shows how many charts it will add.")
                            Button(onClick = onOpenProgress) { Text("Open Progress") }
                        }
                    }
                }
            }
        }
        items(filtered, key = { it.optString("id") }) { song ->
            var expanded by remember(song.optString("id")) { mutableStateOf(false) }
            Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(song.optString("title", "Untitled song"), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text(listOf(song.optString("artist"), "${song.optInt("bpm", 80)} BPM", song.optString("meter", "4/4"), song.optString("difficulty", "Beginner")).filter(String::isNotBlank).joinToString(" · "), color = Teal)
                    Button(onClick = { editingSong = JSONObject(song.toString()) }) { Text("Edit arrangement") }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { onExportSong(song, "musicxml") }) { Text(stringResource(R.string.song_export_musicxml)) }
                        Button(onClick = { onExportSong(song, "midi") }) { Text(stringResource(R.string.song_export_midi)) }
                    }
                    Button(onClick = { expanded = !expanded }) { Text(stringResource(if (expanded) R.string.song_hide_score else R.string.song_read_score)) }
                    if (expanded) {
                        val sections = song.optJSONArray("sections") ?: JSONArray()
                        for (sectionIndex in 0 until sections.length()) {
                            val section = sections.optJSONObject(sectionIndex) ?: continue
                            Text(section.optString("name", "Section"), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                            val parts = section.optJSONArray("parts") ?: JSONArray()
                            for (partIndex in 0 until parts.length()) {
                                val part = parts.optJSONObject(partIndex) ?: continue
                                val bars = portableSongPartBarCount(song, section, part)
                                Text("${part.optString("name", "Part")} · ${part.optInt("bpm", section.optInt("bpm", song.optInt("bpm", 80)))} BPM · $bars ${if (bars == 1) "bar" else "bars"}", fontWeight = FontWeight.Medium)
                                for (bar in 0 until bars) {
                                    val score = portableSongBarPattern(song, section, part, bar) ?: continue
                                    val practiceBarLabel = stringResource(R.string.song_practice_bar, bar + 1)
                                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Box(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
                                            RhythmStaff(score, -1, bar, Modifier.width((score.steps * 42 + 12).dp).height(150.dp))
                                        }
                                        Button(onClick = { onPracticeBar(score) }, modifier = Modifier.semantics { contentDescription = "$practiceBarLabel · ${score.name}" }) {
                                            Text(practiceBarLabel)
                                        }
                                    }
                                    latestSessionByPattern[score.id]?.let { session ->
                                        val playedDate = runCatching {
                                            DateFormat.getDateFormat(context).format(Date.from(java.time.Instant.parse(session.playedAt)))
                                        }.getOrDefault(session.playedAt.take(10))
                                        val historyText = stringResource(R.string.song_bar_last_practice, session.accuracy, playedDate)
                                        Text(
                                            historyText,
                                            fontSize = 12.sp,
                                            color = Color.DarkGray,
                                            modifier = Modifier.semantics { contentDescription = historyText },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    editingSong?.let { song ->
        SongEditorDialog(
            song = song,
            existing = songs.any { it.optString("id") == song.optString("id") },
            onSave = onSaveSong,
            onDelete = onDeleteSong,
            onDismiss = { editingSong = null },
        )
    }
}

@Composable
private fun LearnScreen(lessons: List<JSONObject>, completed: List<String>, onComplete: (String) -> Unit) {
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Text("Lessons", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(vertical = 14.dp))
        androidx.compose.foundation.lazy.LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            itemsIndexed(lessons) { index, lesson ->
                val id = lesson.optString("id")
                val done = completed.contains(id)
                Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("${lesson.optInt("order", index + 1)}. ${lesson.optString("title")}", fontWeight = FontWeight.Bold)
                        Text("${lesson.optString("level")} · ${lesson.optInt("duration")} min", color = Teal, fontSize = 12.sp)
                        Text(lesson.optString("summary"), fontSize = 14.sp)
                        Button(onClick = { onComplete(id) }, enabled = !done) { Text(if (done) "Completed" else "Mark lesson complete") }
                    }
                }
            }
        }
    }
}

@Composable
private fun PracticeScreen(patterns: List<DrumPattern>, recentScores: List<AndroidPracticeSession>, drumSounds: DrumSounds, midiInput: AndroidMidiInput, micInput: AndroidMicInput, progressStore: DrumProgressStore, requestedPatternId: String?, requestedPatternRequestId: Int, requestedBpm: Int, requestedRepetitions: Int, onResult: (AndroidPracticeSession, JSONObject) -> Unit) {
    val context = LocalContext.current
    var patternIndex by remember { mutableIntStateOf(0) }
    val pattern = patterns.getOrNull(patternIndex)
    var patternQuery by remember { mutableStateOf("") }
    val favoriteKey = androidTrainerFavoritesKey(progressStore.profileId)
    val favoritePreferences = remember(context) { context.getSharedPreferences("trainer_pattern_preferences", Context.MODE_PRIVATE) }
    var favoriteIds by remember(favoritePreferences, favoriteKey) {
        mutableStateOf(runCatching {
            val stored = favoritePreferences.getString(favoriteKey, null)
                ?: if (progressStore.profileId == "default") favoritePreferences.getString("favorites", "[]") else "[]"
            val saved = JSONArray(stored ?: "[]")
            (0 until saved.length()).mapNotNull { saved.optString(it).takeIf(String::isNotBlank) }.toSet()
        }.getOrDefault(emptySet()))
    }
    var favoritesOnly by remember { mutableStateOf(false) }
    val filteredPatterns = remember(patterns, patternQuery, favoritesOnly, favoriteIds) {
        val query = patternQuery.trim().lowercase(Locale.ROOT)
        patterns.withIndex().filter { (_, item) ->
            (!favoritesOnly || item.id in favoriteIds) && (query.isBlank() || "${item.name} ${item.level} ${item.description} ${item.id}".lowercase(Locale.ROOT).contains(query))
        }
    }
    fun toggleFavorite(id: String) {
        val next = if (id in favoriteIds) favoriteIds - id else favoriteIds + id
        favoriteIds = next
        val encoded = JSONArray().apply { next.sorted().forEach(::put) }
        favoritePreferences.edit().putString(favoriteKey, encoded.toString()).apply()
    }
    var focusVoice by remember { mutableStateOf("") }
    val practicePattern = remember(pattern, focusVoice) { pattern?.let { selected -> if (focusVoice.isBlank()) selected else selected.copy(name = "${selected.name} · ${VoiceNames[focusVoice] ?: focusVoice}", hits = selected.hits.filter { it.voice == focusVoice }) } }
    var bpm by remember { mutableIntStateOf(pattern?.bpm ?: 80) }
    var repetitions by remember { mutableIntStateOf(4) }
    var menuOpen by remember { mutableStateOf(false) }
    var repetitionsMenuOpen by remember { mutableStateOf(false) }
    var voiceMenuOpen by remember { mutableStateOf(false) }
    var active by remember { mutableStateOf(false) }
    var playhead by remember { mutableIntStateOf(-1) }
    var startAt by remember { mutableStateOf(0.0) }
    var beatMs by remember { mutableStateOf(750.0) }
    var countIn by remember { mutableIntStateOf(0) }
    var extraHits by remember { mutableIntStateOf(0) }
    var roundInputMode by remember { mutableStateOf("touch") }
    val targets = remember { mutableStateListOf<Target>() }
    var feedback by remember { mutableStateOf("") }
    var completedRound by remember { mutableStateOf(false) }
    var midiPorts by remember { mutableStateOf(emptyList<AndroidMidiPort>()) }
    var selectedMidiPort by remember { mutableStateOf<AndroidMidiPort?>(null) }
    var showMidiMenu by remember { mutableStateOf(false) }
    var bluetoothMidiDevices by remember { mutableStateOf(emptyList<AndroidBluetoothMidiDevice>()) }
    var selectedBluetoothMidiDevice by remember { mutableStateOf<AndroidBluetoothMidiDevice?>(null) }
    var showBluetoothMidiMenu by remember { mutableStateOf(false) }
    var midiStatus by remember { mutableStateOf("MIDI disconnected.") }
    var micStatus by remember { mutableStateOf("Microphone scoring is off.") }
    var micListening by remember { mutableStateOf(false) }
    var midiCorrectionMs by remember { mutableIntStateOf(0) }
    var midiCalibrationActive by remember { mutableStateOf(false) }
    var midiCalibrationStart by remember { mutableStateOf(0.0) }
    var midiCalibrationTargets by remember { mutableStateOf(emptyList<Double>()) }
    val midiCalibrationCaptured = remember { mutableStateListOf<Int>() }
    val midiCalibrationOffsets = remember { mutableStateListOf<Double>() }
    var midiCalibrationMessage by remember { mutableStateOf("") }
    val practiceScope = rememberCoroutineScope()
    LaunchedEffect(requestedPatternId, requestedPatternRequestId) {
        val requestedIndex = requestedPatternId?.let { id -> patterns.indexOfFirst { it.id == id } } ?: -1
        if (requestedIndex >= 0) {
            patternIndex = requestedIndex
            bpm = requestedBpm.coerceIn(40, 200)
            repetitions = requestedRepetitions.coerceIn(1, 16)
            focusVoice = ""
        }
    }
    val bluetoothPermissions = remember {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
    }
    val startBluetoothScan: () -> Unit = {
        bluetoothMidiDevices = emptyList()
        midiInput.scanBluetoothMidi { found ->
            if (bluetoothMidiDevices.none { it.id == found.id }) bluetoothMidiDevices = bluetoothMidiDevices + found
        }
    }
    val bluetoothPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
        if (bluetoothPermissions.all { grants[it] == true }) startBluetoothScan()
        else midiStatus = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) "Bluetooth MIDI discovery needs Nearby devices permission." else "Bluetooth MIDI discovery needs Location permission on this Android version."
    }
    val micPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            micListening = micInput.startNoiseCalibrationAndListening()
            micStatus = if (micListening) "Measuring room noise…" else "Microphone could not be started."
        } else {
            micStatus = "Microphone permission was declined. Touch and MIDI practice are still available."
        }
    }

    LaunchedEffect(selectedMidiPort?.key) {
        val key = selectedMidiPort?.key
        midiCorrectionMs = if (key == null) 0 else withContext(Dispatchers.IO) { progressStore.midiCorrection(key) }
        midiCalibrationMessage = if (midiCorrectionMs == 0) "No saved timing correction for this MIDI port." else "Saved correction for this MIDI port: ${midiCorrectionMs} ms."
    }

    fun recordHit(voice: String, velocity: Int, atMs: Double = System.nanoTime() / 1_000_000.0, audition: Boolean = true, fromMidi: Boolean = false, fromAudio: Boolean = false) {
        if (audition) drumSounds.play(voice, velocity)
        if (fromMidi && roundInputMode != "midi" && !midiCalibrationActive) return
        if (fromAudio && roundInputMode != "audio") return
        if (!fromMidi && !fromAudio && active && roundInputMode != "touch") return
        if (fromMidi && midiCalibrationActive) {
            val closest = midiCalibrationTargets.withIndex().filter { it.index !in midiCalibrationCaptured }
                .minByOrNull { abs(it.value - atMs) }
            if (closest != null && abs(closest.value - atMs) <= 220) {
                midiCalibrationCaptured.add(closest.index)
                midiCalibrationOffsets.add(atMs - closest.value)
                midiCalibrationMessage = "Calibration strike ${midiCalibrationCaptured.size} of 8."
                if (midiCalibrationCaptured.size == 8) {
                    val sorted = midiCalibrationOffsets.sorted()
                    midiCorrectionMs = ((sorted[3] + sorted[4]) / 2.0).roundToInt().coerceIn(-200, 200)
                    selectedMidiPort?.key?.let { key -> practiceScope.launch(Dispatchers.IO) { progressStore.saveMidiCorrection(key, midiCorrectionMs) } }
                    midiCalibrationActive = false
                    midiCalibrationMessage = "Saved ${midiCorrectionMs} ms correction for this MIDI port. Physical-device timing still needs validation."
                }
            } else midiCalibrationMessage = "Wait for the next click, then play one clear drum hit."
            return
        }
        if (!active || playhead < 0 || practicePattern == null) return
        val correctedAt = if (fromMidi) atMs - midiCorrectionMs else atMs
        val matched = targets.withIndex().filter { it.value.voice == voice && it.value.rating == null }
            .minByOrNull { abs(it.value.at - correctedAt) }
        if (matched != null && abs(matched.value.at - correctedAt) <= 100) {
            matched.value.rating = if (abs(matched.value.at - correctedAt) <= 50) "Great" else "Good"
            matched.value.offset = (correctedAt - matched.value.at).toLong()
        } else extraHits += 1
    }
    SideEffect { midiInput.onHit = { event -> recordHit(event.voice, event.velocity, event.atMs, audition = false, fromMidi = true) } }
    SideEffect { midiInput.onStatus = { status -> midiStatus = status } }
    SideEffect { micInput.onHit = { atMs, level ->
        val voice = focusVoice
        if (voice.isNotBlank()) recordHit(voice, level, atMs, audition = false, fromAudio = true)
    } }
    SideEffect { micInput.onStatus = { status ->
        micStatus = status
        if (status.contains("stopped", ignoreCase = true) || status.contains("unavailable", ignoreCase = true) || status.contains("permission", ignoreCase = true)) micListening = false
    } }
    DisposableEffect(micInput) {
        onDispose {
            micInput.onHit = { _, _ -> }
            micInput.onStatus = {}
        }
    }

    LaunchedEffect(midiCalibrationActive, midiCalibrationStart, bpm) {
        if (!midiCalibrationActive) return@LaunchedEffect
        val intervalMs = 60_000.0 / bpm
        val start = midiCalibrationStart
        midiCalibrationTargets = (0 until 8).map { start + it * intervalMs }
        midiCalibrationCaptured.clear(); midiCalibrationOffsets.clear()
        for (targetAt in midiCalibrationTargets) {
            while (midiCalibrationActive && System.nanoTime() / 1_000_000.0 < targetAt) delay(8)
            if (!midiCalibrationActive) return@LaunchedEffect
            drumSounds.play("hihat", 90)
        }
        if (midiCalibrationActive) {
            midiCalibrationActive = false
            midiCalibrationMessage = "Received ${midiCalibrationCaptured.size} of 8 calibration strikes. Try again with one strike per click."
        }
    }

    LaunchedEffect(active, pattern?.id, bpm, repetitions, focusVoice) {
        val scorePattern = practicePattern ?: return@LaunchedEffect
        if (!active || pattern == null) return@LaunchedEffect
        val quarter = 60_000.0 / bpm
        beatMs = quarter
        val stepMs = quarter * 4 / scorePattern.subdivision
        val start = System.nanoTime() / 1_000_000.0 + quarter * 4
        startAt = start
        val roundTargets = (0 until repetitions).flatMap { cycle -> scorePattern.hits.map { hit ->
            Target((start + cycle * scorePattern.beats * quarter + hit.step * stepMs).toLong(), hit.voice, hit.step)
        } }
        extraHits = 0
        targets.clear(); targets.addAll(roundTargets)
        val endAt = start + scorePattern.beats * quarter * repetitions
        while (active && System.nanoTime() / 1_000_000.0 < endAt) {
            val now = System.nanoTime() / 1_000_000.0
            countIn = if (now < start) (4 - ((start - now) / quarter).toInt()).coerceIn(1, 4) else 0
            playhead = if (now < start) -1 else (((now - start) / stepMs).toInt()).coerceIn(0, scorePattern.steps * repetitions - 1)
            delay(24)
        }
        if (active) {
            val great = targets.count { it.rating == "Great" }
            val good = targets.count { it.rating == "Good" }
            val missed = targets.count { it.rating == null }
            val extras = extraHits
            val total = maxOf(1, targets.size)
            val score = ((great * 100 + good * 70) / total - extras * 2).coerceIn(0, 100)
            val accuracy = ((great + good) * 100 / total).coerceIn(0, 100)
            val playedAt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())
            val session = AndroidPracticeSession(UUID.randomUUID().toString(), pattern.id, scorePattern.name, bpm, playedAt, score, accuracy, great, good, missed, extras)
            val trainerRound = JSONObject().apply {
                put("id", session.id); put("patternId", session.patternId); put("patternName", session.patternName); put("bpm", session.bpm)
                put("playedAt", session.playedAt); put("mode", "scored"); put("source", roundInputMode)
                put("ratings", JSONArray()); put("repetitions", repetitions); put("result", session.toJson()); put("summaryOnly", true)
                if (focusVoice.isNotBlank()) { put("voicePractice", "single"); put("voiceFocus", focusVoice); put("adaptation", "single-voice") }
            }
            active = false; completedRound = true; playhead = -1
            feedback = "Round complete · $score% · Great $great · Good $good · Miss $missed · Extra $extras"
            onResult(session, trainerRound)
        }
    }
    LaunchedEffect(active, playhead, pattern?.id, focusVoice, repetitions) {
        val scorePattern = practicePattern ?: return@LaunchedEffect
        if (active && playhead >= 0 && pattern != null) {
            val step = playhead % scorePattern.steps
            scorePattern.hits.filter { it.step == step }.forEach { drumSounds.play(it.voice, if (it.accent) 115 else 82) }
        }
    }
    LaunchedEffect(active, countIn) {
        if (active && countIn > 0) drumSounds.play("hihat", if (countIn == 4) 112 else 68)
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Trainer", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text("MIDI input", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = {
                val missing = bluetoothPermissions.any { context.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
                if (missing) bluetoothPermissionLauncher.launch(bluetoothPermissions) else startBluetoothScan()
            }, modifier = Modifier.weight(1f)) { Text("Scan Bluetooth MIDI", maxLines = 1) }
            Box(Modifier.weight(1f)) {
                Button(onClick = { showBluetoothMidiMenu = true }, modifier = Modifier.fillMaxWidth()) {
                    Text(selectedBluetoothMidiDevice?.label ?: "Select Bluetooth kit", maxLines = 1)
                }
                DropdownMenu(expanded = showBluetoothMidiMenu, onDismissRequest = { showBluetoothMidiMenu = false }) {
                    if (bluetoothMidiDevices.isEmpty()) DropdownMenuItem(text = { Text("No Bluetooth MIDI kits found") }, onClick = { showBluetoothMidiMenu = false }, enabled = false)
                    bluetoothMidiDevices.forEach { found -> DropdownMenuItem(text = { Text(found.label) }, onClick = {
                        selectedBluetoothMidiDevice = found; selectedMidiPort = null; showBluetoothMidiMenu = false
                    }) }
                }
            }
            Button(onClick = { selectedBluetoothMidiDevice?.let { found -> midiInput.connectBluetooth(found) { port -> selectedMidiPort = port } }, enabled = selectedBluetoothMidiDevice != null && !active) { Text("Connect") }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                Button(onClick = { midiPorts = midiInput.availablePorts(); showMidiMenu = true }, modifier = Modifier.fillMaxWidth()) {
                    Text(selectedMidiPort?.label ?: "Find MIDI drum kit", maxLines = 1)
                }
                DropdownMenu(expanded = showMidiMenu, onDismissRequest = { showMidiMenu = false }) {
                    if (midiPorts.isEmpty()) DropdownMenuItem(text = { Text("No MIDI drum outputs found") }, onClick = { showMidiMenu = false }, enabled = false)
                    midiPorts.forEach { port -> DropdownMenuItem(text = { Text(port.label) }, onClick = { midiInput.disconnect(); selectedBluetoothMidiDevice = null; selectedMidiPort = port; showMidiMenu = false }) }
                    DropdownMenuItem(text = { Text("Refresh device list") }, onClick = { midiPorts = midiInput.availablePorts() })
                }
            }
            Button(onClick = { selectedBluetoothMidiDevice = null; selectedMidiPort?.let(midiInput::connect) }, enabled = selectedMidiPort != null && selectedBluetoothMidiDevice == null && !active) { Text("Connect USB / MIDI") }
            Button(onClick = { midiInput.disconnect() }, enabled = !midiStatus.startsWith("MIDI disconnected")) { Text("Disconnect") }
        }
        Text(midiStatus, fontSize = 11.sp, color = Teal)
        Text("Single-voice microphone scoring", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = {
                if (micListening) {
                    micInput.stop()
                    micListening = false
                } else if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    micListening = micInput.startNoiseCalibrationAndListening()
                    micStatus = if (micListening) "Measuring room noise…" else "Microphone could not be started."
                } else micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            }, enabled = !active && !midiCalibrationActive, modifier = Modifier.weight(1f)) {
                Text(if (micListening) "Stop mic scoring" else "Measure room noise")
            }
            Text(if (focusVoice.isBlank()) "Choose one focus voice below first." else "Scoring ${VoiceNames[focusVoice] ?: focusVoice} only", modifier = Modifier.weight(1f), fontSize = 12.sp, color = Teal)
        }
        Text(micStatus, fontSize = 11.sp, color = Teal)
        Text("The mic detects level changes for the selected voice; it does not identify drum types or save audio. Use headphones to reduce playback bleed. Microphone scores remain experimental until real-device review.", fontSize = 11.sp, color = Color.DarkGray)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = {
                midiCalibrationActive = true
                midiCalibrationStart = System.nanoTime() / 1_000_000.0 + 4 * 60_000.0 / bpm
                midiCalibrationMessage = "Count in for four beats, then play one drum hit on each of the next eight clicks."
            }, enabled = midiStatus.startsWith("Connected") && selectedMidiPort != null && !active && !midiCalibrationActive) { Text("Calibrate MIDI timing") }
            if (midiCalibrationActive) Button(onClick = { midiCalibrationActive = false; midiCalibrationMessage = "Calibration cancelled; saved correction was not changed." }) { Text("Cancel") }
        }
        if (midiCalibrationMessage.isNotBlank()) Text(midiCalibrationMessage, fontSize = 11.sp, color = Teal)
        Text("General MIDI percussion notes map to kick, snare, hi-hat, tom, and crash. Android input timing is experimental until physical-device testing is complete.", fontSize = 11.sp, color = Color.DarkGray)
        OutlinedTextField(value = patternQuery, onValueChange = { patternQuery = it }, label = { Text("Search grooves and fills") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Favorites only", modifier = Modifier.weight(1f))
            Switch(checked = favoritesOnly, onCheckedChange = { favoritesOnly = it })
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                Button(onClick = { menuOpen = true }, modifier = Modifier.fillMaxWidth()) { Text(pattern?.let { "${it.name} · ${it.level}" } ?: "Choose pattern") }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    if (filteredPatterns.isEmpty()) DropdownMenuItem(text = { Text("No patterns match this search.") }, onClick = { menuOpen = false }, enabled = false)
                    filteredPatterns.forEach { (index, item) -> DropdownMenuItem(text = { Text("${if (item.id in favoriteIds) "★ " else ""}${item.name} · ${item.level}") }, onClick = { patternIndex = index; focusVoice = ""; bpm = item.bpm; menuOpen = false; active = false; completedRound = false }) }
                }
            }
            if (pattern != null) Button(onClick = { toggleFavorite(pattern.id) }, enabled = !active) { Text(if (pattern.id in favoriteIds) "★" else "☆") }
        }
        if (pattern != null && practicePattern != null) {
            val scorePattern = practicePattern
            Text(pattern.description, color = Color.DarkGray)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) {
                    Button(onClick = { repetitionsMenuOpen = true }, modifier = Modifier.fillMaxWidth(), enabled = !active) { Text("$repetitions repetitions") }
                    DropdownMenu(expanded = repetitionsMenuOpen, onDismissRequest = { repetitionsMenuOpen = false }) {
                        listOf(4, 8, 10, 16).forEach { count -> DropdownMenuItem(text = { Text("$count repetitions") }, onClick = { repetitions = count; repetitionsMenuOpen = false; completedRound = false }) }
                    }
                }
                Box(Modifier.weight(1f)) {
                    Button(onClick = { voiceMenuOpen = true }, modifier = Modifier.fillMaxWidth(), enabled = !active) { Text(if (focusVoice.isBlank()) "All drums" else "Focus: ${VoiceNames[focusVoice] ?: focusVoice}") }
                    DropdownMenu(expanded = voiceMenuOpen, onDismissRequest = { voiceMenuOpen = false }) {
                        DropdownMenuItem(text = { Text("All drums") }, onClick = { focusVoice = ""; voiceMenuOpen = false; completedRound = false })
                        pattern.hits.map { it.voice }.distinct().forEach { voice -> DropdownMenuItem(text = { Text(VoiceNames[voice] ?: voice) }, onClick = { focusVoice = voice; voiceMenuOpen = false; completedRound = false }) }
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("$bpm BPM", fontWeight = FontWeight.Bold)
                Slider(value = bpm.toFloat(), onValueChange = { bpm = it.roundToInt() }, valueRange = 40f..200f, modifier = Modifier.weight(1f), enabled = !active)
            }
            Text("${pattern.meter} · follow the staff and moving beat", fontSize = 12.sp, color = Teal)
            Text("Score voices: ${scorePattern.hits.map { VoiceNames[it.voice] ?: it.voice }.distinct().joinToString()}", fontSize = 12.sp, color = Color.DarkGray)
            androidx.compose.foundation.rememberScrollState().let { scroll ->
                Row(Modifier.fillMaxWidth().horizontalScroll(scroll)) {
                    for (bar in 0 until 4) {
                        val visiblePlayhead = if (playhead < 0) -1 else playhead % (scorePattern.steps * 4)
                        RhythmStaff(scorePattern, visiblePlayhead - bar * scorePattern.steps, bar, Modifier.width((scorePattern.steps * 42 + 12).dp).height(160.dp))
                    }
                }
            }
            val currentRepeat = if (playhead < 0) 1 else playhead / scorePattern.steps + 1
            val currentBar = if (playhead < 0) 1 else (playhead % (scorePattern.steps * 4)) / scorePattern.steps + 1
            val inputLabel = when (roundInputMode) { "audio" -> "microphone · ${VoiceNames[focusVoice] ?: focusVoice}"; "midi" -> "MIDI"; else -> "touch pads" }
            Text(if (active && countIn > 0) "Count in · $countIn" else if (active) "Repeat $currentRepeat of $repetitions · score bar $currentBar · step ${(playhead % scorePattern.steps) + 1} · $inputLabel" else feedback.ifBlank { "$repetitions scored repetitions · follow the notation and play with $inputLabel." }, fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = {
                    roundInputMode = when { micListening && focusVoice.isNotBlank() -> "audio"; midiStatus.startsWith("Connected") -> "midi"; else -> "touch" }
                    active = true; feedback = ""; completedRound = false; playhead = -1
                }, enabled = !active && (!micListening || focusVoice.isNotBlank())) { Text(if (completedRound) "Play again" else "Start $repetitions repetitions") }
                if (active) Button(onClick = { active = false; playhead = -1; feedback = "Round paused. Start again for a fresh count-in." }) { Text("Stop") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Voices.forEach { voice ->
                    Button(onClick = { recordHit(voice, 100) }, modifier = Modifier.weight(1f).height(64.dp), shape = CircleShape,
                        colors = ButtonDefaults.buttonColors(containerColor = if (voice == "kick") Teal else Color(0xFF333B44))) {
                        Text(VoiceNames[voice] ?: voice, fontSize = 11.sp)
                    }
                }
            }
        }
        if (recentScores.isNotEmpty()) Text("Last score · ${recentScores.first().patternName} · ${recentScores.first().score}% · ${recentScores.first().bpm} BPM", fontSize = 12.sp, color = Color.DarkGray)
    }
}

@Composable
internal fun RhythmStaff(pattern: DrumPattern, currentStep: Int, bar: Int, modifier: Modifier = Modifier, onStepClick: ((Int) -> Unit)? = null) {
    val staff = Color(0xFF384046)
    val stepCount = pattern.steps.coerceAtLeast(1)
    val editStep = onStepClick
    val notePositions = mapOf("crash" to 18f, "hihat" to 30f, "tom" to 54f, "snare" to 78f, "kick" to 102f)
    val accessibleScore = buildString {
        append("Bar ${bar + 1} drum staff. ")
        val barHits = pattern.hits.sortedBy { it.step }
        if (barHits.isEmpty()) append("Rest.")
        else barHits.forEach { hit -> append("Step ${hit.step + 1}: ${VoiceNames[hit.voice] ?: hit.voice}${if (hit.accent) ", accent" else ""}. ") }
    }
    Column(modifier.semantics(mergeDescendants = true) { contentDescription = accessibleScore }.background(Color.White, RoundedCornerShape(12.dp)).padding(6.dp)) {
        Text("Bar ${bar + 1}", fontSize = 11.sp, color = Teal, fontWeight = FontWeight.Bold)
        val canvasModifier = Modifier.fillMaxSize().then(
            if (editStep == null) Modifier else Modifier.pointerInput(stepCount, editStep) {
                detectTapGestures { offset ->
                    if (size.width > 0) editStep((offset.x / size.width * stepCount).toInt().coerceIn(0, stepCount - 1))
                }
            },
        )
        Canvas(canvasModifier) {
            val stepWidth = size.width / stepCount
            for (line in 0..4) {
                val y = 16.dp.toPx() + line * 22.dp.toPx()
                drawLine(staff, Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
            }
            for (step in 0 until pattern.steps) {
                val x = stepWidth * (step + 0.5f)
                if (step % (pattern.subdivision / 4).coerceAtLeast(1) == 0) {
                    val label = (step / (pattern.subdivision / 4).coerceAtLeast(1) + 1).toString()
                    drawContext.canvas.nativeCanvas.drawText(label, x - 4.dp.toPx(), 144.dp.toPx(), android.graphics.Paint().apply { color = android.graphics.Color.DKGRAY; textSize = 10.sp.toPx() })
                }
                if (step % (pattern.subdivision / 4).coerceAtLeast(1) == 0 && pattern.hits.none { it.step == step }) {
                    drawContext.canvas.nativeCanvas.drawText("𝄽", x - 5.dp.toPx(), 86.dp.toPx(), android.graphics.Paint().apply { color = android.graphics.Color.DKGRAY; textSize = 18.sp.toPx() })
                }
                pattern.hits.filter { it.step == step }.forEach { hit ->
                    val y = (notePositions[hit.voice] ?: 78f).dp.toPx()
                    if (hit.voice == "hihat" || hit.voice == "crash") {
                        drawLine(Color(0xFF17232B), Offset(x - 6.dp.toPx(), y - 5.dp.toPx()), Offset(x + 6.dp.toPx(), y + 5.dp.toPx()), 1.8.dp.toPx())
                        drawLine(Color(0xFF17232B), Offset(x - 6.dp.toPx(), y + 5.dp.toPx()), Offset(x + 6.dp.toPx(), y - 5.dp.toPx()), 1.8.dp.toPx())
                    } else {
                        drawOval(Color(0xFF17232B), topLeft = Offset(x - 6.dp.toPx(), y - 4.dp.toPx()), size = androidx.compose.ui.geometry.Size(12.dp.toPx(), 8.dp.toPx()))
                    }
                    drawLine(staff, Offset(x + 5.dp.toPx(), y), Offset(x + 5.dp.toPx(), y - 29.dp.toPx()), 1.4.dp.toPx())
                    if (hit.accent) {
                        val accent = Path().apply { moveTo(x - 7.dp.toPx(), y - 14.dp.toPx()); lineTo(x, y - 18.dp.toPx()); lineTo(x + 7.dp.toPx(), y - 14.dp.toPx()) }
                        drawPath(accent, Teal, style = Stroke(width = 1.4.dp.toPx()))
                    }
                }
            }
            if (currentStep >= 0 && currentStep < pattern.steps) {
                val x = stepWidth * (currentStep + 0.5f)
                drawLine(Color(0xFFE77655), Offset(x, 0f), Offset(x, size.height), 2.dp.toPx())
            }
        }
    }
}

@Composable
private fun ProgressScreen(
    completed: Int,
    recent: List<AndroidPracticeSession>,
    trainerRoundCount: Int,
    archiveMessage: String,
    pendingArchiveReview: AndroidArchiveReview?,
    pendingLocalBackupReview: AndroidLocalBackupReview?,
    reminder: LocalPracticeReminder,
    preferredBpm: Int,
    progressStore: DrumProgressStore,
    learnerProfiles: List<AndroidLocalLearnerProfile>,
    activeLearnerProfileId: String,
    lessonIds: Set<String>,
    patternIds: Set<String>,
    onCloudMerged: suspend () -> Unit,
    onSelectLearnerProfile: (String) -> Unit,
    onCreateLearnerProfile: (AndroidLocalLearnerProfile) -> Unit,
    onExport: () -> Unit,
    onImport: () -> Unit,
    onConfirmImport: () -> Unit,
    onCancelImport: () -> Unit,
    onExportLocalBackup: () -> Unit,
    onImportLocalBackup: () -> Unit,
    onConfirmLocalBackup: () -> Unit,
    onCancelLocalBackup: () -> Unit,
    onReminderEnabledChange: (Boolean) -> Unit,
    onReminderTimeChange: (Int, Int) -> Unit,
) {
    val context = LocalContext.current
    val reminderTime = formatPracticeReminderTime(context, reminder.hour, reminder.minute)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Progress", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        AndroidLearnerProfileControls(learnerProfiles, activeLearnerProfileId, onSelectLearnerProfile, onCreateLearnerProfile)
        Text("$completed lessons completed · ${recent.size} recent practice rounds")
        Text("Trainer history · $trainerRoundCount saved score summaries, included in learning archive export.", fontSize = 12.sp, color = Teal)
        Text("Your progress is stored in a local database on this device.", fontSize = 12.sp, color = Color.DarkGray)
        Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
            Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Daily practice reminder", fontWeight = FontWeight.Bold)
                        Text("A local notification around $reminderTime. No practice history or profile data is sent.", fontSize = 12.sp, color = Color.DarkGray)
                    }
                    Switch(
                        checked = reminder.enabled,
                        onCheckedChange = onReminderEnabledChange,
                        modifier = Modifier.semantics { contentDescription = "Daily practice reminder" },
                    )
                }
                Button(onClick = {
                    TimePickerDialog(context, { _, hour, minute -> onReminderTimeChange(hour, minute) }, reminder.hour, reminder.minute, DateFormat.is24HourFormat(context)).show()
                }) { Text("Choose reminder time · $reminderTime") }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = onExport) { Text("Export learning archive") }
            Button(onClick = onImport) { Text("Import archive") }
        }
        Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
            Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Full local backup", fontWeight = FontWeight.Bold)
                Text("Includes supported progress and personal content plus saved recording audio. Restore merges with this device and keeps recordings local unless you export a file.", fontSize = 12.sp, color = Color.DarkGray)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onExportLocalBackup) { Text("Export full backup") }
                    Button(onClick = onImportLocalBackup) { Text("Review backup") }
                }
            }
        }
        pendingArchiveReview?.let { review ->
            Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Review imported archive", fontWeight = FontWeight.Bold)
                    Text("${review.completedLessons.size} lesson records · ${review.sessions.size} practice rounds · ${review.bestScores.size} best scores · preferred tempo ${review.preferredBpm} BPM")
                    Text("${review.preservedEarResults} ear-training results, ${review.passthrough.optJSONArray("earTrainingPacks")?.length() ?: 0} listening packs, ${review.passthrough.optJSONArray("setlists")?.length() ?: 0} setlists, ${review.preservedTrainerRounds} Trainer rounds, and ${review.preservedSightAttempts} sight-reading attempts will be retained for later export. ${review.passthrough.optJSONArray("personalSongs")?.length() ?: 0} songs and ${review.passthrough.optJSONArray("customGrooves")?.length() ?: 0} grooves will also be preserved.")
                    if (review.ignoredLessons + review.ignoredSessions > 0) Text("${review.ignoredLessons + review.ignoredSessions} lesson or practice records use IDs this Android content version does not recognize and will be skipped.")
                    Text("Supported progress merges into this device. Review the fields above before continuing.", fontSize = 12.sp, color = Color.DarkGray)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = onConfirmImport) { Text("Merge archive") }
                        Button(onClick = onCancelImport) { Text("Cancel") }
                    }
                }
            }
        }
        pendingLocalBackupReview?.let { review ->
            val archive = review.archive
            val backupSettings = review.settings
            val reminderSettings = backupSettings.optJSONObject("practiceReminder")
            val backupReminder = if (reminderSettings?.optBoolean("enabled") == true) {
                "on at ${formatPracticeReminderTime(context, reminderSettings.optInt("hour", 19), reminderSettings.optInt("minute", 0))}"
            } else "off"
            Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Review full local backup", fontWeight = FontWeight.Bold)
                    Text("${archive.completedLessons.size} lesson records · ${archive.sessions.size} practice rounds · ${archive.bestScores.size} best scores · ${archive.passthrough.optJSONArray("personalSongs")?.length() ?: 0} personal songs · ${archive.passthrough.optJSONArray("customGrooves")?.length() ?: 0} grooves")
                    Text("${archive.passthrough.optJSONArray("setlists")?.length() ?: 0} setlists · ${archive.passthrough.optJSONArray("earTrainingPacks")?.length() ?: 0} ear-training packs · ${review.recordings.size} audio takes", fontWeight = FontWeight.SemiBold)
                    Text("${backupSettings.optJSONArray("trainerFavoriteIds")?.length() ?: 0} Trainer favorites · reminder $backupReminder")
                    Text("Restore merges supported progress, adds recordings without overwriting existing takes, and restores Trainer favorites and the reminder time. If notifications are not allowed, the reminder stays off until enabled in Progress. Audio is never uploaded.", fontSize = 12.sp, color = Color.DarkGray)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = onConfirmLocalBackup) { Text("Restore backup") }
                        Button(onClick = onCancelLocalBackup) { Text("Cancel") }
                    }
                }
            }
        }
        if (archiveMessage.isNotBlank()) Text(archiveMessage, fontSize = 12.sp, color = Teal, modifier = Modifier.semantics { contentDescription = archiveMessage })
        AndroidPracticeCloudPanel(progressStore, preferredBpm, lessonIds, patternIds, onCloudMerged)
        HorizontalDivider()
        recent.take(15).forEach { session -> Text("${session.patternName} · ${session.accuracy}% accuracy · ${session.bpm} BPM · ${session.playedAt.take(10)}", fontSize = 13.sp) }
        if (recent.isEmpty()) Text("Your scores will appear here after a practice round.", color = Color.DarkGray)
    }
}

@Composable
private fun ErrorScreen() { Text("Learning content could not be loaded.", modifier = Modifier.padding(20.dp)) }
