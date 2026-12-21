package com.studentplanner.widget.ui.schedule

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import com.studentplanner.widget.ui.theme.Dimens
import com.studentplanner.widget.ui.theme.StudentPlannerTheme

/** Light, dark, 150% and 200% font, 320dp-wide phone; all in uk-UA. */
@Preview(name = "Light", locale = "uk", widthDp = 400, showBackground = true)
@Preview(name = "Dark", locale = "uk", widthDp = 400, showBackground = true,
    uiMode = Configuration.UI_MODE_NIGHT_YES or Configuration.UI_MODE_TYPE_NORMAL)
@Preview(name = "Font 1.5x", locale = "uk", widthDp = 400, fontScale = 1.5f, showBackground = true)
@Preview(name = "Font 2.0x", locale = "uk", widthDp = 400, fontScale = 2.0f, showBackground = true)
@Preview(name = "Compact 320dp", locale = "uk", widthDp = 320, showBackground = true)
annotation class ScheduleConfigPreviews

/** Sample data shared by previews and tests, including the 100+ character subject from the spec. */
object SampleLessons {
    const val LONG_SUBJECT =
        "Основи проєктування комп'ютерно-інтегрованих систем управління спеціального призначення"
    const val LONG_TEACHER = "Олександра Володимирівна Черняхівська-Задорожна"

    val current = LessonCardUi("1", 1, "08:30", "09:15", "Математика", "204", "Іваненко О. П.",
        status = LessonStatus.Current)
    val long = LessonCardUi("2", 2, "09:25", "10:10", LONG_SUBJECT, "Лабораторія 3-117", LONG_TEACHER,
        type = "Практика")
    val changed = LessonCardUi("3", 3, "10:30", "11:15", "Українська література", "112", "Коваль Н. М.",
        status = LessonStatus.Changed)
    val cancelled = LessonCardUi("4", 4, "11:25", "12:10", "Фізична культура", "Спортзал", null,
        status = LessonStatus.Cancelled)

    val day = ScheduleListUi(
        dayKey = "preview",
        items = listOf(
            ScheduleItem.LessonItem(current),
            ScheduleItem.BreakItem("b1", "Перерва 09:15–09:25"),
            ScheduleItem.LessonItem(long),
            ScheduleItem.BreakItem("b2", "Перерва 10:10–10:30"),
            ScheduleItem.LessonItem(changed),
            ScheduleItem.LessonItem(cancelled)
        )
    )
}

@Composable
private fun PreviewSurface(content: @Composable () -> Unit) {
    StudentPlannerTheme {
        Column(
            Modifier.background(MaterialTheme.colorScheme.background).padding(Dimens.SpaceM),
            verticalArrangement = Arrangement.spacedBy(Dimens.SpaceXs)
        ) { content() }
    }
}

@ScheduleConfigPreviews
@Composable
private fun ScheduleDayPreview() = PreviewSurface {
    ScheduleList(SampleLessons.day, WindowWidthSizeClass.Compact, onLessonClick = {}, onLessonCancel = {})
}

@ScheduleConfigPreviews
@Composable
private fun LongLessonExpandedPreview() = PreviewSurface {
    LessonCard(SampleLessons.long, LessonCardLabels.Ukrainian, expanded = true, onExpandedChange = {},
        onClick = {}, onCancel = {})
}

@ScheduleConfigPreviews
@Composable
private fun EmptyStatesPreview() = PreviewSurface {
    ScheduleEmptyState(EmptyStateUi(EmptyKind.NoLessons, "Уроків немає", "На цей день нічого не заплановано."))
    ScheduleEmptyState(EmptyStateUi(EmptyKind.DayOff, "Вихідний день", "Можна відпочити."))
}

@Preview(name = "Tablet", locale = "uk", widthDp = 900, heightDp = 600, showBackground = true)
@Composable
private fun TabletPreview() = PreviewSurface {
    ScheduleList(SampleLessons.day, WindowWidthSizeClass.Expanded, onLessonClick = {}, onLessonCancel = {})
}
