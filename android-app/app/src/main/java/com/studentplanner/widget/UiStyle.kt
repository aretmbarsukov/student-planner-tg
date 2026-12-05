package com.studentplanner.widget

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import androidx.annotation.AttrRes
import androidx.core.graphics.ColorUtils

object UiStyle {
    fun dp(context: Context, value: Float): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            context.resources.displayMetrics
        ).toInt()

    fun dpF(context: Context, value: Float): Float =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            context.resources.displayMetrics
        )

    fun roundedBox(
        context: Context,
        fillColor: Int,
        radiusDp: Float = 20f,
        strokeColor: Int? = null,
        strokeDp: Float = 1f
    ): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dpF(context, radiusDp)
        setColor(fillColor)
        if (strokeColor != null) {
            setStroke(dp(context, strokeDp).coerceAtLeast(1), strokeColor)
        }
    }

    fun gradientBox(
        context: Context,
        startColor: Int,
        endColor: Int,
        radiusDp: Float = 24f,
        strokeColor: Int? = null,
        strokeDp: Float = 1f
    ): GradientDrawable = GradientDrawable(
        GradientDrawable.Orientation.TL_BR,
        intArrayOf(startColor, endColor)
    ).apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dpF(context, radiusDp)
        if (strokeColor != null) {
            setStroke(dp(context, strokeDp).coerceAtLeast(1), strokeColor)
        }
    }

    fun parseColorSafe(hex: String?, fallback: Int): Int {
        if (hex.isNullOrBlank()) return fallback
        return try {
            Color.parseColor(hex.trim())
        } catch (_: Exception) {
            fallback
        }
    }

    fun withAlpha(color: Int, alpha: Int): Int =
        ColorUtils.setAlphaComponent(color, alpha.coerceIn(0, 255))

    fun attrColor(context: Context, @AttrRes attr: Int, fallback: Int): Int {
        val tv = TypedValue()
        return if (context.theme.resolveAttribute(attr, tv, true)) tv.data else fallback
    }

    fun tonalButton(
        context: Context,
        label: String,
        bgColor: Int,
        textColor: Int,
        radiusDp: Float = 12f
    ): com.google.android.material.button.MaterialButton =
        com.google.android.material.button.MaterialButton(context).apply {
            text = label
            textSize = 12f
            isAllCaps = false
            elevation = 0f
            stateListAnimator = null
            cornerRadius = dp(context, radiusDp)
            setBackgroundColor(bgColor)
            setTextColor(textColor)
        }

    fun outlinedButton(
        context: Context,
        label: String,
        strokeColorInt: Int,
        textColor: Int,
        radiusDp: Float = 12f
    ): com.google.android.material.button.MaterialButton =
        com.google.android.material.button.MaterialButton(context).apply {
            text = label
            textSize = 12f
            isAllCaps = false
            elevation = 0f
            stateListAnimator = null
            cornerRadius = dp(context, radiusDp)
            setBackgroundColor(Color.TRANSPARENT)
            setTextColor(textColor)
            strokeWidth = dp(context, 1f).coerceAtLeast(1)
            strokeColor = android.content.res.ColorStateList.valueOf(strokeColorInt)
        }
}
