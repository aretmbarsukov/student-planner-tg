plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val releaseStorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
val releaseKeyAlias = System.getenv("ANDROID_KEY_ALIAS")
val releaseKeyPassword = System.getenv("ANDROID_KEY_PASSWORD")

// Raise by hand for a big release. CI adds the commit count as the build number
// (-PappBuild, see build-apk.yml), so every Android change is a new version that
// installed apps offer as an update.
val versionBase = "1.4"
val appBuild = (findProperty("appBuild") as String?)?.toIntOrNull()?.takeIf { it in 1..2_000_000_000 }

android {
    namespace = "com.studentplanner.widget"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.studentplanner.widget"
        minSdk = 26
        targetSdk = 34
        // Above 6, the last version numbered by hand (1.3.0).
        versionCode = appBuild ?: 7
        versionName = "$versionBase.${appBuild ?: 0}"
    }

    signingConfigs {
        create("release") {
            storeFile = rootProject.file("upload-keystore.jks")
            storePassword = releaseStorePassword
            keyAlias = releaseKeyAlias
            keyPassword = releaseKeyPassword
            enableV1Signing = true
            enableV2Signing = true
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        viewBinding = true
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("com.google.android.material:material:1.11.0")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")
    implementation("androidx.viewpager2:viewpager2:1.0.0")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.7.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3")
    implementation("androidx.work:work-runtime-ktx:2.9.0")
    implementation("com.google.code.gson:gson:2.10.1")

    // JVM unit tests for pure logic (DevToolsCore). Test-only: not packaged into the APK.
    testImplementation("junit:junit:4.13.2")
}
