import type { ComponentType } from "react";
import {
  Binary,
  Calculator,
  CloudSun,
  Languages,
  QrCode,
  Timer,
} from "lucide-react";
import type { ToolboxWidgetId } from "@/features/toolbox/toolboxStore";
import { CalculatorWidget } from "@/features/toolbox/widgets/CalculatorWidget";
import { ConverterWidget } from "@/features/toolbox/widgets/ConverterWidget";
import { PomodoroWidget } from "@/features/toolbox/widgets/PomodoroWidget";
import { QrCodeWidget } from "@/features/toolbox/widgets/QrCodeWidget";
import { TranslateWidget } from "@/features/toolbox/widgets/TranslateWidget";
import { WeatherWidget } from "@/features/toolbox/widgets/WeatherWidget";

export interface ToolboxWidgetMeta {
  id: ToolboxWidgetId;
  icon: typeof CloudSun;
  accentClass: string;
  nameZh: string;
  nameEn: string;
  descZh: string;
  descEn: string;
  Component: ComponentType<{ compact?: boolean }>;
}

export const TOOLBOX_WIDGET_REGISTRY: ToolboxWidgetMeta[] = [
  {
    id: "weather",
    icon: CloudSun,
    accentClass: "text-amber-400",
    nameZh: "实时天气",
    nameEn: "Live Weather",
    descZh: "自由切换城市，展示实时温湿度、体感风速与未来 3 天预报",
    descEn: "Live temperature, humidity, wind & 3-day forecast for any city",
    Component: WeatherWidget,
  },
  {
    id: "translate",
    icon: Languages,
    accentClass: "text-sky-400",
    nameZh: "快捷翻译",
    nameEn: "Quick Translate",
    descZh: "中英日韩等多语互译，优先调用默认大模型，未配置时自动降级免费翻译",
    descEn: "Multi-language translation via default LLM with automatic free fallback",
    Component: TranslateWidget,
  },
  {
    id: "calculator",
    icon: Calculator,
    accentClass: "text-indigo-400",
    nameZh: "计算器",
    nameEn: "Calculator",
    descZh: "支持键盘算式输入、括号运算与历史记录复用的离线计算器",
    descEn: "Offline calculator with keypad, expression input & history",
    Component: CalculatorWidget,
  },
  {
    id: "qrcode",
    icon: QrCode,
    accentClass: "text-emerald-400",
    nameZh: "二维码生成",
    nameEn: "QR Code Generator",
    descZh: "输入网址或文字离线生成高清矢量二维码，支持下载 SVG",
    descEn: "Offline local SVG QR code generator with 1-click download",
    Component: QrCodeWidget,
  },
  {
    id: "pomodoro",
    icon: Timer,
    accentClass: "text-rose-400",
    nameZh: "专注倒计时",
    nameEn: "Focus Timer",
    descZh: "轻量番茄钟（5/15/25/45 分钟），结束自动提示音",
    descEn: "Lightweight Pomodoro timer with presets & chime",
    Component: PomodoroWidget,
  },
  {
    id: "converter",
    icon: Binary,
    accentClass: "text-cyan-400",
    nameZh: "开发编码换算",
    nameEn: "Dev Converter",
    descZh: "Unix 时间戳转换、Base64 与 URL 编解码离线速查",
    descEn: "Offline Unix timestamp, Base64 & URL encoder/decoder",
    Component: ConverterWidget,
  },
];

export const TOOLBOX_WIDGET_MAP: Record<ToolboxWidgetId, ToolboxWidgetMeta> =
  TOOLBOX_WIDGET_REGISTRY.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<ToolboxWidgetId, ToolboxWidgetMeta>
  );
