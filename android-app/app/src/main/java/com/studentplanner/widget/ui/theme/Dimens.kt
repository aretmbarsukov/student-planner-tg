package com.studentplanner.widget.ui.theme

import androidx.compose.ui.unit.dp

/** Spacing, radii and sizes on the 8dp grid (4dp half-step). Text sizes live in Type.kt, in sp. */
object Dimens {
    val SpaceXxs = 4.dp
    val SpaceXs = 8.dp
    val SpaceS = 12.dp
    val SpaceM = 16.dp
    val SpaceL = 24.dp
    val SpaceXl = 32.dp

    val RadiusS = 8.dp
    val RadiusM = 12.dp
    val RadiusL = 16.dp
    val RadiusXl = 24.dp

    /** Minimum touch target (Material / WCAG 2.5.5). */
    val TouchTarget = 48.dp
    val IconS = 16.dp
    val IconM = 24.dp
    val IconXl = 48.dp

    val AccentBar = 4.dp
    val BorderThin = 1.dp
    val BorderStrong = 2.dp
    val ElevationCard = 2.dp

    /** Cards never grow wider than this on tablets, so lines stay readable. */
    val ContentMaxWidth = 840.dp
}
