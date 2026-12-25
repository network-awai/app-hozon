import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// codex:awai-app-android-pkg-wamei: the application ID follows the Japanese name (network.awai.hozon).
// AWAI_PACKAGE_ROLE=legacy builds the final update of the retired ID network.awai.drive from the
// same source and signing key; it only exports its data to network.awai.hozon (HandoverProvider).
val packageRole = System.getenv("AWAI_PACKAGE_ROLE") ?: "successor"
require(packageRole == "successor" || packageRole == "legacy") { "AWAI_PACKAGE_ROLE must be successor or legacy" }
val successorId = "network.awai.hozon"
val predecessorId = "network.awai.drive"

android {
    compileSdk = 37
    ndkVersion = "27.0.12077973"
    namespace = successorId
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = if (packageRole == "legacy") predecessorId else successorId
        manifestPlaceholders["handoverExport"] = (packageRole == "legacy").toString()
        // The retired ID never opens a volume: its data moves to the successor.
        manifestPlaceholders["driveHost"] = (packageRole == "successor").toString()
        buildConfigField("String", "PACKAGE_ROLE", "\"$packageRole\"")
        buildConfigField("String", "HANDOVER_PREDECESSOR", "\"$predecessorId\"")
        buildConfigField("String", "HANDOVER_SUCCESSOR", "\"$successorId\"")
        // The server of the sync (docs/drive-sync.md). Empty, the default: the sync is not offered.
        val volumeOrigin = System.getenv("AWAI_DRIVE_VOLUME_ORIGIN") ?: ""
        require(volumeOrigin.isEmpty() || Regex("https://[a-z0-9.-]+").matches(volumeOrigin)) { "AWAI_DRIVE_VOLUME_ORIGIN must be an https origin" }
        buildConfigField("String", "VOLUME_ORIGIN", "\"$volumeOrigin\"")
        minSdk = 26
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    sourceSets.getByName("main").java.srcDir("../../../../vendor/awai-system-bars/android")
    sourceSets.getByName("main").java.srcDir("../../../../vendor/awai-webview-privacy/android")
    buildTypes {
        getByName("debug") {
            if (System.getenv("AWAI_WNFS_QA") == "1") applicationIdSuffix = ".awai3401"
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = false
            isMinifyEnabled = false
            packaging {
            }
        }
        getByName("release") {
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
        aidl = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
