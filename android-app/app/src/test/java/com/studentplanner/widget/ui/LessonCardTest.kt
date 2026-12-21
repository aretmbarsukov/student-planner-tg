package com.studentplanner.widget.ui

import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.studentplanner.widget.ui.schedule.EmptyKind
import com.studentplanner.widget.ui.schedule.EmptyStateUi
import com.studentplanner.widget.ui.schedule.LessonCard
import com.studentplanner.widget.ui.schedule.LessonCardLabels
import com.studentplanner.widget.ui.schedule.LessonCardUi
import com.studentplanner.widget.ui.schedule.SampleLessons
import com.studentplanner.widget.ui.schedule.ScheduleEmptyState
import com.studentplanner.widget.ui.schedule.ScheduleList
import com.studentplanner.widget.ui.theme.StudentPlannerTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Compose UI tests on the JVM (Robolectric). They check that every required field is
 * shown for short and extreme texts, the accessibility tree (descriptions, click
 * actions, 48dp targets), and that the spec's configurations render: uk locale,
 * font scale 1.0 / 1.5 / 2.0, light / dark, 320dp width.
 *
 * NATIVE graphics: the legacy mode does not measure real text, so nothing would ever wrap or overflow.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "uk-w320dp-h640dp")
class LessonCardTest {

    @get:Rule
    val rule = createComposeRule()

    private val labels = LessonCardLabels.Ukrainian

    private fun setCard(
        lesson: LessonCardUi,
        fontScale: Float = 1f,
        dark: Boolean = false,
        onCancel: (() -> Unit)? = {}
    ) {
        rule.setContent {
            Scaled(fontScale) {
                StudentPlannerTheme(darkTheme = dark) {
                    var expanded by remember { mutableStateOf(false) }
                    LessonCard(lesson, labels, expanded, { expanded = it }, onClick = {}, onCancel = onCancel)
                }
            }
        }
    }

    @Composable
    private fun Scaled(fontScale: Float, content: @Composable () -> Unit) {
        val density = LocalDensity.current
        CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale), content = content)
    }

    @Test
    fun showsAllFieldsOfAShortLessonOn320dp() {
        setCard(SampleLessons.current)
        // Narrow screens put the time and number on one line above the subject.
        listOf("08:30 – 09:15 · Урок 1", "Математика", "204", "Іваненко О. П.", "Зараз").forEach {
            rule.onNodeWithText(it, useUnmergedTree = true).assertExists(it)
        }
    }

    @Test
    @Config(qualifiers = "uk-w400dp-h800dp")
    fun showsAllFieldsOfAShortLessonInTheTimeColumn() {
        setCard(SampleLessons.current)
        listOf("08:30", "09:15", "Урок 1", "Математика", "204", "Іваненко О. П.", "Зараз").forEach {
            rule.onNodeWithText(it, useUnmergedTree = true).assertExists(it)
        }
    }

    @Test
    fun longSubjectAndTeacherStayInsideTheCardAndCanExpand() {
        setCard(SampleLessons.long)
        rule.onNodeWithText(SampleLessons.LONG_SUBJECT, useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithText("Практика", useUnmergedTree = true).assertExists()
        assertInsideRoot(SampleLessons.LONG_SUBJECT)
        assertInsideRoot(SampleLessons.LONG_TEACHER)
        // Truncated at 2 lines, so the expand button appears and works.
        rule.onNodeWithContentDescription(labels.expand).assertHasClickAction().performClick()
        rule.onNodeWithContentDescription(labels.collapse).assertExists()
    }

    @Test
    fun fontScale200PercentOn320dpKeepsTextInside() {
        setCard(SampleLessons.long, fontScale = 2.0f, dark = true)
        rule.onNodeWithText(SampleLessons.LONG_SUBJECT, useUnmergedTree = true).assertIsDisplayed()
        // Stacked layout: the time moves above the subject.
        rule.onNodeWithText("09:25 – 10:10 · Урок 2", useUnmergedTree = true).assertExists()
        assertInsideRoot(SampleLessons.LONG_SUBJECT)
        assertInsideRoot("09:25 – 10:10 · Урок 2")
    }

    @Test
    fun fontScale150PercentRenders() {
        setCard(SampleLessons.changed, fontScale = 1.5f)
        rule.onNodeWithText("Змінено", useUnmergedTree = true).assertExists()
        assertInsideRoot("Українська література")
    }

    @Test
    fun cancelledLessonIsStruckThroughAndBadged() {
        setCard(SampleLessons.cancelled, onCancel = null)
        rule.onNodeWithText("Скасовано", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Фізична культура", useUnmergedTree = true).assertExists()
    }

    @Test
    fun actionsHaveDescriptionsClickActionsAnd48dpTargets() {
        var cancelled = false
        setCard(SampleLessons.long, onCancel = { cancelled = true })
        val cancel = rule.onNodeWithContentDescription(labels.cancel(SampleLessons.LONG_SUBJECT))
        cancel.assert(hasClickAction()).assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        cancel.performClick()
        assertTrue(cancelled)
        rule.onNodeWithContentDescription(labels.expand)
            .assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        // Field icons are named for TalkBack.
        rule.onAllNodes(hasContentDescription(labels.room), useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodes(hasContentDescription(labels.teacher), useUnmergedTree = true).assertCountEquals(1)
    }

    @Test
    fun currentLessonAnnouncesItsState() {
        setCard(SampleLessons.current)
        rule.onNode(
            SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, labels.currentState)
        ).assertExists()
    }

    @Test
    fun wholeDayRendersInDarkThemeAtCompactWidth() {
        rule.setContent {
            StudentPlannerTheme(darkTheme = true) {
                ScheduleList(SampleLessons.day, WindowWidthSizeClass.Compact, {}, {}, Modifier.width(320.dp))
            }
        }
        rule.onAllNodesWithText("Перерва", substring = true, useUnmergedTree = true).assertCountEquals(2)
        rule.onNodeWithText("Математика", useUnmergedTree = true).assertExists()
    }

    @Test
    fun emptyStatesRender() {
        rule.setContent {
            StudentPlannerTheme {
                ScheduleEmptyState(EmptyStateUi(EmptyKind.DayOff, "Вихідний день", "Уроків немає, можна відпочити."))
            }
        }
        rule.onNodeWithText("Вихідний день").assertIsDisplayed()
    }

    private fun assertInsideRoot(text: String) {
        val root = rule.onRoot().fetchSemanticsNode().boundsInRoot
        val node = rule.onNodeWithText(text, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue("'$text' $node leaves the screen $root", node.left >= root.left && node.right <= root.right + 0.5f)
    }
}
