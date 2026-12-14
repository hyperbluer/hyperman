import { useState } from "react";
import { Check, Copy, Delete } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface Props {
  compact?: boolean;
}

// Safe recursive-descent math expression evaluator (supports + - * / % ^ and parentheses, no eval)
function evaluateMath(raw: string): number | null {
  const expr = raw
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replaceAll("−", "-")
    .replaceAll(" ", "");
  if (!expr || !/^[0-9+\-*/%^().]+$/.test(expr)) return null;

  let pos = 0;
  const peek = () => expr[pos] ?? "";
  const consume = () => expr[pos++] ?? "";

  function parseExpression(): number {
    let left = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = consume();
      const right = parsePower();
      if (op === "*") left *= right;
      else if (op === "/") left = right === 0 ? NaN : left / right;
      else left = right === 0 ? NaN : left % right;
    }
    return left;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (peek() === "^") {
      consume();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === "+") {
      consume();
      return parseUnary();
    }
    if (peek() === "-") {
      consume();
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (peek() === "(") {
      consume();
      const val = parseExpression();
      if (peek() !== ")") return NaN;
      consume();
      return val;
    }
    const start = pos;
    let dots = 0;
    while ((peek() >= "0" && peek() <= "9") || peek() === ".") {
      if (peek() === ".") dots++;
      if (dots > 1) return NaN;
      consume();
    }
    if (pos === start) return NaN;
    return Number(expr.slice(start, pos));
  }

  const result = parseExpression();
  if (pos !== expr.length || !Number.isFinite(result)) return null;
  return Math.round(result * 1e10) / 1e10;
}

const KEYS = [
  ["C", "(", ")", "÷"],
  ["7", "8", "9", "×"],
  ["4", "5", "6", "-"],
  ["1", "2", "3", "+"],
  ["0", ".", "%", "="],
];

export function CalculatorWidget({ compact = false }: Props) {
  const { tx } = useI18n();
  const [expr, setExpr] = useState("");
  const [result, setResult] = useState<string>("");
  const [history, setHistory] = useState<Array<{ expr: string; res: string }>>([]);
  const [copied, setCopied] = useState(false);

  const runEval = () => {
    const val = evaluateMath(expr);
    if (val === null) {
      setResult(tx("格式错误", "Invalid"));
      return;
    }
    const formatted = String(val);
    setResult(formatted);
    setHistory((prev) => [{ expr, res: formatted }, ...prev].slice(0, 4));
  };

  const handleKey = (k: string) => {
    if (k === "C") {
      setExpr("");
      setResult("");
      return;
    }
    if (k === "=") {
      runEval();
      return;
    }
    setExpr((prev) => prev + k);
  };

  const liveVal = expr.trim() ? evaluateMath(expr) : null;

  return (
    <div className="space-y-2 text-xs">
      <div className="rounded-lg border border-slate-700/90 bg-slate-950 p-2.5">
        <div className="flex items-center gap-1">
          <input
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                runEval();
              }
            }}
            placeholder={tx("输入算式如 (128+64)*3", "Expression e.g. (128+64)*3")}
            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-slate-100 outline-none"
          />
          {expr && (
            <button
              type="button"
              onClick={() => setExpr((prev) => prev.slice(0, -1))}
              title={tx("退格", "Backspace")}
              className="rounded p-1 text-slate-500 hover:text-slate-200"
            >
              <Delete className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="mt-1 flex items-center justify-between">
          <span className="text-[10px] text-slate-500">
            {liveVal !== null && result !== String(liveVal) ? `= ${liveVal}` : " "}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-base font-bold text-indigo-300">
              {result || (liveVal !== null ? String(liveVal) : "0")}
            </span>
            {(result || liveVal !== null) && (
              <button
                type="button"
                onClick={() => {
                  const val = result || String(liveVal);
                  void navigator.clipboard.writeText(val);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1200);
                }}
                className="rounded p-0.5 text-slate-400 hover:text-slate-100"
                title={tx("复制结果", "Copy result")}
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1.5">
        {KEYS.flat().map((k) => {
          const isOp = ["÷", "×", "-", "+", "%"].includes(k);
          const isEq = k === "=";
          const isClear = k === "C";
          return (
            <button
              key={k}
              type="button"
              onClick={() => handleKey(k)}
              className={`rounded-lg font-mono font-medium transition active:scale-95 ${
                compact ? "py-1.5 text-xs" : "py-2 text-xs"
              } ${
                isEq
                  ? "bg-indigo-600 text-white hover:bg-indigo-500"
                  : isClear
                    ? "bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                    : isOp
                      ? "bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25"
                      : "border border-slate-800 bg-slate-900/90 text-slate-200 hover:bg-slate-800"
              }`}
            >
              {k}
            </button>
          );
        })}
      </div>

      {!compact && history.length > 0 && (
        <div className="space-y-1 border-t border-slate-800 pt-2 text-[11px] text-slate-400">
          {history.map((h, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                setExpr(h.expr);
                setResult(h.res);
              }}
              className="flex w-full items-center justify-between rounded px-1.5 py-0.5 hover:bg-slate-800/70"
            >
              <span className="truncate font-mono">{h.expr}</span>
              <span className="font-mono text-indigo-300">= {h.res}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
