package com.studentplanner.widget

import android.appwidget.AppWidgetManager
import android.os.Bundle

/** Content profiles that mirror the usual Android home-screen widget sizes. */
enum class WidgetSizeProfile(
    val preset: String,
    val dimensionsDp: Pair<Int, Int>,
    val lessonCapacity: Int
) {
    SQUARE("2x2", 150 to 150, 1),
    WIDE("4x2", 300 to 120, 2),
    TALL("4x4", 300 to 300, 10),
    FULL("4x6", 300 to 460, 10);

    val isCompact: Boolean get() = this == SQUARE || this == WIDE
    val showsStats: Boolean get() = this == TALL || this == FULL
    val showsBlocks: Boolean get() = this == TALL || this == FULL
    val showsFooter: Boolean get() = this == TALL || this == FULL
}

object WidgetSizing {

    fun fromPreset(preset: String): WidgetSizeProfile? = when (preset) {
        "2x2" -> WidgetSizeProfile.SQUARE
        "4x2" -> WidgetSizeProfile.WIDE
        "4x4" -> WidgetSizeProfile.TALL
        "4x6" -> WidgetSizeProfile.FULL
        else -> null
    }

    /**
     * Detects the current widget size. An explicit preset from the app wins,
     * otherwise the real launcher size is used so resizing the widget on the
     * home screen immediately changes how much content is rendered.
     */
    fun detect(options: Bundle?, preset: String): WidgetSizeProfile {
        fromPreset(preset)?.let { return it }
        if (options == null) return WidgetSizeProfile.TALL
        val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
        val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
        if (width <= 0 && height <= 0) return WidgetSizeProfile.TALL
        return when {
            width in 1..190 && height in 1..190 -> WidgetSizeProfile.SQUARE
            height in 1..150 -> WidgetSizeProfile.WIDE
            height in 151..310 -> WidgetSizeProfile.TALL
            else -> WidgetSizeProfile.FULL
        }
    }

    /** Size used to draw the rounded background bitmap. */
    fun backgroundSize(options: Bundle?, profile: WidgetSizeProfile): Pair<Int, Int> {
        val width = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) ?: 0
        val height = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) ?: 0
        return if (width > 40 && height > 40) {
            width + 6 to height + 6
        } else {
            profile.dimensionsDp
        }
    }
}
