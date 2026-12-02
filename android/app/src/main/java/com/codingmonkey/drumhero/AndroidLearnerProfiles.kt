package com.codingmonkey.drumhero

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID

internal data class AndroidLocalLearnerProfile(
    val id: String,
    val name: String,
    val createdAt: String,
) {
    fun toJson() = JSONObject().put("id", id).put("name", name).put("createdAt", createdAt)
}

private const val PROFILE_PREFS = "drum_hero_local_profiles"
private const val PROFILE_LIST_KEY = "profiles"
private const val ACTIVE_PROFILE_KEY = "activeProfileId"

internal fun ensureAndroidLocalLearnerProfiles(context: Context): List<AndroidLocalLearnerProfile> {
    val preferences = context.getSharedPreferences(PROFILE_PREFS, Context.MODE_PRIVATE)
    val parsed = runCatching { JSONArray(preferences.getString(PROFILE_LIST_KEY, "[]") ?: "[]") }.getOrNull()
    val profiles = parsed?.let { rows ->
        (0 until rows.length()).mapNotNull { index ->
            val row = rows.optJSONObject(index) ?: return@mapNotNull null
            val id = row.optString("id")
            val name = row.optString("name").trim()
            if (id.isBlank() || id.length > 80 || name.isBlank() || name.length > 60) null
            else AndroidLocalLearnerProfile(id, name, row.optString("createdAt").ifBlank { androidNow() })
        }.distinctBy(AndroidLocalLearnerProfile::id).take(12)
    }.orEmpty()
    val normalized = (listOf(AndroidLocalLearnerProfile("default", "Learner", androidNow())) + profiles.filterNot { it.id == "default" }).take(12)
    val active = preferences.getString(ACTIVE_PROFILE_KEY, "default")
    preferences.edit()
        .putString(PROFILE_LIST_KEY, JSONArray().also { rows -> normalized.forEach { rows.put(it.toJson()) } }.toString())
        .putString(ACTIVE_PROFILE_KEY, active?.takeIf { id -> normalized.any { it.id == id } } ?: "default")
        .apply()
    return normalized
}

internal fun activeAndroidLocalLearnerProfileId(context: Context): String {
    val profiles = ensureAndroidLocalLearnerProfiles(context)
    val stored = context.getSharedPreferences(PROFILE_PREFS, Context.MODE_PRIVATE).getString(ACTIVE_PROFILE_KEY, "default")
    return profiles.firstOrNull { it.id == stored }?.id ?: "default"
}

internal fun selectAndroidLocalLearnerProfile(context: Context, id: String) {
    require(ensureAndroidLocalLearnerProfiles(context).any { it.id == id }) { "Choose a learner profile on this device." }
    context.getSharedPreferences(PROFILE_PREFS, Context.MODE_PRIVATE).edit().putString(ACTIVE_PROFILE_KEY, id).apply()
}

internal fun createAndroidLocalLearnerProfile(context: Context, name: String): AndroidLocalLearnerProfile {
    val trimmed = name.trim().take(60)
    require(trimmed.isNotBlank()) { "Enter a learner name first." }
    val profiles = ensureAndroidLocalLearnerProfiles(context)
    require(profiles.size < 12) { "This device already has 12 learner profiles." }
    require(profiles.none { it.name.equals(trimmed, ignoreCase = true) }) { "A learner profile with that name already exists." }
    val created = AndroidLocalLearnerProfile(UUID.randomUUID().toString(), trimmed, androidNow())
    val next = profiles + created
    context.getSharedPreferences(PROFILE_PREFS, Context.MODE_PRIVATE).edit()
        .putString(PROFILE_LIST_KEY, JSONArray().also { rows -> next.forEach { rows.put(it.toJson()) } }.toString())
        .putString(ACTIVE_PROFILE_KEY, created.id)
        .apply()
    return created
}

internal fun androidProfileDatabaseName(profileId: String): String {
    if (profileId == "default") return "drum-hero-progress.db"
    val digest = MessageDigest.getInstance("SHA-256").digest(profileId.toByteArray(Charsets.UTF_8))
        .take(12).joinToString("") { "%02x".format(it) }
    return "drum-hero-progress-$digest.db"
}

internal fun androidTrainerFavoritesKey(profileId: String): String = "favorites:${profileId.take(80)}"

@Composable
internal fun AndroidLearnerProfileControls(
    profiles: List<AndroidLocalLearnerProfile>,
    activeProfileId: String,
    onSelect: (String) -> Unit,
    onCreate: (AndroidLocalLearnerProfile) -> Unit,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var menuOpen by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    val active = profiles.firstOrNull { it.id == activeProfileId } ?: profiles.firstOrNull() ?: AndroidLocalLearnerProfile("default", "Learner", androidNow())
    val defaultName = stringResource(R.string.profile_default_name)
    val activeName = if (active.id == "default") defaultName else active.name
    Card(colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.Color.White)) {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.profile_section_title), fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
            Text(stringResource(R.string.profile_scope_summary), style = MaterialTheme.typography.bodySmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { menuOpen = true }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.profile_switch_current, activeName)) }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    profiles.forEach { profile ->
                        val profileName = if (profile.id == "default") defaultName else profile.name
                        DropdownMenuItem(
                            text = { Text(if (profile.id == activeProfileId) "✓ $profileName" else profileName) },
                            onClick = { menuOpen = false; onSelect(profile.id) },
                        )
                    }
                }
            }
            if (profiles.size < 12) {
                OutlinedTextField(value = newName, onValueChange = { newName = it.take(60); error = "" }, label = { Text(stringResource(R.string.profile_add_label)) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Button(onClick = {
                    runCatching { createAndroidLocalLearnerProfile(context, newName) }
                        .onSuccess { onCreate(it); newName = ""; error = "" }
                        .onFailure {
                            val detail = it.localizedMessage.orEmpty()
                            error = when {
                                detail.contains("Enter a learner name") -> context.getString(R.string.profile_error_name)
                                detail.contains("already exists") -> context.getString(R.string.profile_error_duplicate)
                                detail.contains("12 learner profiles") -> context.getString(R.string.profile_limit)
                                else -> context.getString(R.string.profile_error_create)
                            }
                        }
                }, enabled = newName.isNotBlank()) { Text(stringResource(R.string.profile_create_switch)) }
            } else Text(stringResource(R.string.profile_limit), color = MaterialTheme.colorScheme.error)
            if (error.isNotBlank()) Text(error, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite })
        }
    }
}
