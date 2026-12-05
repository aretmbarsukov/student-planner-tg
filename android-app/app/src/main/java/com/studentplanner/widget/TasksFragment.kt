package com.studentplanner.widget

import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton
import com.google.android.material.textfield.TextInputEditText

class TasksFragment : Fragment(), Refreshable {

    private var list: RecyclerView? = null
    private var summaryView: TextView? = null
    private var emptyView: TextView? = null
    private val tasks = mutableListOf<TaskItem>()

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
        inflater.inflate(R.layout.fragment_tasks, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        list = view.findViewById(R.id.tasks_list)
        summaryView = view.findViewById(R.id.tasks_summary)
        emptyView = view.findViewById(R.id.tasks_empty)
        list?.layoutManager = LinearLayoutManager(requireContext())
        view.findViewById<ExtendedFloatingActionButton>(R.id.fab_add_task).setOnClickListener { showAddDialog() }
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val ctx = requireContext()
        tasks.clear()
        tasks.addAll(activity.store.getTasks())
        val activeCount = tasks.count { !it.done }
        val doneCount = tasks.count { it.done }
        summaryView?.text = "Активних: $activeCount · Виконано: $doneCount"

        val surface = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorSurface, Color.WHITE)
        val outline = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOutline, 0xFFD6DFEC.toInt())
        val onSurface = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOnSurface, 0xFF111827.toInt())
        val onMuted = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOnSurfaceVariant, 0xFF6B7280.toInt())

        if (tasks.isEmpty()) {
            emptyView?.visibility = View.VISIBLE
            emptyView?.background = UiStyle.roundedBox(ctx, surface, 20f, outline, 1f)
            list?.visibility = View.GONE
        } else {
            emptyView?.visibility = View.GONE
            list?.visibility = View.VISIBLE
        }

        list?.adapter = object : RecyclerView.Adapter<VH>() {
            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
                val c = parent.context
                val card = LinearLayout(c).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(UiStyle.dp(c, 12f), UiStyle.dp(c, 12f), UiStyle.dp(c, 12f), UiStyle.dp(c, 12f))
                    layoutParams = RecyclerView.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply {
                        bottomMargin = UiStyle.dp(c, 10f)
                    }
                }
                val check = CheckBox(c)
                val title = TextView(c).apply {
                    textSize = 15f
                    setPadding(UiStyle.dp(c, 6f), 0, UiStyle.dp(c, 8f), 0)
                }
                val deleteBtn = TextView(c).apply {
                    text = "✕"
                    textSize = 15f
                    gravity = Gravity.CENTER
                    setPadding(UiStyle.dp(c, 10f), UiStyle.dp(c, 6f), UiStyle.dp(c, 10f), UiStyle.dp(c, 6f))
                }
                card.addView(check)
                card.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                card.addView(deleteBtn)
                return VH(card, check, title, deleteBtn)
            }

            override fun getItemCount() = tasks.size

            override fun onBindViewHolder(holder: VH, position: Int) {
                val t = tasks[position]
                holder.card.background = UiStyle.roundedBox(ctx, surface, 18f, outline, 1f)
                holder.check.setOnCheckedChangeListener(null)
                holder.check.isChecked = t.done
                holder.title.text = t.title + (t.subject?.let { " · $it" } ?: "")
                holder.title.setTypeface(null, if (t.done) Typeface.NORMAL else Typeface.BOLD)
                holder.title.setTextColor(if (t.done) onMuted else onSurface)
                holder.title.paintFlags = if (t.done) {
                    holder.title.paintFlags or Paint.STRIKE_THRU_TEXT_FLAG
                } else {
                    holder.title.paintFlags and Paint.STRIKE_THRU_TEXT_FLAG.inv()
                }
                holder.deleteBtn.setTextColor(onMuted)

                val toggle = {
                    t.done = !t.done
                    activity.store.saveTasks(tasks)
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                }
                holder.card.setOnClickListener { toggle() }
                holder.check.setOnCheckedChangeListener { _, _ -> toggle() }
                holder.deleteBtn.setOnClickListener {
                    val pos = holder.bindingAdapterPosition
                    if (pos != RecyclerView.NO_POSITION && pos < tasks.size) {
                        tasks.removeAt(pos)
                        activity.store.saveTasks(tasks)
                        refresh()
                        StudentPlannerWidgetProvider.requestUpdate(requireContext())
                    }
                }
            }
        }
    }

    private fun showAddDialog() {
        val activity = activity as? MainActivity ?: return
        val ctx = requireContext()
        val input = TextInputEditText(ctx).apply { hint = "Наприклад: Лабораторна №3" }
        val wrap = LinearLayout(ctx).apply {
            setPadding(UiStyle.dp(ctx, 20f), UiStyle.dp(ctx, 8f), UiStyle.dp(ctx, 20f), 0)
            addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        AlertDialog.Builder(ctx)
            .setTitle("Нове завдання")
            .setView(wrap)
            .setPositiveButton("Додати") { _, _ ->
                val title = input.text?.toString()?.trim().orEmpty()
                if (title.isNotEmpty()) {
                    tasks.add(0, TaskItem(id = System.currentTimeMillis().toString(), title = title))
                    activity.store.saveTasks(tasks)
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(ctx)
                }
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }

    class VH(
        val card: LinearLayout,
        val check: CheckBox,
        val title: TextView,
        val deleteBtn: TextView
    ) : RecyclerView.ViewHolder(card)
}
