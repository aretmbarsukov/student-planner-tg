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
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import androidx.core.graphics.ColorUtils

/**
 * Draws the widget surface so the user-selected corner radius, background style
 * (clean / glow) and accent colour all work on the Android home screen, exactly
 * like the iOS widget's `bgStyle` and `cardRadius` settings.
 */
object WidgetBackground {

    fun radiusDp(radiusId: String): Float = when (radiusId) {
        "sharp" -> 8f
        "pill" -> 20f
        else -> 14f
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
        val radius = minOf(radiusDp(radiusId), minOf(widthDp, heightDp) / 2f) * density
        val rect = RectF(0f, 0f, width.toFloat(), height.toFloat())
        val path = Path().apply { addRoundRect(rect, radius, radius, Path.Direction.CW) }

        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = parse(palette.background) }
        canvas.drawPath(path, paint)

        val hasPhoto = imageUri.isNotBlank() && drawPhoto(context, canvas, path, rect, imageUri, palette)
        val cleanBackground = palette.isMinimal || style == "clean"
        if (!hasPhoto && cleanBackground) {
            canvas.save()
            canvas.clipPath(path)
            val strips = 24
            val stripHeight = height.toFloat() / strips
            val maxAlpha = if (palette.isDark) .08f else .10f
            for (index in 0 until strips) {
                val opacity = (kotlin.math.sin(index.toDouble() / (strips - 1) * Math.PI) * maxAlpha * 255).toInt()
                if (opacity <= 0) continue
                val stripPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = ColorUtils.setAlphaComponent(parse(palette.bg2), opacity)
                }
                canvas.drawRect(0f, index * stripHeight, width.toFloat(), (index + 1) * stripHeight + 1f, stripPaint)
            }
            canvas.restore()
        } else if (!hasPhoto) {
            canvas.save()
            canvas.clipPath(path)
            val light = !palette.isDark
            drawGlow(canvas, width * 0.14f, height * 0.08f, minOf(width, height) * 0.58f, parse(palette.glow), if (light) 51 else 66)
            drawGlow(canvas, width * 0.88f, height * 0.18f, minOf(width, height) * 0.52f, parse(palette.accent), if (light) 33 else 51)
            drawGlow(canvas, width * 0.52f, height * 1.02f, minOf(width, height) * 0.66f, parse(palette.night), if (light) 26 else 46)
            drawDots(canvas, width, height, palette, density)
            canvas.restore()
        }

        if (height > 40) {
            val border = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                this.style = Paint.Style.STROKE
                strokeWidth = density
                color = parse(palette.border)
            }
            canvas.drawPath(path, border)
        }
        return bitmap
    }

    fun cardBitmap(
        context: Context,
        widthDp: Int,
        heightDp: Int,
        palette: ThemePalette,
        radiusId: String,
        fill: String = palette.card
    ): Bitmap {
        val density = context.resources.displayMetrics.density.coerceAtMost(1.5f)
        val width = (widthDp * density).toInt().coerceAtLeast(1)
        val height = (heightDp * density).toInt().coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val radius = minOf(radiusDp(radiusId), minOf(widthDp, heightDp) / 2f) * density
        val rect = RectF(.5f * density, .5f * density, width - .5f * density, height - .5f * density)
        val path = Path().apply { addRoundRect(rect, radius, radius, Path.Direction.CW) }
        val surface = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = parse(fill) }
        canvas.drawPath(path, surface)

        val border = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = density
            color = parse(palette.border)
        }
        canvas.drawPath(path, border)

        if (palette.glassLine != "#00000000") {
            val inset = 1f * density
            val highlight = Path().apply {
                addRoundRect(
                    RectF(rect.left + inset, rect.top + inset, rect.right - inset, rect.bottom - inset),
                    (radius - inset).coerceAtLeast(0f),
                    (radius - inset).coerceAtLeast(0f),
                    Path.Direction.CW
                )
            }
            val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = .55f * density
                color = parse(palette.glassLine)
            }
            canvas.drawPath(highlight, line)
        }
        return bitmap
    }

    fun progressRing(
        context: Context,
        sizeDp: Int,
        progress: Float,
        ringColor: String,
        track: String,
        label: String,
        sublabel: String,
        textColor: String,
        mutedColor: String
    ): Bitmap {
        val density = context.resources.displayMetrics.density
        val size = (sizeDp * density).toInt().coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val stroke = 3.2f * density
        val inset = stroke / 2f + density
        val ring = RectF(inset, inset, size - inset, size - inset)
        val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = stroke
            strokeCap = Paint.Cap.ROUND
            color = parse(track)
        }
        canvas.drawArc(ring, 0f, 360f, false, trackPaint)
        val progressPaint = Paint(trackPaint).apply { this.color = parse(ringColor) }
        canvas.drawArc(ring, -90f, 360f * progress.coerceIn(0f, 1f), false, progressPaint)

        val valuePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = parse(textColor)
            textAlign = Paint.Align.CENTER
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            textSize = size * .29f
        }
        val valueY = size * .49f - (valuePaint.descent() + valuePaint.ascent()) / 2f
        canvas.drawText(label, size / 2f, valueY, valuePaint)

        val unitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = parse(mutedColor)
            textAlign = Paint.Align.CENTER
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            textSize = size * .14f
        }
        val unitY = size * .74f - (unitPaint.descent() + unitPaint.ascent()) / 2f
        canvas.drawText(sublabel, size / 2f, unitY, unitPaint)
        return bitmap
    }

    /** The last decoded photo, by uri and sample size. One entry: a widget shows one photo. */
    @Volatile
    private var photoCache: Pair<String, Bitmap>? = null

    /** The person's photo decoded for [widthPx] x [heightPx], shared with drawPhoto's cache. */
    fun cachedPhoto(context: Context, imageUri: String, widthPx: Int, heightPx: Int): Bitmap? = try {
        val cacheKey = "$imageUri#${widthPx}x$heightPx"
        photoCache?.takeIf { it.first == cacheKey }?.second
            ?: decodePhoto(context, Uri.parse(imageUri), widthPx, heightPx)?.also { photoCache = cacheKey to it }
    } catch (_: Exception) {
        null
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
            val targetWidth = destination.width().toInt().coerceAtLeast(1)
            val targetHeight = destination.height().toInt().coerceAtLeast(1)
            val cacheKey = "$imageUri#${targetWidth}x$targetHeight"
            // Every redraw (each lesson change, each app start) used to decode the photo twice.
            val bitmap = photoCache?.takeIf { it.first == cacheKey }?.second
                ?: decodePhoto(context, uri, targetWidth, targetHeight)?.also { photoCache = cacheKey to it }
                ?: return false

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
            }
            true
        } catch (error: Exception) {
            DevTools.warn("WidgetBackground", "Unable to load custom background image", error)
            false
        }
    }

    private fun decodePhoto(context: Context, uri: Uri, targetWidth: Int, targetHeight: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        val sampleSize = maxOf(1, minOf(bounds.outWidth / targetWidth, bounds.outHeight / targetHeight))
        return context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.RGB_565
            })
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

    private fun drawDots(canvas: Canvas, width: Int, height: Int, palette: ThemePalette, density: Float) {
        val dotColor = if (palette.isDark) ColorUtils.setAlphaComponent(Color.WHITE, 9)
        else ColorUtils.setAlphaComponent(parse(palette.primaryText), 12)
        val step = maxOf(9f * density, width / 16f)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = dotColor }
        var x = step / 2
        while (x < width) {
            var y = step / 2
            while (y < height) {
                canvas.drawCircle(x, y, 1.15f * density, paint)
                y += step
            }
            x += step
        }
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
            cornerRadius = radiusDp
        }
}
