package com.studentplanner.widget

import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import com.google.android.material.button.MaterialButton
import com.google.android.material.progressindicator.LinearProgressIndicator

/**
 * Update block at the end of the Design settings: a status card (hidden until there
 * is something to say), the version line and the "check for updates" button.
 * Colours come from the theme, so accent, dark and OLED need no extra code.
 */
@SuppressLint("ViewConstructor") // Created only from code.
class UpdateCard(
    context: Context,
    private val lang: String,
    versionLine: View,
    private val onCheck: () -> Unit,
    private val onDownload: (ReleaseInfo) -> Unit,
    private val onInstall: () -> Unit
) : LinearLayout(context) {

    private val card = UiKit.row(context).apply {
        setPadding(px(14), px(14), px(14), px(14))
        visibility = View.GONE
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val checkButton = UiKit.actionButton(context, t("updCheck"), onCheck)

    private var progressBar: LinearProgressIndicator? = null
    private var progressLabel: TextView? = null

    init {
        orientation = VERTICAL
        setPadding(0, px(22), 0, px(12))
        addView(card, matchWrap())
        addView(versionLine, matchWrap())
        addView(
            checkButton,
            LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { gravity = Gravity.CENTER_HORIZONTAL }
        )
    }

    fun render(state: UpdateState) {
        val bar = progressBar
        if (state is UpdateState.Downloading && bar != null) {
            showProgress(bar, state.percent)
            return
        }
        progressBar = null
        progressLabel = null
        card.removeAllViews()
        card.visibility = if (state == UpdateState.Idle) View.GONE else View.VISIBLE
        checkButton.visibility =
            if (state is UpdateState.Downloading || state is UpdateState.ReadyToInstall) View.GONE else View.VISIBLE
        checkButton.isEnabled = state != UpdateState.Checking

        when (state) {
            UpdateState.Idle -> Unit
            UpdateState.Checking -> {
                header("🔄", t("updChecking"))
                card.addView(newProgressBar(), matchWrap(12))
            }
            UpdateState.UpToDate -> header("✅", t("updUpToDate"))
            is UpdateState.Available -> {
                releaseInfo(state.release)
                button(t("updAction")) { onDownload(state.release) }
            }
            is UpdateState.Downloading -> {
                releaseInfo(state.release)
                downloadProgress(state.percent)
            }
            is UpdateState.ReadyToInstall -> {
                releaseInfo(state.release)
                text(t("updReady"))
                button(t("updInstall"), onInstall)
            }
            is UpdateState.Failed -> {
                header("⚠️", t("updErrTitle"))
                text(t(errorKey(state.error)))
                button(t("updRetry")) { state.release?.let(onDownload) ?: onCheck() }
            }
        }
    }

    private fun errorKey(error: UpdateError): String = when (error) {
        UpdateError.CHECK -> "updErrCheck"
        UpdateError.DOWNLOAD -> "updErrDownload"
        UpdateError.INVALID_FILE -> "updErrInvalid"
        UpdateError.INSTALL -> "updErrInstall"
    }

    private fun releaseInfo(release: ReleaseInfo) {
        header("⬆️", t("updAvailable", release.version.removePrefix("v").removePrefix("V")))
        text(release.notes.ifBlank { t("updNoNotes") })
    }

    private fun header(icon: String, title: String) {
        card.addView(UiKit.sectionHeader(context, icon, title, UiKit.accent(context)), matchWrap())
    }

    private fun text(value: String) {
        card.addView(UiKit.label(context, value, 13f, UiKit.secondary(context)), matchWrap(8))
    }

    private fun button(label: String, onClick: () -> Unit) {
        card.addView(MaterialButton(context, null, R.attr.spButtonPrimaryStyle).apply {
            text = label
            setOnClickListener { onClick() }
        }, matchWrap(12))
    }

    private fun newProgressBar() = LinearProgressIndicator(context).apply {
        isIndeterminate = true
        setIndicatorColor(UiKit.accent(context))
        trackColor = UiKit.surface(context)
        trackCornerRadius = px(3)
        trackThickness = px(6)
    }

    private fun downloadProgress(percent: Int?) {
        val label = UiKit.label(context, "", 13f, UiKit.accent(context), bold = true)
        label.gravity = Gravity.CENTER
        // The percentage changes many times; announcing each one would be noise.
        label.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_NONE
        val bar = newProgressBar()
        progressLabel = label
        progressBar = bar
        showProgress(bar, percent)
        card.addView(label, matchWrap(12))
        card.addView(bar, matchWrap(8))
    }

    private fun showProgress(bar: LinearProgressIndicator, percent: Int?) {
        if (percent == null) {
            progressLabel?.text = t("updDownloading")
            return
        }
        progressLabel?.text = t("updDownloadingPercent", percent)
        if (bar.isIndeterminate) bar.isIndeterminate = false
        bar.setProgressCompat(percent, false)
    }

    private fun t(key: String, vararg args: Any?): String = AppStrings.t(lang, key, *args)

    private fun px(value: Int): Int = UiKit.dp(context, value)

    private fun matchWrap(topMargin: Int = 0): LayoutParams =
        LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { this.topMargin = px(topMargin) }
}
