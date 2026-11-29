plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val localProperties = java.util.Properties()
rootProject.file("local.properties").takeIf { it.isFile }?.inputStream()?.use { localProperties.load(it) }
fun buildConfigLiteral(value: String): String = "\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""
val supabaseUrl = providers.gradleProperty("DRUM_HERO_SUPABASE_URL").orNull
    ?: System.getenv("DRUM_HERO_SUPABASE_URL")
    ?: localProperties.getProperty("DRUM_HERO_SUPABASE_URL")
    ?: ""
val supabasePublishableKey = providers.gradleProperty("DRUM_HERO_SUPABASE_PUBLISHABLE_KEY").orNull
    ?: System.getenv("DRUM_HERO_SUPABASE_PUBLISHABLE_KEY")
    ?: localProperties.getProperty("DRUM_HERO_SUPABASE_PUBLISHABLE_KEY")
    ?: ""

android {
    namespace = "com.codingmonkey.drumhero"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.codingmonkey.drumhero"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "DRUM_HERO_SUPABASE_URL", buildConfigLiteral(supabaseUrl))
        buildConfigField("String", "DRUM_HERO_SUPABASE_PUBLISHABLE_KEY", buildConfigLiteral(supabasePublishableKey))
    }

    sourceSets["main"].assets.srcDirs("../../shared/mobile/v1", "../../public/audio/drums")
    androidResources { noCompress += "wav" }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
