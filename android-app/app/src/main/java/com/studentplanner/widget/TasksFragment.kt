package com.studentplanner.widget

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.floatingactionbutton.FloatingActionButton
import com.google.android.material.textfield.TextInputEditText

class TasksFragment : Fragment(), Refreshable {

    private var list: RecyclerView? = null
    private val tasks = mutableListOf<TaskItem>()

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
        return inflater.inflate(R.layout.fragment_tasks, container, false)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        list = view.findViewById(R.id.tasks_list)
        list?.layoutManager = LinearLayoutManager(requireContext())
        view.findViewById<FloatingActionButton>(R.id.fab_add_task).setOnClickListener { showAddDialog() }
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        tasks.clear()
        tasks.addAll(activity.store.getTasks())
        list?.adapter = object : RecyclerView.Adapter<VH>() {
            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
                val tv = TextView(parent.context).apply {
                    setPadding(24, 24, 24, 24)
                    textSize = 15f
                }
                return VH(tv)
            }
            override fun getItemCount() = tasks.size
            override fun onBindViewHolder(holder: VH, position: Int) {
                val t = tasks[position]
                holder.tv.text = (if (t.done) "✓ " else "○ ") + t.title + (t.subject?.let { " · $it" } ?: "")
                holder.tv.setOnClickListener {
                    t.done = !t.done
                    activity.store.saveTasks(tasks)
                    notifyItemChanged(position)
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                }
                holder.tv.setOnLongClickListener {
                    tasks.removeAt(position)
                    activity.store.saveTasks(tasks)
                    notifyItemRemoved(position)
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                    true
                }
            }
        }
    }

    private fun showAddDialog() {
        val activity = activity as? MainActivity ?: return
        val input = TextInputEditText(requireContext())
        input.hint = "Назва завдання"
        AlertDialog.Builder(requireContext())
            .setTitle("Нове завдання")
            .setView(input)
            .setPositiveButton("Додати") { _, _ ->
                val title = input.text?.toString()?.trim().orEmpty()
                if (title.isNotEmpty()) {
                    tasks.add(TaskItem(id = System.currentTimeMillis().toString(), title = title))
                    activity.store.saveTasks(tasks)
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                }
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }

    class VH(val tv: TextView) : RecyclerView.ViewHolder(tv)
}
