package com.studentplanner.widget.ui.schedule

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.studentplanner.widget.ui.theme.Dimens

/** Visual state of a lesson card. */
enum class LessonStatus { Normal, Current, Changed, Cancelled }

/** Card look, from the app's "Card style" setting. */
enum class LessonCardStyle { Outlined, Elevated, Filled }

/** Everything a lesson card shows, already formatted. Built outside the UI (no logic here). */
@Immutable
data class LessonCardUi(
    val key: String,
    val number: Int?,
    val startTime: String,
    val endTime: String,
    val subject: String,
    val room: String? = null,
    val teacher: String? = null,
    /** Lesson type (lecture, practice...), shown as a badge when present. */
    val type: String? = null,
    val status: LessonStatus = LessonStatus.Normal,
    val showTime: Boolean = true
)

/** Localised texts for the card; format strings take the values shown in their names. */
@Immutable
data class LessonCardLabels(
    /** "Урок %d" */
    val lessonNumber: String,
    val now: String,
    val changed: String,
    val cancelled: String,
    val room: String,
    val teacher: String,
    val expand: String,
    val collapse: String,
    /** "Скасувати урок: %s" */
    val cancelAction: String,
    val currentState: String
) {
    fun number(n: Int) = runCatching { lessonNumber.format(n) }.getOrDefault("$lessonNumber $n")
    fun cancel(subject: String) = runCatching { cancelAction.format(subject) }.getOrDefault(cancelAction)

    companion object {
        val Ukrainian = LessonCardLabels(
            lessonNumber = "Урок %d",
            now = "Зараз",
            changed = "Змінено",
            cancelled = "Скасовано",
            room = "Кабінет",
            teacher = "Викладач",
            expand = "Показати повністю",
            collapse = "Згорнути",
            cancelAction = "Скасувати урок: %s",
            currentState = "Поточний урок"
        )
    }
}

/** Collapsed cards show at most this many lines of the subject name. */
const val SUBJECT_MAX_LINES = 2

/**
 * One lesson. The height always follows the content: long subject or teacher names
 * wrap (subject: up to [SUBJECT_MAX_LINES] lines) and end with an ellipsis; the
 * chevron button then expands the card to show everything.
 *
 * On narrow screens (< 360dp) or with large fonts (>= 150%) the time moves from a side
 * column into a line above the subject, so the subject keeps most of the width.
 *
 * Stateless: [expanded] is hoisted, so it survives list refreshes.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LessonCard(
    lesson: LessonCardUi,
    labels: LessonCardLabels,
    expanded: Boolean,
    onExpandedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    style: LessonCardStyle = LessonCardStyle.Outlined,
    onClick: (() -> Unit)? = null,
    onCancel: (() -> Unit)? = null,
    animate: Boolean = true
) {
    val colors = MaterialTheme.colorScheme
    val isCurrent = lesson.status == LessonStatus.Current
    val isCancelled = lesson.status == LessonStatus.Cancelled
    val container = if (isCurrent) colors.primaryContainer else colors.surface
    val content = if (isCurrent) colors.onPrimaryContainer else colors.onSurface
    val secondary = if (isCurrent) colors.onPrimaryContainer else colors.onSurfaceVariant
    val accent = when (lesson.status) {
        LessonStatus.Current -> colors.primary
        LessonStatus.Changed -> colors.tertiary
        LessonStatus.Cancelled -> colors.error
        LessonStatus.Normal -> colors.primary
    }
    val border = when {
        isCurrent -> BorderStroke(Dimens.BorderStrong, colors.primary)
        style == LessonCardStyle.Outlined -> BorderStroke(Dimens.BorderThin, colors.outlineVariant)
        else -> null
    }
    val cardColors = CardDefaults.cardColors(containerColor = container, contentColor = content)
    val elevation = if (style == LessonCardStyle.Elevated) {
        CardDefaults.cardElevation(defaultElevation = Dimens.ElevationCard)
    } else {
        CardDefaults.cardElevation(defaultElevation = 0.dp)
    }
    val cardModifier = modifier
        .fillMaxWidth()
        .then(if (animate) Modifier.animateContentSize() else Modifier)
        .semantics { if (isCurrent) stateDescription = labels.currentState }

    val body: @Composable () -> Unit = {
        LessonCardContent(lesson, labels, expanded, onExpandedChange, onCancel, accent, content, secondary, isCancelled)
    }
    if (onClick != null) {
        Card(onClick = onClick, modifier = cardModifier, shape = MaterialTheme.shapes.medium,
            colors = cardColors, elevation = elevation, border = border) { body() }
    } else {
        Card(modifier = cardModifier, shape = MaterialTheme.shapes.medium,
            colors = cardColors, elevation = elevation, border = border) { body() }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LessonCardContent(
    lesson: LessonCardUi,
    labels: LessonCardLabels,
    expanded: Boolean,
    onExpandedChange: (Boolean) -> Unit,
    onCancel: (() -> Unit)?,
    accent: Color,
    content: Color,
    secondary: Color,
    isCancelled: Boolean
) {
    var subjectOverflows by remember(lesson.subject) { mutableStateOf(false) }
    var teacherOverflows by remember(lesson.teacher) { mutableStateOf(false) }
    val canExpand = expanded || subjectOverflows || teacherOverflows
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val barColor = if (isCancelled) accent.copy(alpha = 0.5f) else accent
    val fontScale = LocalDensity.current.fontScale

    BoxWithConstraints {
        val stacked = maxWidth < 360.dp || fontScale >= 1.5f
        Row(
            modifier = Modifier
                // Accent bar along the start edge, drawn so the card height stays content-driven.
                .drawBehind {
                    val w = Dimens.AccentBar.toPx()
                    val inset = Dimens.SpaceS.toPx()
                    val x = if (rtl) size.width - inset - w else inset
                    drawRoundRect(
                        color = barColor,
                        topLeft = Offset(x, inset),
                        size = Size(w, (size.height - inset * 2).coerceAtLeast(0f)),
                        cornerRadius = CornerRadius(w / 2, w / 2)
                    )
                }
                .padding(start = Dimens.SpaceS + Dimens.AccentBar + Dimens.SpaceS, top = Dimens.SpaceS, bottom = Dimens.SpaceS),
            verticalAlignment = Alignment.Top
        ) {
            if (lesson.showTime && !stacked) {
                TimeColumn(lesson, labels, content, secondary, isCancelled,
                    Modifier.widthIn(min = 56.dp).padding(end = Dimens.SpaceS))
            }
            Column(
                modifier = Modifier.weight(1f).padding(top = Dimens.SpaceXxs),
                verticalArrangement = Arrangement.spacedBy(Dimens.SpaceXxs)
            ) {
                if (lesson.showTime && stacked) {
                    val number = lesson.number?.let { " · " + labels.number(it) } ?: ""
                    Text(
                        text = "${lesson.startTime} – ${lesson.endTime}$number",
                        style = MaterialTheme.typography.labelLarge,
                        color = secondary
                    )
                }
                Text(
                    text = lesson.subject,
                    style = MaterialTheme.typography.titleMedium,
                    color = if (isCancelled) secondary else content,
                    textDecoration = if (isCancelled) TextDecoration.LineThrough else null,
                    softWrap = true,
                    maxLines = if (expanded) Int.MAX_VALUE else SUBJECT_MAX_LINES,
                    overflow = TextOverflow.Ellipsis,
                    onTextLayout = { if (!expanded) subjectOverflows = it.hasVisualOverflow }
                )
                val hasDetails = !lesson.room.isNullOrBlank() || !lesson.teacher.isNullOrBlank()
                if (hasDetails) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(Dimens.SpaceS),
                        verticalArrangement = Arrangement.spacedBy(Dimens.SpaceXxs)
                    ) {
                        lesson.room?.takeIf { it.isNotBlank() }?.let {
                            Detail(Icons.Outlined.Place, labels.room, it, secondary, maxLines = Int.MAX_VALUE)
                        }
                        lesson.teacher?.takeIf { it.isNotBlank() }?.let {
                            Detail(
                                Icons.Outlined.Person, labels.teacher, it, secondary,
                                maxLines = if (expanded) Int.MAX_VALUE else 1,
                                modifier = Modifier.weight(1f, fill = false),
                                onOverflow = { overflow -> if (!expanded) teacherOverflows = overflow }
                            )
                        }
                    }
                }
                val badges = buildList {
                    when (lesson.status) {
                        LessonStatus.Current -> add(BadgeKind.Now)
                        LessonStatus.Changed -> add(BadgeKind.Changed)
                        LessonStatus.Cancelled -> add(BadgeKind.Cancelled)
                        LessonStatus.Normal -> Unit
                    }
                    if (!lesson.type.isNullOrBlank()) add(BadgeKind.Type)
                }
                if (badges.isNotEmpty()) {
                    FlowRow(
                        modifier = Modifier.padding(top = Dimens.SpaceXxs),
                        horizontalArrangement = Arrangement.spacedBy(Dimens.SpaceXs),
                        verticalArrangement = Arrangement.spacedBy(Dimens.SpaceXxs)
                    ) {
                        badges.forEach { kind -> StatusBadge(kind, labels, lesson.type.orEmpty()) }
                    }
                }
            }
            // Trailing actions. IconButton reserves 48dp but its own bounds are 40dp, so the size is set explicitly.
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                if (onCancel != null) {
                    IconButton(onClick = onCancel, modifier = Modifier.size(Dimens.TouchTarget)) {
                        Icon(Icons.Outlined.Close, contentDescription = labels.cancel(lesson.subject),
                            tint = secondary, modifier = Modifier.size(Dimens.IconM - 4.dp))
                    }
                } else {
                    Spacer(Modifier.width(Dimens.SpaceS))
                }
                if (canExpand) {
                    val rotation by animateFloatAsState(if (expanded) 180f else 0f, label = "chevron")
                    IconButton(onClick = { onExpandedChange(!expanded) }, modifier = Modifier.size(Dimens.TouchTarget)) {
                        Icon(
                            Icons.Outlined.KeyboardArrowDown,
                            contentDescription = if (expanded) labels.collapse else labels.expand,
                            tint = secondary,
                            modifier = Modifier.rotate(rotation)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun TimeColumn(
    lesson: LessonCardUi,
    labels: LessonCardLabels,
    content: Color,
    secondary: Color,
    isCancelled: Boolean,
    modifier: Modifier
) {
    Column(modifier.padding(top = Dimens.SpaceXxs)) {
        Text(
            text = lesson.startTime,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            color = if (isCancelled) secondary else content,
            maxLines = 1
        )
        Text(text = lesson.endTime, style = MaterialTheme.typography.bodySmall, color = secondary, maxLines = 1)
        lesson.number?.let {
            Text(
                text = labels.number(it),
                style = MaterialTheme.typography.labelSmall,
                color = secondary,
                modifier = Modifier.padding(top = Dimens.SpaceXxs)
            )
        }
    }
}

@Composable
private fun Detail(
    icon: ImageVector,
    label: String,
    value: String,
    color: Color,
    maxLines: Int,
    modifier: Modifier = Modifier,
    onOverflow: (Boolean) -> Unit = {}
) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        // The icon names the field for TalkBack ("Кабінет", then the value).
        Icon(icon, contentDescription = label, tint = color, modifier = Modifier.size(Dimens.IconS))
        Spacer(Modifier.width(Dimens.SpaceXxs))
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            color = color,
            maxLines = maxLines,
            overflow = TextOverflow.Ellipsis,
            onTextLayout = { onOverflow(it.hasVisualOverflow) }
        )
    }
}

private enum class BadgeKind { Now, Changed, Cancelled, Type }

@Composable
private fun StatusBadge(kind: BadgeKind, labels: LessonCardLabels, type: String) {
    val colors = MaterialTheme.colorScheme
    val (background, foreground, text) = when (kind) {
        BadgeKind.Now -> Triple(colors.primary, colors.onPrimary, labels.now)
        BadgeKind.Changed -> Triple(colors.tertiaryContainer, colors.onTertiaryContainer, labels.changed)
        BadgeKind.Cancelled -> Triple(colors.errorContainer, colors.onErrorContainer, labels.cancelled)
        BadgeKind.Type -> Triple(colors.secondaryContainer, colors.onSecondaryContainer, type)
    }
    Surface(color = background, contentColor = foreground, shape = MaterialTheme.shapes.small) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.padding(horizontal = Dimens.SpaceXs, vertical = 2.dp)
        )
    }
}
