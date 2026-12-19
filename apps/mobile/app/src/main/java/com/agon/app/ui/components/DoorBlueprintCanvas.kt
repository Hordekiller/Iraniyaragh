package com.agon.app.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.agon.app.data.CustomDoorType
import com.agon.app.data.DoorOpeningDirection
import com.agon.app.data.remote.doorCm
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme

@Composable
fun DoorBlueprintCanvas(
    doorType: CustomDoorType,
    widthMm: Int,
    heightMm: Int,
    profileColorHex: Long,
    glassTintHex: Long,
    isFlutedGlass: Boolean,
    openingDirection: DoorOpeningDirection,
    modifier: Modifier = Modifier,
) {
    val brandColors = IraniyaraghTheme.brandColors
    val dimLineColor = MaterialTheme.colorScheme.primary
    val profileColor = Color(profileColorHex)
    val glassColor = Color(glassTintHex)

    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, brandColors.cardBorder),
    ) {
        Column(
            modifier = Modifier.padding(IraniyaraghSpacing.lg),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "نقشه ابعادی زنده (${doorType.titleFa})",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = "${widthMm.doorCm()} × ${heightMm.doorCm()} سانتی‌متر",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                )
            }

            Spacer(Modifier.height(IraniyaraghSpacing.md))

            Canvas(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(210.dp)
            ) {
                val safeW = widthMm.coerceAtLeast(1).toFloat()
                val safeH = heightMm.coerceAtLeast(1).toFloat()
                val aspect = safeW / safeH

                val maxDrawH = size.height * 0.78f
                val maxDrawW = size.width * 0.65f
                var doorH = maxDrawH
                var doorW = doorH * aspect
                if (doorW > maxDrawW) {
                    doorW = maxDrawW
                    doorH = doorW / aspect
                }

                val left = (size.width - doorW) / 2f
                val top = (size.height - doorH) / 2f
                val frameThickness = if (doorType == CustomDoorType.FRAMELEX) 6.dp.toPx() else 12.dp.toPx()

                // Glass fill
                drawRect(
                    color = glassColor.copy(alpha = 0.42f),
                    topLeft = Offset(left, top),
                    size = Size(doorW, doorH),
                )

                // Fluted vertical lines if fluted glass selected
                if (isFlutedGlass) {
                    val step = 7.dp.toPx()
                    var x = left + frameThickness
                    while (x < left + doorW - frameThickness) {
                        drawLine(
                            color = Color.White.copy(alpha = 0.4f),
                            start = Offset(x, top + frameThickness),
                            end = Offset(x, top + doorH - frameThickness),
                            strokeWidth = 1.5.dp.toPx(),
                        )
                        x += step
                    }
                }

                // Aluminum profile perimeter
                drawRect(
                    color = profileColor,
                    topLeft = Offset(left, top),
                    size = Size(doorW, doorH),
                    style = Stroke(width = frameThickness),
                )

                // Inner architectural shadow line
                drawRect(
                    color = Color.White.copy(alpha = 0.25f),
                    topLeft = Offset(left + frameThickness / 2f, top + frameThickness / 2f),
                    size = Size(doorW - frameThickness, doorH - frameThickness),
                    style = Stroke(width = 1.dp.toPx()),
                )

                // Architectural opening direction dashed triangles
                val dash = PathEffect.dashPathEffect(floatArrayOf(10f, 8f), 0f)
                when (openingDirection) {
                    DoorOpeningDirection.RIGHT -> {
                        drawLine(dimLineColor, Offset(left + doorW, top), Offset(left, top + doorH / 2f), strokeWidth = 1.6.dp.toPx(), pathEffect = dash)
                        drawLine(dimLineColor, Offset(left + doorW, top + doorH), Offset(left, top + doorH / 2f), strokeWidth = 1.6.dp.toPx(), pathEffect = dash)
                    }
                    DoorOpeningDirection.LEFT -> {
                        drawLine(dimLineColor, Offset(left, top), Offset(left + doorW, top + doorH / 2f), strokeWidth = 1.6.dp.toPx(), pathEffect = dash)
                        drawLine(dimLineColor, Offset(left, top + doorH), Offset(left + doorW, top + doorH / 2f), strokeWidth = 1.6.dp.toPx(), pathEffect = dash)
                    }
                    DoorOpeningDirection.TOP_LIFT -> {
                        drawLine(dimLineColor, Offset(left, top), Offset(left + doorW / 2f, top + doorH), strokeWidth = 1.6.dp.toPx(), pathEffect = dash)
                        drawLine(dimLineColor, Offset(left + doorW, top), Offset(left + doorW / 2f, top + doorH), strokeWidth = 1.6.dp.toPx(), pathEffect = dash)
                    }
                    DoorOpeningDirection.FIXED -> Unit
                }

                // Dimension callout lines (Top width & Left height)
                val dimOffset = 14.dp.toPx()
                // Width dimension line
                drawLine(
                    color = dimLineColor,
                    start = Offset(left, top - dimOffset),
                    end = Offset(left + doorW, top - dimOffset),
                    strokeWidth = 1.4.dp.toPx(),
                )
                drawLine(dimLineColor, Offset(left, top - dimOffset - 5f), Offset(left, top - dimOffset + 5f), strokeWidth = 1.4.dp.toPx())
                drawLine(dimLineColor, Offset(left + doorW, top - dimOffset - 5f), Offset(left + doorW, top - dimOffset + 5f), strokeWidth = 1.4.dp.toPx())

                // Height dimension line
                drawLine(
                    color = dimLineColor,
                    start = Offset(left - dimOffset, top),
                    end = Offset(left - dimOffset, top + doorH),
                    strokeWidth = 1.4.dp.toPx(),
                )
                drawLine(dimLineColor, Offset(left - dimOffset - 5f, top), Offset(left - dimOffset + 5f, top), strokeWidth = 1.4.dp.toPx())
                drawLine(dimLineColor, Offset(left - dimOffset - 5f, top + doorH), Offset(left - dimOffset + 5f, top + doorH), strokeWidth = 1.4.dp.toPx())
            }

            Spacer(Modifier.height(IraniyaraghSpacing.sm))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                Text(
                    text = "عرض: ${widthMm.doorCm()} سانتی‌متر",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    text = "ارتفاع: ${heightMm.doorCm()} سانتی‌متر",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    text = openingDirection.labelFa,
                    style = MaterialTheme.typography.labelMedium,
                    color = brandColors.bronze,
                )
            }
        }
    }
}
