package com.codingmonkey.drumhero

import org.json.JSONArray
import org.json.JSONObject
import org.w3c.dom.Element
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.UUID
import javax.xml.XMLConstants
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

private const val SONG_EXCHANGE_LIMIT = 16 * 1024 * 1024
private const val MIDI_TICKS_PER_QUARTER = 480
private const val MIDI_SUBDIVISION = 16
private val exchangeVoices = listOf("kick", "snare", "hihat", "openhat", "tom", "crash", "ride", "rimshot", "cowbell", "shaker", "tambourine", "custom1", "custom2", "custom3", "custom4", "custom5", "custom6", "custom7", "custom8")
private val voiceMidiNotes = mapOf(
    "kick" to 36, "snare" to 38, "hihat" to 42, "openhat" to 46, "tom" to 47, "crash" to 49,
    "ride" to 51, "rimshot" to 37, "cowbell" to 56, "shaker" to 82, "tambourine" to 54,
    "custom1" to 60, "custom2" to 61, "custom3" to 62, "custom4" to 63,
    "custom5" to 64, "custom6" to 65, "custom7" to 66, "custom8" to 67,
)

private data class ExchangeHit(val step: Int, val voice: String, val accent: Boolean)
private data class ExchangeMeasure(val meter: String, val beats: Double, val subdivision: Int, val hits: List<ExchangeHit>)
private data class ExchangeTrack(val name: String, val measures: MutableList<ExchangeMeasure> = mutableListOf())
private data class TimedExchangeHit(val beat: Double, val voice: String, val accent: Boolean)

internal fun readSongExchangeInput(input: InputStream): ByteArray {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(8 * 1024)
    while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        require(output.size() + count <= SONG_EXCHANGE_LIMIT) { "Song exchange files are limited to 16 MB." }
        output.write(buffer, 0, count)
    }
    return output.toByteArray()
}

internal fun exportAndroidSongMusicXml(song: JSONObject): String {
    val tracks = flattenSongTracks(song)
    require(tracks.isNotEmpty()) { "This song has no score parts to export." }
    val output = StringBuilder(32_000)
    output.append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
        .append("<score-partwise version=\"3.1\"><work><work-title>").append(xml(song.optString("title", "Drum Hero score"))).append("</work-title></work><identification><encoding><software>Drum Hero</software></encoding></identification><part-list>")
    tracks.forEachIndexed { index, track ->
        val partId = "P${index + 1}"
        output.append("<score-part id=\"").append(partId).append("\"><part-name>").append(xml(track.name)).append("</part-name>")
        exchangeVoices.forEach { voice ->
            val instrumentId = "$partId-I-$voice"
            val midiNote = voiceMidiNotes[voice] ?: 60
            output.append("<score-instrument id=\"").append(instrumentId).append("\"><instrument-name>").append(xml(voice)).append("</instrument-name></score-instrument>")
                .append("<midi-instrument id=\"").append(instrumentId).append("\"><midi-channel>10</midi-channel><midi-program>1</midi-program><midi-unpitched>").append(midiNote + 1).append("</midi-unpitched></midi-instrument>")
        }
        output.append("</score-part>")
    }
    output.append("</part-list>")
    val bpm = song.optInt("bpm", 80).coerceIn(40, 200)
    tracks.forEachIndexed { trackIndex, track ->
        val partId = "P${trackIndex + 1}"
        output.append("<part id=\"").append(partId).append("\">")
        track.measures.forEachIndexed { measureIndex, measure ->
            val divisions = 480
            val barDuration = (measure.beats * divisions).roundToInt()
            output.append("<measure number=\"").append(measureIndex + 1).append("\">")
            output.append("<attributes><divisions>").append(divisions).append("</divisions><time><beats>")
                .append(measure.meter.substringBefore('/').trim()).append("</beats><beat-type>")
                .append(measure.meter.substringAfter('/', "4").trim()).append("</beat-type></time><clef><sign>percussion</sign><line>2</line></clef></attributes>")
            if (measureIndex == 0) output.append("<direction placement=\"above\"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>").append(bpm).append("</per-minute></metronome></direction-type><sound tempo=\"").append(bpm).append("\"/></direction>")
            val stepsPerBar = (measure.beats * measure.subdivision / 4.0).roundToInt().coerceAtLeast(1)
            val tickPerStep = (4.0 * divisions / measure.subdivision).roundToInt().coerceAtLeast(1)
            val (noteType, tuplet) = musicXmlRhythm(measure.subdivision)
            val duration = tickPerStep
            var cursor = 0
            measure.hits.groupBy { it.step.coerceIn(0, stepsPerBar - 1) }.toSortedMap().forEach { (step, hits) ->
                val onset = step * tickPerStep
                if (onset > cursor) output.append("<forward><duration>").append(onset - cursor).append("</duration></forward>")
                hits.forEachIndexed hitLoop@{ hitIndex, hit ->
                    val midi = voiceMidiNotes[hit.voice] ?: return@hitLoop
                    val instrumentId = "$partId-I-${hit.voice}"
                    val display = musicXmlDisplayPitch(midi)
                    output.append("<note>")
                    if (hitIndex > 0) output.append("<chord/>")
                    output.append("<instrument id=\"").append(instrumentId).append("\"/><unpitched><display-step>").append(display.first).append("</display-step><display-octave>").append(display.second).append("</display-octave></unpitched><duration>").append(duration).append("</duration><voice>1</voice><type>").append(noteType).append("</type>")
                    tuplet?.let { (actual, normal) -> output.append("<time-modification><actual-notes>").append(actual).append("</actual-notes><normal-notes>").append(normal).append("</normal-notes></time-modification>") }
                    output.append("<stem>up</stem>")
                    if (hit.accent) output.append("<notations><articulations><accent/></articulations></notations>")
                    output.append("</note>")
                }
                cursor = maxOf(cursor, onset + duration)
            }
            if (cursor < barDuration) output.append("<forward><duration>").append(barDuration - cursor).append("</duration></forward>")
            output.append("</measure>")
        }
        output.append("</part>")
    }
    return output.append("</score-partwise>").toString()
}

internal fun importAndroidSongMusicXml(source: String): JSONObject {
    require(source.toByteArray(Charsets.UTF_8).size <= SONG_EXCHANGE_LIMIT) { "MusicXML files are limited to 16 MB." }
    require(source.contains("<score-partwise") || source.contains("<score-timewise")) { "Choose a MusicXML score file." }
    val factory = DocumentBuilderFactory.newInstance().apply {
        setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true)
        setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
        setFeature("http://xml.org/sax/features/external-general-entities", false)
        setFeature("http://xml.org/sax/features/external-parameter-entities", false)
        isXIncludeAware = false
        isExpandEntityReferences = false
    }
    val document = factory.newDocumentBuilder().parse(ByteArrayInputStream(source.toByteArray(Charsets.UTF_8)))
    val root = document.documentElement
    require(root.tagName == "score-partwise") { "Timewise MusicXML is not supported yet. Export a partwise score and try again." }
    val title = root.getElementsByTagName("work-title").item(0)?.textContent?.trim()?.take(120).orEmpty().ifBlank { "Imported MusicXML score" }
    val tempoNodes = root.getElementsByTagName("per-minute")
    val xmlTempos = (0 until tempoNodes.length).mapNotNull { index ->
        tempoNodes.item(index)?.textContent?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0.0 }?.roundToInt()?.coerceIn(40, 200)
    }
    val soundNodes = root.getElementsByTagName("sound")
    val soundTempos = (0 until soundNodes.length).mapNotNull { index ->
        soundNodes.item(index)?.attributes?.getNamedItem("tempo")?.nodeValue?.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0.0 }?.roundToInt()?.coerceIn(40, 200)
    }
    val bpm = xmlTempos.firstOrNull() ?: soundTempos.firstOrNull() ?: 80
    val tempoWasFlattened = (xmlTempos + soundTempos).distinct().size > 1
    val instrumentVoices = mutableMapOf<String, String>()
    val partNames = mutableMapOf<String, String>()
    val scoreParts = root.getElementsByTagName("score-part")
    require(scoreParts.length in 1..64) { "MusicXML scores must contain 1 to 64 score parts." }
    for (index in 0 until scoreParts.length) {
        val scorePart = scoreParts.item(index) as? Element ?: continue
        val partId = scorePart.getAttribute("id")
        partNames[partId] = scorePart.firstChildText("part-name").ifBlank { "Drums ${index + 1}" }.take(80)
        val instruments = scorePart.getElementsByTagName("score-instrument")
        for (instrumentIndex in 0 until instruments.length) {
            val instrument = instruments.item(instrumentIndex) as? Element ?: continue
            val id = instrument.getAttribute("id")
            val name = instrument.firstChildText("instrument-name")
            val midiRows = scorePart.getElementsByTagName("midi-instrument")
            var midiNote: Int? = null
            for (midiIndex in 0 until midiRows.length) {
                val midiInstrument = midiRows.item(midiIndex) as? Element ?: continue
                if (midiInstrument.getAttribute("id") == id) midiNote = midiInstrument.firstChildText("midi-unpitched").toIntOrNull()?.minus(1)
            }
            val voice = midiNote?.let(::voiceForMidi) ?: voiceForName(name)
            if (voice != null) instrumentVoices[id] = voice
        }
    }
    val parsedParts = mutableListOf<Pair<String, List<ExchangeMeasure>>>()
    val parts = root.getElementsByTagName("part")
    require(parts.length in 1..64) { "MusicXML scores must contain 1 to 64 score parts." }
    var skippedNotes = 0
    var totalScoreNotes = 0
    for (partIndex in 0 until parts.length) {
        val partNode = parts.item(partIndex) as? Element ?: continue
        val partId = partNode.getAttribute("id")
        val partName = partNames[partId] ?: "Drums ${partIndex + 1}"
        var divisions = 480
        var meter = "4/4"
        var beatsPerBar = 4.0
        val measures = mutableListOf<ExchangeMeasure>()
        val measureNodes = partNode.childElements("measure")
        require(measureNodes.size <= 256) { "MusicXML scores are limited to 256 measures per part." }
        measureNodes.forEach { measure ->
            val attributes = measure.childElement("attributes")
            attributes?.childElement("divisions")?.textContent?.trim()?.toIntOrNull()?.let { divisions = it.coerceIn(1, 10_000) }
            val time = attributes?.childElement("time")
            val numerator = time?.firstChildText("beats")?.toIntOrNull()
            val denominator = time?.firstChildText("beat-type")?.toIntOrNull()
            if (time != null) {
                require(numerator != null && denominator != null && denominator in setOf(2, 4, 8, 16)) { "A score measure has an invalid time signature." }
                val nextMeter = "$numerator/$denominator"
                meter = nextMeter
                beatsPerBar = numerator * 4.0 / denominator
            }
            val hits = mutableListOf<ExchangeHit>()
            var cursor = 0.0
            var lastOnset = 0.0
            measure.childElements().forEach { child ->
                when (child.tagName) {
                    "backup" -> cursor = (cursor - child.firstChildText("duration").toDoubleOrNull().orZero() / divisions).coerceAtLeast(0.0)
                    "forward" -> cursor += child.firstChildText("duration").toDoubleOrNull().orZero() / divisions
                    "note" -> {
                        totalScoreNotes += 1
                        require(totalScoreNotes <= 100_000) { "MusicXML scores are limited to 100,000 note events." }
                        val duration = child.firstChildText("duration").toDoubleOrNull().orZero() / divisions
                        val onset = if (child.childElement("chord") != null) lastOnset else cursor
                        val rest = child.childElement("rest") != null
                        val instrumentId = child.childElement("instrument")?.getAttribute("id").orEmpty()
                        val voice = instrumentVoices[instrumentId] ?: voiceForName(partName)
                        if (!rest && voice != null) {
                            val step = (onset * MIDI_SUBDIVISION / 4.0).roundToInt()
                            hits += ExchangeHit(step, voice, child.getElementsByTagName("accent").length > 0)
                        } else if (!rest) skippedNotes += 1
                        if (child.childElement("chord") == null) { lastOnset = onset; cursor = onset + duration }
                    }
                }
            }
            measures += ExchangeMeasure(meter, beatsPerBar, MIDI_SUBDIVISION, hits)
        }
        if (measures.isNotEmpty()) parsedParts += partName to measures
    }
    val song = makeImportedSong(title, parsedParts, bpm, skippedNotes)
    if (tempoWasFlattened) song.put("notes", "${song.optString("notes")} MusicXML tempo changes were flattened to the first marked BPM.")
    return song
}

internal fun exportAndroidSongMidi(song: JSONObject): ByteArray {
    val tracks = flattenSongTracks(song)
    require(tracks.isNotEmpty()) { "This song has no score parts to export." }
    val bpm = song.optInt("bpm", 80).coerceIn(40, 200)
    val tempoTrack = mutableListOf<MidiEvent>()
    val microsPerQuarter = 60_000_000 / bpm
    tempoTrack += MidiEvent(0, byteArrayOf(0xff.toByte(), 0x51, 0x03, (microsPerQuarter shr 16).toByte(), (microsPerQuarter shr 8).toByte(), microsPerQuarter.toByte()), 0)
    var globalTick = 0L
    val timeSignatures = tracks.first().measures
    timeSignatures.forEachIndexed { index, measure ->
        val (numerator, denominator) = parseMeter(measure.meter)
        if (index == 0 || measure.meter != timeSignatures[index - 1].meter) {
            val exponent = Integer.numberOfTrailingZeros(denominator).coerceIn(1, 4)
            tempoTrack += MidiEvent(globalTick, byteArrayOf(0xff.toByte(), 0x58, 0x04, numerator.coerceIn(1, 32).toByte(), exponent.toByte(), 24, 8), 0)
        }
        globalTick += (measure.beats * MIDI_TICKS_PER_QUARTER).roundToInt()
    }
    val encodedTracks = mutableListOf(encodeMidiTrack(tempoTrack))
    tracks.forEach { track ->
        val events = mutableListOf<MidiEvent>()
        events += MidiEvent(0, metaText(0x03, track.name), -2)
        var baseTick = 0L
        track.measures.forEach { measure ->
            val tickPerStep = (4.0 * MIDI_TICKS_PER_QUARTER / measure.subdivision).roundToInt().coerceAtLeast(1)
            measure.hits.forEach hitLoop@{ hit ->
                val note = voiceMidiNotes[hit.voice] ?: return@hitLoop
                val start = baseTick + hit.step.coerceAtLeast(0) * tickPerStep
                val duration = (tickPerStep / 2).coerceAtLeast(1)
                events += MidiEvent(start, byteArrayOf(0x99.toByte(), note.toByte(), (if (hit.accent) 120 else 88).toByte()), 1)
                events += MidiEvent(start + duration, byteArrayOf(0x89.toByte(), note.toByte(), 0), 0)
            }
            baseTick += (measure.beats * MIDI_TICKS_PER_QUARTER).roundToInt()
        }
        encodedTracks += encodeMidiTrack(events)
    }
    val output = ByteArrayOutputStream(4096)
    output.write("MThd".toByteArray(Charsets.US_ASCII)); output.write(be32(6)); output.write(be16(1)); output.write(be16(encodedTracks.size)); output.write(be16(MIDI_TICKS_PER_QUARTER))
    encodedTracks.forEach { chunk -> output.write("MTrk".toByteArray(Charsets.US_ASCII)); output.write(be32(chunk.size)); output.write(chunk) }
    require(output.size() <= SONG_EXCHANGE_LIMIT) { "The MIDI export is larger than 16 MB." }
    return output.toByteArray()
}

internal fun importAndroidSongMidi(data: ByteArray): JSONObject {
    require(data.size in 14..SONG_EXCHANGE_LIMIT) { "MIDI files must be between 14 bytes and 16 MB." }
    val cursor = ByteCursor(data)
    require(cursor.readAscii(4) == "MThd") { "Choose a Standard MIDI file." }
    val headerLength = cursor.readU32().toInt()
    require(headerLength in 6..1024 && headerLength <= cursor.remaining) { "The MIDI file has an invalid header." }
    val format = cursor.readU16()
    val trackCount = cursor.readU16()
    val division = cursor.readU16()
    require(format in 0..1 && trackCount in 1..64 && division in 1..0x7fff) { "This MIDI format is not supported. Use a Standard MIDI type 0 or 1 file." }
    cursor.skip(headerLength - 6)
    var tempoBpm = 80
    var numerator = 4
    var denominator = 4
    val tempoEvents = mutableListOf<Pair<Long, Int>>()
    val meterEvents = mutableListOf<Pair<Long, Pair<Int, Int>>>()
    var maxTick = 0L
    val parsedTracks = mutableListOf<Pair<String, MutableList<Pair<Long, TimedExchangeHit>>>>()
    repeat(trackCount) { trackIndex ->
        require(cursor.readAscii(4) == "MTrk") { "The MIDI file contains an invalid track." }
        val trackSize = cursor.readU32().toInt()
        require(trackSize in 0..cursor.remaining) { "The MIDI file contains a truncated track." }
        val track = ByteCursor(cursor.readBytes(trackSize))
        var absoluteTick = 0L
        var runningStatus = 0
        var trackName = "Track ${trackIndex + 1}"
        val notes = mutableListOf<Pair<Long, TimedExchangeHit>>()
        while (track.remaining > 0) {
            absoluteTick += track.readVariableLength().toLong()
            require(absoluteTick <= division.toLong() * 4 * 4096) { "The MIDI arrangement is longer than the supported 4096 quarter-note limit." }
            var status = track.readU8()
            var firstData: Int? = null
            if (status < 0x80) { firstData = status; status = runningStatus }
            if (status == 0xff) {
                runningStatus = 0
                val type = track.readU8()
                val length = track.readVariableLength()
                val payload = track.readBytes(length)
                when (type) {
                    0x03 -> trackName = payload.toString(Charsets.UTF_8).replace(Regex("[\\u0000-\\u001f]"), " ").trim().take(80).ifBlank { trackName }
                    0x51 -> if (payload.size == 3) {
                        val micros = ((payload[0].toInt() and 255) shl 16) or ((payload[1].toInt() and 255) shl 8) or (payload[2].toInt() and 255)
                        if (micros > 0) tempoEvents += absoluteTick to (60_000_000.0 / micros).roundToInt().coerceIn(40, 200)
                    }
                    0x58 -> if (payload.size >= 2) {
                        val nextNumerator = payload[0].toInt() and 255
                        val denominatorPower = payload[1].toInt() and 255
                        require(nextNumerator in 1..32 && denominatorPower in 1..4) { "This MIDI time signature is unsupported. Use a numerator up to 32 and denominator 2, 4, 8, or 16." }
                        val nextDenominator = 1 shl denominatorPower
                        meterEvents += absoluteTick to (nextNumerator to nextDenominator)
                    }
                }
                maxTick = maxOf(maxTick, absoluteTick)
                continue
            }
            if (status == 0xf0 || status == 0xf7) {
                runningStatus = 0
                track.skip(track.readVariableLength())
                continue
            }
            require(status in 0x80..0xef) { "The MIDI file contains an unsupported event." }
            runningStatus = status
            val command = status and 0xf0
            val channel = status and 0x0f
            val dataLength = if (command == 0xc0 || command == 0xd0) 1 else 2
            val first = firstData ?: track.readU8()
            val second = if (dataLength == 2) track.readU8() else 0
            if (command == 0x90 && channel == 9 && second > 0) {
                val voice = voiceForMidi(first)
                if (voice != null) notes += absoluteTick to TimedExchangeHit(absoluteTick.toDouble() / division, voice, second >= 112)
            }
            maxTick = maxOf(maxTick, absoluteTick)
        }
        parsedTracks += trackName to notes
    }
    val distinctMeters = meterEvents.map { it.second }.distinct()
    require(distinctMeters.size <= 1) { "MIDI files with changing time signatures are not supported yet. Split the arrangement at each meter change and import the sections separately." }
    val meterAtStart = meterEvents.minByOrNull { it.first }?.second ?: (4 to 4)
    numerator = meterAtStart.first
    denominator = meterAtStart.second
    val orderedTempoEvents = tempoEvents.sortedBy { it.first }
    tempoBpm = orderedTempoEvents.firstOrNull { it.first == 0L }?.second ?: orderedTempoEvents.firstOrNull()?.second ?: 80
    val tempoWasFlattened = tempoEvents.map { it.second }.distinct().size > 1
    val meter = "$numerator/$denominator"
    val beatsPerBar = quarterNotesPerMeasure(meter)
    val ticksPerBar = division * beatsPerBar
    val measureCount = ceil(maxTick / ticksPerBar).toInt().coerceAtLeast(1)
    require(measureCount <= 256) { "MIDI arrangements are limited to 256 measures." }
    val sourceParts = parsedTracks.mapNotNull { (name, notes) ->
        val measures = MutableList(measureCount) { index -> ExchangeMeasure(meter, beatsPerBar, MIDI_SUBDIVISION, emptyList()) }
        val grouped = notes.mapNotNull { (_, timed) ->
            val measureIndex = floor(timed.beat / beatsPerBar).toInt().coerceAtLeast(0)
            if (measureIndex !in measures.indices) null else {
                val beatInMeasure = timed.beat - measureIndex * beatsPerBar
                measureIndex to ExchangeHit((beatInMeasure * MIDI_SUBDIVISION / 4.0).roundToInt().coerceAtLeast(0), timed.voice, timed.accent)
            }
        }.groupBy({ it.first }, { it.second })
        for ((index, hits) in grouped) measures[index] = measures[index].copy(hits = hits)
        if (notes.isEmpty()) null else name to measures
    }
    require(sourceParts.isNotEmpty()) { "No General MIDI drum notes were found. Expected standard kick, snare, hi-hat, tom, cymbal, or percussion notes." }
    val song = makeImportedSong("Imported MIDI arrangement", sourceParts, tempoBpm, 0)
    if (tempoWasFlattened) song.put("notes", "${song.optString("notes")} MIDI tempo changes were flattened to a single BPM using the tempo at the arrangement start.")
    return song
}

private fun makeImportedSong(title: String, parts: List<Pair<String, List<ExchangeMeasure>>>, bpm: Int, skippedNotes: Int): JSONObject {
    require(parts.isNotEmpty()) { "The score contains no supported drum parts." }
    val maxMeasures = parts.maxOf { it.second.size }
    require(maxMeasures in 1..256) { "Scores are limited to 256 measures per part." }
    val maxBarsPerSection = 8
    val sections = JSONArray()
    var sectionStart = 0
    while (sectionStart < maxMeasures) {
        var sectionEnd = sectionStart
        while (sectionEnd < maxMeasures && sectionEnd - sectionStart < maxBarsPerSection) {
            val candidateEnd = sectionEnd + 1
            val fitsPortablePart = parts.all { (_, measures) ->
                val selected = measures.subList(sectionStart.coerceAtMost(measures.size), candidateEnd.coerceAtMost(measures.size))
                selected.isEmpty() || selected.sumOf { it.beats } <= 32.0 && selected.map { it.meter }.distinct().size == 1
            }
            if (!fitsPortablePart) break
            sectionEnd = candidateEnd
        }
        require(sectionEnd > sectionStart) { "A score measure is longer than 32 quarter-note beats and cannot be represented in a personal chart." }
        val sectionParts = JSONArray()
        parts.forEach { (partName, measures) ->
            val selected = measures.subList(sectionStart.coerceAtMost(measures.size), sectionEnd.coerceAtMost(measures.size))
            if (selected.isNotEmpty()) {
                val meter = selected.first().meter
                require(selected.all { it.meter == meter }) { "A score part changes meter inside a section. Split it at each meter change." }
                val beats = selected.sumOf { it.beats }
                val hits = JSONArray()
                selected.forEachIndexed { measureIndex, measure ->
                    val stepsPerBar = (measure.beats * MIDI_SUBDIVISION / 4.0).roundToInt()
                    measure.hits.forEach { hit ->
                        val step = measureIndex * stepsPerBar + hit.step
                        if (step < (beats * MIDI_SUBDIVISION / 4.0).roundToInt()) hits.put(JSONObject().put("step", step).put("instrument", hit.voice).put("accent", hit.accent))
                    }
                }
                require(hits.length() <= 256) { "A score section has more than 256 drum hits in one part. Split the score into shorter sections before importing." }
                sectionParts.put(JSONObject().put("id", "part-${UUID.randomUUID()}").put("name", partName.take(80))
                    .put("bpm", bpm.coerceIn(40, 200)).put("beats", beats).put("meter", meter).put("subdivision", MIDI_SUBDIVISION).put("hits", hits))
            }
        }
        val meter = parts.asSequence().mapNotNull { (_, rows) -> rows.getOrNull(sectionStart)?.meter }.firstOrNull() ?: "4/4"
        sections.put(JSONObject().put("id", "section-${UUID.randomUUID()}")
            .put("name", "Measures ${sectionStart + 1}–$sectionEnd").put("kind", "verse").put("meter", meter)
            .put("notes", "Imported score section.").put("parts", sectionParts))
        sectionStart = sectionEnd
    }
    val note = buildList {
        add("Imported score. Notes were quantized to a 16th-note grid; review the notation before practice.")
        if (skippedNotes > 0) add("$skippedNotes unsupported or unpitched notes were skipped.")
    }.joinToString(" ")
    return JSONObject().put("id", "android-song-${UUID.randomUUID()}").put("title", title.take(120).ifBlank { "Imported drum score" })
        .put("artist", "").put("difficulty", "Beginner").put("bpm", bpm.coerceIn(40, 200)).put("meter", parts.first().second.first().meter)
        .put("tags", JSONArray().put("imported")).put("notes", note).put("createdAt", androidNow()).put("updatedAt", androidNow()).put("sections", sections)
}

private fun flattenSongTracks(song: JSONObject): List<ExchangeTrack> {
    val sections = song.optJSONArray("sections") ?: return emptyList()
    val sectionRows = (0 until sections.length()).mapNotNull(sections::optJSONObject)
    val maximumParts = sectionRows.maxOfOrNull { section -> section.optJSONArray("parts")?.length() ?: 0 } ?: 0
    return (0 until maximumParts).map { partIndex ->
        val firstPartName = sectionRows.firstNotNullOfOrNull { section ->
            section.optJSONArray("parts")?.optJSONObject(partIndex)?.optString("name")?.takeIf(String::isNotBlank)
        }
        val track = ExchangeTrack((firstPartName ?: "Drum part ${partIndex + 1}").take(80))
        sectionRows.forEach { section ->
            val sectionParts = section.optJSONArray("parts") ?: JSONArray()
            val part = sectionParts.optJSONObject(partIndex)
            val sectionMeter = section.optString("meter").ifBlank { song.optString("meter", "4/4") }
            val sectionMaxBars = (0 until sectionParts.length()).mapNotNull(sectionParts::optJSONObject)
                .maxOfOrNull { portableSongPartBarCount(song, section, it) } ?: if (part != null) portableSongPartBarCount(song, section, part) else 1
            val meter = part?.optString("meter")?.ifBlank { sectionMeter } ?: sectionMeter
            val totalBeats = part?.optDouble("beats", 4.0) ?: 4.0
            val beatsPerBar = portableSongMeterBeats(meter, totalBeats)
            val subdivision = part?.optInt("subdivision", MIDI_SUBDIVISION)?.takeIf { it in setOf(4, 8, 12, 16, 20, 24, 28, 32) } ?: MIDI_SUBDIVISION
            val sourceHits = part?.optJSONArray("hits") ?: JSONArray()
            val stepsPerBar = (beatsPerBar * subdivision / 4.0).roundToInt().coerceAtLeast(1)
            repeat(sectionMaxBars) { bar ->
                val hits = mutableListOf<ExchangeHit>()
                for (index in 0 until sourceHits.length()) {
                    val hit = sourceHits.optJSONObject(index) ?: continue
                    val step = hit.optInt("step", -1)
                    if (step in bar * stepsPerBar until (bar + 1) * stepsPerBar && hit.optString("instrument") in exchangeVoices) {
                        hits += ExchangeHit(step - bar * stepsPerBar, hit.optString("instrument"), hit.optBoolean("accent"))
                    }
                }
                track.measures += ExchangeMeasure(meter, beatsPerBar, subdivision, hits)
            }
        }
        track
    }.filter { it.measures.isNotEmpty() }
}

private fun voiceForMidi(note: Int): String? = when (note) {
    35, 36 -> "kick"
    37, 38, 39, 40 -> "snare"
    41, 43, 45, 47, 48, 50 -> "tom"
    42, 44 -> "hihat"
    46 -> "openhat"
    49, 52, 55, 57 -> "crash"
    51, 53, 59 -> "ride"
    54 -> "tambourine"
    56 -> "cowbell"
    60 -> "custom1"; 61 -> "custom2"; 62 -> "custom3"; 63 -> "custom4"
    64 -> "custom5"; 65 -> "custom6"; 66 -> "custom7"; 67 -> "custom8"
    else -> null
}

private fun voiceForName(name: String): String? {
    val value = name.lowercase()
    return when {
        "kick" in value || "bass drum" in value -> "kick"
        "snare" in value || "rim" in value || "side stick" in value -> "snare"
        "open hi" in value || "openhat" in value -> "openhat"
        "hi-hat" in value || "hihat" in value || "hi hat" in value -> "hihat"
        "tom" in value -> "tom"
        "ride" in value -> "ride"
        "crash" in value || "cymbal" in value -> "crash"
        "cowbell" in value -> "cowbell"
        "tambourine" in value -> "tambourine"
        "shaker" in value -> "shaker"
        else -> null
    }
}

private fun musicXmlDisplayPitch(note: Int): Pair<String, Int> = when (note) {
    36 -> "F" to 4; 37, 38 -> "C" to 5; 42, 46 -> "G" to 5; 47 -> "D" to 5; 49, 51 -> "A" to 5
    else -> "C" to 5
}

private fun musicXmlRhythm(subdivision: Int): Pair<String, Pair<Int, Int>?> {
    val stepsPerQuarter = (subdivision / 4).coerceAtLeast(1)
    val baseSteps = Integer.highestOneBit(stepsPerQuarter)
    val type = when (baseSteps) {
        1 -> "quarter"
        2 -> "eighth"
        4 -> "16th"
        8 -> "32nd"
        16 -> "64th"
        else -> "128th"
    }
    if (stepsPerQuarter == baseSteps) return type to null
    var actual = stepsPerQuarter
    var normal = baseSteps
    val gcd = generateSequence(minOf(actual, normal)) { it - 1 }.first { actual % it == 0 && normal % it == 0 }
    actual /= gcd
    normal /= gcd
    return type to (actual to normal)
}

private fun parseMeter(meter: String): Pair<Int, Int> {
    val match = Regex("(\\d+)\\s*/\\s*(\\d+)").find(meter)
    val numerator = match?.groupValues?.getOrNull(1)?.toIntOrNull()?.coerceIn(1, 32) ?: 4
    val denominator = match?.groupValues?.getOrNull(2)?.toIntOrNull()?.takeIf { it in setOf(2, 4, 8, 16) } ?: 4
    return numerator to denominator
}

private fun quarterNotesPerMeasure(meter: String): Double {
    val (numerator, denominator) = parseMeter(meter)
    return numerator * 4.0 / denominator
}

private data class MidiEvent(val tick: Long, val bytes: ByteArray, val priority: Int)

private fun encodeMidiTrack(events: List<MidiEvent>): ByteArray {
    val output = ByteArrayOutputStream()
    var previousTick = 0L
    events.sortedWith(compareBy<MidiEvent> { it.tick }.thenBy { it.priority }).forEach { event ->
        val delta = (event.tick - previousTick).coerceAtLeast(0).coerceAtMost(0x0fffffff).toInt()
        output.write(encodeVariableLength(delta))
        output.write(event.bytes)
        previousTick = event.tick
    }
    output.write(byteArrayOf(0x00, 0xff.toByte(), 0x2f, 0x00))
    return output.toByteArray()
}

private fun metaText(type: Int, text: String): ByteArray {
    val payload = text.toByteArray(Charsets.UTF_8).take(127).toByteArray()
    return byteArrayOf(0xff.toByte(), type.toByte()) + encodeVariableLength(payload.size) + payload
}

private fun encodeVariableLength(value: Int): ByteArray {
    var buffer = value and 0x7f
    var remaining = value ushr 7
    while (remaining > 0) { buffer = (buffer shl 8) or ((remaining and 0x7f) or 0x80); remaining = remaining ushr 7 }
    val output = ByteArrayOutputStream(4)
    while (true) {
        output.write(buffer and 0xff)
        if (buffer and 0x80 != 0) buffer = buffer ushr 8 else break
    }
    return output.toByteArray()
}

private fun be16(value: Int) = byteArrayOf((value shr 8).toByte(), value.toByte())
private fun be32(value: Int) = byteArrayOf((value shr 24).toByte(), (value shr 16).toByte(), (value shr 8).toByte(), value.toByte())
private fun xml(value: String) = value.filter { it.code >= 0x20 || it == '\t' || it == '\n' || it == '\r' }
    .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;")

private fun Element.firstChildText(name: String): String = childElement(name)?.textContent?.trim().orEmpty()
private fun Element.childElement(name: String): Element? = (0 until childNodes.length).asSequence().mapNotNull { childNodes.item(it) as? Element }.firstOrNull { it.tagName == name }
private fun Element.childElements(name: String? = null): List<Element> = (0 until childNodes.length).mapNotNull { childNodes.item(it) as? Element }.filter { name == null || it.tagName == name }
private fun Double?.orZero() = this ?: 0.0

private class ByteCursor(private val data: ByteArray) {
    var offset = 0
        private set
    val remaining get() = data.size - offset
    fun readU8(): Int { require(remaining >= 1) { "The MIDI file is truncated." }; return data[offset++].toInt() and 255 }
    fun readU16(): Int = (readU8() shl 8) or readU8()
    fun readU32(): Long = (readU8().toLong() shl 24) or (readU8().toLong() shl 16) or (readU8().toLong() shl 8) or readU8().toLong()
    fun readAscii(length: Int): String = readBytes(length).toString(Charsets.US_ASCII)
    fun readBytes(length: Int): ByteArray { require(length >= 0 && length <= remaining) { "The MIDI file is truncated." }; return data.copyOfRange(offset, offset + length).also { offset += length } }
    fun skip(length: Int) { require(length >= 0 && length <= remaining) { "The MIDI file is truncated." }; offset += length }
    fun readVariableLength(): Int {
        var value = 0
        repeat(4) {
            val byte = readU8()
            value = (value shl 7) or (byte and 0x7f)
            if (byte and 0x80 == 0) return value
        }
        throw IllegalArgumentException("The MIDI file contains an invalid variable-length value.")
    }
}
