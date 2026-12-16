package com.studentplanner.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateBannerTest {
    private val release = ReleaseInfo("v1.3.0", "", null)

    @Test
    fun closedStripStaysHiddenInEveryStepOfThatUpdate() {
        val hidden = release.version
        assertNull(UpdateBanner.text(UpdateState.Available(release), "uk", hidden))
        assertNull(UpdateBanner.text(UpdateState.Downloading(release, 40), "uk", hidden))
        assertNull(UpdateBanner.text(UpdateState.ReadyToInstall(release), "uk", hidden))
    }

    @Test
    fun closingRemembersTheVersionInEveryStep() {
        assertEquals("v1.3.0", UpdateBanner.releaseOf(UpdateState.Available(release))?.version)
        assertEquals("v1.3.0", UpdateBanner.releaseOf(UpdateState.Downloading(release, null))?.version)
        assertEquals("v1.3.0", UpdateBanner.releaseOf(UpdateState.ReadyToInstall(release))?.version)
    }

    @Test
    fun aNewerVersionShowsTheStripAgain() {
        val text = UpdateBanner.text(UpdateState.Available(ReleaseInfo("v1.4.0", "", null)), "uk", "v1.3.0")
        assertNotNull(text)
        assertTrue(text!!.contains("1.4.0"))
    }

    @Test
    fun textFollowsTheStep() {
        val available = UpdateBanner.text(UpdateState.Available(release), "uk", null)!!
        assertTrue(available.contains("1.3.0") && !available.contains("v1.3.0"))
        assertTrue(UpdateBanner.text(UpdateState.Downloading(release, 40), "uk", null)!!.contains("40"))
        assertEquals(
            ExtraStrings.t("uk", "updBannerReady"),
            UpdateBanner.text(UpdateState.ReadyToInstall(release), "uk", null)
        )
    }

    @Test
    fun noStripWithoutAnUpdate() {
        listOf(
            UpdateState.Idle,
            UpdateState.Checking,
            UpdateState.UpToDate,
            UpdateState.Failed(UpdateError.INSTALL, release)
        ).forEach { assertNull(it.toString(), UpdateBanner.text(it, "uk", null)) }
    }
}
