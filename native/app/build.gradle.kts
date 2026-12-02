plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The release workflow passes the tag as -PappVersion (0.2.0) and the run number as -PappCode.
val appVersionName = (project.findProperty("appVersion") ?: "0.2.0").toString()
val appVersionCode = (project.findProperty("appCode") ?: "1").toString().toInt()

android {
    namespace = "net.reelstore.player"
    compileSdk = 35

    defaultConfig {
        // A different id from the WebView app (net.reelstore.player), so both can be installed while the native one is tried.
        applicationId = "net.reelstore.nativeplayer"
        minSdk = 23
        targetSdk = 35
        versionCode = appVersionCode
        versionName = appVersionName
    }

    // The same fixed debug key as the WebView app (see CLAUDE.md, "APK signing"): not a secret, never for a store.
    signingConfigs {
        getByName("debug") {
            storeFile = rootProject.file("../app/android/app/reelstore-debug.keystore")
            storePassword = "android"
            keyAlias = "reelstoredebug"
            keyPassword = "android"
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.preference:preference-ktx:1.2.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.5.1")
    implementation("androidx.media3:media3-ui:1.5.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    testImplementation("junit:junit:4.13.2")
    // The JVM has no Android org.json: the same API from a plain library, for the unit tests.
    testImplementation("org.json:json:20240303")
}
