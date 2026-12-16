package com.studentplanner.widget

/** The strip above the tabs that announces an update. Its close button hides it per version. */
internal object UpdateBanner {
    /** The release a state is about, while there is still something to do with it. */
    fun releaseOf(state: UpdateState): ReleaseInfo? = when (state) {
        is UpdateState.Available -> state.release
        is UpdateState.Downloading -> state.release
        is UpdateState.ReadyToInstall -> state.release
        else -> null
    }

    /** The strip's text, or null while it stays hidden. */
    fun text(state: UpdateState, lang: String?, hiddenVersion: String?): String? {
        val release = releaseOf(state) ?: return null
        if (release.version == hiddenVersion) return null
        return when (state) {
            is UpdateState.Available ->
                ExtraStrings.t(lang, "updBanner", release.version.removePrefix("v").removePrefix("V"))
            is UpdateState.Downloading -> state.percent
                ?.let { ExtraStrings.t(lang, "updBannerDownloadingPercent", it) }
                ?: ExtraStrings.t(lang, "updBannerDownloading")
            is UpdateState.ReadyToInstall -> ExtraStrings.t(lang, "updBannerReady")
            else -> null
        }
    }
}
