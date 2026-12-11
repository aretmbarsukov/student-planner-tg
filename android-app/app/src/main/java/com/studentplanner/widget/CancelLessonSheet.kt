package com.studentplanner.widget

import android.content.Context
import android.graphics.Typeface
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.DrawableRes
import androidx.appcompat.app.AlertDialog
import androidx.core.widget.NestedScrollView
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.button.MaterialButton
import java.time.LocalDate

/**
 * iOS-style UI for hiding and restoring lessons: the ✕ button, the action sheet, the
 * restore list and the "Cancelled lessons" bar. Every colour comes from the activity
 * theme, so accent, dark and OLED settings apply. Data changes are left to the caller.
 */
object CancelLessonSheet {

    enum class Action { DAY, WEEK, FOREVER }

    private class Option(
        @DrawableRes val icon: Int,
        val title: String,
        val subtitle: String,
        val destructive: Boolean = false,
        val onClick: () -> Unit
    )

    /** Small round ✕ with a 48dp touch target. */
    fun closeButton(context: Context, description: String, onClick: () -> Unit): View =
        FrameLayout(context).apply {
            contentDescription = description
            isFocusable = true
            addView(
                ImageView(context).apply {
                    setImageResource(R.drawable.sp_ic_close)
                    setColorFilter(UiKit.secondary(context))
                    val inset = UiKit.dp(context, 5)
                    setPadding(inset, inset, inset, inset)
                    background = UiStyle.roundedBox(context, fieldColor(context), radiusDp = 12f)
                },
                FrameLayout.LayoutParams(UiKit.dp(context, 24), UiKit.dp(context, 24), Gravity.CENTER)
            )
            UiStyle.pressable(this)
            setOnClickListener { onClick() }
        }

    /** The three cancellation choices; a one-off replacement can only be hidden for its day. */
    fun show(context: Context, store: ConfigStore, lesson: Lesson, date: LocalDate, isToday: Boolean, onPick: (Action) -> Unit) {
        val lang = store.language
        val start = AppStrings.time(lesson.start.hour, lesson.start.minute, store.use12Hour)
        val end = AppStrings.time(lesson.end.hour, lesson.end.minute, store.use12Hour)
        open(context, lang, AppStrings.t(lang, "cancelTitle"), "${lesson.name} · $start–$end") { dismiss ->
            val options = mutableListOf(
                Option(
                    R.drawable.sp_ic_today,
                    AppStrings.t(lang, if (isToday) "cancelToday" else "cancelThisDay"),
                    AppStrings.shortDate(lang, date)
                ) { dismiss(); onPick(Action.DAY) }
            )
            if (!lesson.isOverride) {
                val sunday = AppStrings.shortDate(lang, LessonCancellation.endOfWeek(date))
                options += Option(
                    R.drawable.sp_ic_week,
                    AppStrings.t(lang, "cancelThisWeek"),
                    AppStrings.t(lang, "cancelWeekHint", lesson.name, sunday)
                ) { dismiss(); onPick(Action.WEEK) }
                options += Option(
                    R.drawable.sp_ic_delete,
                    AppStrings.t(lang, "cancelForever"),
                    AppStrings.t(lang, "cancelForeverHint"),
                    destructive = true
                ) { dismiss(); confirmForever(context, lang, lesson, date) { onPick(Action.FOREVER) } }
            }
            options
        }
    }

    /** List of hidden lessons; tapping one restores it. */
    fun showRestore(
        context: Context,
        store: ConfigStore,
        date: LocalDate,
        cancelled: List<CancelledLesson>,
        onRestore: (List<CancelledLesson>) -> Unit
    ) {
        val lang = store.language
        open(context, lang, AppStrings.t(lang, "restoreTitle"), AppStrings.fullDate(lang, date)) { dismiss ->
            val items = cancelled.map { entry ->
                val time = AppStrings.time(entry.lesson.start.hour, entry.lesson.start.minute, store.use12Hour)
                val week = if (entry.scope == LessonCancellation.SCOPE_WEEK) " · ${AppStrings.t(lang, "restoreWeekHint")}" else ""
                Option(R.drawable.sp_ic_restore, entry.lesson.name, time + week) { dismiss(); onRestore(listOf(entry)) }
            }
            items + Option(
                R.drawable.sp_ic_restore,
                AppStrings.t(lang, "restoreAll"),
                AppStrings.t(lang, "cancelledCount", cancelled.size)
            ) { dismiss(); onRestore(cancelled) }
        }
    }

    /** Fills the floating bar, or hides it when nothing is cancelled. */
    fun bindBar(bar: LinearLayout, lang: String, count: Int, onRestore: () -> Unit) {
        bar.removeAllViews()
        bar.visibility = if (count > 0) View.VISIBLE else View.GONE
        if (count == 0) return
        val context = bar.context
        bar.background = UiStyle.roundedBox(
            context,
            UiStyle.surfaceColor(context),
            radiusDp = AppearancePrefs(context).radiusDp,
            strokeColor = UiStyle.outlineColor(context)
        )
        bar.elevation = UiStyle.dpF(context, 6f)
        bar.isClickable = true // taps must not reach the lessons under the bar
        bar.setPadding(UiKit.dp(context, 12), UiKit.dp(context, 4), UiKit.dp(context, 4), UiKit.dp(context, 4))
        bar.addView(iconTile(context, R.drawable.sp_ic_restore, UiKit.accent(context)))
        bar.addView(
            UiKit.label(context, AppStrings.t(lang, "cancelledCount", count), 14f, bold = true).apply {
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
            },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        bar.addView(
            UiKit.actionButton(context, AppStrings.t(lang, "restoreLesson"), onRestore).apply {
                minHeight = UiKit.dp(context, 48)
                minimumHeight = UiKit.dp(context, 48)
            }
        )
    }

    private fun confirmForever(context: Context, lang: String, lesson: Lesson, date: LocalDate, onConfirm: () -> Unit) {
        val weekday = AppStrings.weekdayFull(lang, date)
            .replaceFirstChar { it.titlecase(AppStrings.locale(lang)) }
        val dialog = AlertDialog.Builder(context)
            .setTitle(AppStrings.t(lang, "cancelForever"))
            .setMessage(AppStrings.t(lang, "cancelForeverConfirm", lesson.name, weekday, lesson.slot))
            .setPositiveButton(AppStrings.t(lang, "cancelForeverYes")) { _, _ -> onConfirm() }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE)?.setTextColor(UiKit.error(context))
    }

    private fun open(context: Context, lang: String, title: String, subtitle: String, options: (dismiss: () -> Unit) -> List<Option>) {
        val dialog = BottomSheetDialog(context, R.style.ThemeOverlay_SP_BottomSheet)
        val side = UiKit.dp(context, 14)
        val content = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(side, UiKit.dp(context, 8), side, side)
        }
        content.addView(
            View(context).apply {
                background = UiStyle.roundedBox(context, UiStyle.withAlpha(UiKit.secondary(context), 110), radiusDp = 2.5f)
            },
            LinearLayout.LayoutParams(UiKit.dp(context, 38), UiKit.dp(context, 5)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = UiKit.dp(context, 14)
            }
        )
        content.addView(UiKit.label(context, title, 18f, bold = true).apply { gravity = Gravity.CENTER })
        content.addView(
            UiKit.label(context, subtitle, 13f, UiKit.secondary(context)).apply {
                gravity = Gravity.CENTER
                setPadding(0, UiKit.dp(context, 3), 0, UiKit.dp(context, 14))
            }
        )

        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = UiStyle.roundedBox(
                context,
                fieldColor(context),
                radiusDp = AppearancePrefs(context).radiusDp,
                strokeColor = UiStyle.outlineColor(context)
            )
        }
        options { dialog.dismiss() }.forEachIndexed { index, option ->
            if (index > 0) {
                card.addView(
                    View(context).apply { setBackgroundColor(UiStyle.outlineColor(context)) },
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(context, 1).coerceAtLeast(1)).apply {
                        marginStart = UiKit.dp(context, 56)
                    }
                )
            }
            card.addView(optionRow(context, option))
        }
        content.addView(card)

        content.addView(
            MaterialButton(context, null, R.attr.spButtonSecondaryStyle).apply {
                text = AppStrings.t(lang, "close")
                setOnClickListener { dialog.dismiss() }
            },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = UiKit.dp(context, 12)
            }
        )

        dialog.setContentView(NestedScrollView(context).apply { addView(content) })
        // Open fully at once, also in landscape and with large text.
        dialog.behavior.skipCollapsed = true
        dialog.behavior.state = BottomSheetBehavior.STATE_EXPANDED
        dialog.show()
    }

    private fun optionRow(context: Context, option: Option): View {
        val tint = if (option.destructive) UiKit.error(context) else UiKit.accent(context)
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = UiKit.dp(context, 56)
            setPadding(UiKit.dp(context, 14), UiKit.dp(context, 9), UiKit.dp(context, 14), UiKit.dp(context, 9))
            UiStyle.pressable(this)
            setOnClickListener { option.onClick() }
        }
        row.addView(iconTile(context, option.icon, tint))
        val texts = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        texts.addView(
            UiKit.label(context, option.title, 16f, if (option.destructive) tint else null).apply {
                setTypeface(typeface, Typeface.BOLD)
            }
        )
        texts.addView(UiKit.label(context, option.subtitle, 12.5f, UiKit.secondary(context)))
        row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        return row
    }

    private fun iconTile(context: Context, @DrawableRes icon: Int, tint: Int): View =
        ImageView(context).apply {
            setImageResource(icon)
            setColorFilter(tint)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            val inset = UiKit.dp(context, 6)
            setPadding(inset, inset, inset, inset)
            background = UiStyle.roundedBox(context, UiStyle.withAlpha(tint, 36), radiusDp = 8f)
            layoutParams = LinearLayout.LayoutParams(UiKit.dp(context, 30), UiKit.dp(context, 30)).apply {
                marginEnd = UiKit.dp(context, 12)
            }
        }

    private fun fieldColor(context: Context): Int =
        UiStyle.attrColor(context, com.google.android.material.R.attr.colorSurfaceVariant, UiStyle.surfaceColor(context))
}
