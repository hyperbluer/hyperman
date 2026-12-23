import { useCallback, useEffect, useMemo, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { LlmFeatureRouteItem, LlmProvider } from "@/lib/types";

interface Props {
  refreshSignal?: number;
  onChanged?: () => void;
}

export function LlmFeatureRoutingPanel({ refreshSignal = 0, onChanged }: Props) {
  const { tx } = useI18n();
  const [providers, setProviders] = useState<LlmProvider[]>([]);
  const [featureRoutes, setFeatureRoutes] = useState<LlmFeatureRouteItem[]>([]);
  const [savingFeatureKey, setSavingFeatureKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.is_enabled),
    [providers]
  );

  const loadAll = useCallback(async () => {
    try {
      const [provs, routes] = await Promise.all([
        api.listLlmProviders(),
        api.getLlmFeatureRouting().catch(() => [] as LlmFeatureRouteItem[]),
      ]);
      setProviders(provs);
      setFeatureRoutes(routes);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  const handleUpdateFeatureRoute = async (
    feature: string,
    patch: { enabled: boolean; provider_id: string | null; model: string | null }
  ) => {
    setSavingFeatureKey(feature);
    try {
      const updated = await api.updateLlmFeatureRouting([
        {
          feature,
          enabled: patch.enabled,
          provider_id: patch.provider_id,
          model: patch.model,
        },
      ]);
      setFeatureRoutes(updated);
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingFeatureKey(null);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-indigo-500/30 bg-slate-900/70 p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Sparkles className="h-4 w-4 text-indigo-400" />
            <span>
              {tx(
                "AI 自动赋能模块配置（自由选模型 / 可独立关闭）",
                "AI Auto-Empowerment Module Routing & Toggles"
              )}
            </span>
            {featureRoutes.length > 0 && (
              <span className="rounded-full border border-slate-700/80 bg-slate-950 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
                {tx(
                  `已开启 ${featureRoutes.filter((r) => r.enabled).length} / ${featureRoutes.length}`,
                  `${featureRoutes.filter((r) => r.enabled).length} / ${featureRoutes.length} On`
                )}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            {tx(
              "为收件箱分诊、网页剪藏摘要、投研催化分析、K12 辅导与常用软件文档分别指定大模型或独立关闭（关闭后自动回退本地规则，零 Token 消耗）。",
              "Bind a specific enabled LLM or toggle off AI empowerment independently for each module (falls back to local zero-token rules when disabled)."
            )}
          </p>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-indigo-300/70 hover:text-indigo-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {featureRoutes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-slate-500">
          {tx("正在加载 AI 自动赋能模块列表...", "Loading AI empowerment modules...")}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {featureRoutes.map((route) => {
            const selectValue =
              route.provider_id && route.model
                ? `${route.provider_id}::${route.model}`
                : "__default__";
            const isBusy = savingFeatureKey === route.feature;
            return (
              <div
                key={route.feature}
                className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition ${
                  route.enabled
                    ? "border-slate-800 bg-slate-950/70"
                    : "border-slate-800/60 bg-slate-950/40 opacity-75"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100">
                      {tx(route.name_zh, route.name_en)}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                      {tx(route.desc_zh, route.desc_en)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void handleUpdateFeatureRoute(route.feature, {
                        enabled: !route.enabled,
                        provider_id: route.provider_id,
                        model: route.model,
                      })
                    }
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-medium transition disabled:opacity-50 ${
                      route.enabled
                        ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                        : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                    }`}
                  >
                    {route.enabled ? tx("已开启", "On") : tx("不开启", "Off")}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    disabled={!route.enabled || isBusy}
                    value={selectValue}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "__default__") {
                        void handleUpdateFeatureRoute(route.feature, {
                          enabled: route.enabled,
                          provider_id: null,
                          model: null,
                        });
                      } else {
                        const [provId, ...modelParts] = val.split("::");
                        const modelName = modelParts.join("::");
                        void handleUpdateFeatureRoute(route.feature, {
                          enabled: route.enabled,
                          provider_id: provId || null,
                          model: modelName || null,
                        });
                      }
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 outline-none focus:border-indigo-500 disabled:opacity-45"
                  >
                    <option value="__default__">
                      {tx("跟随全局默认模型", "Follow Global Default")}
                      {route.effective_mode === "default" && route.effective_model
                        ? ` (${route.effective_provider_name} · ${route.effective_model})`
                        : ""}
                    </option>
                    {enabledProviders.map((prov) => (
                      <optgroup key={prov.id} label={prov.name}>
                        {prov.models.map((m) => (
                          <option key={`${prov.id}::${m}`} value={`${prov.id}::${m}`}>
                            {prov.name} · {m}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
