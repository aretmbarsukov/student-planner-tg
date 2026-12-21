package com.studentplanner.widget.ui.schedule

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DateRange
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import com.studentplanner.widget.ui.theme.Dimens

/** One row of the day list. */
@Immutable
sealed interface ScheduleItem {
    val key: String

    @Immutable
    data class LessonItem(val lesson: LessonCardUi, val clickable: Boolean = true) : ScheduleItem {
        override val key: String get() = lesson.key
    }

    @Immutable
    data class BreakItem(override val key: String, val label: String) : ScheduleItem
}

enum class EmptyKind { NoLessons, DayOff }

@Immutable
data class EmptyStateUi(val kind: EmptyKind, val title: String, val message: String)

/** The whole state of the lessons block; the fragment builds it, the UI only draws it. */
@Immutable
data class ScheduleListUi(
    /** Changes when the shown day changes, so expanded cards reset for a new day. */
    val dayKey: String = "",
    val items: List<ScheduleItem> = emptyList(),
    val empty: EmptyStateUi? = null,
    val labels: LessonCardLabels = LessonCardLabels.Ukrainian,
    val cardStyle: LessonCardStyle = LessonCardStyle.Outlined,
    val canCancel: Boolean = true,
    val animate: Boolean = true
)

/**
 * The day's lessons. Compact width: one column with breaks between cards.
 * Medium / Expanded (foldables, tablets, landscape): a 2 / 3 column grid; breaks are
 * dropped there because they no longer sit between two consecutive cards.
 *
 * Not lazy on purpose: it lives inside the screen's existing NestedScrollView and a day
 * has only a handful of lessons, so the whole page scrolls as one at any font size.
 */
@Composable
fun ScheduleList(
    state: ScheduleListUi,
    widthSizeClass: WindowWidthSizeClass,
    onLessonClick: (String) -> Unit,
    onLessonCancel: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    var expandedKeys by rememberSaveable(state.dayKey) { mutableStateOf(listOf<String>()) }
    fun toggle(key: String, expand: Boolean) {
        expandedKeys = if (expand) expandedKeys + key else expandedKeys - key
    }

    val empty = state.empty
    if (empty != null && state.items.none { it is ScheduleItem.LessonItem }) {
        ScheduleEmptyState(empty, modifier)
        return
    }

    @Composable
    fun Entry(item: ScheduleItem.LessonItem, cardModifier: Modifier = Modifier) {
        LessonCard(
            lesson = item.lesson,
            labels = state.labels,
            expanded = item.key in expandedKeys,
            onExpandedChange = { toggle(item.key, it) },
            style = state.cardStyle,
            onClick = if (item.clickable) ({ onLessonClick(item.key) }) else null,
            onCancel = if (state.canCancel && item.lesson.status != LessonStatus.Cancelled) {
                { onLessonCancel(item.key) }
            } else null,
            animate = state.animate,
            modifier = cardModifier
        )
    }

    val columns = when (widthSizeClass) {
        WindowWidthSizeClass.Expanded -> 3
        WindowWidthSizeClass.Medium -> 2
        else -> 1
    }
    val listModifier = modifier
        .fillMaxWidth()
        .then(if (state.animate) Modifier.animateContentSize() else Modifier)

    if (columns == 1) {
        Column(listModifier, verticalArrangement = Arrangement.spacedBy(Dimens.SpaceXs)) {
            state.items.forEach { item ->
                when (item) {
                    is ScheduleItem.LessonItem -> Entry(item)
                    is ScheduleItem.BreakItem -> BreakRow(item.label)
                }
            }
        }
    } else {
        val lessons = state.items.filterIsInstance<ScheduleItem.LessonItem>()
        Column(listModifier.widthIn(max = Dimens.ContentMaxWidth * columns / 2),
            verticalArrangement = Arrangement.spacedBy(Dimens.SpaceS)) {
            lessons.chunked(columns).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(Dimens.SpaceS)) {
                    row.forEach { Box(Modifier.weight(1f)) { Entry(it) } }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
fun BreakRow(label: String, modifier: Modifier = Modifier) {
    Text(
        text = label,
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier.padding(start = Dimens.SpaceM, end = Dimens.SpaceXxs)
    )
}

/** "Уроків немає" / "Вихідний день", in the theme's surface colours. */
@Composable
fun ScheduleEmptyState(state: EmptyStateUi, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = colors.surface,
        contentColor = colors.onSurface
    ) {
        Column(
            modifier = Modifier.padding(horizontal = Dimens.SpaceL, vertical = Dimens.SpaceXl),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Dimens.SpaceXs)
        ) {
            Icon(
                imageVector = if (state.kind == EmptyKind.DayOff) Icons.Outlined.Star else Icons.Outlined.DateRange,
                contentDescription = null, // decorative: the title says the same
                tint = colors.primary,
                modifier = Modifier.size(Dimens.IconXl)
            )
            Text(
                text = state.title,
                style = MaterialTheme.typography.titleMedium,
                textAlign = TextAlign.Center,
                modifier = Modifier.semantics { heading() }
            )
            Text(
                text = state.message,
                style = MaterialTheme.typography.bodyMedium,
                color = colors.onSurfaceVariant,
                textAlign = TextAlign.Center
            )
        }
    }
}
