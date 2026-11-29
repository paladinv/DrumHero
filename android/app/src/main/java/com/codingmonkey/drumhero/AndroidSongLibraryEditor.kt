package com.codingmonkey.drumhero

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.ui.window.Dialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToInt

private val SongVoices = listOf("kick", "snare", "hihat", "openhat", "tom", "crash", "ride", "rimshot", "cowbell", "shaker", "tambourine", "custom1", "custom2", "custom3", "custom4", "custom5", "custom6", "custom7", "custom8")
private val SongVoiceLabels = mapOf(
    "kick" to "Kick", "snare" to "Snare", "hihat" to "Hi-hat", "openhat" to "Open hi-hat", "tom" to "Tom",
    "crash" to "Crash", "ride" to "Ride", "rimshot" to "Rimshot", "cowbell" to "Cowbell", "shaker" to "Shaker", "tambourine" to "Tambourine",
    "custom1" to "Custom 1", "custom2" to "Custom 2", "custom3" to "Custom 3", "custom4" to "Custom 4", "custom5" to "Custom 5", "custom6" to "Custom 6", "custom7" to "Custom 7", "custom8" to "Custom 8",
)

internal fun newAndroidSong(): JSONObject {
    val now = Instant.now().toString()
    return JSONObject()
        .put("id", "android-song-${UUID.randomUUID()}")
        .put("title", "New song")
        .put("artist", "")
        .put("difficulty", "Beginner")
        .put("bpm", 80)
        .put("meter", "4/4")
        .put("tags", JSONArray())
        .put("notes", "")
        .put("createdAt", now)
        .put("updatedAt", now)
        .put("sections", JSONArray().put(newSongSection("Verse", 80)))
}

private fun newSongSection(name: String, bpm: Int, beatsPerBar: Double = 4.0): JSONObject = JSONObject()
    .put("id", "section-${UUID.randomUUID()}")
    .put("name", name)
    .put("kind", "verse")
    .put("notes", "")
    .put("parts", JSONArray().put(newSongPart("Drums", bpm, beatsPerBar)))

private fun newSongPart(name: String, bpm: Int, beats: Double = 4.0): JSONObject = JSONObject()
    .put("id", "part-${UUID.randomUUID()}")
    .put("name", name)
    .put("bpm", bpm.coerceIn(40, 200))
    .put("beats", beats.coerceIn(0.5, 32.0))
    .put("subdivision", 16)
    .put("hits", JSONArray())

@Composable
internal fun SongEditorDialog(
    song: JSONObject,
    existing: Boolean,
    onSave: suspend (JSONObject) -> Unit,
    onDelete: suspend (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var draft by remember(song.optString("id")) { mutableStateOf(JSONObject(song.toString())) }
    var songBpmText by remember(draft.optString("id"), draft.optInt("bpm", 80)) { mutableStateOf(draft.optInt("bpm", 80).toString()) }
    var meterText by remember(draft.optString("id"), draft.optString("meter", "4/4")) { mutableStateOf(draft.optString("meter", "4/4")) }
    var invalidPartInputs by remember(song.optString("id")) { mutableStateOf(emptySet<String>()) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var confirmDelete by remember { mutableStateOf(false) }

    fun updateSong(change: (JSONObject) -> Unit) {
        val next = JSONObject(draft.toString())
        change(next)
        draft = next
    }

    fun setPartInputsValid(partId: String, valid: Boolean) {
        invalidPartInputs = if (valid) invalidPartInputs - partId else invalidPartInputs + partId
    }

    fun updateSection(sectionIndex: Int, change: (JSONObject) -> Unit) = updateSong { next ->
        val sections = next.optJSONArray("sections") ?: JSONArray()
        val section = sections.optJSONObject(sectionIndex) ?: return@updateSong
        val changed = JSONObject(section.toString())
        change(changed)
        val replacement = JSONArray()
        for (index in 0 until sections.length()) replacement.put(if (index == sectionIndex) changed else sections.opt(index))
        next.put("sections", replacement)
    }

    fun updatePart(sectionIndex: Int, partIndex: Int, change: (JSONObject) -> Unit) = updateSection(sectionIndex) { section ->
        val parts = section.optJSONArray("parts") ?: JSONArray()
        val part = parts.optJSONObject(partIndex) ?: return@updateSection
        val changed = JSONObject(part.toString())
        change(changed)
        val replacement = JSONArray()
        for (index in 0 until parts.length()) replacement.put(if (index == partIndex) changed else parts.opt(index))
        section.put("parts", replacement)
    }

    Dialog(onDismissRequest = onDismiss) {
    Surface(shape = RoundedCornerShape(20.dp), shadowElevation = 12.dp, modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth().fillMaxHeight(0.96f)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(if (existing) "Edit song arrangement" else "Create song arrangement", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text("Edit the score and section structure here. Trainer practice continues to follow the notation.")
            OutlinedTextField(draft.optString("title"), { value -> updateSong { next -> next.put("title", value.take(120)) } }, label = { Text("Song title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(draft.optString("artist"), { value -> updateSong { next -> next.put("artist", value.take(120)) } }, label = { Text("Artist or composer") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(songBpmText, { value ->
                    songBpmText = value.take(6)
                    songBpmText.toIntOrNull()?.takeIf { it in 40..200 }?.let { bpm -> updateSong { it.put("bpm", bpm) } }
                }, label = { Text("Tempo (40–200 BPM)") }, singleLine = true, isError = songBpmText.toIntOrNull()?.let { it in 40..200 } != true, modifier = Modifier.weight(1f))
                OutlinedTextField(meterText, { value ->
                    meterText = value.take(8)
                    if (validSongMeter(value)) updateSong { next ->
                        val previousBeats = portableSongMeterBeats(next.optString("meter", "4/4"))
                        val newBeats = portableSongMeterBeats(value, previousBeats)
                        next.put("meter", value.trim())
                        val sections = next.optJSONArray("sections") ?: JSONArray()
                        for (sectionIndex in 0 until sections.length()) {
                            val section = sections.optJSONObject(sectionIndex) ?: continue
                            if (section.has("meter")) continue
                            val parts = section.optJSONArray("parts") ?: continue
                            for (partIndex in 0 until parts.length()) {
                                val part = parts.optJSONObject(partIndex) ?: continue
                                if (abs(part.optDouble("beats", -1.0) - previousBeats) < 0.0001) {
                                    val subdivision = part.optInt("subdivision", 16)
                                    val newBarSteps = (newBeats * subdivision / 4.0).roundToInt()
                                    val hits = part.optJSONArray("hits") ?: JSONArray()
                                    val hasLaterHits = (0 until hits.length()).any { (hits.optJSONObject(it)?.optInt("step", -1) ?: -1) >= newBarSteps }
                                    if (!hasLaterHits) part.put("beats", newBeats)
                                }
                            }
                        }
                    }
                }, label = { Text("Meter (for example 4/4)") }, singleLine = true, isError = !validSongMeter(meterText), modifier = Modifier.weight(1f))
            }
            Text("Difficulty")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("Beginner", "Intermediate", "Advanced").forEach { level ->
                    FilterChip(selected = draft.optString("difficulty") == level, onClick = { updateSong { it.put("difficulty", level) } }, label = { Text(level) })
                }
            }
            OutlinedTextField(
                draft.optJSONArray("tags")?.let { tags -> (0 until tags.length()).map { tags.optString(it) }.joinToString(", ") }.orEmpty(),
                { value -> updateSong { next -> next.put("tags", JSONArray(value.split(',').map { it.trim() }.filter(String::isNotBlank).take(20))) } },
                label = { Text("Tags, separated by commas") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(draft.optString("notes"), { value -> updateSong { it.put("notes", value.take(2_000)) } }, label = { Text("Song notes") }, modifier = Modifier.fillMaxWidth(), minLines = 2)

            Text("Sections and score", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            val sections = draft.optJSONArray("sections") ?: JSONArray()
            for (sectionIndex in 0 until sections.length()) {
                val section = sections.optJSONObject(sectionIndex) ?: continue
                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f))) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Section ${sectionIndex + 1}", fontWeight = FontWeight.SemiBold)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(section.optString("name"), { value -> updateSection(sectionIndex) { it.put("name", value.take(80)) } }, label = { Text("Section name") }, singleLine = true, modifier = Modifier.weight(1f))
                            if (sections.length() > 1) TextButton(onClick = {
                                updateSong { next ->
                                    val old = next.optJSONArray("sections") ?: JSONArray()
                                    val removedParts = old.optJSONObject(sectionIndex)?.optJSONArray("parts") ?: JSONArray()
                                    val removedIds = (0 until removedParts.length()).mapNotNull {
                                        removedParts.optJSONObject(it)?.optString("id")?.takeIf(String::isNotBlank)
                                    }.toSet()
                                    invalidPartInputs = invalidPartInputs - removedIds
                                    next.put("sections", JSONArray().also { rows -> for (index in 0 until old.length()) if (index != sectionIndex) rows.put(old.opt(index)) })
                                }
                            }) { Text("Remove") }
                        }
                        OutlinedTextField(section.optString("notes"), { value -> updateSection(sectionIndex) { it.put("notes", value.take(1_000)) } }, label = { Text("Section notes") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                        Text("Section type")
                        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("intro", "verse", "chorus", "bridge", "fill", "outro", "other").forEach { kind ->
                                FilterChip(selected = section.optString("kind") == kind, onClick = { updateSection(sectionIndex) { it.put("kind", kind) } }, label = { Text(kind.replaceFirstChar { it.titlecase(Locale.getDefault()) }) })
                            }
                        }
                        val parts = section.optJSONArray("parts") ?: JSONArray()
                        for (partIndex in 0 until parts.length()) {
                            val part = parts.optJSONObject(partIndex) ?: continue
                            SongPartScoreEditor(
                                song = draft,
                                section = section,
                                part = part,
                                partIndex = partIndex,
                                sectionIndex = sectionIndex,
                                canRemove = parts.length() > 1,
                                onPartChange = { change -> updatePart(sectionIndex, partIndex, change) },
                                onInputValidityChange = { partId, valid -> setPartInputsValid(partId, valid) },
                                onToggleHit = { step, voice -> updatePart(sectionIndex, partIndex) { partDraft -> partDraft.put("hits", cycleSongHit(partDraft.optJSONArray("hits"), step, voice)) } },
                                onRemovePart = {
                                    setPartInputsValid(part.optString("id"), true)
                                    updateSection(sectionIndex) { sectionDraft ->
                                        val old = sectionDraft.optJSONArray("parts") ?: JSONArray()
                                        sectionDraft.put("parts", JSONArray().also { rows -> for (index in 0 until old.length()) if (index != partIndex) rows.put(old.opt(index)) })
                                    }
                                },
                            )
                        }
                        OutlinedButton(onClick = { updateSection(sectionIndex) { sectionDraft ->
                            val updatedParts = JSONArray(sectionDraft.optJSONArray("parts")?.toString() ?: "[]")
                            val meter = sectionDraft.optString("meter").ifBlank { draft.optString("meter", "4/4") }
                            val meterBeats = portableSongMeterBeats(meter)
                            updatedParts.put(newSongPart("Part ${updatedParts.length() + 1}", draft.optInt("bpm", 80), meterBeats))
                            sectionDraft.put("parts", updatedParts)
                        } }, enabled = parts.length() < 256) { Text("Add part") }
                    }
                }
            }
            OutlinedButton(onClick = { updateSong { next ->
                val current = next.optJSONArray("sections") ?: JSONArray()
                val meterBeats = portableSongMeterBeats(next.optString("meter", "4/4"))
                current.put(newSongSection("Section ${current.length() + 1}", next.optInt("bpm", 80), meterBeats))
                next.put("sections", current)
            } }, enabled = sections.length() < 32, modifier = Modifier.fillMaxWidth()) { Text("Add section") }
            if (invalidPartInputs.isNotEmpty() || songBpmText.toIntOrNull()?.let { it in 40..200 } != true || !validSongMeter(meterText)) {
                Text("Finish the tempo, meter, and total-beat values before saving.", color = MaterialTheme.colorScheme.error)
            }
            if (message.isNotBlank()) Text(message, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics {
                contentDescription = message
                liveRegion = LiveRegionMode.Polite
            })
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (existing) TextButton(onClick = { confirmDelete = true }, enabled = !busy) { Text("Delete song") }
                TextButton(onClick = onDismiss, enabled = !busy) { Text("Cancel") }
                Button(onClick = {
                    scope.launch {
                        busy = true
                        message = ""
                        try {
                            val saved = JSONObject(draft.toString()).put("updatedAt", Instant.now().toString())
                            onSave(saved)
                            onDismiss()
                        } catch (error: Exception) {
                            message = error.localizedMessage ?: "The song could not be saved."
                        } finally { busy = false }
                    }
                }, enabled = !busy && draft.optString("title").isNotBlank() && songBpmText.toIntOrNull()?.let { it in 40..200 } == true && validSongMeter(meterText) && invalidPartInputs.isEmpty()) { Text(if (busy) "Saving…" else "Save song") }
            }
        }
    }
    }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("Delete this song?") },
            text = { Text("This removes the personal chart from this device and its next archive export.") },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        busy = true
                        try { onDelete(draft.optString("id")); onDismiss() }
                        catch (error: Exception) { message = error.localizedMessage ?: "The song could not be deleted." }
                        finally { busy = false; confirmDelete = false }
                    }
                }, enabled = !busy) { Text("Delete") }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("Keep song") } },
        )
    }
}

@Composable
private fun SongPartScoreEditor(
    song: JSONObject,
    section: JSONObject,
    part: JSONObject,
    sectionIndex: Int,
    partIndex: Int,
    canRemove: Boolean,
    onPartChange: ((JSONObject) -> Unit) -> Unit,
    onInputValidityChange: (String, Boolean) -> Unit,
    onToggleHit: (Int, String) -> Unit,
    onRemovePart: () -> Unit,
) {
    var selectedVoice by remember(part.optString("id")) { mutableStateOf("snare") }
    var selectedBar by remember(part.optString("id")) { mutableIntStateOf(0) }
    val bars = portableSongPartBarCount(song, section, part)
    LaunchedEffect(bars) { if (selectedBar >= bars) selectedBar = (bars - 1).coerceAtLeast(0) }
    val meter = part.optString("meter").ifBlank { section.optString("meter").ifBlank { song.optString("meter", "4/4") } }
    val totalBeats = part.optDouble("beats", 4.0)
    var partBpmText by remember(part.optString("id"), part.optInt("bpm", song.optInt("bpm", 80))) { mutableStateOf(part.optInt("bpm", song.optInt("bpm", 80)).toString()) }
    var totalBeatsText by remember(part.optString("id"), totalBeats) { mutableStateOf(formatSongBeatCount(totalBeats)) }
    val beatsPerBar = portableSongMeterBeats(meter, totalBeats)
    val subdivision = part.optInt("subdivision", 16).coerceIn(4, 20)
    val stepsPerBar = (beatsPerBar * subdivision / 4.0).roundToInt().coerceAtLeast(1)
    val score = portableSongBarPattern(song, section, part, selectedBar)
    val validPartBpm = partBpmText.toIntOrNull()?.let { it in 40..200 } == true
    val validPartBeats = totalBeatsText.toDoubleOrNull()?.let(::validSongBeatCount) == true
    LaunchedEffect(part.optString("id"), validPartBpm, validPartBeats) {
        onInputValidityChange(part.optString("id"), validPartBpm && validPartBeats)
    }

    Column(Modifier.fillMaxWidth().padding(start = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(part.optString("name"), { value -> onPartChange { it.put("name", value.take(80)) } }, label = { Text("Part name") }, singleLine = true, modifier = Modifier.weight(1f))
            if (canRemove) TextButton(onClick = onRemovePart) { Text("Remove part") }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(partBpmText, { value ->
                partBpmText = value.take(6)
                partBpmText.toIntOrNull()?.takeIf { it in 40..200 }?.let { bpm -> onPartChange { it.put("bpm", bpm) } }
            }, label = { Text("Part BPM") }, singleLine = true, isError = !validPartBpm, modifier = Modifier.weight(1f))
            OutlinedTextField(totalBeatsText, { value ->
                totalBeatsText = value.take(5)
                totalBeatsText.toDoubleOrNull()?.takeIf(::validSongBeatCount)?.let { beats -> onPartChange { it.put("beats", beats) } }
            }, label = { Text("Total beats") }, singleLine = true, isError = !validPartBeats, modifier = Modifier.weight(1f))
        }
        OutlinedTextField(part.optString("sticking"), { value -> onPartChange { it.put("sticking", value.take(300)) } }, label = { Text("Sticking") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(part.optString("dynamics"), { value -> onPartChange { it.put("dynamics", value.take(300)) } }, label = { Text("Dynamics notes") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(part.optString("notes"), { value -> onPartChange { it.put("notes", value.take(1_000)) } }, label = { Text("Part notes") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
        Text("Choose the drum voice to edit")
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            SongVoices.forEach { voice ->
                FilterChip(selected = selectedVoice == voice, onClick = { selectedVoice = voice }, label = { Text(SongVoiceLabels[voice] ?: voice) })
            }
        }
        Text("Tap a position on the drum staff to add a hit, accent it, or remove it.")
        Text("Score preview · section ${sectionIndex + 1}, part ${partIndex + 1}", fontWeight = FontWeight.Medium)
        if (score != null) Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
            RhythmStaff(
                score, -1, selectedBar,
                Modifier.width((score.steps * 42 + 12).dp).height(150.dp),
                onStepClick = { localStep -> onToggleHit(selectedBar * stepsPerBar + localStep, selectedVoice) },
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Edit bar", fontWeight = FontWeight.Medium)
            OutlinedButton(onClick = { selectedBar = (selectedBar - 1).coerceAtLeast(0) }, enabled = selectedBar > 0) { Text("Previous") }
            Text("${selectedBar + 1} / $bars")
            OutlinedButton(onClick = { selectedBar = (selectedBar + 1).coerceAtMost(bars - 1) }, enabled = selectedBar < bars - 1) { Text("Next") }
            OutlinedButton(onClick = { if (totalBeats + beatsPerBar <= 32) onPartChange { it.put("beats", totalBeats + beatsPerBar) } }, enabled = totalBeats + beatsPerBar <= 32) { Text("Add bar") }
        }
        Text("Accessible step controls are available as an alternate editing view.")
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            repeat(stepsPerBar) { step ->
                val absoluteStep = selectedBar * stepsPerBar + step
                val hits = part.optJSONArray("hits") ?: JSONArray()
                val matches = (0 until hits.length()).mapNotNull { index -> hits.optJSONObject(index)?.takeIf { it.optInt("step", -1) == absoluteStep && it.optString("instrument") == selectedVoice } }
                val label = when { matches.isEmpty() -> "${step + 1}"; matches.first().optBoolean("accent") -> "!${step + 1}"; else -> "●${step + 1}" }
                OutlinedButton(
                    onClick = { onToggleHit(absoluteStep, selectedVoice) },
                    enabled = matches.isNotEmpty() || hits.length() < 256,
                    modifier = Modifier.width(48.dp).height(48.dp).semantics {
                        contentDescription = when { matches.isEmpty() -> "Add ${SongVoiceLabels[selectedVoice]} hit at step ${step + 1}"; matches.first().optBoolean("accent") -> "Remove ${SongVoiceLabels[selectedVoice]} hit at step ${step + 1}"; else -> "Accent ${SongVoiceLabels[selectedVoice]} hit at step ${step + 1}" }
                    },
                    shape = RoundedCornerShape(10.dp),
                ) { Text(label) }
            }
        }
        Text("A plain dot is a hit; an exclamation mark is an accent.", style = MaterialTheme.typography.bodySmall)
    }
}

private fun cycleSongHit(current: JSONArray?, step: Int, voice: String): JSONArray {
    val result = JSONArray()
    var state = 0 // no hit, normal hit, accented hit, then remove
    val hits = current ?: JSONArray()
    var changed = false
    for (index in 0 until hits.length()) {
        val hit = hits.optJSONObject(index) ?: continue
        if (!changed && hit.optInt("step", -1) == step && hit.optString("instrument") == voice) {
            changed = true
            state = if (hit.optBoolean("accent")) 2 else 1
            when (state) {
                1 -> result.put(JSONObject(hit.toString()).put("accent", true))
                2 -> Unit
            }
        } else result.put(JSONObject(hit.toString()))
    }
    if (!changed) result.put(JSONObject().put("step", step).put("instrument", voice).put("accent", false).put("velocity", 96))
    return result
}

private fun validSongMeter(value: String): Boolean {
    val match = Regex("^([1-9]|[12][0-9]|3[0-2])/(2|4|8|16)$").matchEntire(value.trim()) ?: return false
    return match.groupValues[1].toIntOrNull()?.let { it in 1..32 } == true && portableSongMeterBeats(value) <= 32.0
}

private fun formatSongBeatCount(value: Double): String =
    if (value.isFinite() && value % 1.0 == 0.0) value.toInt().toString() else value.toString()

private fun validSongBeatCount(value: Double): Boolean =
    value.isFinite() && value in 0.5..32.0 && value * 2 % 1.0 == 0.0
