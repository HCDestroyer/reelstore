package net.reelstore.player.ui

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import net.reelstore.player.R
import android.view.View
import android.view.animation.LinearInterpolator

/**
 * What a screen with nothing to show displays: never plain black. It drifts slowly (also so a static image does not burn
 * into an OLED panel) and says why there is nothing: no server, offline, downloading...
 */
class ScreensaverView(context: Context) : View(context) {
    var message: String = ""
        set(value) {
            field = value
            invalidate()
        }
    private val d = context.resources.displayMetrics.density
    private val title = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 40 * d
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
    }
    private val sub = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(160, 255, 255, 255)
        textSize = 16 * d
        textAlign = Paint.Align.CENTER
    }
    private val logo = BitmapFactory.decodeResource(resources, R.drawable.logo_symbol)
    private val logoPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val logoBox = RectF()
    private var phase = 0f
    private val animator = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 90_000
        repeatCount = ValueAnimator.INFINITE
        interpolator = LinearInterpolator()
        addUpdateListener {
            phase = it.animatedValue as Float
            invalidate()
        }
    }

    init {
        setBackgroundColor(Color.BLACK)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        animator.start()
    }

    override fun onDetachedFromWindow() {
        animator.cancel()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val t = (phase * 2 * Math.PI).toFloat()
        val cx = width / 2f + Math.sin(t.toDouble()).toFloat() * width * 0.12f
        val cy = height / 2f + Math.sin(2.0 * t).toFloat() * height * 0.10f
        if (logo != null) {
            val size = 104 * d
            logoBox.set(cx - size / 2, cy - 52 * d - size, cx + size / 2, cy - 52 * d)
            canvas.drawBitmap(logo, null, logoBox, logoPaint)
        }
        canvas.drawText("ReelStore", cx, cy, title)
        canvas.drawText(message, cx, cy + 32 * d, sub)
    }
}

/** Position dots at the foot of the screen. */
class DotsView(context: Context) : View(context) {
    private val d = context.resources.displayMetrics.density
    private val on = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
    private val off = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(90, 255, 255, 255) }
    private var count = 0
    private var index = 0

    fun set(index: Int, count: Int) {
        this.index = index
        this.count = count
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        if (count <= 1) return
        val shown = minOf(count, 30)
        val step = 16 * d
        val x0 = (width - (shown - 1) * step) / 2f
        for (i in 0 until shown) canvas.drawCircle(x0 + i * step, height / 2f, 4 * d, if (i == index % shown) on else off)
    }
}
