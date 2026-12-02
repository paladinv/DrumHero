package com.codingmonkey.drumhero

import android.content.Context
import android.content.pm.PackageManager
import android.Manifest
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

private const val FULL_BACKUP_FORMAT = "drum-hero-android-full-backup-v1"
private const val MAX_BACKUP_MANIFEST_BYTES = 64 * 1024
private const val MAX_BACKUP_TAKE_BYTES = 50L * 1024 * 1024
private const val MAX_BACKUP_AUDIO_BYTES = 100L * 1024 * 1024

internal data class AndroidBackupRecording(val metadata: JSONObject, val stagedFile: File) {
    val id: String get() = metadata.optString("id")
}

internal data class AndroidLocalBackupReview(
    val archive: AndroidArchiveReview,
    val recordings: List<AndroidBackupRecording>,
    val settings: JSONObject,
    val stagingDirectory: File,
)

internal fun writeAndroidLocalBackup(
    output: OutputStream,
    context: Context,
    progressStore: DrumProgressStore,
    preferredBpm: Int,
) {
    val recordings = progressStore.localRecordings()
    require(recordings.size <= 100) { "This device has too many saved takes for one backup." }
    val manifest = JSONObject().put("format", FULL_BACKUP_FORMAT).put("version", 1).put("exportedAt", androidNow())
    val trainerFavorites = try {
        val preferences = context.getSharedPreferences("trainer_pattern_preferences", Context.MODE_PRIVATE)
        val favorites = preferences.getString(androidTrainerFavoritesKey(progressStore.profileId), null)
            ?: if (progressStore.profileId == "default") preferences.getString("favorites", "[]") else "[]"
        JSONArray(favorites ?: "[]")
    } catch (_: Exception) { JSONArray() }
    val reminder = readLocalPracticeReminder(context)
    manifest.put("settings", JSONObject()
        .put("trainerFavoriteIds", trainerFavorites)
        .put("practiceReminder", JSONObject().put("enabled", reminder.enabled).put("hour", reminder.hour).put("minute", reminder.minute)))
    val manifestRows = JSONArray()
    var totalAudioBytes = 0L
    val files = recordings.map { metadata ->
        val id = metadata.optString("id")
        val file = recordingFile(context, id) ?: error("A saved take has an invalid file name.")
        require(file.isFile) { "The take ‘${metadata.optString("title")}’ is missing its audio file. Remove its record or restore the audio before exporting." }
        require(file.length() in 1..MAX_BACKUP_TAKE_BYTES) { "A saved take is larger than 50 MB and cannot be included." }
        totalAudioBytes += file.length()
        require(totalAudioBytes <= MAX_BACKUP_AUDIO_BYTES) { "Saved takes exceed the 100 MB full-backup limit. Export or delete some takes first." }
        manifestRows.put(JSONObject(metadata.toString()))
        id to file
    }
    manifest.put("recordings", manifestRows)
    val archive = progressStore.exportArchive(preferredBpm).toByteArray(Charsets.UTF_8)
    require(archive.size <= 32 * 1024 * 1024) { "The learning archive is larger than the supported 32 MB limit." }
    ZipOutputStream(output.buffered()).use { zip ->
        zip.putNextEntry(ZipEntry("manifest.json"))
        zip.write(manifest.toString().toByteArray(Charsets.UTF_8))
        zip.closeEntry()
        zip.putNextEntry(ZipEntry("learning-archive.json"))
        zip.write(archive)
        zip.closeEntry()
        files.forEach { (id, file) ->
            zip.putNextEntry(ZipEntry("recordings/$id.m4a"))
            file.inputStream().buffered().use { it.copyTo(zip) }
            zip.closeEntry()
        }
        zip.finish()
    }
}

internal fun readAndroidLocalBackup(
    input: InputStream,
    context: Context,
    lessonIds: Set<String>,
    patternIds: Set<String>,
): AndroidLocalBackupReview {
    val staging = File(context.cacheDir, "backup-review-${UUID.randomUUID()}").apply { mkdirs() }
    try {
        val recordingsDirectory = File(staging, "recordings").apply { mkdirs() }
        var manifestText: String? = null
        var archiveText: String? = null
        val staged = linkedMapOf<String, File>()
        var totalAudioBytes = 0L
        var entryCount = 0
        ZipInputStream(input.buffered()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                if (entry.isDirectory) throw IllegalArgumentException("The full backup contains an unexpected folder entry.")
                entryCount += 1
                require(entryCount <= 102) { "The full backup contains too many files." }
                when {
                    entry.name == "manifest.json" -> {
                        require(manifestText == null) { "The full backup contains duplicate metadata." }
                        manifestText = readBounded(zip, MAX_BACKUP_MANIFEST_BYTES).toString(Charsets.UTF_8)
                    }
                    entry.name == "learning-archive.json" -> {
                        require(archiveText == null) { "The full backup contains duplicate learning archives." }
                        archiveText = readBounded(zip, 32 * 1024 * 1024).toString(Charsets.UTF_8)
                    }
                    entry.name.matches(Regex("recordings/[a-fA-F0-9-]{36}\\.m4a")) -> {
                        val id = entry.name.removePrefix("recordings/").removeSuffix(".m4a")
                        require(id !in staged) { "The full backup contains duplicate recording files." }
                        val destination = File(recordingsDirectory, "$id.m4a")
                        val copied = zip.copyBoundedTo(destination, MAX_BACKUP_TAKE_BYTES)
                        require(copied > 0) { "The full backup contains an empty recording." }
                        totalAudioBytes += copied
                        require(totalAudioBytes <= MAX_BACKUP_AUDIO_BYTES) { "Saved takes exceed the 100 MB full-backup limit." }
                        staged[id] = destination
                    }
                    else -> throw IllegalArgumentException("The full backup contains an unsupported file: ${entry.name.take(100)}")
                }
                zip.closeEntry()
            }
        }
        val manifest = try { JSONObject(manifestText ?: "") } catch (_: Exception) { throw IllegalArgumentException("This file is not a valid Drum Hero full backup.") }
        require(manifest.optString("format") == FULL_BACKUP_FORMAT && manifest.optInt("version") == 1) {
            "This file is not a supported Drum Hero full backup."
        }
        val metadata = manifest.optJSONArray("recordings") ?: throw IllegalArgumentException("The full backup has no recording inventory.")
        val settings = manifest.optJSONObject("settings") ?: throw IllegalArgumentException("The full backup has no Android settings.")
        val favorites = settings.optJSONArray("trainerFavoriteIds") ?: throw IllegalArgumentException("The full backup has invalid Trainer favorites.")
        require(favorites.length() <= 256) { "The full backup contains too many Trainer favorites." }
        for (index in 0 until favorites.length()) require(favorites.optString(index).isNotBlank() && favorites.optString(index).length <= 160) {
            "The full backup contains an invalid Trainer favorite."
        }
        val reminder = settings.optJSONObject("practiceReminder") ?: throw IllegalArgumentException("The full backup has invalid reminder settings.")
        require(reminder.optInt("hour", -1) in 0..23 && reminder.optInt("minute", -1) in 0..59) {
            "The full backup has invalid reminder settings."
        }
        require(metadata.length() <= 100 && staged.size == metadata.length()) { "The full backup recording inventory does not match its audio files." }
        val rows = mutableListOf<AndroidBackupRecording>()
        val ids = mutableSetOf<String>()
        for (index in 0 until metadata.length()) {
            val row = metadata.optJSONObject(index) ?: throw IllegalArgumentException("The full backup contains invalid recording details.")
            val id = row.optString("id")
            require(Regex("[a-fA-F0-9-]{36}").matches(id) && ids.add(id) && row.optString("mimeType") == "audio/mp4" &&
                row.optString("title").trim().isNotBlank() && row.optString("title").length <= 80 &&
                row.optLong("durationMs", -1) in 1..86_400_000 && row.optLong("sizeBytes", -1) in 1..MAX_BACKUP_TAKE_BYTES &&
                runCatching { java.time.Instant.parse(row.optString("createdAt")) }.isSuccess) {
                "The full backup contains invalid recording details."
            }
            val audio = staged[id] ?: throw IllegalArgumentException("A recording listed in the full backup is missing its audio file.")
            require(audio.length() == row.optLong("sizeBytes")) { "A saved take does not match its recorded file size." }
            rows += AndroidBackupRecording(JSONObject(row.toString()), audio)
        }
        val archiveRaw = archiveText ?: throw IllegalArgumentException("The full backup is missing its learning archive.")
        val archiveReview = parseAndroidArchive(readAndroidArchive(ByteArrayInputStream(archiveRaw.toByteArray(Charsets.UTF_8))), lessonIds, patternIds)
        return AndroidLocalBackupReview(archiveReview, rows, JSONObject(settings.toString()), staging)
    } catch (error: Exception) {
        staging.deleteRecursively()
        throw error
    }
}

internal fun restoreAndroidLocalBackup(context: Context, store: DrumProgressStore, review: AndroidLocalBackupReview): Int {
    val destinationDirectory = File(context.filesDir, "recordings").apply { mkdirs() }
    val existingRows = store.localRecordings().associateBy { it.optString("id") }
    var restored = 0
    review.recordings.forEach { recording ->
        val id = recording.id
        val target = recordingFile(context, id) ?: error("A restored recording has an invalid file name.")
        val current = existingRows[id]
        if (target.isFile && current != null && sha256(target) == sha256(recording.stagedFile)) return@forEach
        val restoredId = if (target.exists()) UUID.randomUUID().toString() else id
        val restoredTarget = recordingFile(context, restoredId) ?: error("A restored recording path is invalid.")
        require(restoredTarget.canonicalFile.parentFile == destinationDirectory.canonicalFile) { "A restored recording path is invalid." }
        recording.stagedFile.copyTo(restoredTarget, overwrite = false)
        store.saveLocalRecording(JSONObject(recording.metadata.toString()).put("id", restoredId).put("sizeBytes", restoredTarget.length()))
        restored += 1
    }
    val favorites = review.settings.optJSONArray("trainerFavoriteIds") ?: JSONArray()
    context.getSharedPreferences("trainer_pattern_preferences", Context.MODE_PRIVATE).edit()
        .putString(androidTrainerFavoritesKey(store.profileId), favorites.toString())
        .apply()
    val reminder = review.settings.optJSONObject("practiceReminder")
    if (reminder != null) {
        val notificationsAllowed = Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        saveLocalPracticeReminder(context, LocalPracticeReminder(
            reminder.optBoolean("enabled") && notificationsAllowed,
            reminder.optInt("hour", 19).coerceIn(0, 23),
            reminder.optInt("minute", 0).coerceIn(0, 59),
        ))
    }
    review.stagingDirectory.deleteRecursively()
    return restored
}

internal fun discardAndroidLocalBackup(review: AndroidLocalBackupReview) {
    review.stagingDirectory.deleteRecursively()
}

private fun readBounded(input: InputStream, limit: Int): ByteArray {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(8 * 1024)
    while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        require(output.size() + count <= limit) { "A file in the full backup is larger than supported." }
        output.write(buffer, 0, count)
    }
    return output.toByteArray()
}

private fun InputStream.copyBoundedTo(destination: File, limit: Long): Long {
    var total = 0L
    destination.outputStream().buffered().use { output ->
        val buffer = ByteArray(8 * 1024)
        while (true) {
            val count = read(buffer)
            if (count < 0) break
            total += count
            require(total <= limit) { "A saved take in the full backup is larger than 50 MB." }
            output.write(buffer, 0, count)
        }
    }
    return total
}

private fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { input ->
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            digest.update(buffer, 0, count)
        }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}
