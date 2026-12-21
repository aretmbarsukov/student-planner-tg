package com.studentplanner.widget.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Shapes
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * M3 shape scale. [cardRadius] follows the app's "Corner radius" setting (8/12/16/22);
 * the other steps keep their M3 proportions to it.
 */
fun appShapes(cardRadius: Dp = Dimens.RadiusL): Shapes = Shapes(
    extraSmall = RoundedCornerShape(4.dp),
    small = RoundedCornerShape(Dimens.RadiusS),
    medium = RoundedCornerShape(cardRadius),
    large = RoundedCornerShape(cardRadius + 4.dp),
    extraLarge = RoundedCornerShape(cardRadius + 12.dp)
)
