package com.codingmonkey.drumhero

import android.content.Context
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.charset.Charset
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal data class AndroidCloudSession(
    val accessToken: String,
    val refreshToken: String,
    val userId: String,
    val email: String,
    val expiresAtMs: Long,
)

internal data class AndroidCloudSnapshot(
    val revision: Int,
    val state: JSONObject,
    val deviceName: String,
    val updatedAt: String,
)

private data class AndroidCloudConfig(val url: String, val publishableKey: String)
private class AndroidCloudHttpException(val status: Int, message: String) : IllegalStateException(message)

internal object AndroidPracticeCloud {
    private const val KEY_ALIAS = "com.codingmonkey.drumhero.practice-cloud"
    private const val SESSION_FILE = "drum-hero-practice-cloud-session"

    fun configurationAvailable(): Boolean = configuration() != null

    fun readSession(context: Context): AndroidCloudSession? {
        return try {
            val encrypted = AtomicFile(context.applicationContext.noBackupFilesDir.resolve(SESSION_FILE)).openRead().use { it.readBytes() }
            require(encrypted.size in 29..16_384)
            val input = ByteBuffer.wrap(encrypted)
            val iv = ByteArray(12).also { input.get(it) }
            val ciphertext = ByteArray(input.remaining()).also { input.get(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
            val value = JSONObject(String(cipher.doFinal(ciphertext), Charsets.UTF_8))
            AndroidCloudSession(
                accessToken = value.getString("accessToken"), refreshToken = value.getString("refreshToken"),
                userId = value.getString("userId"), email = value.getString("email"), expiresAtMs = value.optLong("expiresAtMs"),
            ).takeIf { it.accessToken.isNotBlank() && it.refreshToken.isNotBlank() && it.userId.isNotBlank() }
        } catch (_: Exception) {
            forgetSession(context)
            null
        }
    }

    fun forgetSession(context: Context) {
        AtomicFile(context.applicationContext.noBackupFilesDir.resolve(SESSION_FILE)).delete()
    }

    suspend fun signIn(context: Context, email: String, password: String): AndroidCloudSession = withContext(Dispatchers.IO) {
        val config = requireConfiguration()
        val body = JSONObject().put("email", email.trim()).put("password", password)
        val response = request(URL("${config.url}/auth/v1/token?grant_type=password"), config, "POST", body.toString())
        val session = sessionFrom(response)
        storeSession(context, session)
        session
    }

    suspend fun review(context: Context, profileId: String): AndroidCloudSnapshot? = withContext(Dispatchers.IO) {
        val config = requireConfiguration()
        val session = freshSession(context, config)
        val uri = Uri.parse("${config.url}/rest/v1/drum_practice_snapshots").buildUpon()
            .appendQueryParameter("select", "revision,state,device_name,updated_at")
            .appendQueryParameter("local_profile_id", "eq.$profileId")
            .build()
        val rows = JSONArray(request(URL(uri.toString()), config, "GET", null, session.accessToken))
        if (rows.length() == 0) return@withContext null
        val row = rows.optJSONObject(0) ?: throw IllegalStateException("The cloud response could not be read.")
        val state = row.optJSONObject("state") ?: throw IllegalStateException("This cloud snapshot has no compatible practice data.")
        if (state.optJSONObject("progress") == null || state.optJSONObject("trainer") == null) {
            throw IllegalStateException("This cloud snapshot has no compatible practice data.")
        }
        AndroidCloudSnapshot(row.optInt("revision"), JSONObject(state.toString()), row.optString("device_name"), row.optString("updated_at"))
    }

    suspend fun save(
        context: Context,
        profileId: String,
        learnerName: String,
        deviceName: String,
        expectedRevision: Int,
        state: JSONObject,
    ): AndroidCloudSnapshot = withContext(Dispatchers.IO) {
        val config = requireConfiguration()
        val session = freshSession(context, config)
        val body = JSONObject()
            .put("p_local_profile_id", profileId)
            .put("p_expected_revision", expectedRevision)
            .put("p_learner_name", learnerName.trim().take(60))
            .put("p_device_name", deviceName.trim().take(80))
            .put("p_state", state)
        val response = request(URL("${config.url}/rest/v1/rpc/save_drum_practice_snapshot"), config, "POST", body.toString(), session.accessToken)
        val root = org.json.JSONTokener(response).nextValue()
        val row = when (root) {
            is JSONObject -> root
            is JSONArray -> root.optJSONObject(0)
            else -> null
        } ?: throw IllegalStateException("The cloud response could not be read.")
        val savedState = row.optJSONObject("state") ?: throw IllegalStateException("The cloud response has no saved practice data.")
        AndroidCloudSnapshot(row.optInt("revision"), JSONObject(savedState.toString()), row.optString("device_name"), row.optString("updated_at"))
    }

    private fun configuration(): AndroidCloudConfig? {
        val rawUrl = BuildConfig.DRUM_HERO_SUPABASE_URL.trim().trimEnd('/')
        val key = BuildConfig.DRUM_HERO_SUPABASE_PUBLISHABLE_KEY.trim()
        val uri = Uri.parse(rawUrl)
        if (uri.scheme != "https" || uri.host.isNullOrBlank() || key.isBlank()) return null
        return AndroidCloudConfig(rawUrl, key)
    }

    private fun requireConfiguration(): AndroidCloudConfig = configuration()
        ?: throw IllegalStateException("Set DRUM_HERO_SUPABASE_URL and DRUM_HERO_SUPABASE_PUBLISHABLE_KEY in the Android build environment, then apply migration 202610210001_practice_snapshots.sql.")

    private fun freshSession(context: Context, config: AndroidCloudConfig): AndroidCloudSession {
        val current = readSession(context) ?: throw IllegalStateException("Sign in to your Drum Hero account first.")
        if (current.expiresAtMs > System.currentTimeMillis() + 60_000L) return current
        try {
            val body = JSONObject().put("refresh_token", current.refreshToken)
            val response = request(URL("${config.url}/auth/v1/token?grant_type=refresh_token"), config, "POST", body.toString())
            return sessionFrom(response, current).also { storeSession(context, it) }
        } catch (error: Exception) {
            if ((error as? AndroidCloudHttpException)?.status in setOf(400, 401, 403)) forgetSession(context)
            throw error
        }
    }

    private fun sessionFrom(raw: String, fallback: AndroidCloudSession? = null): AndroidCloudSession {
        val value = JSONObject(raw)
        val user = value.optJSONObject("user") ?: throw IllegalStateException("The sign-in response has no account details.")
        val accessToken = value.optString("access_token")
        val refreshToken = value.optString("refresh_token")
        val userId = user.optString("id", fallback?.userId.orEmpty())
        require(accessToken.isNotBlank() && refreshToken.isNotBlank() && userId.isNotBlank()) { "The sign-in response could not be read." }
        return AndroidCloudSession(
            accessToken,
            refreshToken,
            userId,
            user.optString("email", fallback?.email.orEmpty()),
            System.currentTimeMillis() + value.optLong("expires_in", 3600L).coerceIn(60L, 86_400L) * 1000L,
        )
    }

    private fun request(url: URL, config: AndroidCloudConfig, method: String, body: String?, accessToken: String? = null): String {
        val connection = (url.openConnection() as? HttpURLConnection) ?: throw IllegalStateException("Could not connect to the cloud service.")
        try {
            connection.requestMethod = method
            connection.connectTimeout = 15_000
            connection.readTimeout = 20_000
            connection.setRequestProperty("apikey", config.publishableKey)
            connection.setRequestProperty("Accept", "application/json")
            accessToken?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val response = stream?.bufferedReader(Charset.forName("UTF-8"))?.use { it.readText() }.orEmpty()
            if (status !in 200..299) throw AndroidCloudHttpException(status, cloudError(status, response))
            return response
        } finally {
            connection.disconnect()
        }
    }

    private fun cloudError(status: Int, response: String): String {
        val message = runCatching {
            val value = JSONObject(response)
            value.optString("msg").ifBlank { value.optString("message") }
                .ifBlank { value.optString("error_description") }.ifBlank { value.optString("error") }
        }.getOrNull().orEmpty()
        return when {
            status == 409 || message.contains("Revision conflict", ignoreCase = true) -> "The cloud changed after review. Review the latest revision before syncing again."
            message.isNotBlank() -> message.take(240)
            else -> "Cloud request failed (HTTP $status). Check the connection, account, and database migration."
        }
    }

    private fun storeSession(context: Context, session: AndroidCloudSession) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val value = JSONObject().put("accessToken", session.accessToken).put("refreshToken", session.refreshToken)
            .put("userId", session.userId).put("email", session.email).put("expiresAtMs", session.expiresAtMs)
        val encrypted = cipher.iv + cipher.doFinal(value.toString().toByteArray(Charsets.UTF_8))
        val file = AtomicFile(context.applicationContext.noBackupFilesDir.resolve(SESSION_FILE))
        val output = file.startWrite()
        try {
            output.write(encrypted)
            file.finishWrite(output)
        } catch (error: Exception) {
            file.failWrite(output)
            throw error
        }
    }

    private fun secretKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return generator.generateKey()
    }
}

internal fun cloudSnapshotArchiveReview(state: JSONObject, lessonIds: Set<String>, patternIds: Set<String>): AndroidArchiveReview {
    val progress = state.optJSONObject("progress") ?: throw IllegalArgumentException("The cloud snapshot has no progress section.")
    val dates = progress.optJSONObject("lessonCompletedAt") ?: JSONObject()
    val completed = JSONArray()
    val remoteLessons = progress.optJSONArray("completedLessons") ?: JSONArray()
    for (index in 0 until remoteLessons.length()) {
        val id = remoteLessons.optString(index)
        if (id.isNotBlank()) completed.put(JSONObject().put("id", id).put("completedAt", dates.optString(id, "")))
    }
    val sessions = progress.optJSONArray("sessions") ?: JSONArray()
    val bests = progress.optJSONObject("bestScores") ?: JSONObject()
    val trainer = state.optJSONObject("trainer") ?: JSONObject()
    val cloudEarTraining = state.optJSONObject("earTraining")
    val archive = JSONObject()
        .put("application", "Drum Hero")
        .put("format", "drum-hero-learning-archive-v1")
        .put("version", 1)
        .put("exportedAt", java.time.Instant.now().toString())
        .put("completedLessons", completed)
        .put("practiceSessions", sessions)
        .put("bestScores", bests)
        .put("preferredBpm", (progress.optJSONObject("settings")?.optInt("preferredBpm", 80) ?: 80).coerceIn(40, 200))
        .put("trainerPractice", JSONObject(trainer.toString()))
        .put("practiceDates", JSONArray(progress.optJSONArray("practiceDates")?.toString() ?: "[]"))
    cloudEarTraining?.optJSONArray("history")?.let { archive.put("earTraining", JSONArray(it.toString())) }
    val rawSight = state.opt("sightReading")
    val sightData = when (rawSight) {
        is JSONObject -> JSONObject(rawSight.toString())
        is JSONArray -> JSONObject().put("attempts", JSONArray(rawSight.toString())).put("templates", JSONArray())
        else -> null
    }
    if (sightData != null) archive.put("sightReading", sightData)
    return parseAndroidArchive(archive.toString(), lessonIds, patternIds)
}

private fun mergeCloudHistory(local: JSONArray?, remote: JSONArray?, limit: Int): JSONArray {
    val rows = linkedMapOf<String, JSONObject>()
    for (source in listOf(local, remote)) {
        if (source == null) continue
        for (index in 0 until source.length()) {
            val row = source.optJSONObject(index) ?: continue
            val id = row.optString("id").takeIf(String::isNotBlank) ?: continue
            rows[id] = JSONObject(row.toString())
        }
    }
    return JSONArray().also { output -> rows.values.sortedBy { it.optString("playedAt") }.takeLast(limit).forEach(output::put) }
}

private fun cloudSnapshotSummary(state: JSONObject): String {
    val progress = state.optJSONObject("progress") ?: JSONObject()
    val trainer = state.optJSONObject("trainer") ?: JSONObject()
    val lessonCount = progress.optJSONArray("completedLessons")?.length() ?: 0
    val sessionCount = progress.optJSONArray("sessions")?.length() ?: 0
    val roundCount = trainer.optJSONArray("rounds")?.length() ?: 0
    val earCount = state.optJSONObject("earTraining")?.optJSONArray("history")?.length() ?: 0
    val rawSight = state.opt("sightReading")
    val sightData = rawSight as? JSONObject
    val sightCount = (sightData?.optJSONArray("attempts") ?: rawSight as? JSONArray)?.length() ?: 0
    val phraseCount = sightData?.optJSONArray("templates")?.length() ?: 0
    return "Cloud snapshot contains $lessonCount lesson completions, $sessionCount Practice Pad sessions, $roundCount Trainer summaries, $earCount ear-training results, $sightCount sight-reading attempts, and $phraseCount saved phrases."
}

@Composable
internal fun AndroidPracticeCloudPanel(
    store: DrumProgressStore,
    preferredBpm: Int,
    lessonIds: Set<String>,
    patternIds: Set<String>,
    onMerged: suspend () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val preferences = remember(context) { context.getSharedPreferences("drum-hero-cloud-sync", Context.MODE_PRIVATE) }
    var profileId by remember(context) { mutableStateOf(preferences.getString("profileId", "default") ?: "default") }
    var learnerName by remember(context) { mutableStateOf(preferences.getString("learnerName", "This Android device") ?: "This Android device") }
    var deviceName by remember(context) { mutableStateOf(preferences.getString("deviceName", "Android device") ?: "Android device") }
    var email by remember(context) { mutableStateOf("") }
    var password by remember(context) { mutableStateOf("") }
    var session by remember(context) { mutableStateOf(AndroidPracticeCloud.readSession(context)) }
    var snapshot by remember { mutableStateOf<AndroidCloudSnapshot?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }

    fun rememberPreference(key: String, value: String) {
        preferences.edit().putString(key, value).apply()
    }

    fun launchCloud(action: suspend () -> Unit) {
        scope.launch {
            busy = true
            try { action() } catch (error: Exception) {
                if (error.message?.contains("changed after review", ignoreCase = true) == true) snapshot = null
                if ((error as? AndroidCloudHttpException)?.status == 401) {
                    withContext(Dispatchers.IO) { AndroidPracticeCloud.forgetSession(context) }
                    session = null
                    snapshot = null
                    password = ""
                } else if (session != null && withContext(Dispatchers.IO) { AndroidPracticeCloud.readSession(context) == null }) {
                    session = null
                    snapshot = null
                }
                message = error.localizedMessage ?: "Cloud sync could not be completed."
            }
            finally { busy = false }
        }
    }

    Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Account sync", style = MaterialTheme.typography.titleLarge)
            Text("Optional sync for lesson progress, Practice Pad scores, Trainer summaries, and imported ear-training/sight-reading history. Audio, hit-by-hit timing, microphone data, and device calibration stay on this device.", color = Color.DarkGray)
            Text("Use the same account and learner profile code on every device. The default profile code is default.", color = Color.DarkGray)
            if (!AndroidPracticeCloud.configurationAvailable()) {
                Text("Set DRUM_HERO_SUPABASE_URL and DRUM_HERO_SUPABASE_PUBLISHABLE_KEY for the Android build and apply migration 202610210001_practice_snapshots.sql.", color = Color.DarkGray)
            } else if (session == null) {
                OutlinedTextField(email, { email = it }, label = { Text("Account email") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Account password" })
                Button(onClick = {
                    launchCloud {
                        val saved = AndroidPracticeCloud.signIn(context, email, password)
                        session = saved
                        password = ""
                        message = "Signed in. Review the cloud revision before merging."
                    }
                }, enabled = !busy && email.isNotBlank() && password.isNotBlank()) { Text(if (busy) "Signing in…" else "Sign in") }
            } else {
                Text("Signed in as ${session?.email.orEmpty()}")
                OutlinedTextField(profileId, { value ->
                    profileId = value.take(80)
                    rememberPreference("profileId", profileId)
                    snapshot = null
                    message = ""
                }, label = { Text("Learner profile code") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(learnerName, { learnerName = it.take(60); rememberPreference("learnerName", learnerName) }, label = { Text("Learner name (required)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(deviceName, { deviceName = it.take(80); rememberPreference("deviceName", deviceName) }, label = { Text("Device label") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = {
                        launchCloud {
                            snapshot = AndroidPracticeCloud.review(context, profileId.trim())
                            message = if (snapshot == null) "No cloud snapshot exists for this learner profile." else "Reviewed cloud revision ${snapshot?.revision}. Choose a merge action below."
                        }
                    }, enabled = !busy && profileId.isNotBlank()) { Text(if (busy) "Reviewing…" else "Review cloud") }
                    Button(onClick = {
                        launchCloud {
                            val local = withContext(Dispatchers.IO) { store.cloudState(preferredBpm) }
                            snapshot = AndroidPracticeCloud.save(context, profileId.trim(), learnerName, deviceName, 0, local)
                            message = "Created cloud snapshot at revision ${snapshot?.revision}."
                        }
                    }, enabled = !busy && snapshot == null && profileId.isNotBlank() && learnerName.isNotBlank()) { Text("Create snapshot") }
                }
                snapshot?.let { reviewed ->
                    Text("Revision ${reviewed.revision} · ${reviewed.deviceName.ifBlank { "unnamed device" }}${reviewed.updatedAt.takeIf(String::isNotBlank)?.let { " · $it" }.orEmpty()}", color = Color.DarkGray)
                    Text(cloudSnapshotSummary(reviewed.state), color = Color.DarkGray)
                    Button(onClick = {
                        launchCloud {
                            val review = cloudSnapshotArchiveReview(reviewed.state, lessonIds, patternIds)
                            withContext(Dispatchers.IO) { store.mergeArchive(review) }
                            onMerged()
                            val skipped = review.ignoredLessons + review.ignoredSessions
                            message = "Cloud progress and Trainer summaries merged into this device.${if (skipped > 0) " Skipped $skipped records for patterns or lessons this app does not know." else ""}"
                        }
                    }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Merge cloud into this device") }
                    Button(onClick = {
                        launchCloud {
                            val review = cloudSnapshotArchiveReview(reviewed.state, lessonIds, patternIds)
                            withContext(Dispatchers.IO) { store.mergeArchive(review) }
                            onMerged()
                            val merged = withContext(Dispatchers.IO) { store.cloudState(store.preferredBpm()) }
                            reviewed.state.optJSONObject("earTraining")?.let { cloudEarTraining ->
                                val preserved = JSONObject(cloudEarTraining.toString())
                                preserved.put("version", 1)
                                preserved.put("history", mergeCloudHistory(merged.optJSONObject("earTraining")?.optJSONArray("history"), cloudEarTraining.optJSONArray("history"), 100))
                                merged.put("earTraining", preserved)
                            }
                            snapshot = AndroidPracticeCloud.save(context, profileId.trim(), learnerName, deviceName, reviewed.revision, merged)
                            val skipped = review.ignoredLessons + review.ignoredSessions
                            message = "Merged both copies at cloud revision ${snapshot?.revision}.${if (skipped > 0) " Skipped $skipped records for patterns or lessons this app does not know." else ""}"
                        }
                    }, enabled = !busy && learnerName.isNotBlank(), modifier = Modifier.fillMaxWidth()) { Text("Merge both and sync") }
                }
                Button(onClick = {
                    AndroidPracticeCloud.forgetSession(context)
                    session = null
                    snapshot = null
                    password = ""
                    message = "Signed out. Local progress remains on this device."
                }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Sign out") }
            }
            if (message.isNotBlank()) Text(message, color = Color(0xFF166456), modifier = Modifier.semantics {
                contentDescription = message
                liveRegion = LiveRegionMode.Polite
            })
        }
    }
}
