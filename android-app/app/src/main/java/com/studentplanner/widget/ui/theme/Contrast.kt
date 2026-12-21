package com.studentplanner.widget.ui.theme

import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * WCAG 2.1 contrast helpers on packed ARGB ints. Pure Kotlin, so the rules are
 * unit-tested on the JVM without Android.
 */
object Contrast {
    /** Body text (WCAG 2.1 AA, 1.4.3). */
    const val TEXT = 4.5

    /** Large text (>= 18.66sp bold / 24sp) and UI component boundaries (1.4.11). */
    const val LARGE = 3.0

    fun luminance(argb: Int): Double {
        fun channel(shift: Int): Double {
            val c = ((argb shr shift) and 0xFF) / 255.0
            return if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
    }

    /** Contrast ratio between two opaque colours, 1.0 .. 21.0. */
    fun ratio(a: Int, b: Int): Double {
        val la = luminance(a)
        val lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }

    /** Draws [top] (which may be translucent) over an opaque [bottom]. */
    fun composite(top: Int, bottom: Int): Int {
        val alpha = ((top ushr 24) and 0xFF) / 255.0
        if (alpha >= 1.0) return top or (0xFF shl 24)
        fun mix(shift: Int): Int {
            val t = (top shr shift) and 0xFF
            val b = (bottom shr shift) and 0xFF
            return (t * alpha + b * (1 - alpha)).toInt().coerceIn(0, 255)
        }
        return (0xFF shl 24) or (mix(16) shl 16) or (mix(8) shl 8) or mix(0)
    }

    /**
     * Returns [foreground] unchanged when it already reaches [minRatio] against
     * [background]; otherwise moves it towards black or white (whichever side can
     * reach the ratio) in small steps, so the hue stays recognisable.
     */
    fun ensure(foreground: Int, background: Int, minRatio: Double = TEXT): Int {
        val bg = composite(background, 0xFFFFFFFF.toInt())
        val fg = composite(foreground, bg)
        if (ratio(fg, bg) >= minRatio) return fg
        val towardsBlack = ratio(0xFF000000.toInt(), bg) >= ratio(0xFFFFFFFF.toInt(), bg)
        val target = if (towardsBlack) 0xFF000000.toInt() else 0xFFFFFFFF.toInt()
        var step = 0.02
        while (step <= 1.0) {
            val candidate = blend(fg, target, step)
            if (ratio(candidate, bg) >= minRatio) return candidate
            step += 0.02
        }
        return target
    }

    private fun blend(from: Int, to: Int, amount: Double): Int {
        fun mix(shift: Int): Int {
            val f = (from shr shift) and 0xFF
            val t = (to shr shift) and 0xFF
            return (f + (t - f) * amount).toInt().coerceIn(0, 255)
        }
        return (0xFF shl 24) or (mix(16) shl 16) or (mix(8) shl 8) or mix(0)
    }
}
