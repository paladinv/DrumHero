package com.codingmonkey.drumhero

import android.Manifest
import android.content.Context
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

@Composable
internal fun MoreToolsHomeScreen(onSelect: (String) -> Unit) {
    LazyColumn(Modifier.fillMaxSize().padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Text("More learning tools", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text("Build a listening challenge, organize a song set, or save a local practice take.", color = androidx.compose.ui.graphics.Color.DarkGray)
        }
        listOf(
            Triple("ear", "Ear Training", "Create score-based listening packs and practice hearing the rhythm."),
            Triple("setlists", "Setlists", "Arrange sections from your personal songs into a rehearsal order."),
            Triple("recordings", "Recordings", "Record, review, rename, export, and remove takes stored on this device."),
            Triple("sight", "Sight Reading", "Read a drum score and play the rhythm you see."),
        ).forEach { (id, title, description) ->
            item(key = id) {
                Card(onClick = { onSelect(id) }, colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                        Text(description)
                    }
                }
            }
        }
    }
}

@Composable
internal fun AndroidSetlistsScreen(
    songs: List<JSONObject>,
    store: DrumProgressStore,
    onBack: () -> Unit,
    activeSetlistId: String?,
    activeIndex: Int,
    onStart: (JSONObject) -> Unit,
    onContinue: (JSONObject, Int) -> Unit,
    onStop: () -> Unit,
    onPracticeEntry: (DrumPattern, Int, Int) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var setlists by remember { mutableStateOf(emptyList<JSONObject>()) }
    LaunchedEffect(store) { setlists = withContext(Dispatchers.IO) { store.setlists() } }
    var isEditing by remember { mutableStateOf(false) }
    var editingId by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var entries by remember { mutableStateOf(emptyList<JSONObject>()) }
    var songId by remember { mutableStateOf(songs.firstOrNull()?.optString("id").orEmpty()) }
    val song = songs.firstOrNull { it.optString("id") == songId }
    val sections = remember(song) { song?.optJSONArray("sections")?.let { rows -> (0 until rows.length()).mapNotNull(rows::optJSONObject) }.orEmpty() }
    var sectionId by remember(sections) { mutableStateOf(sections.firstOrNull()?.optString("id").orEmpty()) }
    val section = sections.firstOrNull { it.optString("id") == sectionId }
    val parts = remember(section) { section?.optJSONArray("parts")?.let { rows -> (0 until rows.length()).mapNotNull(rows::optJSONObject) }.orEmpty() }
    var partId by remember(parts) { mutableStateOf(parts.firstOrNull()?.optString("id").orEmpty()) }
    val part = parts.firstOrNull { it.optString("id") == partId }
    val barCount = if (song != null && section != null && part != null) portableSongPartBarCount(song, section, part) else 0
    var bar by remember(partId, barCount) { mutableIntStateOf(0) }
    var bpm by remember(part) { mutableIntStateOf(part?.optInt("bpm", section?.optInt("bpm", song?.optInt("bpm", 80) ?: 80) ?: 80) ?: 80) }
    var repetitions by remember { mutableIntStateOf(4) }
    var message by remember { mutableStateOf("") }

    fun openSetlist(value: JSONObject) {
        isEditing = true
        editingId = value.optString("id")
        name = value.optString("name")
        val raw = value.optJSONArray("entries") ?: JSONArray()
        entries = (0 until raw.length()).mapNotNull { raw.optJSONObject(it)?.let { row -> JSONObject(row.toString()) } }
    }
    fun saveSetlist() {
        val id = editingId.ifBlank { UUID.randomUUID().toString() }
        val previous = setlists.firstOrNull { it.optString("id") == id }
        val value = JSONObject(previous?.toString() ?: "{}")
            .put("id", id)
            .put("name", name.trim().ifBlank { "Untitled setlist" })
            .put("createdAt", previous?.optString("createdAt").orEmpty().ifBlank { androidNow() })
            .put("updatedAt", androidNow())
            .put("entries", JSONArray().also { rows -> entries.forEach { rows.put(JSONObject(it.toString())) } })
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { store.saveSetlist(value) } }
            .onSuccess { setlists = withContext(Dispatchers.IO) { store.setlists() }; editingId = id; isEditing = true; message = "Setlist saved on this device." }
                .onFailure { message = it.localizedMessage ?: "Could not save setlist." }
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = onBack) { Text("Back to tools") }
            Button(onClick = { isEditing = true; editingId = ""; name = ""; entries = emptyList(); message = "New setlist started." }) { Text("New setlist") }
            Text("Setlists", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        }
        if (activeSetlistId != null) {
            val active = setlists.firstOrNull { it.optString("id") == activeSetlistId }
            val total = active?.optJSONArray("entries")?.length() ?: 0
            Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(if (activeIndex >= total) "Setlist complete" else "Rehearsal in progress · ${activeIndex} of $total entries complete", fontWeight = FontWeight.Bold)
                    Text(active?.optString("name", "Setlist") ?: "Setlist")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (active != null && activeIndex < total) Button(onClick = { onContinue(active, activeIndex) }) { Text("Continue to next score") }
                        Button(onClick = onStop) { Text(if (activeIndex >= total) "Clear run" else "Stop rehearsal") }
                    }
                }
            }
        }
        if (songs.isEmpty()) Text("Create a personal song in Songs before building a setlist.", color = androidx.compose.ui.graphics.Color.DarkGray)
        if (isEditing) {
            Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(if (editingId.isBlank()) "Build a setlist" else "Edit setlist", fontWeight = FontWeight.Bold)
                    OutlinedTextField(value = name, onValueChange = { name = it.take(80) }, label = { Text("Setlist name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    AndroidOptionPicker("Song", songs.map { it.optString("id") to it.optString("title", "Untitled song") }, songId) { songId = it }
                    if (sections.isNotEmpty()) AndroidOptionPicker("Section", sections.map { it.optString("id") to it.optString("name", "Section") }, sectionId) { sectionId = it }
                    if (parts.isNotEmpty()) AndroidOptionPicker("Part", parts.map { it.optString("id") to it.optString("name", "Part") }, partId) { partId = it }
                    if (barCount > 0) {
                        AndroidOptionPicker("Score bar", (0 until barCount).map { it.toString() to "Bar ${it + 1}" }, bar.toString()) { bar = it.toIntOrNull() ?: 0 }
                        AndroidOptionPicker("Tempo", (40..200 step 5).map { it.toString() to "$it BPM" }, bpm.toString()) { bpm = it.toIntOrNull() ?: 80 }
                        AndroidOptionPicker("Repetitions", listOf(1, 2, 4, 8, 16).map { it.toString() to "$it repetitions" }, repetitions.toString()) { repetitions = it.toIntOrNull() ?: 4 }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = {
                            val chosenSong = song; val chosenSection = section; val chosenPart = part
                            if (chosenSong == null || chosenSection == null || chosenPart == null || bar !in 0 until barCount) {
                                message = "Choose a song section, part, and bar first."
                            } else {
                                val entry = JSONObject()
                                    .put("id", UUID.randomUUID().toString())
                                    .put("songId", chosenSong.optString("id"))
                                    .put("songTitle", chosenSong.optString("title"))
                                    .put("sectionId", chosenSection.optString("id"))
                                    .put("sectionName", chosenSection.optString("name"))
                                    .put("partId", chosenPart.optString("id"))
                                    .put("partName", chosenPart.optString("name"))
                                    .put("bar", bar).put("bpm", bpm.coerceIn(40, 200)).put("repetitions", repetitions)
                                entries = entries + entry
                                message = "Added ${chosenSong.optString("title")} · ${chosenSection.optString("name")} · ${chosenPart.optString("name")} · bar ${bar + 1}."
                            }
                        }, enabled = song != null && section != null && part != null && barCount > 0) { Text("Add score bar") }
                        Button(onClick = ::saveSetlist, enabled = name.isNotBlank() && entries.isNotEmpty()) { Text("Save setlist") }
                    }
                    entries.forEachIndexed { index, entry ->
                        val resolved = resolveSetlistEntry(songs, entry)
                        HorizontalRuleLabel("${index + 1}. ${entry.optString("songTitle")} · ${entry.optString("sectionName")} · ${entry.optString("partName")} · bar ${entry.optInt("bar") + 1}")
                        Text("${entry.optInt("bpm", 80)} BPM · ${entry.optInt("repetitions", 4)} repetitions", fontSize = 12.sp)
                        if (resolved != null) {
                            Box(Modifier.horizontalScroll(rememberScrollState())) {
                                RhythmStaff(resolved, -1, entry.optInt("bar"), Modifier.width((resolved.steps * 34 + 16).coerceIn(320, 840).dp).height(130.dp))
                            }
                        } else Text("This score is unavailable. The original setlist entry is retained until its song chart returns.", color = androidx.compose.ui.graphics.Color.DarkGray, fontSize = 12.sp)
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { entries = entries.toMutableList().also { if (index > 0) { val row = it.removeAt(index); it.add(index - 1, row) } }; message = "Moved score bar ${index + 1} earlier." }, enabled = index > 0) { Text("Move up") }
                            Button(onClick = { entries = entries.toMutableList().also { if (index < it.lastIndex) { val row = it.removeAt(index); it.add(index + 1, row) } }; message = "Moved score bar ${index + 1} later." }, enabled = index < entries.lastIndex) { Text("Move down") }
                            Button(onClick = { entries = entries.filterIndexed { entryIndex, _ -> entryIndex != index }; message = "Removed score bar ${index + 1}." }) { Text("Remove") }
                            if (resolved != null) Button(onClick = { onPracticeEntry(resolved, entry.optInt("bpm", 80), entry.optInt("repetitions", 4)) }) { Text("Practice score") }
                        }
                    }
                }
            }
        }
        if (setlists.isNotEmpty()) {
            Text("Saved setlists", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            setlists.forEach { saved ->
                val count = saved.optJSONArray("entries")?.length() ?: 0
                Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(saved.optString("name"), fontWeight = FontWeight.Bold)
                        Text("$count score bars · updated ${saved.optString("updatedAt").take(10)}", fontSize = 12.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { openSetlist(saved) }) { Text("Edit") }
                            Button(onClick = { scope.launch { onStart(saved) } }, enabled = count > 0) { Text("Start rehearsal") }
                            Button(onClick = { scope.launch { withContext(Dispatchers.IO) { store.deleteSetlist(saved.optString("id")) }; setlists = withContext(Dispatchers.IO) { store.setlists() }; if (editingId == saved.optString("id")) { editingId = ""; entries = emptyList(); isEditing = false }; if (activeSetlistId == saved.optString("id")) onStop(); message = "Setlist deleted." } }) { Text("Delete") }
                        }
                    }
                }
            }
        }
        if (message.isNotBlank()) Text(message, color = androidx.compose.ui.graphics.Color(0xFF166456), modifier = Modifier.semantics { contentDescription = message })
        Spacer(Modifier.height(8.dp))
    }
}

internal fun resolveSetlistEntry(songs: List<JSONObject>, entry: JSONObject): DrumPattern? {
    val song = songs.firstOrNull { it.optString("id") == entry.optString("songId") } ?: return null
    val sections = song.optJSONArray("sections") ?: return null
    val section = (0 until sections.length()).mapNotNull(sections::optJSONObject).firstOrNull { it.optString("id") == entry.optString("sectionId") } ?: return null
    val parts = section.optJSONArray("parts") ?: return null
    val part = (0 until parts.length()).mapNotNull(parts::optJSONObject).firstOrNull { it.optString("id") == entry.optString("partId") } ?: return null
    return portableSongBarPattern(song, section, part, entry.optInt("bar", 0))
}

@Composable
internal fun AndroidEarTrainingScreen(patterns: List<DrumPattern>, store: DrumProgressStore, sounds: DrumSounds, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var packs by remember { mutableStateOf(emptyList<JSONObject>()) }
    LaunchedEffect(store) { packs = withContext(Dispatchers.IO) { store.earTrainingPacks() } }
    var creating by remember { mutableStateOf(false) }
    var packName by remember { mutableStateOf("") }
    var selectedPatternIds by remember { mutableStateOf(emptySet<String>()) }
    var selectedPackId by remember { mutableStateOf("") }
    var activePack by remember { mutableStateOf<JSONObject?>(null) }
    var target by remember { mutableStateOf<DrumPattern?>(null) }
    var choices by remember { mutableStateOf(emptyList<DrumPattern>()) }
    var answered by remember { mutableStateOf(false) }
    var correct by remember { mutableStateOf(false) }
    var roundScore by remember { mutableIntStateOf(0) }
    var questionNumber by remember { mutableIntStateOf(0) }
    var replayCount by remember { mutableIntStateOf(0) }
    var totalRoundReplays by remember { mutableIntStateOf(0) }
    var replaySignal by remember { mutableIntStateOf(0) }
    var roundDone by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf("") }
    var loadError by remember { mutableStateOf("") }

    fun createQuestion(pack: JSONObject, number: Int, score: Int) {
        val raw = pack.optJSONArray("items") ?: return
        val candidates = (0 until raw.length()).mapNotNull { index -> raw.optJSONObject(index)?.let(::patternFromJson) }.distinctBy { it.id }
        if (candidates.size < 2) { feedback = "This pack needs at least two different scores."; return }
        if (number == 1) totalRoundReplays = 0
        val expected = candidates.random()
        val optionCount = minOf(4, candidates.size)
        val options = (candidates.filterNot { it.id == expected.id }.shuffled().take(optionCount - 1) + expected).shuffled()
        target = expected
        choices = options
        questionNumber = number
        roundScore = score
        answered = false
        correct = false
        replayCount = 0
        roundDone = false
        replaySignal++
    }

    LaunchedEffect(replaySignal, target?.id) {
        val clue = target ?: return@LaunchedEffect
        val bpm = 82.0
        val quarterMs = (60_000.0 / bpm).toLong()
        repeat(4) { beat ->
            sounds.play("hihat", if (beat == 0) 110 else 64)
            delay(quarterMs)
        }
        val stepMs = (60_000.0 / bpm * 4.0 / clue.subdivision).toLong().coerceAtLeast(1)
        var cursor = 0
        for (step in 0 until clue.steps) {
            if (step > cursor) delay((step - cursor) * stepMs)
            clue.hits.filter { it.step == step }.forEach { sounds.play(it.voice, if (it.accent) 116 else 88) }
            cursor = step
        }
        val remaining = clue.steps - cursor
        if (remaining > 0) delay(remaining * stepMs)
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Ear Training", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Button(onClick = onBack) { Text("Back to tools") }
        Text("Listen to a short drum phrase, then choose the matching notation. Scores and custom packs stay on this device.", color = androidx.compose.ui.graphics.Color.DarkGray)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { creating = false; activePack = null; target = null; feedback = "" }) { Text("Practice a pack") }
            Button(onClick = { creating = true; activePack = null; target = null; feedback = "" }) { Text("Create a pack") }
        }
        if (creating) {
            Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Build a listening challenge", fontWeight = FontWeight.Bold)
                    OutlinedTextField(value = packName, onValueChange = { packName = it.take(80) }, label = { Text("Pack name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Text("Choose 2–12 distinct drum scores. Each score becomes a listening prompt and a notation choice.", fontSize = 12.sp)
                    patterns.forEach { pattern ->
                        val checked = pattern.id in selectedPatternIds
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().semantics { contentDescription = "${pattern.name}, ${pattern.meter}, ${if (checked) "selected" else "not selected"}" }) {
                            Checkbox(checked = checked, onCheckedChange = { selectedPatternIds = if (it) selectedPatternIds + pattern.id else selectedPatternIds - pattern.id })
                            Column(Modifier.weight(1f)) {
                                Text(pattern.name, fontWeight = FontWeight.SemiBold)
                                Text("${pattern.meter} · ${pattern.subdivision}-note grid · ${pattern.hits.size} notes", fontSize = 11.sp, color = androidx.compose.ui.graphics.Color.DarkGray)
                            }
                        }
                    }
                    Button(onClick = {
                        val chosen = patterns.filter { it.id in selectedPatternIds }.distinctBy { it.id }.take(12)
                        if (packName.isBlank() || chosen.size !in 2..12) {
                            feedback = "Enter a name and choose between two and twelve different scores."
                        } else {
                            val pack = JSONObject().put("id", UUID.randomUUID().toString()).put("name", packName.trim())
                                .put("createdAt", androidNow())
                                .put("items", JSONArray().also { rows -> chosen.forEach { rows.put(patternToJson(it)) } })
                            scope.launch {
                                runCatching { withContext(Dispatchers.IO) { store.saveEarTrainingPack(pack) } }
                                    .onSuccess { packs = withContext(Dispatchers.IO) { store.earTrainingPacks() }; packName = ""; selectedPatternIds = emptySet(); creating = false; feedback = "Listening pack saved." }
                                    .onFailure { feedback = it.localizedMessage ?: "Could not save listening pack." }
                            }
                        }
                    }, enabled = packName.isNotBlank() && selectedPatternIds.size in 2..12) { Text("Save listening pack") }
                }
            }
        } else if (activePack == null) {
            if (packs.isEmpty()) Text("No custom listening packs yet. Create one from your groove catalog or import a learning archive that contains packs.")
            packs.forEach { pack ->
                Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(pack.optString("name"), fontWeight = FontWeight.Bold)
                        Text("${pack.optJSONArray("items")?.length() ?: 0} score choices · saved ${pack.optString("createdAt").take(10)}", fontSize = 12.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { activePack = pack; selectedPackId = pack.optString("id"); createQuestion(pack, 1, 0) }) { Text("Start five questions") }
                            Button(onClick = { scope.launch { withContext(Dispatchers.IO) { store.deleteEarTrainingPack(pack.optString("id")) }; packs = withContext(Dispatchers.IO) { store.earTrainingPacks() }; feedback = "Listening pack deleted." } }) { Text("Delete") }
                        }
                    }
                }
            }
        } else {
            val pack = activePack!!
            Text("${pack.optString("name")} · question $questionNumber of 5 · score $roundScore", fontWeight = FontWeight.Bold)
            Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Listen to the drum phrase, then match its score.", fontWeight = FontWeight.SemiBold)
                    Button(onClick = { replayCount++; totalRoundReplays++; replaySignal++ }, enabled = !roundDone) { Text("Play phrase again${if (replayCount > 0) " · $replayCount replays" else ""}") }
                    choices.forEachIndexed { index, option ->
                        val letter = ('A'.code + index).toChar()
                        Text("Score $letter", fontWeight = FontWeight.Bold)
                        Box(Modifier.horizontalScroll(rememberScrollState())) {
                            RhythmStaff(option, -1, 0, Modifier.width((option.steps * 30 + 16).coerceIn(320, 840).dp).height(138.dp))
                        }
                        Button(onClick = {
                            if (!answered) {
                                answered = true
                                correct = option.id == target?.id
                                val nextScore = roundScore + if (correct) 1 else 0
                                roundScore = nextScore
                                if (correct) feedback = "Correct. The rhythm matches the notation."
                                else feedback = "Not quite. The pattern is ${target?.name ?: "the hidden score"}."
                            }
                        }, enabled = !answered && !roundDone) { Text("Choose score $letter") }
                    }
                    if (answered && questionNumber < 5) Button(onClick = { createQuestion(pack, questionNumber + 1, roundScore) }) { Text("Next question") }
                    if (answered && questionNumber == 5) Button(onClick = {
                        val finalScore = (roundScore * 100 / 5).coerceIn(0, 100)
                        val result = JSONObject().put("id", UUID.randomUUID().toString()).put("playedAt", androidNow())
                            .put("level", "groove").put("mode", "identify").put("score", finalScore)
                            .put("replays", totalRoundReplays).put("assisted", false).put("challengePackId", selectedPackId)
                            .put("challengePackIndex", 5).put("skills", JSONArray().put("rests").put("voice-separation"))
                        scope.launch {
                            runCatching { withContext(Dispatchers.IO) { store.saveEarTrainingResult(result) } }
                                .onSuccess { roundDone = true; feedback = "Round saved · $finalScore% · $roundScore of 5 correct." }
                                .onFailure { loadError = it.localizedMessage ?: "Could not save the result." }
                        }
                    }) { Text("Finish and save result") }
                    if (roundDone) Button(onClick = { activePack = null; target = null; roundDone = false; feedback = "" }) { Text("Back to listening packs") }
                }
            }
        }
        if (feedback.isNotBlank()) Text(feedback, fontWeight = FontWeight.SemiBold, color = androidx.compose.ui.graphics.Color(0xFF166456), modifier = Modifier.semantics { contentDescription = feedback })
        if (loadError.isNotBlank()) Text(loadError, color = MaterialTheme.colorScheme.error)
    }
}

private fun patternToJson(pattern: DrumPattern) = JSONObject()
    .put("id", pattern.id).put("name", pattern.name).put("level", pattern.level)
    .put("description", pattern.description).put("beats", pattern.beats).put("subdivision", pattern.subdivision)
    .put("defaultBpm", pattern.bpm).put("meter", pattern.meter)
    .put("hits", JSONArray().also { rows -> pattern.hits.forEach { hit -> rows.put(JSONObject().put("step", hit.step).put("instrument", hit.voice).put("accent", hit.accent)) } })

private fun patternFromJson(row: JSONObject): DrumPattern? = runCatching {
    val hits = row.optJSONArray("hits") ?: error("missing score notes")
    val beatCount = row.optDouble("beats", Double.NaN)
    val subdivision = row.optInt("subdivision", -1)
    require(beatCount.isFinite() && beatCount > 0 && subdivision > 0)
    val parsed = (0 until hits.length()).map { index ->
        val hit = hits.getJSONObject(index)
        PatternHit(hit.getInt("step"), hit.getString("instrument"), hit.optBoolean("accent"))
    }
    DrumPattern(row.optString("id"), row.optString("name"), row.optString("level", "Beginner"), row.optString("description", "Listening score."), beatCount,
        subdivision, row.optInt("defaultBpm", 82).coerceIn(40, 200), row.optString("meter", "4/4"), parsed)
}.getOrNull()

@Composable
internal fun AndroidRecordingsScreen(songs: List<JSONObject>, store: DrumProgressStore, onExportRecording: (JSONObject) -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var recordings by remember { mutableStateOf(emptyList<JSONObject>()) }
    var title by remember { mutableStateOf("") }
    var recording by remember { mutableStateOf<MediaRecorder?>(null) }
    var recordingId by remember { mutableStateOf("") }
    var recordingStarted by remember { mutableLongStateOf(0L) }
    var recordingElapsedTick by remember { mutableLongStateOf(0L) }
    var status by remember { mutableStateOf("") }
    var playingId by remember { mutableStateOf("") }
    var renameTakeId by remember { mutableStateOf("") }
    var renameDraft by remember { mutableStateOf("") }
    var player by remember { mutableStateOf<MediaPlayer?>(null) }
    var playbackSpeed by remember { mutableStateOf(1f) }
    var selectedSongId by remember { mutableStateOf(songs.firstOrNull()?.optString("id").orEmpty()) }
    val selectedSong = songs.firstOrNull { it.optString("id") == selectedSongId }
    val selectedSections = selectedSong?.optJSONArray("sections")?.let { rows -> (0 until rows.length()).mapNotNull(rows::optJSONObject) }.orEmpty()
    var selectedSectionId by remember { mutableStateOf(selectedSections.firstOrNull()?.optString("id").orEmpty()) }
    val selectedSection = selectedSections.firstOrNull { it.optString("id") == selectedSectionId }
    val selectedParts = selectedSection?.optJSONArray("parts")?.let { rows -> (0 until rows.length()).mapNotNull(rows::optJSONObject) }.orEmpty()
    var selectedPartId by remember { mutableStateOf(selectedParts.firstOrNull()?.optString("id").orEmpty()) }
    val selectedPart = selectedParts.firstOrNull { it.optString("id") == selectedPartId }
    val selectedBarCount = if (selectedSong != null && selectedSection != null && selectedPart != null) portableSongPartBarCount(selectedSong, selectedSection, selectedPart) else 0
    var selectedBar by remember { mutableIntStateOf(0) }
    var practiceNote by remember { mutableStateOf("") }
    var linkTakeId by remember { mutableStateOf("") }
    var linkMessage by remember { mutableStateOf("") }
    LaunchedEffect(store) { recordings = withContext(Dispatchers.IO) { store.localRecordings() } }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) startTakeRecording(context, { mediaRecorder, id, started -> recording = mediaRecorder; recordingId = id; recordingStarted = started; recordingElapsedTick = started; status = "Recording locally. Tap Stop to save this take." }) { error -> status = error }
        else status = "Microphone permission was not granted. No audio was recorded."
    }
    LaunchedEffect(recording) { while (recording != null) { delay(500); recordingElapsedTick = SystemClock.elapsedRealtime() } }
    fun stopPlayback() { runCatching { player?.stop() }; runCatching { player?.release() }; player = null; playingId = "" }
    fun editScoreLink(take: JSONObject) {
        linkTakeId = take.optString("id")
        selectedSongId = take.optString("songId").ifBlank { songs.firstOrNull()?.optString("id").orEmpty() }
        val song = songs.firstOrNull { it.optString("id") == selectedSongId }
        val sections = song?.optJSONArray("sections")?.let { rows -> (0 until rows.length()).mapNotNull(rows::optJSONObject) }.orEmpty()
        selectedSectionId = take.optString("sectionId").ifBlank { sections.firstOrNull()?.optString("id").orEmpty() }
        val section = sections.firstOrNull { it.optString("id") == selectedSectionId }
        val parts = section?.optJSONArray("parts")?.let { rows -> (0 until rows.length()).mapNotNull(rows::optJSONObject) }.orEmpty()
        selectedPartId = take.optString("partId").ifBlank { parts.firstOrNull()?.optString("id").orEmpty() }
        selectedBar = take.optInt("bar", 0).coerceAtLeast(0)
        practiceNote = take.optString("practiceNote")
    }
    fun saveScoreLink(take: JSONObject) {
        val song = selectedSong; val section = selectedSection; val part = selectedPart
        val updated = JSONObject(take.toString()).apply {
            remove("songId"); remove("songTitle"); remove("sectionId"); remove("sectionName")
            remove("partId"); remove("partName"); remove("bar"); remove("scoreBpm")
            put("practiceNote", practiceNote.trim().take(500))
            if (song != null && section != null && part != null && selectedBar in 0 until selectedBarCount) {
                put("songId", song.optString("id")).put("songTitle", song.optString("title"))
                put("sectionId", section.optString("id")).put("sectionName", section.optString("name"))
                put("partId", part.optString("id")).put("partName", part.optString("name"))
                put("bar", selectedBar).put("scoreBpm", part.optInt("bpm", song.optInt("bpm", 80)).coerceIn(40, 200))
            }
        }
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { store.saveLocalRecording(updated) } }
                .onSuccess { recordings = withContext(Dispatchers.IO) { store.localRecordings() }; linkTakeId = ""; linkMessage = "Score link and note saved." }
                .onFailure { linkMessage = it.localizedMessage ?: "Could not save the score link." }
        }
    }
    fun stopAndSaveRecording() {
        val active = recording ?: return
        val id = recordingId
        val duration = (SystemClock.elapsedRealtime() - recordingStarted).coerceAtLeast(0)
        runCatching { active.stop() }.onFailure {
            recordingFile(context, id)?.delete()
            status = "The recording was too short or could not be finalized. No take was saved."
        }.onSuccess {
            val file = recordingFile(context, id)
            if (file == null || !file.isFile) status = "The recording file is missing, so no take was saved."
            else if (file.length() == 0L) { file.delete(); status = "The recording file was empty, so it was removed." }
            else {
                val row = JSONObject().put("id", id).put("title", title.trim().ifBlank { "Practice take ${recordings.size + 1}" }.take(80))
                    .put("createdAt", androidNow()).put("durationMs", duration).put("sizeBytes", file.length()).put("mimeType", "audio/mp4")
                    .put("practiceNote", practiceNote.trim().take(500))
                    .apply {
                        val song = selectedSong; val section = selectedSection; val part = selectedPart
                        if (song != null && section != null && part != null && selectedBar in 0 until selectedBarCount) {
                            put("songId", song.optString("id")).put("songTitle", song.optString("title"))
                            put("sectionId", section.optString("id")).put("sectionName", section.optString("name"))
                            put("partId", part.optString("id")).put("partName", part.optString("name"))
                            put("bar", selectedBar).put("scoreBpm", part.optInt("bpm", song.optInt("bpm", 80)).coerceIn(40, 200))
                        }
                    }
                scope.launch {
                    runCatching { withContext(Dispatchers.IO) { store.saveLocalRecording(row) } }
                        .onSuccess { recordings = withContext(Dispatchers.IO) { store.localRecordings() }; status = "Take saved on this device · ${formatDuration(duration)}." }
                        .onFailure { file.delete(); status = it.localizedMessage ?: "Could not save take details." }
                }
            }
        }
        runCatching { active.reset() }; runCatching { active.release() }
        recording = null; recordingId = ""
    }
    DisposableEffect(Unit) {
        onDispose {
            stopPlayback()
            recording?.let { active ->
                runCatching { active.stop() }
                runCatching { active.release() }
                recordingFile(context, recordingId)?.delete()
            }
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(stringResource(R.string.recording_title), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Button(onClick = onBack, enabled = recording == null) { Text(stringResource(R.string.recording_back_tools)) }
        Text(stringResource(R.string.recording_storage_notice), fontSize = 12.sp, color = androidx.compose.ui.graphics.Color.DarkGray)
        OutlinedTextField(value = title, onValueChange = { title = it.take(80) }, label = { Text(stringResource(R.string.recording_take_name_optional)) }, singleLine = true, modifier = Modifier.fillMaxWidth(), enabled = recording == null)
        if (songs.isNotEmpty()) {
            Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(if (linkTakeId.isBlank()) stringResource(R.string.recording_score_link_next) else stringResource(R.string.recording_score_link_edit), fontWeight = FontWeight.Bold)
                    AndroidOptionPicker(stringResource(R.string.recording_song), songs.map { it.optString("id") to it.optString("title", "Untitled song") }, selectedSongId) { id ->
                        selectedSongId = id
                        val firstSection = songs.firstOrNull { it.optString("id") == id }?.optJSONArray("sections")?.optJSONObject(0)
                        selectedSectionId = firstSection?.optString("id").orEmpty()
                        selectedPartId = firstSection?.optJSONArray("parts")?.optJSONObject(0)?.optString("id").orEmpty()
                        selectedBar = 0
                    }
                    if (selectedSections.isNotEmpty()) AndroidOptionPicker(stringResource(R.string.recording_section), selectedSections.map { it.optString("id") to it.optString("name", "Section") }, selectedSectionId) { id ->
                        selectedSectionId = id
                        val firstPart = selectedSections.firstOrNull { it.optString("id") == id }?.optJSONArray("parts")?.optJSONObject(0)
                        selectedPartId = firstPart?.optString("id").orEmpty()
                        selectedBar = 0
                    }
                    if (selectedParts.isNotEmpty()) AndroidOptionPicker(stringResource(R.string.recording_part), selectedParts.map { it.optString("id") to it.optString("name", "Part") }, selectedPartId) { selectedPartId = it; selectedBar = 0 }
                    if (selectedBarCount > 0) AndroidOptionPicker(stringResource(R.string.recording_bar), (0 until selectedBarCount).map { it.toString() to "Bar ${it + 1}" }, selectedBar.toString()) { selectedBar = it.toIntOrNull() ?: 0 }
                    OutlinedTextField(value = practiceNote, onValueChange = { practiceNote = it.take(500) }, label = { Text(stringResource(R.string.recording_practice_note)) }, modifier = Modifier.fillMaxWidth(), minLines = 2, enabled = recording == null)
                    if (linkTakeId.isNotBlank()) {
                        val linkedTake = recordings.firstOrNull { it.optString("id") == linkTakeId }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (linkedTake != null) Button(onClick = { saveScoreLink(linkedTake) }, enabled = recording == null) { Text(stringResource(R.string.recording_save_score_link)) }
                            Button(onClick = { linkTakeId = ""; practiceNote = ""; linkMessage = "" }) { Text(stringResource(R.string.recording_cancel)) }
                        }
                    }
                    if (linkMessage.isNotBlank()) Text(linkMessage, color = androidx.compose.ui.graphics.Color(0xFF166456), modifier = Modifier.semantics { contentDescription = linkMessage })
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (recording == null) Button(onClick = {
                stopPlayback()
                if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    startTakeRecording(context, { mediaRecorder, id, started -> recording = mediaRecorder; recordingId = id; recordingStarted = started; recordingElapsedTick = started; status = "Recording locally. Tap Stop to save this take." }) { error -> status = error }
                } else permission.launch(Manifest.permission.RECORD_AUDIO)
            }) { Text(stringResource(R.string.recording_start)) }
            else Button(onClick = ::stopAndSaveRecording) { Text(stringResource(R.string.recording_stop_save)) }
        }
        if (recording != null) Text(stringResource(R.string.recording_active_duration, formatDuration((recordingElapsedTick - recordingStarted).coerceAtLeast(0))), fontWeight = FontWeight.Bold, color = androidx.compose.ui.graphics.Color(0xFF166456))
        if (status.isNotBlank()) Text(status, color = androidx.compose.ui.graphics.Color(0xFF166456), modifier = Modifier.semantics { contentDescription = status; liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite })
        if (recordings.isEmpty()) Text(stringResource(R.string.recording_empty), color = androidx.compose.ui.graphics.Color.DarkGray)
        recordings.forEach { take ->
            val id = take.optString("id")
            val file = recordingFile(context, id)
            Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(take.optString("title", "Practice take"), fontWeight = FontWeight.Bold)
                    Text("${formatDuration(take.optLong("durationMs"))} · ${formatBytes(take.optLong("sizeBytes"))} · ${take.optString("createdAt").take(10)}", fontSize = 12.sp)
                    val linkedPattern = resolveSetlistEntry(songs, JSONObject().put("songId", take.optString("songId")).put("sectionId", take.optString("sectionId")).put("partId", take.optString("partId")).put("bar", take.optInt("bar", 0)))
                    if (linkedPattern != null) {
                        Text("${take.optString("songTitle")} · ${take.optString("sectionName")} · ${take.optString("partName")} · bar ${take.optInt("bar") + 1} · ${take.optInt("scoreBpm", 80)} BPM", fontWeight = FontWeight.SemiBold)
                        Box(Modifier.horizontalScroll(rememberScrollState())) {
                            RhythmStaff(linkedPattern, -1, take.optInt("bar"), Modifier.width((linkedPattern.steps * 34 + 16).coerceIn(320, 840).dp).height(130.dp))
                        }
                    }
                    if (take.optString("practiceNote").isNotBlank()) Text(stringResource(R.string.recording_practice_note_value, take.optString("practiceNote")))
                    if (renameTakeId == id) {
                        OutlinedTextField(value = renameDraft, onValueChange = { renameDraft = it.take(80) }, label = { Text(stringResource(R.string.recording_take_name)) }, singleLine = true, modifier = Modifier.fillMaxWidth(), enabled = recording == null)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = {
                                val updated = JSONObject(take.toString()).put("title", renameDraft.trim().ifBlank { take.optString("title") }.take(80))
                                scope.launch {
                                    runCatching { withContext(Dispatchers.IO) { store.saveLocalRecording(updated) } }
                                        .onSuccess { recordings = withContext(Dispatchers.IO) { store.localRecordings() }; renameTakeId = ""; status = "Take renamed." }
                                        .onFailure { status = it.localizedMessage ?: "Could not rename take." }
                                }
                            }, enabled = renameDraft.isNotBlank() && recording == null) { Text(stringResource(R.string.recording_save_name)) }
                            Button(onClick = { renameTakeId = ""; renameDraft = "" }) { Text(stringResource(R.string.recording_cancel)) }
                        }
                    }
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = {
                            stopPlayback()
                            if (file?.isFile == true) runCatching {
                                player = MediaPlayer().apply {
                                    setDataSource(file.absolutePath)
                                    setOnCompletionListener { stopPlayback() }
                                    prepare()
                                    if (playbackSpeed != 1f) setPlaybackParams(android.media.PlaybackParams().setSpeed(playbackSpeed))
                                    start()
                                }
                                playingId = id
                            }.onFailure { status = it.localizedMessage ?: "Could not play recording." }
                            else status = "This take’s audio file is missing. Restore it from a full local backup or remove its record."
                        }, enabled = recording == null && file?.isFile == true) { Text(stringResource(if (playingId == id) R.string.recording_restart else R.string.recording_play)) }
                        if (renameTakeId != id) Button(onClick = { renameTakeId = id; renameDraft = take.optString("title") }, enabled = recording == null) { Text(stringResource(R.string.recording_rename)) }
                        Button(onClick = { playbackSpeed = if (playbackSpeed == 1f) 0.75f else 1f; player?.let { active -> runCatching { active.setPlaybackParams(android.media.PlaybackParams().setSpeed(playbackSpeed)) } } }, enabled = recording == null) { Text(stringResource(if (playbackSpeed == 1f) R.string.recording_slow else R.string.recording_normal)) }
                        Button(onClick = { editScoreLink(take) }, enabled = recording == null) { Text(stringResource(if (linkTakeId == id) R.string.recording_edit_link else R.string.recording_link_note)) }
                        Button(onClick = { onExportRecording(take) }, enabled = recording == null && file?.isFile == true) { Text(stringResource(R.string.recording_export_audio)) }
                        Button(onClick = {
                            stopPlayback(); file?.delete()
                            scope.launch { withContext(Dispatchers.IO) { store.deleteLocalRecording(id) }; recordings = withContext(Dispatchers.IO) { store.localRecordings() }; status = "Take deleted from this device." }
                        }, enabled = recording == null) { Text(stringResource(R.string.recording_delete)) }
                    }
                }
            }
        }
    }
}

@Suppress("DEPRECATION")
private fun startTakeRecording(
    context: Context,
    onStarted: (MediaRecorder, String, Long) -> Unit,
    onError: (String) -> Unit = {},
) {
    val id = UUID.randomUUID().toString()
    val directory = File(context.filesDir, "recordings").apply { mkdirs() }
    val file = File(directory, "$id.m4a")
    var recorder: MediaRecorder? = null
    try {
        recorder = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        recorder?.setAudioSource(MediaRecorder.AudioSource.MIC)
        recorder?.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        recorder?.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        recorder?.setAudioSamplingRate(44_100)
        recorder?.setAudioEncodingBitRate(128_000)
        recorder?.setOutputFile(file.absolutePath)
        recorder?.prepare()
        recorder?.start()
        val startedRecorder = recorder ?: error("Could not initialize the recording service.")
        onStarted(startedRecorder, id, SystemClock.elapsedRealtime())
    } catch (error: Exception) {
        runCatching { recorder?.reset() }; runCatching { recorder?.release() }
        file.delete()
        onError(error.localizedMessage ?: "Could not start the microphone recording.")
    }
}

internal fun recordingFile(context: Context, id: String): File? {
    if (!Regex("[a-fA-F0-9-]{36}").matches(id)) return null
    return File(File(context.filesDir, "recordings"), "$id.m4a")
}

private fun formatDuration(milliseconds: Long): String {
    val totalSeconds = (milliseconds.coerceAtLeast(0) / 1000).toInt()
    return "%d:%02d".format(totalSeconds / 60, totalSeconds % 60)
}

private fun formatBytes(bytes: Long): String = if (bytes < 1_000_000) "${(bytes / 1000).coerceAtLeast(1)} KB" else "%.1f MB".format(bytes / 1_000_000.0)

internal fun androidNow(): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())

@Composable
private fun AndroidOptionPicker(label: String, options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    var expanded by remember(label) { mutableStateOf(false) }
    val selectedLabel = options.firstOrNull { it.first == selected }?.second ?: "Choose"
    Box {
        Button(onClick = { expanded = true }, modifier = Modifier.semantics { contentDescription = "$label: $selectedLabel" }) { Text("$label · $selectedLabel") }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { (id, text) -> DropdownMenuItem(text = { Text(text) }, onClick = { onSelect(id); expanded = false }) }
        }
    }
}

@Composable
private fun HorizontalRuleLabel(label: String) {
    Text(label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 5.dp))
}
