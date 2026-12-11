package com.studentplanner.widget

import android.content.Context
import android.graphics.Typeface
import android.util.TypedValue
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton

/** Small helpers shared by the programmatic settings screens. */
object UiKit {

    fun dp(context: Context, value: Int): Int =
        (value * context.resources.displayMetrics.density).toInt()

    fun dp(context: Context, value: Float): Int =
        (value * context.resources.displayMetrics.density).toInt()

    fun themeColor(context: Context, attr: Int): Int {
        val typed = TypedValue()
        context.theme.resolveAttribute(attr, typed, true)
        return if (typed.resourceId != 0) {
            ContextCompat.getColor(context, typed.resourceId)
        } else {
            typed.data
        }
    }

    fun accent(context: Context): Int =
        themeColor(context, com.google.android.material.R.attr.colorPrimary)

    fun surface(context: Context): Int =
        themeColor(context, com.google.android.material.R.attr.colorSurfaceVariant)

    fun onSurface(context: Context): Int =
        themeColor(context, com.google.android.material.R.attr.colorOnSurface)

    fun secondary(context: Context): Int =
        themeColor(context, android.R.attr.textColorSecondary)

    fun error(context: Context): Int =
        themeColor(context, com.google.android.material.R.attr.colorError)

    fun label(context: Context, text: String, sizeSp: Float = 14f, color: Int? = null, bold: Boolean = false): TextView =
        TextView(context).apply {
            this.text = text
            textSize = sizeSp
            if (bold) setTypeface(typeface, Typeface.BOLD)
            setTextColor(color ?: onSurface(context))
        }

    /** Compact inline action. Apple: accent text button like the Mini App .mini-btn. */
    fun actionButton(context: Context, text: String, onClick: () -> Unit): MaterialButton {
        val button = if (UiStyle.isApple(context)) {
            MaterialButton(context, null, R.attr.spButtonGhostStyle)
        } else {
            MaterialButton(context)
        }
        return button.apply {
            this.text = text
            textSize = if (UiStyle.isApple(context)) 13f else 12f
            minWidth = 0
            setPadding(dp(context, 12), 0, dp(context, 12), 0)
            setOnClickListener { onClick() }
        }
    }

    fun row(context: Context): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
            background = UiStyle.cardBackground(context)
        }

    fun spacer(context: Context, height: Int = 8): ViewGroup.LayoutParams =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(context, height))

    /** iOS-style segmented control: icon over label, the active segment lifted on a surface pill. */
    fun segmented(
        context: Context,
        options: List<Pair<String, Pair<String, String>>>,
        selected: String,
        accent: Int,
        iconSizes: Map<String, Float> = emptyMap(),
        onSelect: (String) -> Unit
    ): android.view.View {
        val group = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(context, 4), dp(context, 4), dp(context, 4), dp(context, 4))
            background = UiStyle.roundedBox(
                context,
                UiStyle.attrColor(context, com.google.android.material.R.attr.colorSurfaceVariant, android.graphics.Color.LTGRAY),
                radiusDp = 12f
            )
        }
        options.forEach { (value, labels) ->
            val active = value == selected
            val item = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                gravity = android.view.Gravity.CENTER
                setPadding(dp(context, 4), dp(context, 7), dp(context, 4), dp(context, 7))
                if (active) background = UiStyle.roundedBox(context, UiStyle.surfaceColor(context), radiusDp = 9f)
                elevation = if (active) UiStyle.dpF(context, 1f) else 0f
                isSelected = active
                contentDescription = labels.second
                UiStyle.pressable(this)
                setOnClickListener { if (!active) onSelect(value) }
            }
            item.addView(TextView(context).apply {
                text = labels.first
                textSize = iconSizes[value] ?: 15f
                if (iconSizes.isNotEmpty()) setTypeface(typeface, Typeface.BOLD)
                gravity = android.view.Gravity.CENTER
                setTextColor(if (active) accent else secondary(context))
            })
            item.addView(TextView(context).apply {
                text = labels.second
                textSize = 12f
                maxLines = 1
                // Narrow screens / large text: end with "…" instead of cutting a glyph;
                // the full label stays in the segment's contentDescription.
                ellipsize = android.text.TextUtils.TruncateAt.END
                gravity = android.view.Gravity.CENTER
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(if (active) onSurface(context) else secondary(context))
            })
            group.addView(item, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        return group
    }

    /** Section header: icon in a tinted 28dp tile + bold title (the Appearance screen look). */
    fun sectionHeader(context: Context, icon: String, title: String, accent: Int): android.view.View {
        val head = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = android.view.Gravity.CENTER_VERTICAL
        }
        head.addView(TextView(context).apply {
            text = icon
            textSize = 14f
            gravity = android.view.Gravity.CENTER
            background = UiStyle.roundedBox(context, UiStyle.withAlpha(accent, 36), radiusDp = 8f)
        }, LinearLayout.LayoutParams(dp(context, 28), dp(context, 28)).apply { marginEnd = dp(context, 10) })
        head.addView(TextView(context).apply {
            text = title
            textSize = 15f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(onSurface(context))
        })
        return head
    }
}
