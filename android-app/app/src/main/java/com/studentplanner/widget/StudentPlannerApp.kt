package com.studentplanner.widget

import android.app.Application

/** Installs the dev-tools crash capture before any screen or widget code runs. */
class StudentPlannerApp : Application() {
    override fun onCreate() {
        super.onCreate()
        DevTools.installCrashHandler(this)
    }
}
