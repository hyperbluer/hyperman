import { PinOff, Plus, Wrench } from "lucide-react";
import { useToolboxWidgets } from "@/features/toolbox/toolboxStore";
import { TOOLBOX_WIDGET_MAP } from "@/features/toolbox/widgetRegistry";
import { useI18n } from "@/lib/i18n";

interface Props {
  onOpenToolbox: () => void;
}

export function SidebarToolboxDock({ onOpenToolbox }: Props) {
  const { tx } = useI18n();
  const { widgets, togglePinned } = useToolboxWidgets();
  const pinned = widgets.filter((w) => w.enabled && w.pinnedToSidebar);

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col border-t border-slate-800/80 pt-3">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
          <Wrench className="h-3.5 w-3.5 text-indigo-400" />
          {tx("快捷小工具", "Sidebar Widgets")}
        </div>
        <button
          type="button"
          onClick={onOpenToolbox}
          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-indigo-400 hover:bg-slate-800/80 hover:text-indigo-300"
          title={tx("前往工具箱管理组件", "Manage widgets in Toolbox")}
        >
          <Plus className="h-3 w-3" />
          {tx("管理", "Manage")}
        </button>
      </div>

      {pinned.length === 0 ? (
        <button
          type="button"
          onClick={onOpenToolbox}
          className="rounded-xl border border-dashed border-slate-800 p-3 text-left text-[11px] text-slate-500 transition hover:border-indigo-500/40 hover:text-slate-300"
        >
          {tx(
            "尚未固定小工具到右侧栏，点击前往「工具箱」添加天气、翻译、计算器等组件。",
            "No widgets pinned yet. Click to pin Weather, Translate, Calculator, etc."
          )}
        </button>
      ) : (
        <div className="space-y-2.5 overflow-y-auto pr-0.5">
          {pinned.map((w) => {
            const meta = TOOLBOX_WIDGET_MAP[w.id];
            if (!meta) return null;
            const Icon = meta.icon;
            const WidgetComp = meta.Component;
            return (
              <div
                key={w.id}
                className="hm-surface-card space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                    <Icon className={`h-3.5 w-3.5 ${meta.accentClass}`} />
                    <span>{tx(meta.nameZh, meta.nameEn)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => togglePinned(w.id)}
                    title={tx("从右侧栏移除（保留在工具箱）", "Unpin from sidebar")}
                    className="rounded p-0.5 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                  >
                    <PinOff className="h-3 w-3" />
                  </button>
                </div>
                <WidgetComp compact />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
