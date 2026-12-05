package com.studentplanner.widget

import android.graphics.Color
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView

class DesignFragment : Fragment(), Refreshable {

    private var themesList: RecyclerView? = null
    private var status: TextView? = null

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
        return inflater.inflate(R.layout.fragment_design, container, false)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        themesList = view.findViewById(R.id.themes_list)
        status = view.findViewById(R.id.import_status)
        themesList?.layoutManager = GridLayoutManager(requireContext(), 2)

        view.findViewById<MaterialButton>(R.id.btn_import_clipboard).setOnClickListener {
            (activity as? MainActivity)?.importFromClipboard()
            status?.text = "Спроба імпорту з буфера…"
        }
        view.findViewById<MaterialButton>(R.id.btn_import_file).setOnClickListener {
            (activity as? MainActivity)?.importFromFile()
        }
        view.findViewById<MaterialButton>(R.id.btn_share_preset).setOnClickListener {
            (activity as? MainActivity)?.sharePreset()
        }
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val current = activity.store.themeId
        themesList?.adapter = object : RecyclerView.Adapter<ThemeVH>() {
            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ThemeVH {
                val card = MaterialCardView(parent.context).apply {
                    layoutParams = ViewGroup.MarginLayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).also {
                        it.setMargins(8, 8, 8, 8)
                    }
                    radius = 16f
                    cardElevation = 2f
                    setContentPadding(24, 24, 24, 24)
                }
                val tv = TextView(parent.context).apply {
                    textSize = 13f
                    setTextColor(Color.WHITE)
                }
                card.addView(tv)
                return ThemeVH(card, tv)
            }
            override fun getItemCount() = ThemePalettes.ALL.size
            override fun onBindViewHolder(holder: ThemeVH, position: Int) {
                val t = ThemePalettes.ALL[position]
                holder.tv.text = t.name
                holder.card.setCardBackgroundColor(Color.parseColor(t.accent))
                holder.card.strokeWidth = if (t.id == current) 6 else 0
                holder.card.setOnClickListener {
                    activity.store.themeId = t.id
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                    notifyDataSetChanged()
                }
            }
        }
        status?.text = if (activity.store.rawConfig != null) "Конфігурацію завантажено" else getString(R.string.no_data)
    }

    class ThemeVH(val card: MaterialCardView, val tv: TextView) : RecyclerView.ViewHolder(card)
}
