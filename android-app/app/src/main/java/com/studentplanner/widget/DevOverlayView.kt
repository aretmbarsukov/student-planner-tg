package com.studentplanner.widget

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Draws the dev feature flags over a whole screen: an 8dp grid, outlines of every
 * view, and the "dev flags on" reminder badge. Never takes touches or focus and is
 * hidden from accessibility services.
 *
 * Redraw loop safety: outline rectangles are collected in ViewTreeObserver
 * callbacks (global layout, scroll), never in onDraw, and onDraw never calls
 * invalidate(). A redraw is requested at most once per frame through
 * [invalidatePending]; the overlay's own drawing does not trigger layout, so
 * it cannot re-trigger the listeners. Listeners are attached only while the
 * outlines flag is on.
 */
@SuppressLint("ViewConstructor")
class DevOverlayView(context: Context) : View(context) {

    private var flags = DevFlags()
    private var outlineRects: List<RectF> = emptyList()
    private var invalidatePending = false
    private var treeListenersOn = false
    private var unsubscribeFlags: (() -> Unit)? = null
    private val location = IntArray(2)
    private val ownLocation = IntArray(2)

    private val density = resources.displayMetrics.density
    private val gridStep = 8f * density
    private val gridPaint = Paint().apply {
        color = Color.argb(36, 255, 0, 102)
        strokeWidth = 1f
    }
    private val outlinePaint = Paint().apply {
        style = Paint.Style.STROKE
        color = Color.argb(115, 0, 153, 255)
        strokeWidth = 1f
    }
    private val badgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(0xF5, 0x9E, 0x0B) }
    private val badgeTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.rgb(0x11, 0x11, 0x11)
        textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 11f, resources.displayMetrics)
        typeface = Typeface.DEFAULT_BOLD
    }
    private val badgeRect = RectF()

    private val layoutListener = ViewTreeObserver.OnGlobalLayoutListener { onTreeChanged() }
    private val scrollListener = ViewTreeObserver.OnScrollChangedListener { onTreeChanged() }

    init {
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        setWillNotDraw(false)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        unsubscribeFlags = DevTools.onFlagsChanged { post { applyFlags(DevTools.flags(context)) } }
        applyFlags(DevTools.flags(context))
    }

    override fun onDetachedFromWindow() {
        unsubscribeFlags?.invoke()
        unsubscribeFlags = null
        setTreeListeners(false)
        super.onDetachedFromWindow()
    }

    // Never intercept touches, even if a parent dispatches them here.
    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: android.view.MotionEvent?): Boolean = false

    fun applyFlags(next: DevFlags) {
        flags = next
        // A GONE view never draws, so a pending marker could otherwise stay stuck.
        invalidatePending = false
        visibility = if (next.anyOn) VISIBLE else GONE
        setTreeListeners(next.outlines)
        if (next.outlines) collectOutlines() else outlineRects = emptyList()
        requestRedraw()
    }

    private fun setTreeListeners(on: Boolean) {
        if (on == treeListenersOn) return
        val observer = rootView?.viewTreeObserver ?: return
        if (!observer.isAlive) return
        if (on) {
            observer.addOnGlobalLayoutListener(layoutListener)
            observer.addOnScrollChangedListener(scrollListener)
        } else {
            observer.removeOnGlobalLayoutListener(layoutListener)
            observer.removeOnScrollChangedListener(scrollListener)
        }
        treeListenersOn = on
    }

    private fun onTreeChanged() {
        if (!flags.outlines) return
        collectOutlines()
        requestRedraw()
    }

    /** At most one pending redraw; cleared when the frame is drawn. */
    private fun requestRedraw() {
        if (invalidatePending) return
        invalidatePending = true
        postInvalidateOnAnimation()
    }

    private fun collectOutlines() {
        val content = (parent as? ViewGroup)?.findViewById<View>(android.R.id.content) ?: return
        getLocationInWindow(ownLocation)
        val rects = ArrayList<RectF>(256)
        fun walk(view: View) {
            if (rects.size >= MAX_OUTLINES || view.visibility != VISIBLE || view === this) return
            if (view.width > 0 && view.height > 0) {
                view.getLocationInWindow(location)
                val left = (location[0] - ownLocation[0]).toFloat()
                val top = (location[1] - ownLocation[1]).toFloat()
                rects.add(RectF(left + 0.5f, top + 0.5f, left + view.width - 0.5f, top + view.height - 0.5f))
            }
            if (view is ViewGroup) for (i in 0 until view.childCount) walk(view.getChildAt(i))
        }
        walk(content)
        outlineRects = rects
    }

    override fun onDraw(canvas: Canvas) {
        invalidatePending = false
        if (flags.grid) {
            var x = 0f
            while (x <= width) { canvas.drawLine(x, 0f, x, height.toFloat(), gridPaint); x += gridStep }
            var y = 0f
            while (y <= height) { canvas.drawLine(0f, y, width.toFloat(), y, gridPaint); y += gridStep }
        }
        if (flags.outlines) outlineRects.forEach { canvas.drawRect(it, outlinePaint) }
        flags.badge()?.let { drawBadge(canvas, it) }
    }

    private fun drawBadge(canvas: Canvas, text: String) {
        val insets = ViewCompat.getRootWindowInsets(this)
        val topInset = insets?.getInsets(WindowInsetsCompat.Type.statusBars())?.top ?: 0
        val padX = 10f * density
        val textWidth = badgeTextPaint.measureText(text)
        val height = badgeTextPaint.textSize + 8f * density
        val top = topInset + 6f * density
        val left = (width - textWidth) / 2f - padX
        badgeRect.set(left, top, left + textWidth + padX * 2, top + height)
        canvas.drawRoundRect(badgeRect, height / 2, height / 2, badgePaint)
        val baseline = badgeRect.centerY() - (badgeTextPaint.descent() + badgeTextPaint.ascent()) / 2
        canvas.drawText(text, badgeRect.left + padX, baseline, badgeTextPaint)
    }

    companion object {
        private const val MAX_OUTLINES = 3000

        /** Adds the overlay to the activity window once; later calls only refresh it. */
        fun attach(activity: Activity) {
            val decor = activity.window?.decorView as? FrameLayout ?: return
            val existing = decor.findViewWithTag<DevOverlayView>(TAG)
            if (existing != null) {
                existing.applyFlags(DevTools.flags(activity))
                existing.bringToFront()
                return
            }
            val flags = DevTools.flags(activity)
            if (!flags.anyOn) {
                // Lazily attach later, when a flag turns on while this screen is open.
                // The tag only marks that a listener is registered; its value is never invoked from here.
                if (decor.getTag(R.id.sp_dev_overlay_listener) == null) {
                    val unsubscribe = DevTools.onFlagsChanged {
                        decor.post { if (DevTools.flags(activity).anyOn) attach(activity) }
                    }
                    decor.setTag(R.id.sp_dev_overlay_listener, unsubscribe)
                    decor.addOnAttachStateChangeListener(object : OnAttachStateChangeListener {
                        override fun onViewAttachedToWindow(v: View) = Unit
                        override fun onViewDetachedFromWindow(v: View) {
                            unsubscribe()
                            decor.setTag(R.id.sp_dev_overlay_listener, null)
                        }
                    })
                }
                return
            }
            decor.addView(DevOverlayView(activity).apply { tag = TAG }, FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ))
        }

        private const val TAG = "sp_dev_overlay"
    }
}
