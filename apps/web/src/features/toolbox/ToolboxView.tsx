import { Pin, PinOff, Power, RotateCcw, Wrench } from "lucide-react";
import { useToolboxWidgets } from "@/features/toolbox/toolboxStore";
import { TOOLBOX_WIDGET_MAP, TOOLBOX_WIDGET_REGISTRY } from "@/features/toolbox/widgetRegistry";
import { useI18n } from "@/lib/i18n";

export function ToolboxView() {
  const { tx } = useI18n();
  const { widgets, toggleEnabled, togglePinned, resetDefaults } = useToolboxWidgets();

  const stateById = new Map(widgets.map((w) => [w.id, w]));
  const enabledWidgets = widgets.filter((w) => w.enabled);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Wrench className="h-5 w-5 text-indigo-400" />
            {tx("实用工具箱（模块化组件 · 支持固定到右侧栏）", "Toolbox (Modular Widgets · Pin to Sidebar)")}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "按需开启天气、翻译、计算器、二维码、专注倒计时与开发换算组件；任意组件可一键固定到右侧上下文侧栏下方随时使用",
              "Toggle weather, translate, calculator, QR code, focus timer & dev converter widgets; pin any widget to the right Context Sidebar"
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={resetDefaults}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:border-indigo-500/50 hover:text-slate-100"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {tx("恢复默认配置", "Reset Defaults")}
        </button>
      </div>

      {/* Component Manager Strip */}
      <section className="hm-surface-card space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">
            {tx("组件管理（开启/停用 & 固定到右侧上下文侧栏）", "Widget Catalog (Toggle & Pin to Right Sidebar)")}
          </span>
          <span className="text-[11px] text-slate-400">
            {tx(
              `已开启 ${enabledWidgets.length}/${TOOLBOX_WIDGET_REGISTRY.length} · 已固定右侧栏 ${widgets.filter((w) => w.enabled && w.pinnedToSidebar).length} 个`,
              `${enabledWidgets.length}/${TOOLBOX_WIDGET_REGISTRY.length} enabled · ${widgets.filter((w) => w.enabled && w.pinnedToSidebar).length} pinned`
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {TOOLBOX_WIDGET_REGISTRY.map((meta) => {
            const st = stateById.get(meta.id) ?? {
              id: meta.id,
              enabled: false,
              pinnedToSidebar: false,
            };
            const Icon = meta.icon;
            return (
              <div
                key={meta.id}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${
                  st.enabled
                    ? "border-slate-700/80 bg-slate-950/75"
                    : "border-slate-800/70 bg-slate-950/35 opacity-70"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-medium text-slate-100">
                    <Icon className={`h-4 w-4 shrink-0 ${meta.accentClass}`} />
                    <span className="truncate">{tx(meta.nameZh, meta.nameEn)}</span>
                    {st.pinnedToSidebar && (
                      <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[9px] text-indigo-300">
                        {tx("右侧栏", "Pinned")}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-slate-500">
                    {tx(meta.descZh, meta.descEn)}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => togglePinned(meta.id)}
                    title={
                      st.pinnedToSidebar
                        ? tx("移出右侧上下文侧栏", "Unpin from right sidebar")
                        : tx("添加到右侧上下文侧栏", "Pin to right sidebar")
                    }
                    className={`rounded-md p-1.5 transition ${
                      st.pinnedToSidebar
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-700 bg-slate-900 text-slate-400 hover:text-indigo-300"
                    }`}
                  >
                    {st.pinnedToSidebar ? (
                      <PinOff className="h-3.5 w-3.5" />
                    ) : (
                      <Pin className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleEnabled(meta.id)}
                    title={st.enabled ? tx("停用该组件", "Disable widget") : tx("开启该组件", "Enable widget")}
                    className={`rounded-md p-1.5 transition ${
                      st.enabled
                        ? "bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30"
                        : "border border-slate-700 bg-slate-900 text-slate-500 hover:text-slate-200"
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Active Widgets Workspace */}
      {enabledWidgets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 py-12 text-center text-sm text-slate-500">
          {tx("当前未开启任何小工具，请在上方组件管理中点击电源按钮开启。", "No widgets enabled. Toggle any widget above to start using it.")}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {enabledWidgets.map((w) => {
            const meta = TOOLBOX_WIDGET_MAP[w.id];
            if (!meta) return null;
            const Icon = meta.icon;
            const WidgetComp = meta.Component;
            return (
              <section
                key={w.id}
                className="hm-surface-card flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
              >
                <div className="flex items-start justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                      <Icon className={`h-4 w-4 ${meta.accentClass}`} />
                      {tx(meta.nameZh, meta.nameEn)}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {tx(meta.descZh, meta.descEn)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => togglePinned(w.id)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      w.pinnedToSidebar
                        ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25"
                        : "border-slate-700 bg-slate-950 text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200"
                    }`}
                  >
                    {w.pinnedToSidebar ? (
                      <>
                        <PinOff className="h-3 w-3" />
                        {tx("移出右侧栏", "Unpin Sidebar")}
                      </>
                    ) : (
                      <>
                        <Pin className="h-3 w-3" />
                        {tx("加到右侧栏", "Pin to Sidebar")}
                      </>
                    )}
                  </button>
                </div>
                <WidgetComp />
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
