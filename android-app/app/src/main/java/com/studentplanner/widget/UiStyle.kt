package com.studentplanner.widget

import android.animation.AnimatorInflater
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.view.View
import androidx.core.content.ContextCompat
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

    /** True when the Apple (Mini App–matched) theme is active; Classic maps the card hook to @null. */
    fun isApple(context: Context): Boolean {
        val tv = TypedValue()
        return context.theme.resolveAttribute(R.attr.spCardBackground, tv, true) && tv.resourceId != 0
    }

    /**
     * Row/card background. Apple: Mini App .card (section fill, 16dp radius, 1dp separator).
     * Classic: the previous flat surface-variant fill.
     */
    fun cardBackground(context: Context, fillColor: Int? = null, radiusDp: Float? = null): Drawable {
        if (!isApple(context)) {
            return ColorDrawable(
                fillColor ?: attrColor(context, com.google.android.material.R.attr.colorSurfaceVariant, Color.LTGRAY)
            )
        }
        val prefs = AppearancePrefs(context)
        return styledCard(
            context,
            fillColor ?: surfaceColor(context),
            radiusDp ?: prefs.radiusDp,
            prefs.cardStyle
        )
    }

    /** Section/card fill from the theme (follows the OLED overlay). */
    fun surfaceColor(context: Context): Int =
        attrColor(context, com.google.android.material.R.attr.colorSurface,
            ContextCompat.getColor(context, R.color.sp_section_bg))

    fun outlineColor(context: Context): Int =
        attrColor(context, com.google.android.material.R.attr.colorOutline,
            ContextCompat.getColor(context, R.color.sp_separator))

    /** Card in one of the user-selectable styles: "outline", "shadow" or "flat". */
    fun styledCard(context: Context, fillColor: Int, radiusDp: Float, style: String): Drawable = when (style) {
        "shadow" -> {
            val shadow = roundedBox(context, ContextCompat.getColor(context, R.color.sp_shadow), radiusDp)
            val body = roundedBox(context, fillColor, radiusDp)
            LayerDrawable(arrayOf(shadow, body)).apply {
                setLayerInset(0, 0, dp(context, 2f), 0, 0)
                setLayerInset(1, 0, 0, 0, dp(context, 2f))
            }
        }
        "flat" -> roundedBox(context, fillColor, radiusDp)
        else -> roundedBox(context, fillColor, radiusDp, strokeColor = outlineColor(context))
    }

    /** Mini App :active feedback (scale 0.98) instead of a Material ripple. No-op on Classic or with animations off. */
    fun pressable(view: View) {
        if (!isApple(view.context) || !AppearancePrefs(view.context).animations) return
        view.stateListAnimator = AnimatorInflater.loadStateListAnimator(view.context, R.animator.sp_press_scale)
    }
}
