package com.studentplanner.widget

import android.graphics.Paint
import android.graphics.Typeface
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton
import com.google.android.material.textfield.TextInputEditText
import java.time.LocalDate

class TasksFragment : Fragment(), Refreshable {

    private var list: RecyclerView? = null
    private var header: TextView? = null
    private var summary: TextView? = null
    private var emptyView: TextView? = null
    private val tasks = mutableListOf<TaskItem>()

    // The fragment outlives its views on the back stack: drop them so a late refresh
    // does not touch a dead layout or keep it in memory.
    override fun onDestroyView() {
        list = null
        header = null
        summary = null
        emptyView = null
        super.onDestroyView()
    }

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
        inflater.inflate(R.layout.fragment_tasks, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        list = view.findViewById(R.id.tasks_list)
        header = view.findViewById(R.id.tasks_header)
        summary = view.findViewById(R.id.tasks_summary)
        emptyView = view.findViewById(R.id.tasks_empty)
        list?.layoutManager = LinearLayoutManager(requireContext())
        view.findViewById<ExtendedFloatingActionButton>(R.id.fab_add_task)
            .setOnClickListener { showTaskDialog(null) }
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val store = activity.store
        val lang = store.language
        tasks.clear()
        tasks.addAll(
            store.getTasks().sortedWith(
                compareBy<TaskItem>({ it.done }, { it.due ?: "9999-12-31" }, { it.dueTime ?: "99:99" })
            )
        )
        header?.text = AppStrings.t(lang, "tabTasks")
        emptyView?.text = ExtraStrings.t(lang, "tasksEmptyHint")
        view?.findViewById<ExtendedFloatingActionButton>(R.id.fab_add_task)?.text = ExtraStrings.t(lang, "tasksAddButton")
        val stats = ScheduleEngine.weekStats(store)
        summary?.text = "${AppStrings.t(lang, "statsTasksDone")}: ${stats.doneThisWeek}/${stats.taskGoal} · " +
            "${AppStrings.t(lang, "taskDeleteHint")}"
        emptyView?.visibility = if (tasks.isEmpty()) View.VISIBLE else View.GONE
        list?.visibility = if (tasks.isEmpty()) View.GONE else View.VISIBLE

        list?.adapter = object : RecyclerView.Adapter<VH>() {
            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
                val row = LinearLayout(parent.context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(dp(14), dp(12), dp(14), dp(12))
                    background = UiStyle.cardBackground(parent.context)
                    UiStyle.pressable(this)
                }
                val marker = TextView(parent.context).apply {
                    textSize = 18f
                    setPadding(0, 0, dp(12), 0)
                }
                val info = LinearLayout(parent.context).apply { orientation = LinearLayout.VERTICAL }
                val title = TextView(parent.context).apply {
                    textSize = 16f
                    setTypeface(typeface, Typeface.BOLD)
                    setTextColor(onSurfaceColor())
                }
                val details = TextView(parent.context).apply {
                    textSize = 12f
                    setTextColor(secondaryColor())
                }
                info.addView(title)
                info.addView(details)
                val due = TextView(parent.context).apply {
                    textSize = 11f
                    setTextColor(secondaryColor())
                }
                row.addView(marker)
                row.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                row.addView(due)
                val params = RecyclerView.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
                params.bottomMargin = dp(8)
                row.layoutParams = params
                return VH(row, marker, title, details, due)
            }

            override fun getItemCount() = tasks.size

            override fun onBindViewHolder(holder: VH, position: Int) {
                val task = tasks[position]
                holder.marker.text = if (task.done) "✓" else "○"
                holder.marker.setTextColor(if (task.done) secondaryColor() else accentColor())
                holder.title.text = task.title
                holder.title.paintFlags = if (task.done) {
                    holder.title.paintFlags or Paint.STRIKE_THRU_TEXT_FLAG
                } else {
                    holder.title.paintFlags and Paint.STRIKE_THRU_TEXT_FLAG.inv()
                }
                holder.title.setTextColor(if (task.done) secondaryColor() else onSurfaceColor())
                val details = mutableListOf<String>()
                if (!task.subject.isNullOrBlank()) details.add(task.subject!!)
                if (!task.dueTime.isNullOrBlank()) details.add(task.dueTime!!)
                if (task.done) details.add(AppStrings.t(lang, "taskCompleted"))
                holder.details.text = details.joinToString(" · ")
                holder.details.visibility = if (details.isEmpty()) View.GONE else View.VISIBLE
                holder.due.text = dueLabel(task, lang)

                holder.itemView.setOnClickListener {
                    task.done = !task.done
                    task.doneDate = if (task.done) LocalDate.now().toString() else null
                    store.saveTasks(tasks)
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                }
                holder.itemView.setOnLongClickListener {
                    AlertDialog.Builder(requireContext())
                        .setTitle(task.title)
                        .setItems(
                            arrayOf(
                                AppStrings.t(lang, "edit"),
                                AppStrings.t(lang, "delete"),
                                AppStrings.t(lang, "cancel")
                            )
                        ) { _, which ->
                            when (which) {
                                0 -> showTaskDialog(task)
                                1 -> {
                                    tasks.remove(task)
                                    store.saveTasks(tasks)
                                    refresh()
                                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                                }
                            }
                        }
                        .show()
                    true
                }
            }
        }
    }

    private fun dueLabel(task: TaskItem, lang: String): String {
        val due = task.due ?: return ""
        val date = runCatching { LocalDate.parse(due) }.getOrNull() ?: return ""
        val today = LocalDate.now()
        return when (date) {
            today -> AppStrings.t(lang, "today")
            today.plusDays(1) -> AppStrings.t(lang, "tomorrow")
            today.minusDays(1) -> AppStrings.t(lang, "yesterday")
            else -> AppStrings.shortDate(lang, date)
        }
    }

    private fun showTaskDialog(existing: TaskItem?) {
        val activity = activity as? MainActivity ?: return
        val store = activity.store
        val lang = store.language
        val titleInput = TextInputEditText(requireContext()).apply {
            hint = AppStrings.t(lang, "taskTitleHint")
            setText(existing?.title ?: "")
        }
        val subjectInput = TextInputEditText(requireContext()).apply {
            hint = AppStrings.t(lang, "taskSubjectHint")
            setText(existing?.subject ?: "")
        }
        val dateInput = TextInputEditText(requireContext()).apply {
            hint = AppStrings.t(lang, "taskDueDate")
            inputType = InputType.TYPE_CLASS_DATETIME
            setText(existing?.due ?: LocalDate.now().toString())
        }
        val timeInput = TextInputEditText(requireContext()).apply {
            hint = AppStrings.t(lang, "taskDueTime")
            setText(existing?.dueTime ?: "")
        }
        val fields = LinearLayout(requireContext()).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), 0)
            addView(titleInput)
            addView(subjectInput)
            addView(dateInput)
            addView(timeInput)
        }
        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.t(lang, if (existing == null) "tasksNew" else "edit"))
            .setView(fields)
            .setPositiveButton(AppStrings.t(lang, if (existing == null) "add" else "save")) { _, _ ->
                val title = titleInput.text?.toString()?.trim().orEmpty()
                if (title.isBlank()) return@setPositiveButton
                val dueDate = dateInput.text?.toString()?.trim().orEmpty()
                if (dueDate.isNotEmpty() && !dueDate.matches(Regex("\\d{4}-\\d{2}-\\d{2}"))) {
                    Toast.makeText(
                        requireContext(),
                        AppStrings.t(lang, "taskDueDate"),
                        Toast.LENGTH_SHORT
                    ).show()
                    return@setPositiveButton
                }
                val dueTime = timeInput.text?.toString()?.trim().orEmpty()
                if (dueTime.isNotEmpty() && !dueTime.matches(Regex("\\d{1,2}:\\d{2}"))) {
                    Toast.makeText(
                        requireContext(),
                        AppStrings.t(lang, "taskDueTime"),
                        Toast.LENGTH_SHORT
                    ).show()
                    return@setPositiveButton
                }
                val subject = subjectInput.text?.toString()?.trim().takeUnless { it.isNullOrBlank() }
                if (existing == null) {
                    tasks.add(
                        TaskItem(
                            id = System.currentTimeMillis().toString(),
                            title = title,
                            subject = subject,
                            due = dueDate.takeIf { it.isNotBlank() },
                            dueTime = dueTime.takeIf { it.isNotBlank() },
                            createdAt = System.currentTimeMillis()
                        )
                    )
                } else {
                    existing.title = title
                    existing.subject = subject
                    existing.due = dueDate.takeIf { it.isNotBlank() }
                    existing.dueTime = dueTime.takeIf { it.isNotBlank() }
                }
                store.saveTasks(tasks)
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(requireContext())
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun themeColor(attr: Int): Int {
        val typed = TypedValue()
        requireContext().theme.resolveAttribute(attr, typed, true)
        return if (typed.resourceId != 0) {
            ContextCompat.getColor(requireContext(), typed.resourceId)
        } else {
            typed.data
        }
    }

    private fun accentColor(): Int = themeColor(com.google.android.material.R.attr.colorPrimary)
    private fun surfaceColor(): Int = themeColor(com.google.android.material.R.attr.colorSurfaceVariant)
    private fun onSurfaceColor(): Int = themeColor(com.google.android.material.R.attr.colorOnSurface)
    private fun secondaryColor(): Int = themeColor(android.R.attr.textColorSecondary)

    class VH(
        itemView: View,
        val marker: TextView,
        val title: TextView,
        val details: TextView,
        val due: TextView
    ) : RecyclerView.ViewHolder(itemView)
}
