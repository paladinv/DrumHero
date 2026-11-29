package com.codingmonkey.drumhero

import android.graphics.Paint
import android.graphics.Typeface
import android.util.Base64
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.focus.focusable
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.nativeKeyEvent
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.time.Instant
import android.view.KeyEvent as NativeKeyEvent
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong

private data class AndroidSightSettings(val level: String, val bpm: Int, val bars: Int, val meter: String, val dynamicsFocus: Boolean = false, val mixedMeters: Boolean = false, val triplets: Boolean = false, val focusRhythm: String = "mixed", val style: String = "varied", val density: String = "balanced", val rudimentFocus: String? = null, val articulationFocus: String? = null, val focusVoice: String = "mixed")
private data class AndroidSightNote(val step: Int, val voice: String, val accent: Boolean = false, val velocityTarget: Int? = null, val articulation: String? = null, val sticking: String? = null)
private data class AndroidSightExercise(val seed: Long, val settings: AndroidSightSettings, val subdivision: Int, val beatsPerBar: Double, val stepsPerBar: Int, val hits: List<AndroidSightNote>, val sourceLabel: String? = null, val barMeters: List<String> = emptyList()) {
    val meters: List<String> get() = barMeters.takeIf { it.size == settings.bars } ?: List(settings.bars) { settings.meter }
    val durationMs: Double get() = meters.sumOf(::sightBeats) * 60_000.0 / settings.bpm
    val barStepStarts: List<Int> get() { var total = 0; return meters.map { val start = total; total += (sightBeats(it) * subdivision / 4).roundToInt(); start } }
    val barBeatStarts: List<Double> get() { var total = 0.0; return meters.map { val start = total; total += sightBeats(it); start } }
    fun meterForBar(bar: Int) = meters.getOrElse(bar) { settings.meter }
    fun stepsForBar(bar: Int) = (sightBeats(meterForBar(bar)) * subdivision / 4).roundToInt()
    fun startStepForBar(bar: Int) = barStepStarts.getOrElse(bar) { 0 }
    fun barIndexAtBeat(beat: Double) = (barBeatStarts.indexOfLast { it <= beat }.coerceAtLeast(0)).coerceAtMost(settings.bars - 1)
    val fingerprint: String get() = "${meters.joinToString("-")}:$subdivision:${settings.rudimentFocus.orEmpty()}:${if (settings.dynamicsFocus) 1 else 0}:${hits.joinToString(",") { "${it.step}/${it.voice}/${if (it.accent) 1 else 0}${it.articulation?.let { mark -> "/$mark" } ?: ""}${it.sticking?.let { hand -> "/$hand" } ?: ""}${it.velocityTarget?.let { target -> "/v$target" } ?: ""}" }}"
}
private data class AndroidSightTap(val voice: String, val atMs: Double, val velocity: Int, val sticking: String? = null)
private data class AndroidExpectedStroke(val noteIndex: Int, val atMs: Double, val isRudimentStroke: Boolean)
private data class AndroidSightScore(val accuracy: Int, val score: Int, val misses: Int, val extras: Int, val early: Int, val late: Int, val meanOffset: Int?, val dynamicAccuracy: Int?, val contextErrors: Map<String, Int>, val rudimentAccuracy: Int? = null)
private val sightVoices = listOf("kick", "snare", "hihat", "tom", "crash")
private val sightVoiceNames = mapOf("kick" to "Kick", "snare" to "Snare", "hihat" to "Hi-hat", "tom" to "Tom", "crash" to "Crash")
private fun androidJsonRows(rows: JSONArray): List<JSONObject> = buildList {
    for (index in 0 until rows.length()) rows.optJSONObject(index)?.let { add(JSONObject(it.toString())) }
}

private fun sightBeats(meter: String): Double {
    val parts = meter.split('/')
    val numerator = parts.getOrNull(0)?.toIntOrNull() ?: 4
    val denominator = parts.getOrNull(1)?.toIntOrNull() ?: 4
    return numerator * 4.0 / denominator.coerceAtLeast(1)
}
private fun sightMeterNumerator(meter: String) = meter.substringBefore('/').toIntOrNull() ?: 4
private fun sightMeterDenominator(meter: String) = meter.substringAfter('/', "4").toIntOrNull() ?: 4
private fun sightMeterChoices(level: String) = when (level) {
    "Beginner" -> listOf("4/4")
    "Intermediate" -> listOf("4/4", "3/4", "2/4", "6/8")
    else -> listOf("4/4", "3/4", "2/4", "5/4", "6/8", "7/8", "9/8", "12/8")
}
private fun sightGroupStarts(meter: String): List<Double> = when (meter) {
    "2/4", "3/4" -> listOf(0.0); "4/4" -> listOf(0.0, 2.0); "5/4" -> listOf(0.0, 3.0)
    "6/8" -> listOf(0.0, 1.5); "7/8" -> listOf(0.0, 1.0, 2.0); "9/8" -> listOf(0.0, 1.5, 3.0); "12/8" -> listOf(0.0, 1.5, 3.0, 4.5); else -> listOf(0.0)
}
private fun sightGrouping(meter: String) = when (meter) { "2/4" -> "2"; "3/4" -> "3"; "4/4" -> "2+2"; "5/4" -> "3+2"; "6/8" -> "3+3"; "7/8" -> "2+2+3"; "9/8" -> "3+3+3"; "12/8" -> "3+3+3+3"; else -> meter }

private data class AndroidSightReviewSuggestion(val level: String, val meter: String, val bpm: Int, val dynamicsFocus: Boolean, val reason: String)

private fun androidSightReviewSuggestion(history: List<JSONObject>, nowMs: Long = System.currentTimeMillis()): AndroidSightReviewSuggestion? {
    val readings = history.filter { it.optString("classification") == "reading" && it.optJSONObject("settings") != null }
    val groups = readings.groupBy { row ->
        val settings = row.optJSONObject("settings")!!
        "${settings.optString("level")}|${settings.optString("meter")}|${settings.optInt("bpm", 80)}|${settings.optString("focusRhythm", "mixed")}"
    }
    return groups.values.mapNotNull { rows ->
        val last = rows.maxByOrNull { it.optString("playedAt") } ?: return@mapNotNull null
        val lastAt = runCatching { Instant.parse(last.optString("playedAt")).toEpochMilli() }.getOrNull() ?: return@mapNotNull null
        val recent = rows.sortedBy { it.optString("playedAt") }.takeLast(3)
        val average = recent.map { it.optInt("accuracy") }.average().roundToInt()
        val intervalDays = when {
            average < 70 -> 1
            average < 85 -> 3
            else -> 7
        }
        val elapsedDays = ((nowMs - lastAt).coerceAtLeast(0) / 86_400_000L).toInt()
        if (elapsedDays < intervalDays) return@mapNotNull null
        val settings = last.getJSONObject("settings")
        AndroidSightReviewSuggestion(
            settings.optString("level", "Beginner"), settings.optString("meter", "4/4"), settings.optInt("bpm", 80), settings.optBoolean("dynamicsFocus"),
            "Due after $intervalDays day${if (intervalDays == 1) "" else "s"} · recent first-read accuracy $average%."
        ) to lastAt
    }.minByOrNull { it.second }?.first
}

private fun androidSightContextSuggestion(history: List<JSONObject>): Pair<String, Int>? {
    val recent = history.filter { it.optString("classification") == "reading" }.takeLast(5)
    val counts = mutableMapOf<String, Int>()
    recent.forEach { row ->
        val contexts = row.optJSONArray("contextErrors") ?: return@forEach
        for (index in 0 until contexts.length()) {
            val item = contexts.optJSONObject(index) ?: continue
            val key = item.optString("context")
            if (key in setOf("after-rest", "barline-entry", "group-entry", "offbeat", "voice-change")) {
                counts[key] = (counts[key] ?: 0) + item.optInt("count").coerceAtLeast(0)
            }
        }
    }
    return counts.entries.filter { it.value >= 2 }.maxByOrNull { it.value }?.let { it.key to it.value }
}

private fun generateAndroidSight(settings: AndroidSightSettings, seed: Long, previous: String? = null, drillContext: String? = null): AndroidSightExercise {
    if (settings.mixedMeters && settings.bars > 1) {
        var state = seed.toUInt()
        fun next(bound: Int): Int { state = state * 1664525u + 1013904223u; return ((state.toLong() * bound) shr 32).toInt().coerceIn(0, bound - 1) }
        val choices = sightMeterChoices(settings.level)
        val meters = mutableListOf(settings.meter.takeIf { it in choices } ?: choices.first())
        repeat(settings.bars - 1) { val alternatives = choices.filter { it != meters.last() }; meters += alternatives[next(alternatives.size)] }
        var stepStart = 0
        val hits = mutableListOf<AndroidSightNote>()
        var first: AndroidSightExercise? = null
        meters.forEachIndexed { index, nextMeter ->
            val phrase = generateAndroidSight(settings.copy(meter = nextMeter, bars = 1, mixedMeters = false), seed + index * 0x9e3779b9L, null, drillContext)
            if (first == null) first = phrase
            hits += phrase.hits.map { it.copy(step = it.step + stepStart) }
            stepStart += phrase.stepsPerBar
        }
        val base = first ?: generateAndroidSight(settings.copy(mixedMeters = false, bars = 1), seed)
        return AndroidSightExercise(seed, settings, base.subdivision, sightBeats(meters.first()), base.stepsPerBar, hits, drillContext?.let { "Focused drill · ${it.replace('-', ' ')}" }, meters)
    }
    val beats = sightBeats(settings.meter)
    var subdivision = when (settings.rudimentFocus) {
        null -> when (settings.style) { "shuffle" -> 12; else -> when (settings.focusRhythm) { "quarters" -> 4; "eighths" -> 8; "sixteenths" -> 16; "triplets" -> 12; else -> if (settings.triplets) 12 else if (settings.level == "Beginner") if (seed.toUInt() % 2u == 0u) 4 else 8 else 16 } }
        else -> 16
    }
    if (sightMeterDenominator(settings.meter) == 8 && subdivision == 4) subdivision = 8
    val stepsPerBar = (beats * subdivision / 4).roundToInt()
    val unit = subdivision / 4
    val base = when (subdivision) {
        4 -> listOf(listOf(0), listOf(0), emptyList(), listOf(0))
        8 -> listOf(listOf(0), listOf(0, 1), listOf(1), emptyList())
        12 -> listOf(listOf(0, 1, 2), listOf(0, 2), listOf(1), emptyList())
        else -> listOf(listOf(0, 2), listOf(0, 3), listOf(1, 2), listOf(0, 1, 3), listOf(2), emptyList())
    }
    val templates = when (settings.density) {
        "light" -> when (subdivision) { 4 -> listOf(listOf(0), emptyList()); 8 -> listOf(listOf(0), listOf(0), listOf(1), emptyList()); 12 -> listOf(listOf(0), listOf(0, 2), emptyList()); else -> listOf(listOf(0), listOf(0, 2), listOf(2), emptyList()) }
        "dense" -> when (subdivision) { 4 -> base; 8 -> listOf(listOf(0, 1), listOf(0, 1), listOf(0, 1)); 12 -> listOf(listOf(0, 1, 2), listOf(0, 2), listOf(1, 2)); else -> listOf(listOf(0, 1, 2, 3), listOf(0, 2, 3), listOf(0, 1, 3)) }
        else -> base
    }
    var actualSeed = seed.toUInt()
    repeat(100) {
        var state = actualSeed
        fun next(bound: Int): Int {
            state = state * 1664525u + 1013904223u
            return ((state.toLong() * bound) shr 32).toInt().coerceIn(0, bound - 1)
        }
        val notes = mutableListOf<AndroidSightNote>()
        repeat(settings.bars) { bar ->
            if (settings.rudimentFocus != null) {
                val start = bar * stepsPerBar
                val offsets = when (settings.rudimentFocus) { "double-stroke" -> listOf(0, 1, 4, 5); "paradiddle" -> (0 until 8).map { it * stepsPerBar / 8 }; else -> listOf(stepsPerBar / 4, stepsPerBar * 3 / 4) }
                val hands = if (settings.rudimentFocus == "paradiddle") listOf("R", "L", "R", "R", "L", "R", "L", "L") else listOf("R", "R", "L", "L")
                offsets.forEachIndexed { index, offset ->
                    val articulation = when (settings.rudimentFocus) { "flam" -> "flam"; "drag" -> "drag"; "buzz-roll" -> "buzz"; else -> null }
                    notes += AndroidSightNote(start + min(stepsPerBar - 1, offset), "snare", articulation = articulation, sticking = hands[index % hands.size])
                }
                return@repeat
            }
            if (settings.style in setOf("rock", "fill", "half-time", "funk", "latin")) {
                val beatsInBar = ceil(beats).toInt()
                val hand = settings.focusVoice.takeIf { it in setOf("snare", "tom", "crash") } ?: "snare"
                val start = bar * stepsPerBar
                for (beat in 0 until beatsInBar) {
                    val baseStep = beat * unit
                    if (baseStep >= stepsPerBar) continue
                    if (settings.focusVoice in setOf("mixed", "hihat")) {
                        notes += AndroidSightNote(start + baseStep, "hihat", accent = beat % 2 == 0)
                        if (subdivision > 4 && settings.style in setOf("rock", "latin")) notes += AndroidSightNote(start + baseStep + min(unit - 1, max(1, unit / 2)), "hihat")
                    }
                    val kickBeats = if (settings.style == "half-time") setOf(0) else if (settings.style == "funk") setOf(0, 2) else setOf(0, max(1, beatsInBar - 1))
                    val snareBeats = if (settings.style == "half-time") setOf(2) else if (settings.style == "funk") setOf(1, 3) else setOf(1, max(1, beatsInBar - 1))
                    if (kickBeats.contains(beat) && settings.focusVoice in setOf("mixed", "kick")) notes += AndroidSightNote(start + baseStep, "kick", accent = beat == 0)
                    if (snareBeats.contains(beat) && settings.focusVoice !in setOf("kick", "hihat")) notes += AndroidSightNote(start + baseStep, hand, accent = beat % 2 == 1)
                    if (settings.style == "fill" && bar == settings.bars - 1 && beat >= max(0, beatsInBar - 2) && settings.focusVoice != "kick") {
                        val fillStep = start + baseStep + min(unit - 1, beat % max(1, unit))
                        if (fillStep < start + stepsPerBar) notes += AndroidSightNote(fillStep, if (beat % 2 == 0) "snare" else "tom", accent = beat == beatsInBar - 1)
                    }
                }
                return@repeat
            }
            var beat = 0
            while (beat.toDouble() < beats) {
                val template = templates[next(templates.size)]
                template.forEach { offset ->
                    val local = beat * unit + offset
                    if (local < stepsPerBar) {
                        val step = bar * stepsPerBar + local
                        val voice = if (settings.focusVoice != "mixed") settings.focusVoice else if (settings.level == "Advanced") listOf("snare", "hihat", "tom", "crash")[next(4)] else if (next(3) == 0) "snare" else "hihat"
                        val accent = settings.level != "Beginner" && next(4) == 0
                        if (notes.none { it.step == step && it.voice == voice }) notes.add(AndroidSightNote(step, voice, accent))
                        if (settings.focusVoice == "mixed" && offset == 0 && next(3) == 0 && notes.none { it.step == step && it.voice == "kick" }) notes.add(AndroidSightNote(step, "kick"))
                    }
                }
                beat++
            }
            if (notes.none { it.step in (bar * stepsPerBar) until ((bar + 1) * stepsPerBar) }) notes.add(AndroidSightNote(bar * stepsPerBar, "snare"))
            val start = bar * stepsPerBar
            val beatUnit = subdivision / 4
            val focusedStep = when (drillContext) {
                "barline-entry" -> start
                "group-entry" -> start + when (settings.meter) { "5/4" -> 3 * beatUnit; "7/8" -> subdivision / 4; "4/4" -> 2 * beatUnit; else -> beatUnit }
                "offbeat" -> start + max(1, beatUnit / 2)
                "after-rest" -> (start + 1 until start + stepsPerBar).firstOrNull { candidate ->
                    notes.none { it.step == candidate } && notes.none { it.step == candidate - 1 }
                } ?: -1
                else -> -1
            }
            if (focusedStep in start until (start + stepsPerBar) && notes.none { it.step == focusedStep }) {
                notes.add(AndroidSightNote(focusedStep, if (drillContext == "barline-entry") "snare" else "hihat"))
            }
            if (drillContext == "voice-change") {
                val inBar = notes.filter { it.step in start until (start + stepsPerBar) }.sortedBy { it.step }
                if (inBar.size < 2 || inBar.zipWithNext().all { it.first.voice == it.second.voice }) {
                    val changeStep = start + min(max(1, beatUnit), max(1, stepsPerBar - 1))
                    if (notes.none { it.step == changeStep && it.voice == "tom" }) notes.add(AndroidSightNote(changeStep, "tom"))
                }
            }
        }
        settings.articulationFocus?.let { articulation ->
            val voice = when (articulation) { "open-hat", "pedal-hat", "foot-splash", "ride" -> "hihat"; "rimshot", "side-stick" -> "snare"; else -> "crash" }
            repeat(settings.bars) { bar ->
                val start = bar * stepsPerBar
                val index = notes.indexOfFirst { it.voice == voice && it.step in start until start + stepsPerBar }
                if (index >= 0) notes[index] = notes[index].copy(articulation = articulation)
                else notes += AndroidSightNote(start, voice, articulation = articulation)
            }
        }
        val sorted = notes.map { note ->
            if (!settings.dynamicsFocus) note
            else note.copy(velocityTarget = if (note.accent) 105 else if ((note.step * 11 + sightVoices.indexOf(note.voice) * 7) % 7 == 0) 45 else 70)
        }.sortedWith(compareBy<AndroidSightNote> { it.step }.thenBy { sightVoices.indexOf(it.voice) })
        val result = AndroidSightExercise(actualSeed.toLong(), settings, subdivision, beats, stepsPerBar, sorted, drillContext?.let { "Focused drill · ${it.replace('-', ' ')}" })
        if (previous == null || previous != result.fingerprint) return result
        actualSeed += 1u
    }
    return generateAndroidSight(settings, actualSeed.toLong(), null, drillContext)
}

private fun sightErrorContexts(exercise: AndroidSightExercise, step: Int, voice: String): List<String> {
    val safeStep = step.coerceIn(0, max(0, exercise.barStepStarts.lastOrNull()?.plus(exercise.stepsForBar(exercise.settings.bars - 1))?.minus(1) ?: 0))
    val bar = exercise.barStepStarts.indexOfLast { it <= safeStep }.coerceAtLeast(0)
    val local = safeStep - exercise.startStepForBar(bar)
    val beatUnit = max(1, exercise.subdivision / 4)
    val meter = exercise.meterForBar(bar)
    val groups = sightGroupStarts(meter).map { (it * beatUnit).roundToInt() }.toSet()
    val contexts = mutableListOf<String>()
    if (local == 0) contexts += "barline-entry"
    if (local in groups) contexts += "group-entry"
    if (local % beatUnit != 0) contexts += "offbeat"
    if (local > 0 && exercise.hits.none { it.step == safeStep - 1 }) contexts += "after-rest"
    val prior = exercise.hits.lastOrNull { it.step < safeStep }
    if (prior != null && prior.voice != voice) contexts += "voice-change"
    return contexts
}

private fun scoreAndroidSight(exercise: AndroidSightExercise, taps: List<AndroidSightTap>, calibrations: Map<String, Pair<Int, Int>> = emptyMap(), requireSticking: Boolean = true): AndroidSightScore {
    val stepMs = 60_000.0 / exercise.settings.bpm * 4 / exercise.subdivision
    val expected = exercise.hits.mapIndexed { index, note ->
        val spacing = when (note.articulation) { "flam" -> (60_000.0 / exercise.settings.bpm * 0.14).coerceIn(18.0, 55.0); "drag" -> (60_000.0 / exercise.settings.bpm * 0.1).coerceIn(14.0, 42.0); "buzz" -> (60_000.0 / exercise.settings.bpm * 0.08).coerceIn(12.0, 34.0); else -> 0.0 }
        val offsets = when (note.articulation) { "flam" -> listOf(-spacing, 0.0); "drag" -> listOf(-2 * spacing, -spacing, 0.0); "buzz" -> listOf(-3 * spacing, -2 * spacing, -spacing, 0.0); else -> listOf(0.0) }
        val base = note.step * stepMs
        val shift = max(0.0, -(base + (offsets.minOrNull() ?: 0.0)))
        offsets.map { AndroidExpectedStroke(index, base + it + shift, note.sticking != null) }
    }.flatten()
    val matched = BooleanArray(expected.size)
    val matchedTap = IntArray(expected.size) { -1 }
    val offsets = mutableListOf<Double>()
    val extraTaps = mutableListOf<AndroidSightTap>()
    taps.forEachIndexed { tapIndex, tap ->
        var best = -1
        var difference = Double.MAX_VALUE
        expected.forEachIndexed { index, target ->
            val note = exercise.hits[target.noteIndex]
            if (!matched[index] && note.voice == tap.voice && (!requireSticking || note.sticking == null || tap.sticking == note.sticking)) {
                val current = abs(tap.atMs - target.atMs)
                if (current < difference) { difference = current; best = index }
            }
        }
        if (best >= 0 && difference <= 100) {
            matched[best] = true
            matchedTap[best] = tapIndex
            offsets += tap.atMs - expected[best].atMs
        } else extraTaps += tap
    }
    val misses = matched.count { !it }
    val extras = extraTaps.size
    val accuracy = if (expected.isEmpty()) 0 else (matched.count { it } * 100.0 / expected.size).roundToInt()
    val average = offsets.takeIf { it.isNotEmpty() }?.average()
    val contextErrors = mutableMapOf<String, Int>()
    exercise.hits.forEachIndexed { index, target ->
        if (expected.indices.any { expected[it].noteIndex == index && !matched[it] }) sightErrorContexts(exercise, target.step, target.voice).forEach { key -> contextErrors[key] = (contextErrors[key] ?: 0) + 1 }
    }
    extraTaps.forEach { tap ->
        val inferredStep = (tap.atMs / stepMs).roundToInt()
        sightErrorContexts(exercise, inferredStep, tap.voice).forEach { key -> contextErrors[key] = (contextErrors[key] ?: 0) + 1 }
    }
    val dynamicTargets = exercise.hits.indices.filter { exercise.hits[it].velocityTarget != null }
    val dynamicCorrect = dynamicTargets.count { index ->
        val eventIndex = expected.indexOfLast { it.noteIndex == index }
        val tapIndex = matchedTap.getOrElse(eventIndex) { -1 }
        if (tapIndex < 0) false
        else {
            val target = exercise.hits[index].velocityTarget ?: 0
            val velocity = taps[tapIndex].velocity
            val calibration = calibrations[exercise.hits[index].voice]
            if (calibration == null) abs(velocity - target) <= 18
            else {
                val gap = calibration.second - calibration.first
                val ghostLimit = calibration.first + max(5, gap / 3)
                val accentLimit = calibration.second - max(5, gap / 3)
                when {
                    target <= 50 -> velocity <= ghostLimit
                    target >= 100 -> velocity >= accentLimit
                    else -> velocity > ghostLimit && velocity < accentLimit
                }
            }
        }
    }
    val dynamicAccuracy = if (exercise.settings.dynamicsFocus && dynamicTargets.isNotEmpty()) (dynamicCorrect * 100.0 / dynamicTargets.size).roundToInt() else null
    val rudimentExpected = expected.indices.filter { expected[it].isRudimentStroke }
    val rudimentAccuracy = if (exercise.settings.rudimentFocus != null && rudimentExpected.isNotEmpty()) (rudimentExpected.count { matched[it] } * 100.0 / rudimentExpected.size).roundToInt() else null
    return AndroidSightScore(accuracy, accuracy, misses, extras, offsets.count { it < 0 }, offsets.count { it > 0 }, average?.roundToInt(), dynamicAccuracy, contextErrors, rudimentAccuracy)
}

private fun exerciseFromAndroidTemplate(settings: AndroidSightSettings, template: JSONObject, seed: Long): AndroidSightExercise? {
    val level = template.optString("level")
    val meter = template.optString("meter")
    val subdivision = template.optInt("subdivision", -1)
    val beats = sightBeats(meter)
    if (level !in setOf("Beginner", "Intermediate", "Advanced") || meter !in sightMeterChoices(level) || subdivision !in setOf(4, 8, 12, 16)) return null
    if (level == "Beginner" && subdivision in setOf(12, 16) || level != "Advanced" && subdivision == 12 || sightMeterDenominator(meter) == 8 && subdivision % 8 != 0) return null
    val sourceHits = template.optJSONArray("hits") ?: return null
    if (sourceHits.length() !in 1..120) return null
    val stepsPerBar = (beats * subdivision / 4).roundToInt()
    val oneBar = mutableListOf<AndroidSightNote>()
    for (index in 0 until sourceHits.length()) {
        val row = sourceHits.optJSONObject(index) ?: return null
        val step = row.optInt("step", -1)
        val voice = row.optString("instrument")
        if (step !in 0 until stepsPerBar || voice !in sightVoices) return null
        oneBar += AndroidSightNote(step, voice, row.optBoolean("accent"), row.optInt("velocityTarget", -1).takeIf { it >= 0 }, row.optString("articulation").takeIf { it.isNotBlank() && it != "null" }, row.optString("sticking").takeIf { it in setOf("R", "L") })
    }
    if (oneBar.map { "${it.step}/${it.voice}" }.toSet().size != oneBar.size || oneBar.groupingBy { it.step }.eachCount().values.any { it > 3 }) return null
    val config = settings.copy(level = level, meter = meter, mixedMeters = false, dynamicsFocus = settings.dynamicsFocus && level == "Advanced", rudimentFocus = null, articulationFocus = null)
    val notes = (0 until config.bars).flatMap { bar ->
        oneBar.map { note ->
            val step = note.step + bar * stepsPerBar
            val target = if (!config.dynamicsFocus) null else if (note.accent) 105 else if ((step * 11 + sightVoices.indexOf(note.voice) * 7) % 7 == 0) 45 else 70
            note.copy(step = step, velocityTarget = target)
        }
    }.sortedWith(compareBy<AndroidSightNote> { it.step }.thenBy { sightVoices.indexOf(it.voice) })
    return AndroidSightExercise(seed, config, subdivision, beats, stepsPerBar, notes, template.optString("name"))
}

private fun exerciseFromAndroidPattern(settings: AndroidSightSettings, pattern: DrumPattern, seed: Long): AndroidSightExercise? {
    val meter = Regex("^(2/4|3/4|4/4|5/4|6/8|7/8|9/8|12/8)").find(pattern.meter)?.value ?: return null
    val level = pattern.level.takeIf { it in setOf("Beginner", "Intermediate", "Advanced") } ?: settings.level
    val subdivision = pattern.subdivision
    if (meter !in sightMeterChoices(level) || subdivision !in setOf(4, 8, 12, 16) || sightMeterDenominator(meter) == 8 && subdivision % 8 != 0) return null
    val beats = sightBeats(meter)
    val sourceBars = floor((pattern.beats + 0.00001) / beats).toInt()
    if (sourceBars < 1) return null
    val stepsPerBar = (beats * subdivision / 4).roundToInt()
    val exerciseBars = settings.bars.coerceIn(1, sourceBars)
    val choices = (sourceBars - exerciseBars + 1).coerceAtLeast(1)
    val offset = (seed.toUInt().toLong() % choices).toInt() * stepsPerBar
    val hits = pattern.hits.asSequence()
        .filter { it.voice in sightVoices && it.step in offset until offset + exerciseBars * stepsPerBar }
        .map { hit -> AndroidSightNote(hit.step - offset, hit.voice, hit.accent) }
        .sortedWith(compareBy<AndroidSightNote> { it.step }.thenBy { sightVoices.indexOf(it.voice) })
        .toList()
    if (hits.isEmpty() || hits.map { "${it.step}/${it.voice}" }.toSet().size != hits.size) return null
    val config = settings.copy(level = level, bars = exerciseBars, meter = meter, dynamicsFocus = settings.dynamicsFocus && level == "Advanced", mixedMeters = false, triplets = false, rudimentFocus = null, articulationFocus = null)
    val withDynamics = hits.map { note ->
        val velocity = if (!config.dynamicsFocus) null else if (note.accent) 105 else if ((note.step * 11 + sightVoices.indexOf(note.voice) * 7) % 7 == 0) 45 else 70
        note.copy(velocityTarget = velocity)
    }
    return AndroidSightExercise(seed, config, subdivision, beats, stepsPerBar, withDynamics, pattern.name.take(160))
}

@Composable
internal fun SightReadingScreen(
    drumSounds: DrumSounds,
    midiInput: AndroidMidiInput,
    progressStore: DrumProgressStore,
    repertoirePatterns: List<DrumPattern>,
    onBack: () -> Unit = {},
    onAttemptSaved: (JSONObject) -> Unit,
) {
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    var level by remember { mutableStateOf("Beginner") }
    var bpm by remember { mutableIntStateOf(80) }
    var bars by remember { mutableIntStateOf(8) }
    var meter by remember { mutableStateOf("4/4") }
    var dynamicsFocus by remember { mutableStateOf(false) }
    var mixedMeters by remember { mutableStateOf(false) }
    var triplets by remember { mutableStateOf(false) }
    var focusRhythm by remember { mutableStateOf("mixed") }
    var focusVoice by remember { mutableStateOf("mixed") }
    var style by remember { mutableStateOf("varied") }
    var density by remember { mutableStateOf("balanced") }
    var rudimentFocus by remember { mutableStateOf<String?>(null) }
    var articulationFocus by remember { mutableStateOf<String?>(null) }
    var rudimentHand by remember { mutableStateOf("R") }
    var phrasePackName by remember { mutableStateOf("My phrase pack") }
    var phrasePackCode by remember { mutableStateOf("") }
    var phrasePackInput by remember { mutableStateOf("") }
    var exerciseOrigin by remember { mutableStateOf("generated") }
    var selectedRepertoireId by remember { mutableStateOf("") }
    var templates by remember { mutableStateOf(emptyList<JSONObject>()) }
    var selectedTemplateId by remember { mutableStateOf("") }
    var templateName by remember { mutableStateOf("") }
    var templateStatus by remember { mutableStateOf("") }
    var templateMenuOpen by remember { mutableStateOf(false) }
    var drillContext by remember { mutableStateOf<String?>(null) }
    var phase by remember { mutableStateOf("Setup") }
    var exercise by remember { mutableStateOf<AndroidSightExercise?>(null) }
    var seed by remember { mutableLongStateOf(1L) }
    var previousFingerprint by remember { mutableStateOf<String?>(null) }
    var playTargetDrums by remember { mutableStateOf(true) }
    var useMidi by remember { mutableStateOf(false) }
    var useKeyboard by remember { mutableStateOf(false) }
    var selectedPort by remember { mutableStateOf<AndroidMidiPort?>(null) }
    var midiStatus by remember { mutableStateOf("MIDI is disconnected.") }
    var midiMenuOpen by remember { mutableStateOf(false) }
    var availablePorts by remember { mutableStateOf(emptyList<AndroidMidiPort>()) }
    var velocityCalibrations by remember { mutableStateOf(emptyMap<String, Pair<Int, Int>>()) }
    var velocityCalibrationVoice by remember { mutableStateOf("kick") }
    var velocityCalibrationStage by remember { mutableStateOf<String?>(null) }
    var velocitySoftMedian by remember { mutableStateOf<Int?>(null) }
    var velocityCalibrationStatus by remember { mutableStateOf("") }
    val velocityCalibrationSamples = remember { mutableStateListOf<Int>() }
    var targetCursorMs by remember { mutableDoubleStateOf(0.0) }
    var currentBar by remember { mutableIntStateOf(0) }
    var accessibleCursor by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("Choose settings, preview the notation, then play one uninterrupted pass.") }
    var result by remember { mutableStateOf<AndroidSightScore?>(null) }
    var resultClassification by remember { mutableStateOf<String?>(null) }
    var referencePlaying by remember { mutableStateOf(false) }
    var history by remember { mutableStateOf(emptyList<JSONObject>()) }
    var attempted by remember { mutableStateOf(false) }
    var captureStartMs by remember { mutableDoubleStateOf(0.0) }
    var timerJob by remember { mutableStateOf<Job?>(null) }
    var zoom by remember { mutableDoubleStateOf(1.0) }
    val taps = remember { mutableStateListOf<AndroidSightTap>() }
    val scrollState = rememberScrollState()
    val horizontalScoreScrollState = rememberScrollState()
    val screenDensity = LocalDensity.current
    val registerHit by rememberUpdatedState<(AndroidSightTap) -> Unit> { tap ->
        val current = exercise
        if (phase == "Play" && current != null && tap.atMs >= captureStartMs && tap.atMs <= captureStartMs + current.durationMs + 100) {
            taps.add(tap.copy(atMs = tap.atMs - captureStartMs))
            drumSounds.play(tap.voice, tap.velocity)
        }
    }
    LaunchedEffect(progressStore) {
        val saved = withContext(Dispatchers.IO) {
            androidJsonRows(progressStore.sightReadingAttempts()).takeLast(100) to androidJsonRows(progressStore.sightReadingTemplates()).takeLast(40)
        }
        history = saved.first
        templates = saved.second
        previousFingerprint = saved.first.lastOrNull()?.optString("fingerprint")?.takeIf(String::isNotBlank)
    }
    LaunchedEffect(selectedPort?.key, progressStore) {
        val portKey = selectedPort?.key
        velocityCalibrationStage = null
        velocitySoftMedian = null
        velocityCalibrationSamples.clear()
        velocityCalibrations = withContext(Dispatchers.IO) {
            if (portKey.isNullOrBlank()) emptyMap<String, Pair<Int, Int>>()
            else buildMap<String, Pair<Int, Int>> { sightVoices.forEach { voice -> progressStore.sightVelocityCalibration(portKey, voice)?.let { put(voice, it) } } }
        }
    }
    fun newExercise(): AndroidSightExercise {
        timerJob?.cancel(); timerJob = null; referencePlaying = false
        val supported = sightMeterChoices(level)
        val normalizedMeter = meter.takeIf { it in supported } ?: supported.first()
        meter = normalizedMeter
        val selectedTemplate = templates.firstOrNull { it.optString("id") == selectedTemplateId }
        val config = AndroidSightSettings(level, bpm.coerceIn(40, 200), bars.coerceIn(1, 80), normalizedMeter, dynamicsFocus && level == "Advanced", mixedMeters && bars > 1, triplets && sightMeterDenominator(normalizedMeter) == 4 && level == "Advanced", focusRhythm, style, density, rudimentFocus?.takeIf { level == "Advanced" }, articulationFocus, focusVoice)
        val selectedRepertoire = repertoirePatterns.firstOrNull { it.id == selectedRepertoireId }
        val next = if (exerciseOrigin == "repertoire" && selectedRepertoire != null && drillContext == null) {
            exerciseFromAndroidPattern(config, selectedRepertoire, seed) ?: generateAndroidSight(config, seed, previousFingerprint)
        } else if (selectedTemplate != null && exerciseOrigin == "template" && drillContext == null) {
            exerciseFromAndroidTemplate(config, selectedTemplate, seed) ?: generateAndroidSight(config, seed, previousFingerprint)
        } else {
            generateAndroidSight(config, seed, previousFingerprint, drillContext)
        }
        val repeatsPreviousPhrase = previousFingerprint == next.fingerprint
        seed = (next.seed + 1) and 0xffffffffL
        previousFingerprint = next.fingerprint
        level = next.settings.level
        bars = next.settings.bars
        meter = next.settings.meter
        focusRhythm = next.settings.focusRhythm
        focusVoice = next.settings.focusVoice
        style = next.settings.style
        density = next.settings.density
        dynamicsFocus = next.settings.dynamicsFocus
        mixedMeters = next.settings.mixedMeters
        triplets = next.settings.triplets
        rudimentFocus = next.settings.rudimentFocus
        exercise = next; result = null; resultClassification = null; attempted = repeatsPreviousPhrase; phase = "Setup"; targetCursorMs = 0.0; currentBar = 0
        message = "New ${next.settings.bars}-bar ${next.settings.meter} phrase ready${next.sourceLabel?.let { " · $it" } ?: ""}."
        return next
    }
    fun saveCurrentTemplate() {
        val current = exercise ?: return
        val firstBar = current.hits.filter { it.step < current.stepsPerBar }
        if (firstBar.isEmpty()) { templateStatus = "This first measure has no notes to save."; return }
        val name = templateName.trim().ifBlank { "Reading template ${templates.size + 1}" }.take(80)
        val row = JSONObject().apply {
            put("id", UUID.randomUUID().toString().lowercase(Locale.US))
            put("name", name); put("level", current.settings.level); put("meter", current.settings.meter)
            put("subdivision", current.subdivision); put("beats", current.beatsPerBar)
            put("createdAt", SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date()))
            put("hits", JSONArray().also { rows -> firstBar.forEach { hit -> rows.put(JSONObject().apply { put("step", hit.step); put("instrument", hit.voice); put("accent", hit.accent); hit.velocityTarget?.let { put("velocityTarget", it) }; hit.articulation?.let { put("articulation", it) }; hit.sticking?.let { put("sticking", it) } }) } })
        }
        scope.launch {
            val savedRows = withContext(Dispatchers.IO) {
                progressStore.saveSightReadingTemplate(row)
                androidJsonRows(progressStore.sightReadingTemplates()).takeLast(40)
            }
            templates = savedRows
            selectedTemplateId = row.optString("id")
            exerciseOrigin = "template"
            templateName = ""
            templateStatus = "Saved $name. It will be included in learning archive transfers."
        }
    }
    fun cancelSightAttempt() {
        timerJob?.cancel(); timerJob = null
        referencePlaying = false
        if (phase in setOf("Preview", "Count-in", "Play")) {
            phase = "Setup"; captureStartMs = 0.0; taps.clear(); attempted = true
            message = "Attempt ended. Restarting this phrase counts as practice."
        }
    }
    fun createPhrasePack() {
        val selected = templates.takeLast(20)
        if (selected.isEmpty() || phrasePackName.isBlank()) { templateStatus = "Save at least one phrase and name the pack first."; return }
        val payload = JSONObject().put("version", 1).put("name", phrasePackName.trim().take(80)).put("templates", JSONArray().also { rows -> selected.forEach { rows.put(JSONObject(it.toString())) } })
        phrasePackCode = "DH-SP1:" + Base64.encodeToString(payload.toString().toByteArray(Charsets.UTF_8), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        templateStatus = "Phrase pack code ready to share."
    }
    fun importPhrasePack() {
        val code = phrasePackInput.trim()
        if (!code.startsWith("DH-SP1:") || code.length > 40_000) { templateStatus = "Paste a supported DH-SP1 phrase pack code."; return }
        val imported = runCatching {
            val bytes = Base64.decode(code.removePrefix("DH-SP1:"), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            val payload = JSONObject(bytes.toString(Charsets.UTF_8))
            val source = payload.optJSONArray("templates") ?: JSONArray()
            require(payload.optInt("version") == 1 && source.length() in 1..20)
            buildList {
                for (index in 0 until source.length()) {
                    val row = source.optJSONObject(index) ?: continue
                    val template = JSONObject(row.toString()).put("id", UUID.randomUUID().toString().lowercase(Locale.US))
                        .put("createdAt", SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date()))
                    val level = template.optString("level")
                    val meter = template.optString("meter")
                    val validSettings = AndroidSightSettings(level, 80, 1, meter)
                    if (exerciseFromAndroidTemplate(validSettings, template, seed) != null) add(template)
                }
            }
        }.getOrDefault(emptyList())
        if (imported.isEmpty()) { templateStatus = "That phrase pack is invalid or unsupported on this level."; return }
        scope.launch {
            val savedRows = withContext(Dispatchers.IO) {
                imported.forEach(progressStore::saveSightReadingTemplate)
                androidJsonRows(progressStore.sightReadingTemplates()).takeLast(40)
            }
            templates = savedRows; selectedTemplateId = imported.first().optString("id"); exerciseOrigin = "template"; phrasePackInput = ""
            templateStatus = "Imported ${imported.size} phrases from the shared pack."
        }
    }
    fun saveCompletedAttempt(current: AndroidSightExercise, scored: AndroidSightScore, input: String, isPractice: Boolean) {
        val classification = if (playTargetDrums) "assisted" else if (isPractice) "practice" else "reading"
        val row = JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("playedAt", SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date()))
            put("version", when { current.settings.rudimentFocus != null -> 5; current.settings.dynamicsFocus -> 4; current.settings.articulationFocus != null -> 3; current.settings.mixedMeters -> 2; else -> 1 }); put("seed", current.seed); put("source", input); put("inputProfile", when (input) { "midi" -> "midi:${selectedPort?.key ?: "android"}"; "keyboard" -> "keyboard"; else -> "touch" })
            put("classification", classification); put("targetPlayback", playTargetDrums); put("score", scored.score); put("accuracy", scored.accuracy)
            put("dynamicAccuracy", scored.dynamicAccuracy ?: JSONObject.NULL)
            put("meanOffsetMs", scored.meanOffset ?: JSONObject.NULL); put("timingSpreadMs", JSONObject.NULL); put("misses", scored.misses); put("extras", scored.extras)
            put("earlyHits", scored.early); put("lateHits", scored.late)
            put("contextErrors", JSONArray().also { rows -> scored.contextErrors.forEach { (context, count) -> rows.put(JSONObject().put("context", context).put("count", count)) } })
            put("settings", JSONObject().apply { put("level", current.settings.level); put("bpm", current.settings.bpm); put("bars", current.settings.bars); put("meter", current.settings.meter); put("mixedMeters", current.settings.mixedMeters); put("articulationFocus", current.settings.articulationFocus ?: JSONObject.NULL); put("dynamicsFocus", current.settings.dynamicsFocus); put("rudimentFocus", current.settings.rudimentFocus ?: JSONObject.NULL); put("triplets", current.settings.triplets); put("snareOnly", current.settings.rudimentFocus != null); put("focusVoice", if (current.settings.rudimentFocus != null) "snare" else focusVoice); put("focusRhythm", current.settings.focusRhythm); put("style", current.settings.style); put("density", current.settings.density) })
            put("rudimentAccuracy", scored.rudimentAccuracy ?: JSONObject.NULL)
            put("fingerprint", current.fingerprint); put("previewSeconds", 10); put("countInBars", 1)
            current.sourceLabel?.let { put("sourceLabel", it) }
        }
        resultClassification = classification
        history = (history + row).takeLast(100); onAttemptSaved(row); previousFingerprint = current.fingerprint
    }
    fun playReference() {
        val current = exercise ?: return
        timerJob?.cancel()
        referencePlaying = true
        timerJob = scope.launch {
            val stepMs = 60_000.0 / current.settings.bpm * 4 / current.subdivision
            var previousAt = 0.0
            current.hits.forEach { target ->
                val targetAt = target.step * stepMs
                delay((targetAt - previousAt).coerceAtLeast(0.0).roundToLong())
                drumSounds.play(target.voice, if (target.velocityTarget != null) target.velocityTarget else if (target.accent) 110 else 78)
                previousAt = targetAt
            }
            delay((current.durationMs - previousAt).coerceAtLeast(0.0).roundToLong())
            referencePlaying = false
            timerJob = null
        }
    }
    val cancelLatest = rememberUpdatedState(::cancelSightAttempt)
    SideEffect {
        midiInput.onHit = { hit ->
            if (useMidi && velocityCalibrationStage != null && hit.voice == velocityCalibrationVoice && phase != "Play") {
                velocityCalibrationSamples.add(hit.velocity)
                if (velocityCalibrationSamples.size >= 5) {
                    val median = velocityCalibrationSamples.sorted()[2]
                    velocityCalibrationSamples.clear()
                    if (velocityCalibrationStage == "soft") {
                        velocitySoftMedian = median
                        velocityCalibrationStage = "accented"
                        velocityCalibrationStatus = "Soft level recorded at $median. Strike five accented ${sightVoiceNames[hit.voice]} hits."
                    } else {
                        val soft = velocitySoftMedian
                        velocityCalibrationStage = null
                        if (soft == null || median - soft < 12) {
                            velocityCalibrationStatus = "Soft and accented levels were too close. Calibrate again with a clearer difference."
                        } else {
                            val portKey = selectedPort?.key
                            if (portKey != null) scope.launch {
                                withContext(Dispatchers.IO) { progressStore.saveSightVelocityCalibration(portKey, hit.voice, soft, median) }
                                velocityCalibrations = velocityCalibrations + (hit.voice to (soft to median))
                                velocityCalibrationStatus = "${sightVoiceNames[hit.voice]} velocity range saved for this MIDI device."
                            }
                        }
                    }
                }
            } else if (useMidi) registerHit(AndroidSightTap(hit.voice, hit.atMs, hit.velocity))
        }
        midiInput.onStatus = { status ->
            midiStatus = status
            if (phase in setOf("Preview", "Count-in", "Play") && useMidi && status.startsWith("MIDI disconnected")) cancelLatest.value()
        }
    }
    DisposableEffect(lifecycleOwner, midiInput) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) cancelLatest.value() }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer); timerJob?.cancel(); midiInput.onHit = {}; midiInput.onStatus = {} }
    }
    fun startPass() {
        val current = exercise ?: newExercise()
        timerJob?.cancel(); referencePlaying = false; taps.clear(); result = null
        val isPractice = attempted
        attempted = true
        phase = "Preview"; message = "Silent preview · 10 seconds."
        timerJob = scope.launch {
            delay(10_000)
            phase = "Count-in"; message = "Count-in · one bar."
            val beatMs = 60_000.0 / current.settings.bpm
            val countTicks = sightMeterNumerator(current.meterForBar(0))
            val countTickMs = beatMs * 4 / sightMeterDenominator(current.meterForBar(0))
            repeat(countTicks) { beat ->
                val pulse = beat * 4.0 / sightMeterDenominator(current.meterForBar(0))
                drumSounds.play("hihat", if (sightGroupStarts(current.meterForBar(0)).any { abs(it - pulse) < 0.001 }) 115 else 75)
                delay(countTickMs.toLong())
            }
            phase = "Play"; message = "Read the score and play the phrase."
            captureStartMs = System.nanoTime() / 1_000_000.0
            val endAt = captureStartMs + current.durationMs
            val clickEvents = current.meters.flatMapIndexed { bar, meter ->
                val unit = 4.0 / sightMeterDenominator(meter)
                (0 until sightMeterNumerator(meter)).map { tick ->
                    val beat = current.barBeatStarts[bar] + tick * unit
                    beat to sightGroupStarts(meter).any { abs(it - tick * unit) < 0.001 }
                }
            }
            var nextClick = 0
            var nextTarget = 0
            while (System.nanoTime() / 1_000_000.0 < endAt) {
                val now = System.nanoTime() / 1_000_000.0
                val relative = now - captureStartMs
                targetCursorMs = relative
                currentBar = current.barIndexAtBeat(relative / beatMs)
                val localBeat = relative / beatMs - current.barBeatStarts[currentBar]
                val pulse = floor(localBeat / (4.0 / sightMeterDenominator(current.meterForBar(currentBar)))).toInt() + 1
                val announcement = "Measure ${currentBar + 1} of ${current.settings.bars}, ${current.meterForBar(currentBar)}, ${if (sightMeterDenominator(current.meterForBar(currentBar)) == 8) "eighth-note pulse" else "beat"} $pulse"
                if (accessibleCursor != announcement) accessibleCursor = announcement
                while (nextClick < clickEvents.size && clickEvents[nextClick].first * beatMs <= relative) {
                    drumSounds.play("hihat", if (clickEvents[nextClick].second) 110 else 58)
                    nextClick++
                }
                while (nextTarget < current.hits.size && current.hits[nextTarget].step * beatMs * 4 / current.subdivision <= relative) {
                    val target = current.hits[nextTarget]
                    if (playTargetDrums) drumSounds.play(target.voice, if (target.accent) 110 else 78)
                    nextTarget++
                }
                delay(4)
            }
            val scored = scoreAndroidSight(current, taps.toList(), velocityCalibrations, requireSticking = !useMidi)
            result = scored; phase = "Results"; message = "Pass complete."
            saveCompletedAttempt(current, scored, if (useMidi) "midi" else if (useKeyboard) "keyboard" else "touch", isPractice)
        }
    }
    fun chooseLevel(value: String) {
        level = value
        val allowed = sightMeterChoices(value)
        if (meter !in allowed) meter = allowed.first()
        if (value != "Advanced") { dynamicsFocus = false; rudimentFocus = null; articulationFocus = null; triplets = false }
        exercise = null
    }
    fun startSpacedReview(suggestion: AndroidSightReviewSuggestion) {
        level = suggestion.level
        meter = suggestion.meter
        bpm = suggestion.bpm.coerceIn(40, 200)
        bars = 2
        dynamicsFocus = suggestion.dynamicsFocus && suggestion.level == "Advanced"
        if (dynamicsFocus) useMidi = true
        else if (useMidi && !midiStatus.startsWith("Connected to ")) useMidi = false
        selectedTemplateId = ""; exerciseOrigin = "generated"
        drillContext = null
        newExercise()
        attempted = true
        if (dynamicsFocus) message = "Spaced review due. Connect MIDI, calibrate the voices in this phrase, then start the practice pass."
        else startPass()
    }
    fun startContextDrill(context: String) {
        if (level == "Beginner" && context == "offbeat") level = "Intermediate"
        if (level != "Advanced" && meter !in listOf("4/4", "3/4")) meter = "4/4"
        bars = 2
        dynamicsFocus = false
        if (useMidi && !midiStatus.startsWith("Connected to ")) useMidi = false
        selectedTemplateId = ""; exerciseOrigin = "generated"
        drillContext = context
        newExercise()
        attempted = true
        startPass()
    }
    LaunchedEffect(currentBar, phase, zoom) {
        if (phase == "Play") scrollState.animateScrollTo(with(screenDensity) { (currentBar / 4 * 204 * zoom).dp.roundToPx() })
    }
    val dynamicVoices = exercise?.hits?.map { it.voice }?.distinct().orEmpty()
    val dynamicsReady = !dynamicsFocus || useMidi && dynamicVoices.isNotEmpty() && dynamicVoices.all { it in velocityCalibrations }
    val canStart = (phase == "Setup" || phase == "Results") && (!useMidi || midiStatus.startsWith("Connected to ")) && dynamicsReady
    val dueReview = remember(history) { androidSightReviewSuggestion(history) }
    val contextSuggestion = remember(history) { androidSightContextSuggestion(history) }

    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.padding(top = 16.dp).focusable().onKeyEvent { event ->
                val native = event.nativeKeyEvent
                if (phase != "Play" || native.action != NativeKeyEvent.ACTION_DOWN || native.repeatCount > 0) return@onKeyEvent false
                val key = native.keyCode
                val hand = when (key) { NativeKeyEvent.KEYCODE_R -> "R"; NativeKeyEvent.KEYCODE_L -> "L"; else -> null }
                if (rudimentFocus != null && hand != null) {
                    registerHit(AndroidSightTap("snare", System.nanoTime() / 1_000_000.0, 84, hand)); return@onKeyEvent true
                }
                val voice = when (key) { NativeKeyEvent.KEYCODE_SPACE -> "kick"; NativeKeyEvent.KEYCODE_F -> "snare"; NativeKeyEvent.KEYCODE_J -> "hihat"; NativeKeyEvent.KEYCODE_K -> "tom"; NativeKeyEvent.KEYCODE_L -> "crash"; else -> null }
                if (voice != null && !useMidi) { registerHit(AndroidSightTap(voice, System.nanoTime() / 1_000_000.0, 84)); true } else false
            }) {
                Text("Sight reading", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Button(onClick = onBack) { Text("Back to tools") }
                Text("Read a fresh drum phrase from notation. Silent first reads build reading history; target playback is marked assisted.")
                if (phase == "Setup" || phase == "Results") {
                    Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    var levelMenu by remember { mutableStateOf(false) }
                                Box {
                                    Button(onClick = { levelMenu = true }) { Text(level) }
                                    DropdownMenu(expanded = levelMenu, onDismissRequest = { levelMenu = false }) {
                                        listOf("Beginner", "Intermediate", "Advanced").forEach { option -> DropdownMenuItem(text = { Text(option) }, onClick = { chooseLevel(option); levelMenu = false }) }
                                    }
                                }
                                var meterMenu by remember { mutableStateOf(false) }
                                val meters = sightMeterChoices(level)
                                Box {
                                    OutlinedButton(onClick = { meterMenu = true }) { Text(meter) }
                                    DropdownMenu(expanded = meterMenu, onDismissRequest = { meterMenu = false }) {
                                        meters.forEach { option -> DropdownMenuItem(text = { Text("$option · ${sightGrouping(option)}") }, onClick = { meter = option; exercise = null; meterMenu = false }) }
                                    }
                                }
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box {
                                    OutlinedButton(onClick = { templateMenuOpen = true }) {
                                        val selectedName = when (exerciseOrigin) {
                                            "template" -> templates.firstOrNull { it.optString("id") == selectedTemplateId }?.optString("name")?.let { "Template · $it" }
                                            "repertoire" -> repertoirePatterns.firstOrNull { it.id == selectedRepertoireId }?.name?.let { "Song · $it" }
                                            else -> null
                                        }
                                        Text(selectedName ?: "Generated phrase")
                                    }
                                    DropdownMenu(expanded = templateMenuOpen, onDismissRequest = { templateMenuOpen = false }) {
                                        DropdownMenuItem(text = { Text("Generated phrase") }, onClick = { exerciseOrigin = "generated"; selectedTemplateId = ""; drillContext = null; exercise = null; templateMenuOpen = false })
                                        repertoirePatterns.forEach { pattern ->
                                            DropdownMenuItem(text = { Text("Song · ${pattern.name}") }, onClick = { exerciseOrigin = "repertoire"; selectedRepertoireId = pattern.id; selectedTemplateId = ""; drillContext = null; exercise = null; templateMenuOpen = false })
                                        }
                                        templates.forEach { row ->
                                            DropdownMenuItem(text = { Text("Template · ${row.optString("name")} · ${row.optString("meter")}") }, onClick = { exerciseOrigin = "template"; selectedTemplateId = row.optString("id"); drillContext = null; exercise = null; templateMenuOpen = false })
                                        }
                                    }
                                }
                                if (exerciseOrigin == "template") Text("Repeats the saved measure across the chosen length.", style = MaterialTheme.typography.bodySmall)
                                if (exerciseOrigin == "repertoire") Text("Chooses a contiguous excerpt from this song part.", style = MaterialTheme.typography.bodySmall)
                            }
                            Text("Quarter-note tempo · $bpm BPM")
                            Slider(value = bpm.toFloat(), onValueChange = { bpm = it.roundToInt(); exercise = null }, valueRange = 40f..200f)
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                Text("$bars bars"); Button(onClick = { bars = max(1, bars - 1); exercise = null }) { Text("−") }; Button(onClick = { bars = min(80, bars + 1); exercise = null }) { Text("+") }
                            }
                            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("Quick length")
                                listOf(2, 4, 8, 16, 32, 48, 64, 80).forEach { length ->
                                    OutlinedButton(onClick = { bars = length; exercise = null }) { Text("$length") }
                                }
                            }
                            val estimatedSeconds = (if (mixedMeters && level != "Beginner") sightMeterChoices(level).map(::sightBeats).average() else sightBeats(meter)) * bars * 60 / bpm
                            Text("About ${estimatedSeconds.roundToInt()} seconds at quarter-note tempo.", style = MaterialTheme.typography.bodySmall)
                            Row(verticalAlignment = Alignment.CenterVertically) { Text("Play target drums (assisted)", modifier = Modifier.weight(1f)); Switch(checked = playTargetDrums, onCheckedChange = { playTargetDrums = it }) }
                            if (level != "Beginner") Row(verticalAlignment = Alignment.CenterVertically) { Text("Change meter between bars", modifier = Modifier.weight(1f)); Switch(checked = mixedMeters, onCheckedChange = { mixedMeters = it; exercise = null }) }
                            if (level == "Advanced" && sightMeterDenominator(meter) == 4 && !mixedMeters) Row(verticalAlignment = Alignment.CenterVertically) { Text("Include triplets", modifier = Modifier.weight(1f)); Switch(checked = triplets, onCheckedChange = { triplets = it; if (it) focusRhythm = "triplets"; exercise = null }) }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                var rhythmMenu by remember { mutableStateOf(false) }
                                Box { OutlinedButton(onClick = { rhythmMenu = true }) { Text("Rhythm · $focusRhythm") }; DropdownMenu(expanded = rhythmMenu, onDismissRequest = { rhythmMenu = false }) {
                                    (listOf("mixed", "quarters", "eighths") + (if (level != "Beginner") listOf("sixteenths") else emptyList()) + (if (level == "Advanced" && sightMeterDenominator(meter) == 4 && !mixedMeters) listOf("triplets") else emptyList())).forEach { value -> DropdownMenuItem(text = { Text(value.replaceFirstChar { it.uppercase() }) }, onClick = { focusRhythm = value; triplets = value == "triplets"; exercise = null; rhythmMenu = false }) }
                                } }
                                var voiceMenu by remember { mutableStateOf(false) }
                                Box { OutlinedButton(onClick = { voiceMenu = true }) { Text("Voice · $focusVoice") }; DropdownMenu(expanded = voiceMenu, onDismissRequest = { voiceMenu = false }) {
                                    (listOf("mixed") + sightVoices).forEach { value -> DropdownMenuItem(text = { Text(if (value == "mixed") "Mixed voices" else sightVoiceNames[value] ?: value) }, onClick = { focusVoice = value; exercise = null; voiceMenu = false }) }
                                } }
                            }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                var styleMenu by remember { mutableStateOf(false) }
                                Box { OutlinedButton(onClick = { styleMenu = true }) { Text("Style · $style") }; DropdownMenu(expanded = styleMenu, onDismissRequest = { styleMenu = false }) {
                                    (listOf("varied", "rock", "fill", "half-time", "funk") + if (level == "Advanced" && sightMeterDenominator(meter) == 4) listOf("shuffle", "latin") else emptyList()).forEach { value -> DropdownMenuItem(text = { Text(value.replace('-', ' ').replaceFirstChar { it.uppercase() }) }, onClick = { style = value; exercise = null; styleMenu = false }) }
                                } }
                                if (style == "varied") { var densityMenu by remember { mutableStateOf(false) }; Box { OutlinedButton(onClick = { densityMenu = true }) { Text("Density · $density") }; DropdownMenu(expanded = densityMenu, onDismissRequest = { densityMenu = false }) { listOf("light", "balanced", "dense").forEach { value -> DropdownMenuItem(text = { Text(value.replaceFirstChar { it.uppercase() }) }, onClick = { density = value; exercise = null; densityMenu = false }) } } } }
                            }
                            if (level == "Advanced") {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    var rudimentMenu by remember { mutableStateOf(false) }
                                    Box { OutlinedButton(onClick = { rudimentMenu = true }) { Text("Rudiment · ${rudimentFocus ?: "none"}") }; DropdownMenu(expanded = rudimentMenu, onDismissRequest = { rudimentMenu = false }) {
                                        (listOf("none") + listOf("flam", "drag", "buzz-roll", "double-stroke", "paradiddle")).forEach { value -> DropdownMenuItem(text = { Text(value.replace('-', ' ').replaceFirstChar { it.uppercase() }) }, onClick = { rudimentFocus = value.takeUnless { it == "none" }; if (rudimentFocus != null) { mixedMeters = false; focusVoice = "snare"; style = "varied" }; exercise = null; rudimentMenu = false }) }
                                    } }
                                    var articulationMenu by remember { mutableStateOf(false) }
                                    Box { OutlinedButton(onClick = { articulationMenu = true }) { Text("Articulation · ${articulationFocus ?: "none"}") }; DropdownMenu(expanded = articulationMenu, onDismissRequest = { articulationMenu = false }) {
                                        (listOf("none") + listOf("open-hat", "pedal-hat", "ride", "crash", "rimshot", "side-stick")).forEach { value -> DropdownMenuItem(text = { Text(value.replace('-', ' ').replaceFirstChar { it.uppercase() }) }, onClick = { articulationFocus = value.takeUnless { it == "none" }; exercise = null; articulationMenu = false }) }
                                    } }
                                }
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) { Text("Use keyboard input · Space/F/J/K/L", modifier = Modifier.weight(1f)); Switch(checked = useKeyboard, onCheckedChange = { useKeyboard = it; if (it) useMidi = false }) }
                            Row(verticalAlignment = Alignment.CenterVertically) { Text("Use MIDI input", modifier = Modifier.weight(1f)); Switch(checked = useMidi, onCheckedChange = { useMidi = it; if (it) useKeyboard = false }) }
                            if (level == "Advanced") {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text("Read ghost, normal, and accented strokes (MIDI velocity)", modifier = Modifier.weight(1f))
                                    Switch(checked = dynamicsFocus, onCheckedChange = { value -> dynamicsFocus = value; if (value) useMidi = true; exercise = null })
                                }
                                if (dynamicsFocus) Text("Velocity targets are scored separately from timing and voice accuracy. Connect a MIDI device; target playback remains an assisted attempt.", style = MaterialTheme.typography.bodySmall)
                            }
                            if (useMidi) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Button(onClick = { availablePorts = midiInput.availablePorts(); midiMenuOpen = true }) { Text(selectedPort?.label ?: "Choose MIDI input") }
                                    DropdownMenu(expanded = midiMenuOpen, onDismissRequest = { midiMenuOpen = false }) {
                                        availablePorts.forEach { port -> DropdownMenuItem(text = { Text(port.label) }, onClick = { selectedPort = port; midiInput.connect(port); midiMenuOpen = false }) }
                                    }
                                    OutlinedButton(onClick = { midiInput.disconnect() }) { Text("Disconnect") }
                                }
                                Text(midiStatus, style = MaterialTheme.typography.bodySmall)
                                if (dynamicsFocus) {
                                    Text("Calibrate each voice with five soft strikes followed by five accented strikes. Saved ranges are specific to this MIDI device.", style = MaterialTheme.typography.bodySmall)
                                    sightVoices.filter { voice -> exercise?.hits?.any { it.voice == voice } == true }.forEach { voice ->
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            val calibration = velocityCalibrations[voice]
                                            Text("${sightVoiceNames[voice]} · ${calibration?.let { "soft ${it.first}, accent ${it.second}" } ?: "needs calibration"}", modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                                            OutlinedButton(onClick = {
                                                velocityCalibrationVoice = voice
                                                velocityCalibrationStage = "soft"
                                                velocitySoftMedian = null
                                                velocityCalibrationSamples.clear()
                                                velocityCalibrationStatus = "Strike five soft ${sightVoiceNames[voice]} hits."
                                            }, enabled = midiStatus.startsWith("Connected to ") && phase != "Play") { Text(if (velocityCalibrationVoice == voice && velocityCalibrationStage != null) "Restart" else "Calibrate") }
                                        }
                                    }
                                    if (velocityCalibrationStage != null) Text("${velocityCalibrationStatus} · ${velocityCalibrationSamples.size}/5", style = MaterialTheme.typography.bodySmall)
                                    else if (velocityCalibrationStatus.isNotBlank()) Text(velocityCalibrationStatus, style = MaterialTheme.typography.bodySmall)
                                    if (!dynamicsReady && exercise != null) Text("Calibrate the voices in this phrase before starting the dynamics reading.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                                }
                            }
                            if (exercise != null && phase != "Play") {
                                OutlinedTextField(value = templateName, onValueChange = { templateName = it.take(80) }, label = { Text("Name this first-measure template") }, singleLine = true)
                                Button(onClick = { saveCurrentTemplate() }) { Text("Save first measure") }
                                OutlinedTextField(value = phrasePackName, onValueChange = { phrasePackName = it.take(80) }, label = { Text("Phrase pack name") }, singleLine = true)
                                Button(onClick = { createPhrasePack() }, enabled = templates.isNotEmpty()) { Text("Create share code") }
                                if (phrasePackCode.isNotEmpty()) OutlinedTextField(value = phrasePackCode, onValueChange = {}, label = { Text("Share code · select and copy") }, readOnly = true, modifier = Modifier.fillMaxWidth())
                                OutlinedTextField(value = phrasePackInput, onValueChange = { phrasePackInput = it.take(40_000) }, label = { Text("Paste DH-SP1 phrase pack") }, minLines = 2, maxLines = 4)
                                Button(onClick = { importPhrasePack() }, enabled = phrasePackInput.isNotBlank()) { Text("Import phrase pack") }
                                if (templateStatus.isNotBlank()) Text(templateStatus, style = MaterialTheme.typography.bodySmall)
                            }
                            Text("10-second silent preview · one-bar count-in · one pass", style = MaterialTheme.typography.bodySmall)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = { drillContext = null; newExercise() }) { Text(if (exerciseOrigin == "generated") "New exercise" else if (exerciseOrigin == "template") "New from template" else "New song excerpt") }
                                Button(onClick = { startPass() }, enabled = canStart) { Text(if (attempted || phase == "Results") "Retry as practice" else "Start reading") }
                            }
                        }
                    }
                } else {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("${exercise?.settings?.level} · ${exercise?.settings?.meter} · ${exercise?.settings?.bpm} BPM · ${exercise?.settings?.bars} bars", modifier = Modifier.weight(1f))
                        Button(onClick = { cancelSightAttempt() }) { Text("Cancel") }
                    }
                    Text(message, fontWeight = FontWeight.SemiBold)
                }
                if (phase == "Setup" || phase == "Results") {
                    dueReview?.let { suggestion ->
                        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF4DB))) {
                            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("Spaced review due", fontWeight = FontWeight.Bold)
                                Text("${suggestion.level} · ${suggestion.meter} · ${suggestion.bpm} BPM · ${suggestion.reason}")
                                Button(onClick = { startSpacedReview(suggestion) }) { Text("Start 2-bar review") }
                            }
                        }
                    }
                    contextSuggestion?.let { (context, count) ->
                        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFEAF2FF))) {
                            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("Focused reading drill", fontWeight = FontWeight.Bold)
                                Text("${context.replace('-', ' ').replaceFirstChar { it.uppercase() }} appeared $count times in your recent first reads.")
                                Button(onClick = { startContextDrill(context) }) { Text("Practice this pattern") }
                            }
                        }
                    }
                }
                if (exercise == null && phase == "Setup") {
                    Button(onClick = { newExercise() }) { Text("Generate notation") }
                }
                if (exercise != null) {
                    val current = exercise!!
                    Row(verticalAlignment = Alignment.CenterVertically) { Text("Notation zoom", modifier = Modifier.weight(1f)); Text("${(zoom * 100).roundToInt()}%") }
                    Slider(value = zoom.toFloat(), onValueChange = { zoom = it.toDouble() }, valueRange = .8f..1.5f)
                    BoxWithConstraints(Modifier.fillMaxWidth()
                        .height(min(ceil(current.settings.bars / 4.0) * 204 * zoom, 360.0).dp)) {
                        val density = LocalDensity.current
                        LaunchedEffect(currentBar, phase, zoom, maxWidth) {
                            if (phase == "Play") {
                                val fraction = max(0.0, zoom * (currentBar % 4) / 4.0 - 0.5)
                                horizontalScoreScrollState.animateScrollTo(with(density) { (maxWidth * fraction.toFloat()).roundToPx() })
                            }
                        }
                        Box(Modifier.fillMaxSize().verticalScroll(scrollState).horizontalScroll(horizontalScoreScrollState)) {
                            AndroidSightScoreCanvas(current, phase, targetCursorMs, currentBar, zoom.toFloat(), Modifier.width(maxWidth * zoom.toFloat()))
                        }
                    }
                    Text("Voice legend: Kick · Snare · Hi-hat · Tom · Crash. Cymbals use cross noteheads. > means accented. Rests mean silence. ${current.meters.distinct().joinToString(" · ") { "$it grouping ${sightGrouping(it)}" }}.${if (current.settings.dynamicsFocus) " Parentheses mark ghost strokes; dynamic targets are scored separately." else ""}${if (current.settings.rudimentFocus != null) " R/L marks the intended hand; rudiment stroke accuracy is reported separately." else ""}", style = MaterialTheme.typography.bodySmall)
                    Text(accessibleCursor, modifier = Modifier.size(1.dp).semantics { liveRegion = LiveRegionMode.Polite; contentDescription = accessibleCursor })
                    if (phase == "Play" && !useMidi && !useKeyboard) {
                        Text("Touch pads", fontWeight = FontWeight.Bold)
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            sightVoices.forEach { voice -> Button(onClick = { registerHit(AndroidSightTap(voice, System.nanoTime() / 1_000_000.0, 84, if (voice == "snare" && rudimentFocus != null) rudimentHand else null)); if (voice == "snare" && rudimentFocus != null) rudimentHand = if (rudimentHand == "R") "L" else "R" }, modifier = Modifier.size(width = 92.dp, height = 76.dp), shape = RoundedCornerShape(18.dp)) { Text(if (voice == "snare" && rudimentFocus != null) "Snare · $rudimentHand" else sightVoiceNames[voice] ?: voice) } }
                        }
                    }
                }
                result?.let { scored ->
                    Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${when (resultClassification) { "assisted" -> "Assisted pass"; "practice" -> "Practice pass"; "reading" -> "First reading"; else -> "Pass complete" }} · ${scored.accuracy}% accuracy", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                            Text("${scored.score} score · ${scored.misses} misses · ${scored.extras} extras")
                            Text("${scored.early} early · ${scored.late} late · ${scored.meanOffset?.let { "${abs(it)} ms average offset" } ?: "no matched hits"}")
                            scored.dynamicAccuracy?.let { Text("MIDI dynamics accuracy · $it% (reported separately)") }
                            scored.rudimentAccuracy?.let { Text("Rudiment stroke accuracy · $it%") }
                            if (scored.contextErrors.isNotEmpty()) Text("Common error contexts · ${scored.contextErrors.entries.sortedByDescending { it.value }.take(3).joinToString(" · ") { "${it.key.replace('-', ' ')} ${it.value}" }}")
                            OutlinedButton(onClick = { playReference() }, enabled = !referencePlaying) { Text(if (referencePlaying) "Playing reference…" else "Play reference") }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Button(onClick = { newExercise() }) { Text("New exercise") }; OutlinedButton(onClick = { startPass() }, enabled = canStart) { Text("Retry as practice") } }
                        }
                    }
                }
                Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Reading history · ${history.size} attempts", fontWeight = FontWeight.Bold)
                        if (history.isEmpty()) Text("Completed passes appear here and in the portable learning archive.")
                    }
                }
            }
        }
        items(history.reversed()) { row ->
            Text("${row.optString("playedAt").take(10)} · ${row.optJSONObject("settings")?.optString("meter")} · ${row.optJSONObject("settings")?.optInt("bpm")} BPM · ${row.optInt("accuracy")}% · ${row.optString("classification")}", modifier = Modifier.padding(vertical = 4.dp))
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun AndroidSightScoreCanvas(exercise: AndroidSightExercise, phase: String, cursorMs: Double, currentBar: Int, zoom: Float, modifier: Modifier = Modifier) {
    val scale = zoom * LocalDensity.current.density
    val lineHeight = 204f * scale
    val lineCount = ceil(exercise.settings.bars / 4.0).toInt()
    val staffColor = Color(0xFF635E57)
    Canvas(modifier.height((lineCount * 204f * zoom).dp).semantics {
                contentDescription = "${exercise.settings.meter} drum score, ${exercise.settings.bars} bars. ${exercise.hits.joinToString { hit -> "${sightVoiceNames[hit.voice]} at step ${hit.step + 1}${hit.velocityTarget?.let { if (it <= 50) ", ghost stroke" else if (it >= 100) ", accented stroke" else ", normal stroke" } ?: ""}" }}"
    }) {
        val native = drawContext.canvas.nativeCanvas
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.rgb(68, 63, 56); textSize = 13f * scale; typeface = Typeface.create("serif", Typeface.NORMAL) }
        val staffTop = 30f * scale
        val systemGap = lineHeight
        val left = 40f * scale
        val usableWidth = size.width - left - 18f * scale
        val barWidth = usableWidth / 4f
        val staffGap = 12f * scale
        val staffHeight = staffGap * 4f
        val red = android.graphics.Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.rgb(208, 59, 45); alpha = 24 }
        val cursorPaint = android.graphics.Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.rgb(208, 59, 45); strokeWidth = 3f * zoom }
        val notePaint = android.graphics.Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.rgb(32, 37, 43); style = Paint.Style.FILL }
        val linePaint = android.graphics.Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.rgb(99, 94, 87); strokeWidth = 1.2f * zoom }
        val voiceY = mapOf("kick" to staffTop + staffHeight + 15f * scale, "snare" to staffTop + staffGap * 2, "hihat" to staffTop - 12f * scale, "tom" to staffTop + staffGap * 3, "crash" to staffTop - 24f * scale)
        repeat(exercise.settings.bars) { bar ->
            val system = bar / 4; val column = bar % 4; val x0 = left + column * barWidth; val y0 = staffTop + system * systemGap
            if (phase == "Play" && bar == currentBar) drawContext.canvas.drawRect(x0, y0 - 18f * scale, x0 + barWidth, y0 + staffHeight + 45f * scale, red)
            native.drawText("${bar + 1}", x0 - 20f * scale, y0 - 3f * scale, paint)
            repeat(5) { row -> drawLine(staffColor, Offset(x0, y0 + row * staffGap), Offset(x0 + barWidth, y0 + row * staffGap), 1f * scale) }
            drawLine(staffColor, Offset(x0, y0), Offset(x0, y0 + staffHeight), 1.5f * scale)
            if (bar % 4 == 3 || bar == exercise.settings.bars - 1) drawLine(staffColor, Offset(x0 + barWidth, y0), Offset(x0 + barWidth, y0 + staffHeight), 1.5f * scale)
            val barStart = exercise.startStepForBar(bar)
            val barSteps = exercise.stepsForBar(bar)
            val meter = exercise.meterForBar(bar)
            native.drawText(meter, x0 + 5f * scale, y0 - 6f * scale, paint)
            val barHits = exercise.hits.filter { it.step in barStart until barStart + barSteps }
            val occupied = barHits.map { it.step - barStart }.toSet()
            val beatUnit = exercise.subdivision / 4
            for (step in 0 until barSteps) if (step % beatUnit == 0 && step !in occupied) {
                val x = x0 + 14f * scale + (step.toFloat() / barSteps) * (barWidth - 28f * scale)
                native.drawText("𝄽", x, y0 + staffGap * 2 + 5f * scale, paint)
            }
            barHits.forEach { hit ->
                val local = hit.step - barStart
                val x = x0 + 14f * scale + (local.toFloat() / barSteps) * (barWidth - 28f * scale)
                val y = y0 + (voiceY[hit.voice] ?: y0 + staffGap * 2) - staffTop
                val cymbal = hit.voice == "hihat" || hit.voice == "crash"
                if (cymbal) {
                    drawLine(Color(0xFF20252B), Offset(x - 5f * scale, y - 5f * scale), Offset(x + 5f * scale, y + 5f * scale), 2f * scale)
                    drawLine(Color(0xFF20252B), Offset(x - 5f * scale, y + 5f * scale), Offset(x + 5f * scale, y - 5f * scale), 2f * scale)
                } else drawOval(Color(0xFF20252B), topLeft = Offset(x - 5f * scale, y - 3f * scale), size = androidx.compose.ui.geometry.Size(10f * scale, 6f * scale))
                drawLine(Color(0xFF20252B), Offset(x + 5f * scale, y), Offset(x + 5f * scale, y - 23f * scale), 1.3f * scale)
                if (hit.velocityTarget != null && hit.velocityTarget <= 50) native.drawText("( )", x - 10f * scale, y - 10f * scale, paint)
                else if (hit.accent || (hit.velocityTarget ?: 0) >= 100) native.drawText(">", x - 6f * scale, y - 11f * scale, paint)
                if (hit.articulation != null) native.drawText(mapOf("flam" to "FL", "drag" to "DR", "buzz" to "BZ", "open-hat" to "OH", "pedal-hat" to "PH", "ride" to "RY", "crash" to "CR", "rimshot" to "RS", "side-stick" to "SS")[hit.articulation] ?: "", x + 7f * scale, y - 10f * scale, paint)
                if (hit.sticking != null) native.drawText(hit.sticking, x - 3f * scale, y + 11f * scale, paint)
            }
            if (phase == "Play" && bar == currentBar) {
                val elapsedBar = cursorMs - exercise.barBeatStarts[bar] * 60_000.0 / exercise.settings.bpm
                val fraction = (elapsedBar / (sightBeats(meter) * 60_000.0 / exercise.settings.bpm)).toFloat().coerceIn(0f, 1f)
                val x = x0 + 7f * scale + fraction * (barWidth - 14f * scale)
                drawLine(Color(0xFFD03B2D), Offset(x, y0 - 15f * scale), Offset(x, y0 + staffHeight + 25f * scale), 3f * scale)
            }
        }
        val groupLegend = exercise.meters.distinct().joinToString(" · ") { "${it} ${sightGrouping(it)}" }
        native.drawText(groupLegend, size.width - min(size.width * 0.55f, 220f * scale), 16f * scale, paint)
    }
}
