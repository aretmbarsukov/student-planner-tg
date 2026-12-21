package com.studentplanner.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory

/**
 * The car backgrounds of the "Cars / Blueprints" styles. The pictures ship inside the
 * APK (shared/bg/ is packaged into assets by build.gradle.kts), so the widget never
 * downloads them and works offline. The last decoded picture stays in memory: a widget
 * shows one car, and every redraw (each lesson change) would decode it again otherwise.
 */
object BgPresetImages {
    private const val TAG = "BgPresetImages"
    /** No picture is decoded wider than this: the pack's pictures are 1344 px wide. */
    private const val MAX_WIDTH_PX = 2048

    @Volatile
    private var cache: Pair<String, Bitmap>? = null

    /**
     * The picture of [preset], decoded no smaller than [neededWidthPx] when the file allows.
     * Null when the file is missing or broken: the style then shows its plain dark gradient.
     */
    fun load(context: Context, preset: ThemeEngine.BgPreset, neededWidthPx: Int): Bitmap? {
        val sample = sampleSize(preset.w, neededWidthPx)
        val key = "${preset.file}#$sample"
        cache?.takeIf { it.first == key }?.let { return it.second }
        return try {
            context.applicationContext.assets.open(preset.file).use { stream ->
                BitmapFactory.decodeStream(stream, null, BitmapFactory.Options().apply {
                    inSampleSize = sample
                    // Half the memory of ARGB_8888; the pictures have no transparency.
                    inPreferredConfig = Bitmap.Config.RGB_565
                })
            }?.takeIf { it.width in 1..MAX_WIDTH_PX }?.also { cache = key to it }
        } catch (error: Exception) {
            DevTools.warn(TAG, "Car background ${preset.id} is unavailable", error)
            null
        }
    }

    /** 1, 2 or 4: the largest power of two that still leaves [neededWidthPx] pixels. */
    fun sampleSize(imageWidth: Int, neededWidthPx: Int): Int {
        var sample = 1
        while (sample < 4 && imageWidth / (sample * 2) >= neededWidthPx.coerceAtLeast(1)) sample *= 2
        return sample
    }
}
