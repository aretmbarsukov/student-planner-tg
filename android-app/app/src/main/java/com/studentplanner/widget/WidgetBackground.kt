package com.studentplanner.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.util.Log
import androidx.core.graphics.ColorUtils

/**
 * Draws the widget surface so the user-selected corner radius, background style
 * (clean / glow) and accent colour all work on the Android home screen, exactly
 * like the iOS widget's `bgStyle` and `cardRadius` settings.
 */
object WidgetBackground {

    fun radiusDp(radiusId: String): Float = when (radiusId) {
        "sharp" -> 8f
        "pill" -> 26f
        else -> 16f
    }

    fun bitmap(
        context: Context,
        widthDp: Int,
        heightDp: Int,
        palette: ThemePalette,
        style: String,
        radiusId: String,
        imageUri: String = ""
    ): Bitmap {
        val density = context.resources.displayMetrics.density
        val width = ((widthDp.coerceIn(60, 500)) * density).toInt().coerceAtLeast(1)
        val height = ((heightDp.coerceIn(60, 800)) * density).toInt().coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val radius = radiusDp(radiusId) * density
        val rect = RectF(0f, 0f, width.toFloat(), height.toFloat())
        val path = Path().apply { addRoundRect(rect, radius, radius, Path.Direction.CW) }

        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = parse(palette.background)
        canvas.drawPath(path, paint)

        val hasPhoto = imageUri.isNotBlank() && drawPhoto(context, canvas, path, rect, imageUri, palette)
        if (!hasPhoto && style == "glow") {
            canvas.save()
            canvas.clipPath(path)
            val accent = parse(palette.accent)
            drawGlow(canvas, width * 0.1f, height * 0.05f, maxOf(width, height) * 0.62f, accent, 70)
            drawGlow(canvas, width * 0.95f, height * 0.95f, maxOf(width, height) * 0.55f, accent, 55)
            canvas.restore()
        }

        if (height > 40) {
            val border = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                this.style = Paint.Style.STROKE
                strokeWidth = 1f * density
                color = parse(palette.border)
            }
            canvas.drawPath(path, border)
        }
        return bitmap
    }

    private fun drawPhoto(
        context: Context,
        canvas: Canvas,
        clipPath: Path,
        destination: RectF,
        imageUri: String,
        palette: ThemePalette
    ): Boolean {
        return try {
            val uri = Uri.parse(imageUri)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return false

            val targetWidth = destination.width().toInt().coerceAtLeast(1)
            val targetHeight = destination.height().toInt().coerceAtLeast(1)
            val sampleSize = maxOf(
                1,
                minOf(bounds.outWidth / targetWidth, bounds.outHeight / targetHeight)
            )
            val bitmap = context.contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply {
                    inSampleSize = sampleSize
                    inPreferredConfig = Bitmap.Config.RGB_565
                })
            } ?: return false

            canvas.save()
            try {
                canvas.clipPath(clipPath)
                val sourceAspect = bitmap.width.toFloat() / bitmap.height
                val destinationAspect = destination.width() / destination.height()
                val source = if (sourceAspect > destinationAspect) {
                    val cropWidth = bitmap.height * destinationAspect
                    val left = (bitmap.width - cropWidth) / 2f
                    Rect(left.toInt(), 0, (left + cropWidth).toInt(), bitmap.height)
                } else {
                    val cropHeight = bitmap.width / destinationAspect
                    val top = (bitmap.height - cropHeight) / 2f
                    Rect(0, top.toInt(), bitmap.width, (top + cropHeight).toInt())
                }
                canvas.drawBitmap(bitmap, source, destination, Paint(Paint.ANTI_ALIAS_FLAG))
                val tint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = ColorUtils.setAlphaComponent(parse(palette.background), 150)
                }
                canvas.drawPath(clipPath, tint)
            } finally {
                canvas.restore()
                bitmap.recycle()
            }
            true
        } catch (error: Exception) {
            Log.w("WidgetBackground", "Unable to load custom background image", error)
            false
        }
    }

    private fun drawGlow(canvas: Canvas, cx: Float, cy: Float, radius: Float, color: Int, alpha: Int) {
        if (radius <= 0f) return
        val glowColor = Color.argb(
            alpha,
            Color.red(color),
            Color.green(color),
            Color.blue(color)
        )
        val transparent = Color.argb(0, Color.red(color), Color.green(color), Color.blue(color))
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = RadialGradient(cx, cy, radius, glowColor, transparent, Shader.TileMode.CLAMP)
        }
        canvas.drawCircle(cx, cy, radius, paint)
    }

    fun parse(hex: String): Int = try {
        Color.parseColor(hex)
    } catch (_: Exception) {
        Color.BLACK
    }

    /** Rounded card background used by in-app previews. */
    fun cardDrawable(colorHex: String, radiusDp: Float): GradientDrawable =
        GradientDrawable().apply {
            setColor(parse(colorHex))
            cornerRadius = radiusDp * 3f
        }
}
