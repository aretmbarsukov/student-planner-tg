package com.studentplanner.widget

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.fragment.app.Fragment
import com.google.android.material.button.MaterialButton
import com.google.android.material.textfield.TextInputEditText

class GradesFragment : Fragment(), Refreshable {

    private var gpaValue: TextView? = null
    private var gpaTargetLabel: TextView? = null
    private var attendanceValue: TextView? = null
    private var inputTarget: TextInputEditText? = null

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
        return inflater.inflate(R.layout.fragment_grades, container, false)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        gpaValue = view.findViewById(R.id.gpa_value)
        gpaTargetLabel = view.findViewById(R.id.gpa_target)
        attendanceValue = view.findViewById(R.id.attendance_value)
        inputTarget = view.findViewById(R.id.input_gpa_target)

        view.findViewById<MaterialButton>(R.id.btn_present).setOnClickListener {
            val a = (activity as MainActivity).store.attendance
            a.present += 1
            (activity as MainActivity).store.attendance = a
            refresh()
            StudentPlannerWidgetProvider.requestUpdate(requireContext())
        }
        view.findViewById<MaterialButton>(R.id.btn_absent).setOnClickListener {
            val a = (activity as MainActivity).store.attendance
            a.absent += 1
            (activity as MainActivity).store.attendance = a
            refresh()
            StudentPlannerWidgetProvider.requestUpdate(requireContext())
        }
        inputTarget?.setOnFocusChangeListener { _, hasFocus ->
            if (!hasFocus) {
                val v = inputTarget?.text?.toString()?.toDoubleOrNull()
                if (v != null) {
                    (activity as MainActivity).store.gpaTarget = v
                    refresh()
                }
            }
        }
        refresh()
    }

    override fun refresh() {
        val store = (activity as? MainActivity)?.store ?: return
        val extras = store.getSubjectExtras()
        val allGrades = extras.values.flatMap { it.grades }
        val gpa = if (allGrades.isEmpty()) null else allGrades.average()
        gpaValue?.text = if (gpa != null) "GPA: %.2f".format(gpa) else "GPA: —"
        val target = store.gpaTarget
        gpaTargetLabel?.text = if (target > 0) "Ціль: %.2f".format(target) else "Ціль: не задано"
        inputTarget?.setText(if (target > 0) "%.2f".format(target) else "")
        val att = store.attendance
        attendanceValue?.text = "Відвідано: ${att.present} / Пропусків: ${att.absent}"
    }
}
