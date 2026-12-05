package com.studentplanner.widget

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.fragment.app.Fragment
import java.time.LocalTime
import java.time.format.DateTimeFormatter

class ScheduleFragment : Fragment(), Refreshable {

    private var currentView: TextView? = null
    private var nextView: TextView? = null
    private var header: TextView? = null

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
        return inflater.inflate(R.layout.fragment_schedule, container, false)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        header = view.findViewById(R.id.schedule_header)
        currentView = view.findViewById(R.id.current_lesson)
        nextView = view.findViewById(R.id.next_lesson)
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val cfg = activity.store.rawConfig
        if (cfg == null) {
            currentView?.text = getString(R.string.no_data)
            nextView?.text = ""
            return
        }
        val schedule = cfg.getAsJsonObject("schedule") ?: return
        val slots = schedule.getAsJsonArray("slots") ?: return
        val now = LocalTime.now()
        val fmt = DateTimeFormatter.ofPattern("HH:mm")

        var current: String? = null
        var next: String? = null

        val subjects = schedule.getAsJsonArray("subjects")
        val subjectNames = subjects?.mapNotNull { it.asJsonObject.get("name")?.asString } ?: emptyList()

        for (i in 0 until slots.size()) {
            val slot = slots[i].asJsonObject
            val start = LocalTime.parse(slot.get("start").asString, fmt)
            val end = LocalTime.parse(slot.get("end").asString, fmt)
            val name = subjectNames.getOrNull(i % subjectNames.size.coerceAtLeast(1)) ?: "Заняття ${i + 1}"
            if (!now.isBefore(start) && now.isBefore(end)) {
                current = "$name  ${slot.get("start").asString}–${slot.get("end").asString}"
            } else if (now.isBefore(start) && next == null) {
                next = "$name  ${slot.get("start").asString}–${slot.get("end").asString}"
            }
        }
        currentView?.text = if (current != null) "Зараз: $current" else "Зараз: вільний час"
        nextView?.text = if (next != null) "Далі: $next" else "Далі: кінець дня"
        header?.text = cfg.getAsJsonObject("profile")?.get("group")?.asString ?: "Розклад"
    }
}
