"""Investing data engine: multi-asset quotes, stock deep profile, CLS/EM/THS news, AI catalyst."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import time
from datetime import UTC, datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.ws import event_hub
from app.core.agent_hub import _detect_macos_system_proxy
from app.core.ids import new_ulid, utc_now_iso
from app.core.notifier import dispatch_notification
from app.db.models import InvestAsset, InvestEvent
from app.schemas import (
    AlertRule,
    InvestSearchItem,
    InvestThesisSuggestResponse,
    QuoteItem,
    StockBrokerForecast,
    StockBusinessSegment,
    StockCompanyInfo,
    StockForecastSummary,
    StockNewsItem,
    StockProfileResponse,
    StockQuarterFinancial,
    StockShareholderPoint,
)

logger = logging.getLogger("hyperman.invest")

_BROWSER_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

_INTL_FUTURES_SYMBOLS = {
    "GC",
    "SI",
    "HG",
    "CL",
    "NG",
    "OIL",
    "ES",
    "NQ",
    "YM",
    "RTY",
    "VX",
    "XAU",
    "XAG",
    "DX",
    "ZB",
    "ZN",
    "ZC",
    "ZS",
    "ZW",
    "CAD",
    "AHD",
    "NID",
    "ZSD",
    "SND",
    "PBD",
    "CHA50CFD",
    "HSI",
}

_GOLD_SINA_ALIASES: dict[str, tuple[str, str]] = {
    "XAU": ("hf_XAU", "USD/oz"),
    "XAUUSD": ("hf_XAU", "USD/oz"),
    "XAU/USD": ("hf_XAU", "USD/oz"),
    "LONDON_GOLD": ("hf_XAU", "USD/oz"),
    "GOLD": ("hf_XAU", "USD/oz"),
    "GC": ("hf_GC", "USD/oz"),
    "GC=F": ("hf_GC", "USD/oz"),
    "COMEX": ("hf_GC", "USD/oz"),
    "COMEX_GOLD": ("hf_GC", "USD/oz"),
    "XAG": ("hf_XAG", "USD/oz"),
    "XAGUSD": ("hf_XAG", "USD/oz"),
    "SILVER": ("hf_XAG", "USD/oz"),
    "SI": ("hf_SI", "USD/oz"),
    "SI=F": ("hf_SI", "USD/oz"),
    "AU0": ("nf_AU0", "CNY/g"),
    "AU": ("nf_AU0", "CNY/g"),
    "AU9999": ("nf_AU0", "CNY/g"),
    "AU99.99": ("nf_AU0", "CNY/g"),
    "SHFE_GOLD": ("nf_AU0", "CNY/g"),
    "SHAU": ("nf_AU0", "CNY/g"),
    "AG0": ("nf_AG0", "CNY/kg"),
    "AG": ("nf_AG0", "CNY/kg"),
    "SHFE_SILVER": ("nf_AG0", "CNY/kg"),
}

_PROFILE_CACHE: dict[str, tuple[float, StockProfileResponse]] = {}
_PROFILE_CACHE_TTL_SEC = 300.0


def _safe_float(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace(",", "").replace("%", "")
    if not s or s in {"-", "--", "None", "null", "N/A"}:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _safe_int(val: Any) -> int | None:
    f = _safe_float(val)
    if f is None:
        return None
    return int(round(f))


def _make_async_client(
    *,
    timeout: float = 8.0,
    headers: dict[str, str] | None = None,
    use_system_proxy: bool = False,
) -> httpx.AsyncClient:
    merged_headers = {"User-Agent": _BROWSER_UA}
    if headers:
        merged_headers.update(headers)
    kwargs: dict[str, Any] = {"timeout": timeout, "headers": merged_headers}
    if use_system_proxy:
        proxy = (
            os.environ.get("HTTPS_PROXY")
            or os.environ.get("https_proxy")
            or os.environ.get("HTTP_PROXY")
            or os.environ.get("http_proxy")
            or _detect_macos_system_proxy()
        )
        if proxy:
            kwargs["proxy"] = proxy
    return httpx.AsyncClient(**kwargs)


def _to_tencent_code(market: str, symbol: str) -> tuple[str | None, str]:
    """Map an asset to a Tencent qt.gtimg.cn ticker and its display currency."""
    sym = symbol.strip().upper()
    if market == "CN_A":
        digits = "".join(ch for ch in sym if ch.isdigit())
        if len(digits) != 6:
            return None, "CNY"
        if digits.startswith(("5", "6", "9")):
            return f"sh{digits}", "CNY"
        if digits.startswith(("4", "8")):
            return f"bj{digits}", "CNY"
        return f"sz{digits}", "CNY"

    if market == "ETF":
        digits = "".join(ch for ch in sym if ch.isdigit())
        if len(digits) == 6:
            prefix = "sh" if digits.startswith(("5", "6")) else "sz"
            return f"{prefix}{digits}", "CNY"
        if sym.endswith(".HK") or (4 <= len(digits) <= 5 and digits == sym.replace(".HK", "")):
            return f"hk{digits.zfill(5)}", "HKD"
        cleaned = re.sub(r"\.US$", "", sym)
        if re.fullmatch(r"[A-Z][A-Z0-9.\-]{0,9}", cleaned):
            return f"us{cleaned}", "USD"
        return None, "CNY"

    if market == "HK":
        digits = "".join(ch for ch in sym if ch.isdigit())
        if not digits or len(digits) > 5:
            return None, "HKD"
        return f"hk{digits.zfill(5)}", "HKD"

    if market == "US":
        cleaned = re.sub(r"\.US$", "", sym)
        if not cleaned:
            return None, "USD"
        return f"us{cleaned}", "USD"

    if market == "INDEX":
        alias_map = {
            "000001": ("sh000001", "CNY"),
            "SH000001": ("sh000001", "CNY"),
            "SSE": ("sh000001", "CNY"),
            "399001": ("sz399001", "CNY"),
            "SZ399001": ("sz399001", "CNY"),
            "399006": ("sz399006", "CNY"),
            "CYB": ("sz399006", "CNY"),
            "000300": ("sh000300", "CNY"),
            "HS300": ("sh000300", "CNY"),
            "000905": ("sh000905", "CNY"),
            "ZZ500": ("sh000905", "CNY"),
            "000688": ("sh000688", "CNY"),
            "KC50": ("sh000688", "CNY"),
            "HSI": ("hkHSI", "HKD"),
            "HSTECH": ("hkHSTECH", "HKD"),
            "NDX": ("us.IXIC", "USD"),
            "IXIC": ("us.IXIC", "USD"),
            "NASDAQ": ("us.IXIC", "USD"),
            "SPX": ("us.INX", "USD"),
            "INX": ("us.INX", "USD"),
            "SP500": ("us.INX", "USD"),
            "DJI": ("us.DJI", "USD"),
            "DJIA": ("us.DJI", "USD"),
        }
        if sym in alias_map:
            return alias_map[sym]
        digits = "".join(ch for ch in sym if ch.isdigit())
        if len(digits) == 6:
            prefix = "sh" if digits.startswith("0") else "sz"
            return f"{prefix}{digits}", "CNY"
        return None, "CNY"

    if market == "GOLD":
        digits = "".join(ch for ch in sym if ch.isdigit())
        if len(digits) == 6 and digits.startswith(("5", "1")):
            prefix = "sh" if digits.startswith("5") else "sz"
            return f"{prefix}{digits}", "CNY"
        if sym in {"GLD", "IAU", "SLV", "GDX"}:
            return f"us{sym}", "USD"

    return None, "CNY"


def _to_sina_code(market: str, symbol: str) -> tuple[str | None, str]:
    """Map GOLD or FUTURES assets to Sina hq.sinajs.cn codes (hf_* or nf_*)."""
    sym = symbol.strip().upper().replace(" ", "")
    if market == "GOLD":
        if sym in _GOLD_SINA_ALIASES:
            return _GOLD_SINA_ALIASES[sym]
        if sym.startswith(("HF_", "NF_")):
            prefix, rest = sym.split("_", 1)
            return f"{prefix.lower()}_{rest}", "USD/oz" if prefix == "HF" else "CNY/g"
        return None, "USD/oz"

    if market == "FUTURES":
        if sym.startswith(("HF_", "NF_")):
            prefix, rest = sym.split("_", 1)
            return f"{prefix.lower()}_{rest}", "USD" if prefix == "HF" else "CNY"
        cleaned = re.sub(r"=F$", "", sym)
        if cleaned in _INTL_FUTURES_SYMBOLS:
            return f"hf_{cleaned}", "USD"
        if re.fullmatch(r"[A-Z]{1,2}\d{1,4}", cleaned):
            return f"nf_{cleaned}", "CNY"
        if re.fullmatch(r"[A-Z]{1,2}", cleaned):
            return f"nf_{cleaned}0", "CNY"
        return None, "CNY"

    return None, "CNY"


def _to_okx_inst_id(symbol: str) -> str | None:
    sym = symbol.strip().upper().replace("/", "-").replace("_", "-")
    if not sym:
        return None
    if "-" in sym:
        base, quote = sym.split("-", 1)
        if quote in {"USD", "USDT"}:
            return f"{base}-USDT"
        return f"{base}-{quote}"
    for suffix in ("USDT", "USD", "USDC"):
        if sym.endswith(suffix) and len(sym) > len(suffix):
            base = sym[: -len(suffix)]
            return f"{base}-USDT"
    if re.fullmatch(r"[A-Z0-9]{2,12}", sym):
        return f"{sym}-USDT"
    return None


def _to_eastmoney_f10_code(market: str, symbol: str) -> tuple[str | None, str]:
    """Return (EM_F10_CODE like SH600519, bare_digits like 600519)."""
    sym = symbol.strip().upper()
    digits = "".join(ch for ch in sym if ch.isdigit())
    if market == "CN_A" and len(digits) == 6:
        if digits.startswith(("5", "6", "9")):
            return f"SH{digits}", digits
        if digits.startswith(("4", "8")):
            return f"BJ{digits}", digits
        return f"SZ{digits}", digits
    if market == "HK" and 1 <= len(digits) <= 5:
        padded = digits.zfill(5)
        return padded, padded
    return None, digits


def _parse_tencent_line(raw_body: str, currency: str) -> dict[str, Any] | None:
    """Parse one `v_<code>="..."` payload from Tencent qt.gtimg.cn."""
    parts = raw_body.split("~")
    if len(parts) < 35:
        return None
    price = _safe_float(parts[3])
    prev_close = _safe_float(parts[4])
    if price is None or price == 0:
        # Fallback to prev_close when market closed & last price is 0
        price = prev_close if (prev_close and prev_close > 0) else None
    change_amt = _safe_float(parts[31])
    change_pct = _safe_float(parts[32])
    day_high = _safe_float(parts[33])
    day_low = _safe_float(parts[34])
    volume = _safe_float(parts[6])
    turnover_rate = _safe_float(parts[38]) if len(parts) > 38 else None
    pe_ttm = _safe_float(parts[39]) if len(parts) > 39 else None
    float_mcap = _safe_float(parts[44]) if len(parts) > 44 else None
    total_mcap = _safe_float(parts[45]) if len(parts) > 45 else None
    pb = _safe_float(parts[46]) if len(parts) > 46 else None
    pe_dynamic = _safe_float(parts[52]) if len(parts) > 52 else None
    if pe_ttm is None and pe_dynamic is not None:
        pe_ttm = pe_dynamic
    return {
        "name": parts[1].strip() if len(parts) > 1 else "",
        "price": round(price, 4) if price is not None else None,
        "prev_close": round(prev_close, 4) if prev_close is not None else None,
        "change_amount": round(change_amt, 4) if change_amt is not None else None,
        "change_pct": round(change_pct, 2) if change_pct is not None else None,
        "day_high": round(day_high, 4) if day_high is not None else None,
        "day_low": round(day_low, 4) if day_low is not None else None,
        "volume": volume,
        "turnover_rate": round(turnover_rate, 2) if turnover_rate is not None else None,
        "pe_ttm": round(pe_ttm, 2) if pe_ttm is not None else None,
        "pe_dynamic": round(pe_dynamic, 2) if pe_dynamic is not None else None,
        "pb": round(pb, 2) if pb is not None else None,
        "float_market_cap_yi": round(float_mcap, 2) if float_mcap is not None else None,
        "total_market_cap_yi": round(total_mcap, 2) if total_mcap is not None else None,
        "currency": currency,
        "source": "tencent",
    }


def _parse_sina_line(code: str, raw_body: str, currency: str) -> dict[str, Any] | None:
    """Parse one `var hq_str_<code>="..."` payload from Sina Finance."""
    if not raw_body.strip():
        return None
    parts = raw_body.split(",")
    if code.startswith("hf_"):
        # [0]=price, [4]=high, [5]=low, [7]=prev_close, [8]=open, [12]=date, [13]=name
        price = _safe_float(parts[0]) if len(parts) > 0 else None
        prev_close = _safe_float(parts[7]) if len(parts) > 7 else None
        if prev_close is None or prev_close <= 0:
            prev_close = _safe_float(parts[8]) if len(parts) > 8 else None
        day_high = _safe_float(parts[4]) if len(parts) > 4 else None
        day_low = _safe_float(parts[5]) if len(parts) > 5 else None
        if price is None:
            return None
        change_amt = round(price - prev_close, 4) if prev_close and prev_close > 0 else None
        change_pct = (
            round(((price - prev_close) / prev_close) * 100.0, 2)
            if prev_close and prev_close > 0
            else None
        )
        return {
            "price": round(price, 4),
            "prev_close": round(prev_close, 4) if prev_close is not None else None,
            "change_amount": change_amt,
            "change_pct": change_pct,
            "day_high": round(day_high, 4) if day_high is not None else None,
            "day_low": round(day_low, 4) if day_low is not None else None,
            "volume": None,
            "currency": currency,
            "source": "sina",
        }
    if code.startswith("nf_"):
        # [0]=name, [2]=open, [3]=high, [4]=low, [8]=last, [10]=prev_settle, [14]=vol
        price = _safe_float(parts[8]) if len(parts) > 8 else None
        if price is None or price == 0:
            price = _safe_float(parts[7]) if len(parts) > 7 else None
        if price is None or price == 0:
            price = _safe_float(parts[6]) if len(parts) > 6 else None
        prev_settle = _safe_float(parts[10]) if len(parts) > 10 else None
        if prev_settle is None or prev_settle <= 0:
            prev_settle = _safe_float(parts[5]) if len(parts) > 5 else None
        day_high = _safe_float(parts[3]) if len(parts) > 3 else None
        day_low = _safe_float(parts[4]) if len(parts) > 4 else None
        volume = _safe_float(parts[14]) if len(parts) > 14 else None
        if price is None:
            return None
        change_amt = round(price - prev_settle, 4) if prev_settle and prev_settle > 0 else None
        change_pct = (
            round(((price - prev_settle) / prev_settle) * 100.0, 2)
            if prev_settle and prev_settle > 0
            else None
        )
        return {
            "price": round(price, 4),
            "prev_close": round(prev_settle, 4) if prev_settle is not None else None,
            "change_amount": change_amt,
            "change_pct": change_pct,
            "day_high": round(day_high, 4) if day_high is not None else None,
            "day_low": round(day_low, 4) if day_low is not None else None,
            "volume": volume,
            "currency": currency,
            "source": "sina",
        }
    if code.startswith("f_"):
        # Sina mutual fund: name,dwjz,ljjz,prev_dwjz,date,scale
        dwjz = _safe_float(parts[1]) if len(parts) > 1 else None
        prev_dwjz = _safe_float(parts[3]) if len(parts) > 3 else None
        if dwjz is None:
            return None
        change_amt = round(dwjz - prev_dwjz, 4) if prev_dwjz and prev_dwjz > 0 else None
        change_pct = (
            round(((dwjz - prev_dwjz) / prev_dwjz) * 100.0, 2)
            if prev_dwjz and prev_dwjz > 0
            else None
        )
        return {
            "price": round(dwjz, 4),
            "prev_close": round(prev_dwjz, 4) if prev_dwjz is not None else None,
            "change_amount": change_amt,
            "change_pct": change_pct,
            "currency": "CNY",
            "source": "sina_fund",
        }
    return None


async def _fetch_tencent_batch(
    codes: list[tuple[str, str]],
) -> dict[str, dict[str, Any]]:
    """Batch-fetch Tencent quotes. `codes` is a list of (tencent_code, currency)."""
    if not codes:
        return {}
    unique_map: dict[str, str] = {}
    for code, curr in codes:
        unique_map[code] = curr
    query_str = ",".join(unique_map.keys())
    url = f"https://qt.gtimg.cn/q={query_str}"
    results: dict[str, dict[str, Any]] = {}
    try:
        async with _make_async_client(timeout=7.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            text = resp.content.decode("gbk", errors="replace")
        for match in re.finditer(r'v_([^=]+)="([^"]*)";', text):
            code = match.group(1).strip()
            body = match.group(2)
            curr = unique_map.get(code, "CNY")
            parsed = _parse_tencent_line(body, curr)
            if parsed:
                results[code] = parsed
    except Exception as exc:
        logger.debug("Tencent batch quote failed (%s): %s", query_str, exc)
    return results


async def _fetch_sina_batch(
    codes: list[tuple[str, str]],
) -> dict[str, dict[str, Any]]:
    """Batch-fetch Sina Finance quotes for gold, futures, and mutual fund fallback."""
    if not codes:
        return {}
    unique_map: dict[str, str] = {}
    for code, curr in codes:
        unique_map[code] = curr
    query_str = ",".join(unique_map.keys())
    url = f"https://hq.sinajs.cn/list={query_str}"
    results: dict[str, dict[str, Any]] = {}
    try:
        async with _make_async_client(
            timeout=7.0,
            headers={"Referer": "https://finance.sina.com.cn/"},
        ) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            text = resp.content.decode("gbk", errors="replace")
        for match in re.finditer(r'var hq_str_([^=]+)="([^"]*)";', text):
            code = match.group(1).strip()
            body = match.group(2)
            curr = unique_map.get(code, "CNY")
            parsed = _parse_sina_line(code, body, curr)
            if parsed:
                results[code] = parsed
    except Exception as exc:
        logger.debug("Sina batch quote failed (%s): %s", query_str, exc)
    return results


async def _fetch_fund_quote_dict(symbol: str) -> dict[str, Any] | None:
    """Fetch Chinese mutual fund latest NAV from Eastmoney lsjz (Sina fallback)."""
    digits = "".join(ch for ch in symbol if ch.isdigit())
    if len(digits) != 6:
        return None
    url = "https://api.fund.eastmoney.com/f10/lsjz"
    params = {"fundCode": digits, "pageIndex": "1", "pageSize": "2"}
    try:
        async with _make_async_client(
            timeout=7.0,
            headers={"Referer": "https://fundf10.eastmoney.com/"},
        ) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            payload = resp.json()
            rows = (payload.get("Data") or {}).get("LSJZList") or []
            if rows:
                latest = rows[0]
                dwjz = _safe_float(latest.get("DWJZ"))
                jzzzl = _safe_float(latest.get("JZZZL"))
                prev_dwjz = _safe_float(rows[1].get("DWJZ")) if len(rows) > 1 else None
                if dwjz is not None:
                    change_amt = (
                        round(dwjz - prev_dwjz, 4)
                        if prev_dwjz is not None and prev_dwjz > 0
                        else (
                            round(dwjz * jzzzl / (100.0 + jzzzl), 4)
                            if jzzzl is not None and (100.0 + jzzzl) != 0
                            else None
                        )
                    )
                    return {
                        "price": round(dwjz, 4),
                        "prev_close": round(prev_dwjz, 4) if prev_dwjz is not None else None,
                        "change_pct": round(jzzzl, 2) if jzzzl is not None else None,
                        "change_amount": change_amt,
                        "currency": "CNY",
                        "source": "eastmoney_fund",
                        "nav_date": latest.get("FSRQ"),
                        "acc_nav": _safe_float(latest.get("LJJZ")),
                        "buy_status": latest.get("SGZT"),
                        "redeem_status": latest.get("SHZT"),
                    }
    except Exception as exc:
        logger.debug("Eastmoney fund quote failed for %s: %s", digits, exc)

    # Sina fallback
    sina_res = await _fetch_sina_batch([(f"f_{digits}", "CNY")])
    return sina_res.get(f"f_{digits}")


async def _fetch_crypto_quote_dict(symbol: str) -> dict[str, Any] | None:
    """Fetch crypto real-time 24h ticker from OKX public API."""
    inst_id = _to_okx_inst_id(symbol)
    if not inst_id:
        return None
    url = "https://www.okx.com/api/v5/market/ticker"
    params = {"instId": inst_id}
    for use_proxy in (True, False):
        try:
            async with _make_async_client(timeout=7.0, use_system_proxy=use_proxy) as client:
                resp = await client.get(url, params=params)
                resp.raise_for_status()
                payload = resp.json()
                rows = payload.get("data") or []
                if not rows:
                    continue
                row = rows[0]
                last = _safe_float(row.get("last"))
                open24 = _safe_float(row.get("open24h"))
                high24 = _safe_float(row.get("high24h"))
                low24 = _safe_float(row.get("low24h"))
                vol_ccy = _safe_float(row.get("volCcy24h"))
                if last is None:
                    continue
                change_amt = round(last - open24, 4) if open24 and open24 > 0 else None
                change_pct = (
                    round(((last - open24) / open24) * 100.0, 2)
                    if open24 and open24 > 0
                    else None
                )
                return {
                    "price": round(last, 4) if last < 100 else round(last, 2),
                    "prev_close": round(open24, 4) if open24 is not None else None,
                    "change_amount": change_amt,
                    "change_pct": change_pct,
                    "day_high": round(high24, 4) if high24 is not None else None,
                    "day_low": round(low24, 4) if low24 is not None else None,
                    "volume": round(vol_ccy, 2) if vol_ccy is not None else None,
                    "currency": "USD",
                    "source": "okx",
                }
        except Exception as exc:
            logger.debug("OKX quote failed for %s (proxy=%s): %s", inst_id, use_proxy, exc)
    return None


def _dict_to_quote_item(asset: InvestAsset, data: dict[str, Any] | None, now: str) -> QuoteItem:
    if not data:
        return QuoteItem(
            asset_id=asset.id,
            market=asset.market,
            symbol=asset.symbol,
            name=asset.name,
            source="offline",
            updated_at=now,
        )
    return QuoteItem(
        asset_id=asset.id,
        market=asset.market,
        symbol=asset.symbol,
        name=asset.name,
        price=data.get("price"),
        change_pct=data.get("change_pct"),
        change_amount=data.get("change_amount"),
        volume=data.get("volume"),
        currency=data.get("currency"),
        pe_ttm=data.get("pe_ttm"),
        pb=data.get("pb"),
        market_cap_yi=data.get("total_market_cap_yi"),
        source=str(data.get("source") or "live"),
        updated_at=now,
    )


async def _fetch_single_quote_dict(asset: InvestAsset) -> dict[str, Any] | None:
    if asset.market == "FUND":
        return await _fetch_fund_quote_dict(asset.symbol)
    if asset.market == "CRYPTO":
        return await _fetch_crypto_quote_dict(asset.symbol)
    t_code, t_curr = _to_tencent_code(asset.market, asset.symbol)
    if t_code:
        res = await _fetch_tencent_batch([(t_code, t_curr)])
        return res.get(t_code)
    s_code, s_curr = _to_sina_code(asset.market, asset.symbol)
    if s_code:
        res = await _fetch_sina_batch([(s_code, s_curr)])
        return res.get(s_code)
    return None


async def fetch_single_quote(asset: InvestAsset) -> QuoteItem:
    """Fetch real-time snapshot quote for any supported asset class."""
    now = utc_now_iso()
    if asset.market == "SECTOR":
        return QuoteItem(
            asset_id=asset.id,
            market=asset.market,
            symbol=asset.symbol,
            name=asset.name,
            source="unsupported_symbol",
            updated_at=now,
        )
    data = await _fetch_single_quote_dict(asset)
    if data is None:
        t_code, _ = _to_tencent_code(asset.market, asset.symbol)
        s_code, _ = _to_sina_code(asset.market, asset.symbol)
        okx_id = _to_okx_inst_id(asset.symbol) if asset.market == "CRYPTO" else None
        fund_digits = "".join(c for c in asset.symbol if c.isdigit())
        has_mapping = bool(
            t_code or s_code or okx_id or (asset.market == "FUND" and len(fund_digits) == 6)
        )
        return QuoteItem(
            asset_id=asset.id,
            market=asset.market,
            symbol=asset.symbol,
            name=asset.name,
            source="offline" if has_mapping else "unsupported_symbol",
            updated_at=now,
        )
    return _dict_to_quote_item(asset, data, now)


async def fetch_quotes_for_assets(assets: list[InvestAsset]) -> list[QuoteItem]:
    """Batch & concurrently fetch real-time quotes across all supported asset classes."""
    now = utc_now_iso()
    tencent_items: list[tuple[InvestAsset, str, str]] = []
    sina_items: list[tuple[InvestAsset, str, str]] = []
    fund_items: list[InvestAsset] = []
    crypto_items: list[InvestAsset] = []
    unsupported_ids: set[str] = set()

    for asset in assets:
        if asset.market == "FUND":
            digits = "".join(c for c in asset.symbol if c.isdigit())
            if len(digits) == 6:
                fund_items.append(asset)
            else:
                unsupported_ids.add(asset.id)
        elif asset.market == "CRYPTO":
            if _to_okx_inst_id(asset.symbol):
                crypto_items.append(asset)
            else:
                unsupported_ids.add(asset.id)
        else:
            t_code, t_curr = _to_tencent_code(asset.market, asset.symbol)
            if t_code:
                tencent_items.append((asset, t_code, t_curr))
            else:
                s_code, s_curr = _to_sina_code(asset.market, asset.symbol)
                if s_code:
                    sina_items.append((asset, s_code, s_curr))
                else:
                    unsupported_ids.add(asset.id)

    async def _run_funds() -> dict[str, dict[str, Any] | None]:
        if not fund_items:
            return {}
        res_list = await asyncio.gather(
            *(_fetch_fund_quote_dict(a.symbol) for a in fund_items),
            return_exceptions=True,
        )
        out: dict[str, dict[str, Any] | None] = {}
        for a, r in zip(fund_items, res_list, strict=True):
            out[a.id] = r if isinstance(r, dict) else None
        return out

    async def _run_cryptos() -> dict[str, dict[str, Any] | None]:
        if not crypto_items:
            return {}
        res_list = await asyncio.gather(
            *(_fetch_crypto_quote_dict(a.symbol) for a in crypto_items),
            return_exceptions=True,
        )
        out: dict[str, dict[str, Any] | None] = {}
        for a, r in zip(crypto_items, res_list, strict=True):
            out[a.id] = r if isinstance(r, dict) else None
        return out

    tencent_map, sina_map, fund_map, crypto_map = await asyncio.gather(
        _fetch_tencent_batch([(c, curr) for _, c, curr in tencent_items]),
        _fetch_sina_batch([(c, curr) for _, c, curr in sina_items]),
        _run_funds(),
        _run_cryptos(),
    )

    data_by_id: dict[str, dict[str, Any] | None] = {}
    for asset, code, _ in tencent_items:
        data_by_id[asset.id] = tencent_map.get(code)
    for asset, code, _ in sina_items:
        data_by_id[asset.id] = sina_map.get(code)
    data_by_id.update(fund_map)
    data_by_id.update(crypto_map)

    quotes: list[QuoteItem] = []
    for asset in assets:
        if asset.id in unsupported_ids:
            quotes.append(
                QuoteItem(
                    asset_id=asset.id,
                    market=asset.market,
                    symbol=asset.symbol,
                    name=asset.name,
                    source="unsupported_symbol",
                    updated_at=now,
                )
            )
        else:
            quotes.append(_dict_to_quote_item(asset, data_by_id.get(asset.id), now))
    return quotes


_BULLISH_WORDS = [
    "利好",
    "大涨",
    "涨停",
    "突破",
    "超预期",
    "增长",
    "签约",
    "中标",
    "回购",
    "增持",
    "降息",
    "政策支持",
    "翻倍",
    "预增",
    "新高",
]
_BEARISH_WORDS = [
    "利空",
    "大跌",
    "跌停",
    "减持",
    "下调",
    "亏损",
    "预亏",
    "制裁",
    "立案",
    "处罚",
    "暴跌",
    "不及预期",
    "停产",
    "违约",
]


async def evaluate_price_alerts(
    assets: list[InvestAsset],
    quotes: list[QuoteItem],
) -> list[dict[str, Any]]:
    """Evaluate configured price/pct alert rules and dispatch notifications when breached."""
    quote_map = {q.asset_id: q for q in quotes}
    triggered: list[dict[str, Any]] = []

    for asset in assets:
        quote = quote_map.get(asset.id)
        if not quote or (quote.price is None and quote.change_pct is None):
            continue
        try:
            rules = [AlertRule(**r) for r in json.loads(asset.alert_rules_json or "[]")]
        except Exception:
            rules = []

        for rule in rules:
            if not rule.enabled:
                continue
            hit = False
            reason = ""
            if rule.rule_type == "price_above" and quote.price is not None:
                hit = quote.price >= rule.threshold
                reason = f"现价 {quote.price} ≥ 预警位 {rule.threshold}"
            elif rule.rule_type == "price_below" and quote.price is not None:
                hit = quote.price <= rule.threshold
                reason = f"现价 {quote.price} ≤ 支撑位 {rule.threshold}"
            elif rule.rule_type == "pct_change_above" and quote.change_pct is not None:
                hit = quote.change_pct >= rule.threshold
                reason = f"涨幅 {quote.change_pct}% ≥ {rule.threshold}%"
            elif rule.rule_type == "pct_change_below" and quote.change_pct is not None:
                hit = quote.change_pct <= rule.threshold
                reason = f"跌幅 {quote.change_pct}% ≤ {rule.threshold}%"

            if hit:
                alert_info = {
                    "asset_id": asset.id,
                    "symbol": asset.symbol,
                    "name": asset.name,
                    "reason": reason,
                    "note": rule.note,
                }
                triggered.append(alert_info)
                await dispatch_notification(
                    title=f"异动预警：{asset.name} ({asset.symbol})",
                    body=f"{reason}" + (f" · {rule.note}" if rule.note else ""),
                    severity="critical",
                    deep_link="/investing",
                )
                await event_hub.broadcast("invest.alert_triggered", alert_info)
    return triggered


def _heuristic_analyze_event(
    title: str,
    content: str,
    assets: list[InvestAsset],
) -> dict[str, Any]:
    full_text = f"{title}\n{content}"
    lower = full_text.lower()

    matched_ids: list[str] = []
    matched_names: list[str] = []
    score = 15

    for asset in assets:
        hit_direct = asset.name.lower() in lower or asset.symbol.lower() in lower
        tags = json.loads(asset.sector_tags or "[]")
        hit_tags = [str(t) for t in tags if str(t).strip() and str(t).lower() in lower]
        if hit_direct:
            matched_ids.append(asset.id)
            matched_names.append(f"{asset.name}({asset.symbol})")
            score += 45 if asset.group_type == "holding" else 35
        elif hit_tags:
            matched_ids.append(asset.id)
            matched_names.append(f"{asset.name}[{'/'.join(hit_tags)}]")
            score += 25 if asset.group_type == "holding" else 20

    bull_hits = sum(1 for w in _BULLISH_WORDS if w in full_text)
    bear_hits = sum(1 for w in _BEARISH_WORDS if w in full_text)
    if bull_hits > bear_hits:
        sentiment = "bullish"
        score += 10
    elif bear_hits > bull_hits:
        sentiment = "bearish"
        score += 10
    else:
        sentiment = "neutral"

    relevance = min(100, score) if matched_ids else min(40, score)

    if matched_names:
        direction_zh = {
            "bullish": "偏利好催化",
            "bearish": "偏利空风险",
            "neutral": "中性跟踪",
        }[sentiment]
        analysis = (
            f"命中关注标的/赛道：{', '.join(matched_names[:5])}。"
            f"初步判断为【{direction_zh}】（相关性 {relevance}/100），"
            f"建议结合核心持仓逻辑复核基本面影响。"
        )
    else:
        analysis = "未直接命中当前自选标的或关注赛道标签，已降噪收纳。"

    return {
        "matched_asset_ids": matched_ids,
        "sentiment": sentiment,
        "relevance_score": relevance,
        "ai_impact_analysis": analysis,
    }


async def analyze_event_for_portfolio(
    title: str,
    content: str,
    assets: list[InvestAsset],
    *,
    source: str = "manual",
) -> dict[str, Any]:
    """Score event relevance & impact against user's watchlist (default LLM if configured)."""
    from app.core.llm_client import complete_default_llm_json

    heuristic = _heuristic_analyze_event(title, content, assets)
    if not assets:
        return heuristic

    # For bulk 24/7 news feeds, only invoke LLM when pre-filter finds a portfolio signal;
    # for explicit manual/clipping intelligence entries, always run LLM if configured.
    if (
        source not in {"manual", "clipping"}
        and not heuristic["matched_asset_ids"]
        and heuristic["relevance_score"] < 35
    ):
        return heuristic

    asset_briefs = [
        {
            "id": a.id,
            "symbol": a.symbol,
            "name": a.name,
            "group": a.group_type,
            "tags": json.loads(a.sector_tags or "[]"),
            "thesis": a.core_thesis or "",
        }
        for a in assets[:30]
    ]
    prompt = (
        "You are a focused A-share/HK/US investment research filter. "
        "Evaluate the news event against the user's watchlist.\n"
        "Return strict JSON ONLY: {matched_asset_ids: string[], "
        "sentiment: 'bullish'|'bearish'|'neutral', relevance_score: 0-100, "
        "ai_impact_analysis: concise Chinese transmission-chain analysis}.\n\n"
        f"Watchlist: {json.dumps(asset_briefs, ensure_ascii=False)}\n\n"
        f"Event Title: {title}\nEvent Content: {content[:1800]}"
    )
    try:
        res = await complete_default_llm_json(
            system_prompt="Concise investment catalyst analyst. Output strict JSON only.",
            user_prompt=prompt,
            temperature=0.1,
            max_tokens=700,
            timeout=45.0,
            feature="invest_analysis",
            source_title=title[:120],
        )
        if res is None:
            return heuristic
        parsed, _cfg = res
        valid_ids = {a.id for a in assets}
        raw_matched = parsed.get("matched_asset_ids")
        matched = (
            [i for i in raw_matched if i in valid_ids]
            if isinstance(raw_matched, list)
            else heuristic["matched_asset_ids"]
        )
        sentiment = parsed.get("sentiment")
        if sentiment not in {"bullish", "bearish", "neutral"}:
            sentiment = heuristic["sentiment"]
        score = max(0, min(100, int(parsed.get("relevance_score", heuristic["relevance_score"]))))
        return {
            "matched_asset_ids": matched,
            "sentiment": sentiment,
            "relevance_score": score,
            "ai_impact_analysis": str(
                parsed.get("ai_impact_analysis") or heuristic["ai_impact_analysis"]
            ),
        }
    except Exception as exc:
        logger.warning("LLM invest event analysis failed, using heuristic: %s", exc)
        return heuristic


async def ingest_invest_event(
    db: Session,
    *,
    source: str,
    title: str,
    content: str,
    published_at: str | None = None,
    external_id: str | None = None,
) -> tuple[InvestEvent, bool]:
    """Deduplicate, analyze against portfolio, persist, and push if relevance >= 75."""
    if external_id:
        existing = db.scalar(select(InvestEvent).where(InvestEvent.external_id == external_id))
        if existing:
            return existing, False

    assets = list(db.scalars(select(InvestAsset)).all())
    analysis = await analyze_event_for_portfolio(title, content, assets, source=source)

    now = utc_now_iso()
    evt = InvestEvent(
        id=new_ulid("evt"),
        source=source,
        external_id=external_id,
        title=title.strip(),
        content=content.strip(),
        published_at=published_at or now,
        matched_asset_ids=json.dumps(analysis["matched_asset_ids"], ensure_ascii=False),
        sentiment=analysis["sentiment"],
        relevance_score=int(analysis["relevance_score"]),
        ai_impact_analysis=analysis["ai_impact_analysis"],
        notified=0,
        created_at=now,
    )
    db.add(evt)
    db.commit()
    db.refresh(evt)

    if evt.relevance_score >= 75:
        await dispatch_notification(
            title=f"投研高优催化 ({evt.relevance_score}分) · {evt.title[:36]}",
            body=evt.ai_impact_analysis or evt.content[:120],
            severity="normal",
            deep_link="/investing",
        )
        evt.notified = 1
        db.commit()
        await event_hub.broadcast(
            "invest.event_alert",
            {
                "id": evt.id,
                "title": evt.title,
                "sentiment": evt.sentiment,
                "relevance_score": evt.relevance_score,
            },
        )
    else:
        await event_hub.broadcast("invest.updated", {"action": "event_created", "id": evt.id})

    return evt, True


def _cls_sign(params: dict[str, str]) -> str:
    qs = "&".join(f"{k}={params[k]}" for k in sorted(params))
    sha1 = hashlib.sha1(qs.encode("utf-8")).hexdigest()
    return hashlib.md5(sha1.encode("utf-8")).hexdigest()


async def sync_cls_telegraph(db: Session, limit: int = 20) -> dict[str, int]:
    """Pull latest Cailianpress (财联社) telegraph via signed v1 roll API."""
    now_ts = str(int(time.time()))
    params = {
        "app": "CailianpressWeb",
        "category": "",
        "lastTime": now_ts,
        "last_time": now_ts,
        "os": "web",
        "refresh_type": "1",
        "rn": str(limit),
        "sv": "8.4.6",
    }
    params["sign"] = _cls_sign(params)
    url = "https://www.cls.cn/v1/roll/get_roll_list"
    items: list[dict[str, Any]] = []
    try:
        async with httpx.AsyncClient(
            timeout=10.0,
            headers={
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
                "Referer": "https://www.cls.cn/telegraph",
            },
        ) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            payload = resp.json()
            items = payload.get("data", {}).get("roll_data", []) or []
    except Exception as exc:
        logger.warning("CLS telegraph sync failed: %s", exc)
        return {"fetched": 0, "created": 0, "high_relevance": 0}

    created = 0
    high_rel = 0
    for raw in items[:limit]:
        ext_id = f"cls_{raw.get('id')}" if raw.get("id") else None
        raw_title = str(raw.get("title") or "").strip()
        raw_content = str(raw.get("content") or raw.get("brief") or "").strip()
        if not raw_content:
            continue
        title = raw_title or raw_content[:48]
        ctime = raw.get("ctime")
        pub_iso = (
            datetime.fromtimestamp(int(ctime), tz=UTC).isoformat(timespec="seconds")
            if isinstance(ctime, (int, float))
            else utc_now_iso()
        )
        evt, is_new = await ingest_invest_event(
            db,
            source="cls_telegraph",
            title=title,
            content=raw_content,
            published_at=pub_iso,
            external_id=ext_id,
        )
        if is_new:
            created += 1
            if evt.relevance_score >= 75:
                high_rel += 1

    return {"fetched": len(items[:limit]), "created": created, "high_relevance": high_rel}


async def sync_eastmoney_news(db: Session, limit: int = 20) -> dict[str, int]:
    """Pull latest Eastmoney (东方财富) 7x24 fast financial news."""
    url = "https://np-weblist.eastmoney.com/comm/web/getFastNewsList"
    params = {
        "client": "web",
        "biz": "web_724",
        "fastColumn": "102",
        "sortEnd": "",
        "pageSize": str(limit),
        "req_trace": str(int(time.time() * 1000)),
    }
    items: list[dict[str, Any]] = []
    try:
        async with httpx.AsyncClient(
            timeout=10.0,
            headers={
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
                "Referer": "https://kuaixun.eastmoney.com/",
            },
        ) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            payload = resp.json()
            items = payload.get("data", {}).get("fastNewsList", []) or []
    except Exception as exc:
        logger.warning("Eastmoney 7x24 news sync failed: %s", exc)
        return {"fetched": 0, "created": 0, "high_relevance": 0}

    cst = timezone(timedelta(hours=8))
    created = 0
    high_rel = 0
    for raw in items[:limit]:
        code = raw.get("code") or raw.get("realSort")
        ext_id = f"em_{code}" if code else None
        raw_title = str(raw.get("title") or "").strip()
        raw_content = str(raw.get("summary") or raw_title).strip()
        if not raw_content:
            continue
        title = raw_title or raw_content[:48]
        show_time = str(raw.get("showTime") or "").strip()
        try:
            dt = datetime.strptime(show_time, "%Y-%m-%d %H:%M:%S").replace(tzinfo=cst)
            pub_iso = dt.astimezone(UTC).isoformat(timespec="seconds")
        except ValueError:
            pub_iso = utc_now_iso()

        evt, is_new = await ingest_invest_event(
            db,
            source="eastmoney",
            title=title,
            content=raw_content,
            published_at=pub_iso,
            external_id=ext_id,
        )
        if is_new:
            created += 1
            if evt.relevance_score >= 75:
                high_rel += 1

    return {"fetched": len(items[:limit]), "created": created, "high_relevance": high_rel}


async def sync_ths_news(db: Session, limit: int = 20) -> dict[str, int]:
    """Pull latest 10jqka / Tonghuashun (同花顺) 7x24 stock telegraph news."""
    url = "https://news.10jqka.com.cn/tapp/news/push/stock/"
    params = {"page": "1", "tag": "", "track": "website", "pagesize": str(limit)}
    items: list[dict[str, Any]] = []
    try:
        async with httpx.AsyncClient(
            timeout=10.0,
            headers={
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
                "Referer": "https://news.10jqka.com.cn/",
            },
        ) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            payload = resp.json()
            items = payload.get("data", {}).get("list", []) or []
    except Exception as exc:
        logger.warning("THS (10jqka) news sync failed: %s", exc)
        return {"fetched": 0, "created": 0, "high_relevance": 0}

    created = 0
    high_rel = 0
    for raw in items[:limit]:
        item_id = raw.get("id") or raw.get("seq")
        ext_id = f"ths_{item_id}" if item_id else None
        raw_title = str(raw.get("title") or "").strip()
        raw_content = str(raw.get("digest") or raw.get("short") or raw_title).strip()
        if not raw_content:
            continue
        title = raw_title or raw_content[:48]
        ctime = raw.get("ctime")
        try:
            pub_iso = datetime.fromtimestamp(int(str(ctime)), tz=UTC).isoformat(timespec="seconds")
        except (TypeError, ValueError):
            pub_iso = utc_now_iso()

        evt, is_new = await ingest_invest_event(
            db,
            source="ths_telegraph",
            title=title,
            content=raw_content,
            published_at=pub_iso,
            external_id=ext_id,
        )
        if is_new:
            created += 1
            if evt.relevance_score >= 75:
                high_rel += 1

    return {"fetched": len(items[:limit]), "created": created, "high_relevance": high_rel}


async def sync_market_news(
    db: Session,
    *,
    sources: list[str] | None = None,
    limit: int = 15,
) -> dict[str, Any]:
    """Sync one or more financial news feeds (cls, eastmoney, ths)."""
    selected = sources or ["cls", "eastmoney", "ths"]
    by_source: dict[str, dict[str, int]] = {}
    total_fetched = 0
    total_created = 0
    total_high = 0

    for src in selected:
        key = src.strip().lower()
        if key in {"cls", "cls_telegraph"}:
            res = await sync_cls_telegraph(db, limit=limit)
            by_source["cls"] = res
        elif key in {"eastmoney", "em"}:
            res = await sync_eastmoney_news(db, limit=limit)
            by_source["eastmoney"] = res
        elif key in {"ths", "ths_telegraph", "10jqka"}:
            res = await sync_ths_news(db, limit=limit)
            by_source["ths"] = res
        else:
            continue
        total_fetched += res["fetched"]
        total_created += res["created"]
        total_high += res["high_relevance"]

    return {
        "fetched": total_fetched,
        "created": total_created,
        "high_relevance": total_high,
        "by_source": by_source,
    }


# ---------------------------------------------------------------------------
# Stock Deep Profile (Company Info, Main Business, Shareholders, Quarterly
# Financials, Concept Themes, Related News, Institutional Price Targets)
# ---------------------------------------------------------------------------
def _format_quarter_label(report_date: str) -> str:
    d = str(report_date or "").strip()[:10]
    if len(d) < 10:
        return d
    year = d[:4]
    mmdd = d[5:10]
    mapping = {"03-31": "Q1", "06-30": "Q2", "09-30": "Q3", "12-31": "Q4"}
    return f"{year}{mapping.get(mmdd, mmdd)}"


def _normalize_ratio_pct(val: float | None) -> float | None:
    if val is None:
        return None
    if 0.0 <= abs(val) <= 1.05:
        return round(val * 100.0, 2)
    return round(val, 2)


async def _fetch_em_json(
    client: httpx.AsyncClient,
    url: str,
    params: dict[str, str] | None = None,
) -> dict[str, Any] | list[Any] | None:
    try:
        resp = await client.get(url, params=params)
        resp.raise_for_status()
        text = resp.text.strip()
        if not text or text.startswith("<"):
            return None
        return resp.json()
    except Exception as exc:
        logger.debug("Eastmoney F10 request failed (%s): %s", url, exc)
        return None


def _collect_local_related_news(db: Session, asset: InvestAsset) -> list[StockNewsItem]:
    stmt = (
        select(InvestEvent)
        .order_by(InvestEvent.published_at.desc(), InvestEvent.created_at.desc())
        .limit(80)
    )
    rows = db.scalars(stmt).all()
    sym_lower = asset.symbol.strip().lower()
    name_lower = asset.name.strip().lower()
    items: list[StockNewsItem] = []
    for evt in rows:
        try:
            matched_ids = json.loads(evt.matched_asset_ids or "[]")
        except Exception:
            matched_ids = []
        haystack = f"{evt.title} {evt.content}".lower()
        if (
            asset.id in matched_ids
            or (len(name_lower) >= 2 and name_lower in haystack)
            or (len(sym_lower) >= 4 and sym_lower in haystack)
        ):
            items.append(
                StockNewsItem(
                    title=evt.title,
                    published_at=(evt.published_at or evt.created_at)[:16].replace("T", " "),
                    source=evt.source,
                    category="自选关联快讯",
                    sentiment=evt.sentiment,
                    summary=(evt.ai_impact_analysis or evt.content)[:180],
                )
            )
        if len(items) >= 10:
            break
    return items


async def fetch_asset_profile(
    db: Session,
    asset: InvestAsset,
    *,
    refresh: bool = False,
) -> StockProfileResponse:
    """Fetch deep research profile for stocks and enriched live summary for all assets."""
    cache_key = f"{asset.id}:{asset.market}:{asset.symbol}"
    now_mono = time.monotonic()
    if not refresh and cache_key in _PROFILE_CACHE:
        ts, cached = _PROFILE_CACHE[cache_key]
        if now_mono - ts < _PROFILE_CACHE_TTL_SEC:
            return cached

    now_iso = utc_now_iso()
    local_news = _collect_local_related_news(db, asset)
    local_tags = [str(t) for t in json.loads(asset.sector_tags or "[]") if str(t).strip()]

    quote_data = await _fetch_single_quote_dict(asset)
    currency = str((quote_data or {}).get("currency") or "CNY")
    profile = StockProfileResponse(
        asset_id=asset.id,
        market=asset.market,
        symbol=asset.symbol,
        name=asset.name,
        currency=currency,
        price=(quote_data or {}).get("price"),
        change_pct=(quote_data or {}).get("change_pct"),
        change_amount=(quote_data or {}).get("change_amount"),
        day_high=(quote_data or {}).get("day_high"),
        day_low=(quote_data or {}).get("day_low"),
        prev_close=(quote_data or {}).get("prev_close"),
        volume=(quote_data or {}).get("volume"),
        turnover_rate=(quote_data or {}).get("turnover_rate"),
        total_market_cap_yi=(quote_data or {}).get("total_market_cap_yi"),
        float_market_cap_yi=(quote_data or {}).get("float_market_cap_yi"),
        pe_ttm=(quote_data or {}).get("pe_ttm"),
        pe_dynamic=(quote_data or {}).get("pe_dynamic"),
        pb=(quote_data or {}).get("pb"),
        quote_source=str((quote_data or {}).get("source") or "offline"),
        concepts=list(local_tags),
        related_news=list(local_news),
        fetched_at=now_iso,
    )

    if asset.market == "FUND" and quote_data:
        extra_bits: list[str] = []
        if quote_data.get("nav_date"):
            extra_bits.append(f"净值日期：{quote_data['nav_date']}")
        if quote_data.get("acc_nav") is not None:
            extra_bits.append(f"累计净值：{quote_data['acc_nav']}")
        if quote_data.get("buy_status"):
            extra_bits.append(f"申购状态：{quote_data['buy_status']}")
        if quote_data.get("redeem_status"):
            extra_bits.append(f"赎回状态：{quote_data['redeem_status']}")
        if extra_bits:
            profile.notes.append(" · ".join(extra_bits))

    em_code, bare_digits = _to_eastmoney_f10_code(asset.market, asset.symbol)

    if asset.market == "CN_A" and em_code and len(bare_digits) == 6:
        end_date = datetime.now(UTC).strftime("%Y-%m-%d")
        begin_date = (datetime.now(UTC) - timedelta(days=365)).strftime("%Y-%m-%d")
        headers = {"Referer": "https://emweb.securities.eastmoney.com/"}
        async with _make_async_client(timeout=10.0, headers=headers) as client:
            (
                survey_res,
                biz_res,
                holder_res,
                fin_q_res,
                fin_cum_res,
                concept_res,
                forecast_res,
                ann_res,
                report_res,
            ) = await asyncio.gather(
                _fetch_em_json(
                    client,
                    "https://emweb.securities.eastmoney.com/PC_HSF10/CompanySurvey/PageAjax",
                    {"code": em_code},
                ),
                _fetch_em_json(
                    client,
                    "https://emweb.securities.eastmoney.com/PC_HSF10/BusinessAnalysis/PageAjax",
                    {"code": em_code},
                ),
                _fetch_em_json(
                    client,
                    "https://emweb.securities.eastmoney.com/PC_HSF10/ShareholderResearch/PageAjax",
                    {"code": em_code},
                ),
                _fetch_em_json(
                    client,
                    "https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/ZYZBAjaxNew",
                    {"type": "2", "code": em_code},
                ),
                _fetch_em_json(
                    client,
                    "https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/ZYZBAjaxNew",
                    {"type": "0", "code": em_code},
                ),
                _fetch_em_json(
                    client,
                    "https://emweb.securities.eastmoney.com/PC_HSF10/CoreConception/PageAjax",
                    {"code": em_code},
                ),
                _fetch_em_json(
                    client,
                    "https://emweb.securities.eastmoney.com/PC_HSF10/ProfitForecast/PageAjax",
                    {"code": em_code},
                ),
                _fetch_em_json(
                    client,
                    "https://np-anotice-stock.eastmoney.com/api/security/ann",
                    {
                        "page_size": "10",
                        "page_index": "1",
                        "ann_type": "A",
                        "stock_list": bare_digits,
                    },
                ),
                _fetch_em_json(
                    client,
                    "https://reportapi.eastmoney.com/report/list",
                    {
                        "industryCode": "*",
                        "pageSize": "30",
                        "industry": "*",
                        "rating": "*",
                        "ratingChange": "*",
                        "beginTime": begin_date,
                        "endTime": end_date,
                        "pageNo": "1",
                        "qType": "0",
                        "code": bare_digits,
                    },
                ),
                return_exceptions=True,
            )

        # 1. Company basic info
        if isinstance(survey_res, dict):
            jbzl = (survey_res.get("jbzl") or [{}])[0] or {}
            fxxg = (survey_res.get("fxxg") or [{}])[0] or {}
            listing_raw = jbzl.get("LISTING_DATE") or fxxg.get("LISTING_DATE") or ""
            website_raw = str(jbzl.get("ORG_WEB") or "").strip()
            if website_raw and not website_raw.startswith(("http://", "https://")):
                website_raw = f"https://{website_raw}"
            profile.company = StockCompanyInfo(
                company_name=jbzl.get("ORG_NAME") or None,
                company_name_en=jbzl.get("ORG_NAME_EN") or None,
                industry=jbzl.get("EM2016") or jbzl.get("INDUSTRYCSRC1") or None,
                region=jbzl.get("PROVINCE") or None,
                listing_date=str(listing_raw)[:10] if listing_raw else None,
                chairman=jbzl.get("CHAIRMAN") or None,
                legal_person=jbzl.get("LEGAL_PERSON") or None,
                website=website_raw or None,
                profile=(str(jbzl.get("ORG_PROFILE") or "").strip() or None),
                main_business=(str(jbzl.get("MAIN_BUSINESS") or "").strip() or None),
            )

        # 2. Main business scope & revenue mix
        if isinstance(biz_res, dict):
            zyfw = (biz_res.get("zyfw") or [{}])[0] or {}
            scope = str(zyfw.get("BUSINESS_SCOPE") or "").strip()
            if scope:
                profile.company.business_scope = scope
            zygcfx = biz_res.get("zygcfx") or []
            if isinstance(zygcfx, list) and zygcfx:
                latest_date = str(zygcfx[0].get("REPORT_DATE") or "")
                latest_rows = [
                    r for r in zygcfx if str(r.get("REPORT_DATE") or "") == latest_date
                ]
                by_product = [r for r in latest_rows if str(r.get("MAINOP_TYPE")) == "2"]
                by_industry = [r for r in latest_rows if str(r.get("MAINOP_TYPE")) == "1"]
                chosen = by_product or by_industry or latest_rows
                chosen.sort(
                    key=lambda r: _safe_float(r.get("MBI_RATIO")) or 0.0,
                    reverse=True,
                )
                segments: list[StockBusinessSegment] = []
                for row in chosen[:8]:
                    seg_name = str(row.get("ITEM_NAME") or "").strip()
                    if not seg_name or seg_name in {"其他(补充)", "合计"}:
                        continue
                    inc_yuan = _safe_float(row.get("MAIN_BUSINESS_INCOME"))
                    segments.append(
                        StockBusinessSegment(
                            name=seg_name,
                            revenue_yi=round(inc_yuan / 1e8, 2) if inc_yuan is not None else None,
                            revenue_ratio=_normalize_ratio_pct(_safe_float(row.get("MBI_RATIO"))),
                            gross_margin=_normalize_ratio_pct(
                                _safe_float(
                                    row.get("GROSS_RPOFIT_RATIO") or row.get("GROSS_PROFIT_RATIO")
                                )
                            ),
                        )
                    )
                profile.business_segments = segments

        # 3. Shareholder counts
        if isinstance(holder_res, dict):
            gdrs = holder_res.get("gdrs") or []
            history: list[StockShareholderPoint] = []
            for row in gdrs[:6]:
                end_d = str(row.get("END_DATE") or "")[:10]
                if not end_d:
                    continue
                history.append(
                    StockShareholderPoint(
                        end_date=end_d,
                        holder_count=_safe_int(row.get("HOLDER_TOTAL_NUM")),
                        change_pct=(
                            round(float(v), 2)
                            if (v := _safe_float(row.get("TOTAL_NUM_RATIO"))) is not None
                            else None
                        ),
                        avg_shares=_safe_float(row.get("AVG_FREE_SHARES")),
                        avg_hold_amt=_safe_float(row.get("AVG_HOLD_AMT")),
                        concentration=str(row.get("HOLD_FOCUS") or "").strip() or None,
                    )
                )
            profile.shareholder_history = history
            if history:
                profile.shareholders = history[0]

        # 4. Last 1 year quarterly financials (single-quarter Q1-Q4)
        cum_by_date: dict[str, dict[str, Any]] = {}
        if isinstance(fin_cum_res, dict):
            for row in fin_cum_res.get("data") or []:
                rd = str(row.get("REPORT_DATE") or "")[:10]
                if rd:
                    cum_by_date[rd] = row
        if isinstance(fin_q_res, dict):
            q_rows = fin_q_res.get("data") or []
            quarters: list[StockQuarterFinancial] = []
            for row in q_rows[:4]:
                rd = str(row.get("REPORT_DATE") or "")[:10]
                if not rd:
                    continue
                cum_row = cum_by_date.get(rd) or {}
                rev = _safe_float(row.get("TOTALOPERATEREVE"))
                np_val = _safe_float(row.get("PARENTNETPROFIT"))
                gm = _safe_float(row.get("XSMLL"))
                if gm is None:
                    gm = _safe_float(cum_row.get("XSMLL"))
                nm = _safe_float(row.get("XSJLL"))
                if nm is None:
                    nm = _safe_float(cum_row.get("XSJLL"))
                roe = _safe_float(row.get("ROEJQ"))
                if roe is None:
                    roe = _safe_float(cum_row.get("ROEJQ"))
                quarters.append(
                    StockQuarterFinancial(
                        quarter=_format_quarter_label(rd),
                        report_date=rd,
                        revenue_yi=round(rev / 1e8, 2) if rev is not None else None,
                        revenue_yoy=(
                            round(v, 2)
                            if (v := _safe_float(row.get("TOTALOPERATEREVETZ"))) is not None
                            else None
                        ),
                        net_profit_yi=round(np_val / 1e8, 2) if np_val is not None else None,
                        net_profit_yoy=(
                            round(v, 2)
                            if (v := _safe_float(row.get("PARENTNETPROFITTZ"))) is not None
                            else None
                        ),
                        eps=(
                            round(v, 3)
                            if (v := _safe_float(row.get("EPSJB"))) is not None
                            else None
                        ),
                        gross_margin=round(gm, 2) if gm is not None else None,
                        net_margin=round(nm, 2) if nm is not None else None,
                        roe=round(roe, 2) if roe is not None else None,
                    )
                )
            profile.quarterly_financials = quarters

        # 5. Concept themes
        if isinstance(concept_res, dict):
            ssbk = concept_res.get("ssbk") or []
            seen_concepts: set[str] = set()
            merged_concepts: list[str] = []
            for item in ssbk:
                bname = str(item.get("BOARD_NAME") or "").strip()
                if bname and bname not in seen_concepts:
                    seen_concepts.add(bname)
                    merged_concepts.append(bname)
            for t in local_tags:
                if t not in seen_concepts:
                    seen_concepts.add(t)
                    merged_concepts.append(t)
            profile.concepts = merged_concepts[:20]

        # 6. Latest related news & announcements
        ann_items: list[StockNewsItem] = []
        if isinstance(ann_res, dict):
            raw_list = (ann_res.get("data") or {}).get("list") or []
            for item in raw_list[:10]:
                title = str(item.get("title") or "").strip()
                if not title:
                    continue
                art_code = str(item.get("art_code") or "").strip()
                cols = item.get("columns") or []
                cat = str(cols[0].get("column_name") or "公司公告") if cols else "公司公告"
                pub_date = str(item.get("notice_date") or "")[:10]
                url = (
                    f"https://data.eastmoney.com/notices/detail/{bare_digits}/{art_code}.html"
                    if art_code
                    else None
                )
                ann_items.append(
                    StockNewsItem(
                        title=title,
                        published_at=pub_date or None,
                        source="eastmoney_ann",
                        category=cat,
                        url=url,
                    )
                )
        # Merge local news + Eastmoney announcements without duplicate titles
        seen_titles: set[str] = set()
        merged_news: list[StockNewsItem] = []
        for n in local_news + ann_items:
            if n.title not in seen_titles:
                seen_titles.add(n.title)
                merged_news.append(n)
        merged_news.sort(key=lambda x: x.published_at or "", reverse=True)
        profile.related_news = merged_news[:16]

        # 7. Institutional consensus & price target forecasts
        summary = StockForecastSummary()
        if isinstance(forecast_res, dict):
            pjtj = forecast_res.get("pjtj") or []
            preferred = None
            for period in ("3月内", "6月内", "2月内", "1月内"):
                for row in pjtj:
                    if str(row.get("DATE_TYPE") or "") == period and (
                        _safe_int(row.get("RATING_ORG_NUM")) or 0
                    ) > 0:
                        preferred = row
                        break
                if preferred:
                    break
            if preferred is None and pjtj:
                preferred = pjtj[0]
            if isinstance(preferred, dict):
                summary.period_label = str(preferred.get("DATE_TYPE") or "").strip() or None
                summary.consensus_rating = str(preferred.get("COMPRE_RATING") or "").strip() or None
                summary.org_count = _safe_int(preferred.get("RATING_ORG_NUM")) or 0
                summary.buy_count = _safe_int(preferred.get("RATING_BUY_NUM")) or 0
                summary.add_count = _safe_int(preferred.get("RATING_ADD_NUM")) or 0
                summary.neutral_count = _safe_int(preferred.get("RATING_NEUTRAL_NUM")) or 0
                summary.reduce_count = _safe_int(preferred.get("RATING_REDUCE_NUM")) or 0
                summary.sell_count = _safe_int(preferred.get("RATING_SALE_NUM")) or 0

        forecasts: list[StockBrokerForecast] = []
        target_prices: list[float] = []
        if isinstance(report_res, dict):
            raw_reports = report_res.get("data") or []
            for rep in raw_reports[:25]:
                org = str(rep.get("orgSName") or rep.get("orgName") or "").strip()
                title = str(rep.get("title") or "").strip()
                if not org and not title:
                    continue
                aim_high = _safe_float(rep.get("indvAimPriceT"))
                aim_low = _safe_float(rep.get("indvAimPriceL"))
                effective_target = aim_high if (aim_high and aim_high > 0) else (
                    aim_low if (aim_low and aim_low > 0) else None
                )
                if effective_target is not None:
                    target_prices.append(effective_target)
                if aim_low and aim_low > 0 and aim_low != effective_target:
                    target_prices.append(aim_low)
                info_code = str(rep.get("infoCode") or "").strip()
                rep_url = (
                    f"https://data.eastmoney.com/report/zw_stock.jshtml?infocode={info_code}"
                    if info_code
                    else None
                )
                forecasts.append(
                    StockBrokerForecast(
                        org_name=org or "研究机构",
                        rating=str(rep.get("emRatingName") or rep.get("sRatingName") or "").strip()
                        or None,
                        researcher=str(rep.get("researcher") or "").strip() or None,
                        publish_date=str(rep.get("publishDate") or "")[:10] or None,
                        target_price=round(effective_target, 2) if effective_target else None,
                        target_price_low=(
                            round(aim_low, 2)
                            if (aim_low and aim_low > 0 and aim_low != effective_target)
                            else None
                        ),
                        eps_this_year=_safe_float(rep.get("predictThisYearEps")),
                        eps_next_year=_safe_float(rep.get("predictNextYearEps")),
                        title=title,
                        url=rep_url,
                    )
                )

        if target_prices:
            summary.target_price_low = round(min(target_prices), 2)
            summary.target_price_high = round(max(target_prices), 2)
            summary.target_price_avg = round(sum(target_prices) / len(target_prices), 2)
            summary.target_price_count = sum(1 for f in forecasts if f.target_price is not None)
            if profile.price and profile.price > 0 and summary.target_price_avg:
                summary.upside_pct = round(
                    ((summary.target_price_avg - profile.price) / profile.price) * 100.0, 2
                )
        profile.forecast_summary = summary
        profile.broker_forecasts = forecasts[:15]

    elif asset.market == "HK" and em_code:
        headers = {"Referer": "https://emweb.securities.eastmoney.com/"}
        async with _make_async_client(timeout=9.0, headers=headers) as client:
            hk_profile = await _fetch_em_json(
                client,
                "https://emweb.securities.eastmoney.com/PC_HKF10/CompanyProfile/PageAjax",
                {"code": em_code},
            )
        if isinstance(hk_profile, dict):
            gszl = hk_profile.get("gszl") or {}
            if isinstance(gszl, dict) and gszl:
                web = str(gszl.get("gswz") or gszl.get("wz") or "").strip()
                if web and not web.startswith(("http://", "https://")):
                    web = f"https://{web}"
                profile.company = StockCompanyInfo(
                    company_name=gszl.get("gsmc") or gszl.get("zwmc") or None,
                    company_name_en=gszl.get("ywmc") or None,
                    industry=gszl.get("sshy") or None,
                    region=gszl.get("zcd") or None,
                    listing_date=str(gszl.get("ssrq") or "")[:10] or None,
                    chairman=gszl.get("dsz") or None,
                    website=web or None,
                    profile=gszl.get("gsjj") or None,
                    main_business=gszl.get("zyyw") or None,
                )
        profile.notes.append(
            "港股实时行情与公司概况已加载；部分 A 股专属 F10 指标（如股东户数）不适用于港股。"
        )
    elif asset.market == "US":
        profile.notes.append(
            "美股实时行情、总市值与市盈率已加载；详细财报与研报可结合自选逻辑与本地快讯跟踪。"
        )
    elif asset.market in {"ETF", "FUND", "GOLD", "FUTURES", "CRYPTO", "INDEX", "SECTOR"}:
        profile.notes.append("非个股品类重点展示实时行情、核心投研逻辑及关联市场快讯。")

    _PROFILE_CACHE[cache_key] = (now_mono, profile)
    return profile


# ---------------------------------------------------------------------------
# Fuzzy Symbol Search & AI Core Thesis Suggestion
# ---------------------------------------------------------------------------

_LOCAL_SEARCH_CATALOG: list[tuple[str, str, str, str, str]] = [
    # (market, symbol, name, aliases_pinyin, security_type)
    ("GOLD", "XAU", "伦敦金现货", "xau xauusd gold 黄金 伦敦金 现货黄金 hj ldj", "现货黄金"),
    ("GOLD", "GC", "COMEX 纽约黄金", "gc comex gold 纽约金 黄金 国际金", "国际期金"),
    ("GOLD", "AU0", "沪金主力连续", "au0 au9999 shfe 沪金 黄金期货 上期所黄金", "国内金"),
    ("GOLD", "518880", "黄金ETF(华安)", "518880 hjetf 黄金etf 华安黄金", "黄金ETF"),
    ("GOLD", "XAG", "伦敦银现货", "xag silver 白银 伦敦银", "现货白银"),
    ("FUTURES", "AU0", "沪金主力连续", "au0 沪金 黄金期货 qh", "国内期货"),
    ("FUTURES", "AG0", "沪银主力连续", "ag0 沪银 白银期货", "国内期货"),
    ("FUTURES", "IF0", "沪深300股指期货", "if0 hs300 股指期货 期指", "股指期货"),
    ("FUTURES", "IC0", "中证500股指期货", "ic0 zz500 股指期货", "股指期货"),
    ("FUTURES", "IM0", "中证1000股指期货", "im0 zz1000 股指期货", "股指期货"),
    ("FUTURES", "CU0", "沪铜主力连续", "cu0 沪铜 铜期货", "国内期货"),
    ("FUTURES", "RB0", "螺纹钢主力连续", "rb0 螺纹钢 黑色期货", "国内期货"),
    ("FUTURES", "SC0", "上海原油主力连续", "sc0 原油 石油期货", "国内期货"),
    ("FUTURES", "CL", "WTI 国际原油期货", "cl oil wti 原油 美油 国际原油", "国际期货"),
    ("FUTURES", "ES", "标普500 E-mini 期货", "es sp500 标普期货", "国际期货"),
    ("FUTURES", "NQ", "纳斯达克100期货", "nq nasdaq 纳指期货", "国际期货"),
    ("CRYPTO", "BTC", "比特币 (Bitcoin)", "btc btcusdt bitcoin 比特币 大饼 btb", "加密货币"),
    ("CRYPTO", "ETH", "以太坊 (Ethereum)", "eth ethusdt ethereum 以太坊 二饼 ytf", "加密货币"),
    ("CRYPTO", "SOL", "Solana (SOL)", "sol solusdt solana 索拉纳", "加密货币"),
    ("CRYPTO", "BNB", "币安币 (BNB)", "bnb bnbusdt 币安", "加密货币"),
    ("CRYPTO", "DOGE", "狗狗币 (DOGE)", "doge dogeusdt 狗狗币", "加密货币"),
    ("CRYPTO", "XRP", "瑞波币 (XRP)", "xrp xrpusdt 瑞波", "加密货币"),
    ("INDEX", "000001", "上证指数", "000001 szzs sse 上证 沪指 大盘", "指数"),
    ("INDEX", "399006", "创业板指", "399006 cyb 创业板", "指数"),
    ("INDEX", "000300", "沪深300指数", "000300 hs300 沪深300", "指数"),
    ("INDEX", "HSI", "恒生指数", "hsi 恒生 恒指", "港股指数"),
    ("INDEX", "HSTECH", "恒生科技指数", "hstech 恒生科技 恒科", "港股指数"),
    ("INDEX", "NDX", "纳斯达克指数", "ndx ixic nasdaq 纳斯达克 纳指", "美股指数"),
    ("INDEX", "SPX", "标普500指数", "spx inx sp500 标普500", "美股指数"),
]


def _parse_tencent_smartbox(raw_text: str) -> list[InvestSearchItem]:
    match = re.search(r'v_hint="([^"]*)"', raw_text)
    if not match:
        return []
    body = match.group(1)
    if not body or body == "N":
        return []
    items: list[InvestSearchItem] = []
    for row in body.split("^"):
        parts = row.split("~")
        if len(parts) < 5:
            continue
        mkt_raw, code_raw, name_raw, pinyin_raw, sec_raw = (
            parts[0].strip().lower(),
            parts[1].strip(),
            parts[2].strip(),
            parts[3].strip(),
            parts[4].strip().upper(),
        )
        try:
            name = json.loads(f'"{name_raw}"')
        except Exception:
            name = name_raw
        symbol = code_raw.upper()
        market: str | None = None
        if mkt_raw in {"sh", "sz", "bj"}:
            if sec_raw == "ZS":
                market = "INDEX"
            elif "ETF" in sec_raw or "LOF" in sec_raw or "ETF" in name.upper():
                market = "ETF"
            elif sec_raw.startswith("GP") or sec_raw in {"KCB", "CYB", "B"}:
                market = "CN_A"
            else:
                market = "CN_A"
        elif mkt_raw == "hk":
            if sec_raw == "ZS":
                market = "INDEX"
            elif "ETF" in sec_raw or "ETF" in name.upper():
                market = "ETF"
            else:
                market = "HK"
        elif mkt_raw == "us":
            symbol = re.sub(r"\.(OQ|N|AM|PK|K|A)$", "", symbol)
            if sec_raw == "ZS":
                market = "INDEX"
            elif "ETF" in sec_raw or "ETF" in name.upper():
                market = "ETF"
            else:
                market = "US"
        elif mkt_raw == "jj":
            market = "FUND"
        else:
            continue

        if not symbol or not name:
            continue
        items.append(
            InvestSearchItem(
                market=market,  # type: ignore[arg-type]
                symbol=symbol,
                name=name,
                pinyin=pinyin_raw or None,
                security_type=sec_raw or None,
                source="tencent",
            )
        )
    return items


async def _fetch_tencent_search(query: str) -> list[InvestSearchItem]:
    url = "https://smartbox.gtimg.cn/s3/"
    params = {"v": "2", "t": "all", "c": "1", "q": query}
    try:
        async with _make_async_client(timeout=5.0) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            return _parse_tencent_smartbox(resp.text)
    except Exception as exc:
        logger.debug("Tencent smartbox search failed (%s): %s", query, exc)
        return []


async def _fetch_eastmoney_search(query: str) -> list[InvestSearchItem]:
    url = "https://searchapi.eastmoney.com/api/suggest/get"
    params = {
        "input": query,
        "type": "14",
        "token": "D43BF722C8E33BDC906FB84D85E326E8",
        "count": "12",
    }
    try:
        async with _make_async_client(
            timeout=5.0, headers={"Referer": "https://www.eastmoney.com/"}
        ) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            data = (resp.json().get("QuotationCodeTable") or {}).get("Data") or []
    except Exception as exc:
        logger.debug("Eastmoney suggest search failed (%s): %s", query, exc)
        return []

    items: list[InvestSearchItem] = []
    for row in data:
        code = str(row.get("Code") or "").strip().upper()
        name = str(row.get("Name") or "").strip()
        classify = str(row.get("Classify") or "").strip()
        sec_type_name = str(row.get("SecurityTypeName") or "").strip()
        if not code or not name:
            continue
        if classify == "AStock":
            market = "CN_A"
        elif classify == "HK":
            market = "HK"
        elif classify == "UsStock":
            market = "US"
        elif classify == "OTCFUND":
            market = "FUND"
        elif classify == "Fund":
            market = "ETF" if ("ETF" in name.upper() or code.startswith(("5", "1"))) else "FUND"
        elif classify == "Index":
            market = "INDEX"
        else:
            continue
        items.append(
            InvestSearchItem(
                market=market,  # type: ignore[arg-type]
                symbol=code,
                name=name,
                pinyin=str(row.get("PinYin") or "") or None,
                security_type=sec_type_name or classify,
                source="eastmoney",
            )
        )
    return items


async def search_invest_symbols(
    query: str,
    *,
    market: str | None = None,
    limit: int = 12,
) -> list[InvestSearchItem]:
    """Fuzzy search stocks, ETFs, funds, gold, futures, crypto & indices by code/name/pinyin."""
    q = query.strip()
    if not q:
        return []
    q_lower = q.lower()

    results: list[InvestSearchItem] = []
    seen: set[tuple[str, str]] = set()

    def _add(item: InvestSearchItem) -> None:
        if market and market != "all" and item.market != market:
            return
        key = (item.market, item.symbol)
        if key in seen:
            return
        seen.add(key)
        results.append(item)

    # 1. Local built-in catalog for gold, futures, crypto & major indices
    for mkt, sym, nm, aliases, sec_t in _LOCAL_SEARCH_CATALOG:
        hay = f"{sym} {nm} {aliases}".lower()
        if q_lower in hay:
            _add(
                InvestSearchItem(
                    market=mkt,  # type: ignore[arg-type]
                    symbol=sym,
                    name=nm,
                    pinyin=aliases.split()[0],
                    security_type=sec_t,
                    source="local_catalog",
                )
            )

    # 2. Live fuzzy search via Tencent Smartbox (Eastmoney Suggest fallback)
    if not market or market in {"all", "CN_A", "HK", "US", "ETF", "FUND", "INDEX", "GOLD"}:
        remote = await _fetch_tencent_search(q)
        if not remote:
            remote = await _fetch_eastmoney_search(q)
        for item in remote:
            _add(item)

    return results[: max(1, min(limit, 20))]


def _heuristic_core_thesis(
    market: str,
    symbol: str,
    name: str,
    sector_tags: list[str],
) -> tuple[str, list[str]]:
    label = name or symbol
    tag_map: dict[str, list[str]] = {
        "CN_A": ["A股核心资产", "基本面跟踪"],
        "HK": ["港股", "南向资金"],
        "US": ["美股", "全球科技/龙头"],
        "ETF": ["ETF", "宽基/行业配置"],
        "FUND": ["公募基金", "定投配置"],
        "GOLD": ["黄金", "避险资产"],
        "FUTURES": ["期货", "宏观周期"],
        "CRYPTO": ["加密资产", "高波动配置"],
        "INDEX": ["大盘指数", "市场风向标"],
        "SECTOR": ["赛道跟踪", "景气度"],
    }
    suggested_tags = list(sector_tags) if sector_tags else tag_map.get(market, ["核心观察"])
    templates = {
        "CN_A": (
            f"关注 {label}({symbol}) 所在行业景气度、单季营收与归母净利润增速，"
            "以及估值分位（PE/PB）与分红现金流安全边际。"
        ),
        "HK": (
            f"跟踪 {label}({symbol}) 核心业务盈利修复、回购分红力度，"
            "以及港股流动性与估值折价收敛机会。"
        ),
        "US": (
            f"聚焦 {label}({symbol}) 全球竞争壁垒、季度营收/EPS 增长兑现度及指引上修节奏。"
        ),
        "ETF": (
            f"通过 {label}({symbol}) 分散配置对应指数/行业贝塔收益，关注估值分位与资金净流入。"
        ),
        "FUND": (
            f"跟踪 {label}({symbol}) 基金经理调仓风格、超额收益稳定性与回撤控制，适合分批定投。"
        ),
        "GOLD": (
            f"配置 {label}({symbol}) 对冲通胀、地缘风险与美元利率周期波动，关注央行购金与实际利率。"
        ),
        "FUTURES": (
            f"跟踪 {label}({symbol}) 供需库存周期、基差结构与宏观政策催化，严格执行止损与仓位纪律。"
        ),
        "CRYPTO": (
            f"配置 {label}({symbol}) 把握全球流动性与机构 ETF 资金流入周期，注意高波动仓位风控。"
        ),
    }
    thesis = templates.get(
        market,
        f"围绕 {label}({symbol}) 核心基本面、催化事件与估值安全边际进行长期跟踪验证。",
    )
    return thesis, suggested_tags[:4]


async def suggest_asset_core_thesis(
    *,
    market: str,
    symbol: str,
    name: str,
    sector_tags: list[str] | None = None,
) -> InvestThesisSuggestResponse:
    """Draft a concise one-line investment thesis & tags via LLM (with deterministic fallback)."""
    from app.core.llm_client import complete_default_llm_json

    tags_in = [t.strip() for t in (sector_tags or []) if t.strip()]
    fallback_thesis, fallback_tags = _heuristic_core_thesis(market, symbol, name, tags_in)

    try:
        res = await complete_default_llm_json(
            system_prompt=(
                "你是资深跨市场投研分析师"
                "（覆盖 A 股、港股、美股、ETF、基金、黄金、期货与加密资产）。\n"
                "请为给定标的提炼「一句话核心投资逻辑」及 2~4 个精准行业/题材标签。\n"
                '严格返回 JSON：{"core_thesis": string, "suggested_tags": string[]}。\n'
                "要求：\n"
                "1. core_thesis 必须是一句精炼中文（35~85 字），"
                "点明核心护城河/驱动因子与关键跟踪锚点，"
                "客观理性、不夸大收益、不编造虚构财务数字；\n"
                "2. suggested_tags 返回 2~4 个简短中文标签（2~6 字）。"
            ),
            user_prompt=(
                f"市场品类：{market}\n"
                f"代码：{symbol}\n"
                f"名称：{name or symbol}\n"
                f"已有标签：{', '.join(tags_in) if tags_in else '无'}"
            ),
            temperature=0.25,
            max_tokens=360,
            timeout=35.0,
            feature="invest_analysis",
            source_title=f"核心投资逻辑 · {name or symbol} ({symbol})",
        )
        if res is not None:
            parsed, used_cfg = res
            thesis = str(parsed.get("core_thesis") or "").strip()
            raw_tags = parsed.get("suggested_tags")
            clean_tags = (
                [str(t).strip().lstrip("#") for t in raw_tags if str(t).strip()][:4]
                if isinstance(raw_tags, list)
                else fallback_tags
            )
            if thesis:
                model_used = " / ".join(
                    p for p in (used_cfg.get("provider_name"), used_cfg.get("model")) if p
                ) or None
                return InvestThesisSuggestResponse(
                    core_thesis=thesis[:240],
                    suggested_tags=clean_tags or fallback_tags,
                    generated_by_llm=True,
                    model_used=model_used,
                )
    except Exception as exc:
        logger.warning("AI core thesis suggestion failed, using heuristic: %s", exc)

    return InvestThesisSuggestResponse(
        core_thesis=fallback_thesis,
        suggested_tags=fallback_tags,
        generated_by_llm=False,
        model_used=None,
    )
