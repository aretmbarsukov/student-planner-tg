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

    fun actionButton(context: Context, text: String, onClick: () -> Unit): MaterialButton =
        MaterialButton(context).apply {
            this.text = text
            textSize = 12f
            minWidth = 0
            setPadding(dp(context, 12), 0, dp(context, 12), 0)
            setOnClickListener { onClick() }
        }

    fun row(context: Context): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
            setBackgroundColor(surface(context))
        }

    fun spacer(context: Context, height: Int = 8): ViewGroup.LayoutParams =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(context, height))
}
