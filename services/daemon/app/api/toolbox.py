"""Toolbox utility endpoints: Weather (Open-Meteo), Quick Translate (LLM + fallback), Offline QR."""

from __future__ import annotations

import base64
import io
import logging
import re
import time
from typing import Any

import segno
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.api.auth import require_auth
from app.core.ids import utc_now_iso
from app.core.llm_client import _build_async_client, complete_default_llm_json

logger = logging.getLogger("hyperman.toolbox")

router = APIRouter(
    prefix="/api/v1/toolbox",
    tags=["toolbox"],
    dependencies=[Depends(require_auth)],
)

WEATHER_CACHE_TTL = 900.0
_weather_cache: dict[str, tuple[float, dict[str, Any]]] = {}

# Built-in coordinates for common cities so weather loads in 1 hop with zero geocoding latency
_CITY_PRESETS: dict[str, tuple[str, str, float, float]] = {
    "上海": ("上海", "CN", 31.2304, 121.4737),
    "shanghai": ("Shanghai", "CN", 31.2304, 121.4737),
    "北京": ("北京", "CN", 39.9042, 116.4074),
    "beijing": ("Beijing", "CN", 39.9042, 116.4074),
    "深圳": ("深圳", "CN", 22.5431, 114.0579),
    "shenzhen": ("Shenzhen", "CN", 22.5431, 114.0579),
    "广州": ("广州", "CN", 23.1291, 113.2644),
    "guangzhou": ("Guangzhou", "CN", 23.1291, 113.2644),
    "杭州": ("杭州", "CN", 30.2741, 120.1551),
    "hangzhou": ("Hangzhou", "CN", 30.2741, 120.1551),
    "成都": ("成都", "CN", 30.5728, 104.0668),
    "chengdu": ("Chengdu", "CN", 30.5728, 104.0668),
    "南京": ("南京", "CN", 32.0603, 118.7969),
    "nanjing": ("Nanjing", "CN", 32.0603, 118.7969),
    "武汉": ("武汉", "CN", 30.5928, 114.3055),
    "wuhan": ("Wuhan", "CN", 30.5928, 114.3055),
    "苏州": ("苏州", "CN", 31.2989, 120.5853),
    "suzhou": ("Suzhou", "CN", 31.2989, 120.5853),
    "西安": ("西安", "CN", 34.3416, 108.9398),
    "重庆": ("重庆", "CN", 29.4316, 106.9123),
    "香港": ("香港", "HK", 22.3193, 114.1694),
    "hong kong": ("Hong Kong", "HK", 22.3193, 114.1694),
    "台北": ("台北", "TW", 25.0330, 121.5654),
    "taipei": ("Taipei", "TW", 25.0330, 121.5654),
    "东京": ("东京", "JP", 35.6762, 139.6503),
    "tokyo": ("Tokyo", "JP", 35.6762, 139.6503),
    "新加坡": ("新加坡", "SG", 1.3521, 103.8198),
    "singapore": ("Singapore", "SG", 1.3521, 103.8198),
    "san francisco": ("San Francisco", "US", 37.7749, -122.4194),
    "旧金山": ("旧金山", "US", 37.7749, -122.4194),
    "new york": ("New York", "US", 40.7128, -74.0060),
    "纽约": ("纽约", "US", 40.7128, -74.0060),
    "london": ("London", "GB", 51.5072, -0.1276),
    "伦敦": ("伦敦", "GB", 51.5072, -0.1276),
}


def _describe_wmo_code(code: int) -> tuple[str, str, str]:
    """Map WMO weather code -> (condition_zh, condition_en, icon_key)."""
    if code == 0:
        return "晴", "Clear", "sun"
    if code in {1, 2}:
        return "多云间晴", "Partly Cloudy", "partly-cloudy"
    if code == 3:
        return "阴天", "Overcast", "cloud"
    if code in {45, 48}:
        return "有雾", "Fog", "fog"
    if code in {51, 53, 55, 56, 57}:
        return "毛毛雨", "Drizzle", "rain"
    if code in {61, 63, 65, 66, 67, 80, 81, 82}:
        return "降雨", "Rain", "rain"
    if code in {71, 73, 75, 77, 85, 86}:
        return "降雪", "Snow", "snow"
    if code in {95, 96, 99}:
        return "雷阵雨", "Thunderstorm", "storm"
    return "多云", "Cloudy", "cloud"


class WeatherDailyItem(BaseModel):
    date: str
    temp_min: float
    temp_max: float
    weather_code: int
    condition_zh: str
    condition_en: str
    icon: str


class WeatherResponse(BaseModel):
    city: str
    country: str = ""
    temperature_c: float
    apparent_temperature_c: float
    humidity_pct: int
    wind_kmh: float
    weather_code: int
    condition_zh: str
    condition_en: str
    icon: str
    daily: list[WeatherDailyItem] = Field(default_factory=list)
    updated_at: str


class QrCodeRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    scale: int = Field(default=6, ge=2, le=12)
    dark: str = Field(default="#0f172a", max_length=16)
    light: str = Field(default="#ffffff", max_length=16)


class QrCodeResponse(BaseModel):
    svg_data_uri: str
    text_length: int


class TranslateRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    source_lang: str = Field(default="auto", max_length=16)
    target_lang: str = Field(default="zh-CN", max_length=16)


class TranslateResponse(BaseModel):
    translated_text: str
    detected_source_lang: str
    target_lang: str
    engine: str
    model: str | None = None


@router.get("/weather", response_model=WeatherResponse)
async def get_weather(
    city: str = Query(default="上海", min_length=1, max_length=64),
    refresh: bool = Query(default=False),
) -> WeatherResponse:
    city_clean = city.strip() or "上海"
    cache_key = city_clean.lower()
    now_mono = time.monotonic()

    if not refresh and cache_key in _weather_cache:
        ts, cached = _weather_cache[cache_key]
        if now_mono - ts < WEATHER_CACHE_TTL:
            return WeatherResponse(**cached)

    preset = _CITY_PRESETS.get(cache_key)
    resolved_city = city_clean
    country = ""
    lat: float | None = None
    lon: float | None = None

    if preset:
        resolved_city, country, lat, lon = preset
    else:
        geo_url = "https://geocoding-api.open-meteo.com/v1/search"
        try:
            async with _build_async_client(geo_url, timeout=10.0) as client:
                geo_resp = await client.get(
                    geo_url,
                    params={"name": city_clean, "count": 1, "language": "zh", "format": "json"},
                )
                geo_resp.raise_for_status()
                geo_data = geo_resp.json()
            results = geo_data.get("results") or []
            if not results:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"未找到城市：{city_clean}",
                )
            hit = results[0]
            resolved_city = str(hit.get("name") or city_clean)
            country = str(hit.get("country_code") or "")
            lat = float(hit["latitude"])
            lon = float(hit["longitude"])
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("Weather geocoding failed for %s: %s", city_clean, exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"城市查询失败：{exc}",
            ) from exc

    forecast_url = "https://api.open-meteo.com/v1/forecast"
    try:
        async with _build_async_client(forecast_url, timeout=12.0) as client:
            resp = await client.get(
                forecast_url,
                params={
                    "latitude": lat,
                    "longitude": lon,
                    "current": (
                        "temperature_2m,relative_humidity_2m,apparent_temperature,"
                        "weather_code,wind_speed_10m"
                    ),
                    "daily": "weather_code,temperature_2m_max,temperature_2m_min",
                    "timezone": "auto",
                    "forecast_days": 4,
                },
            )
            resp.raise_for_status()
            data = resp.json()
    except Exception as exc:
        logger.warning("Weather forecast failed for %s: %s", resolved_city, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"天气服务暂不可用：{exc}",
        ) from exc

    cur = data.get("current") or {}
    wcode = int(cur.get("weather_code") or 0)
    cond_zh, cond_en, icon = _describe_wmo_code(wcode)

    daily_raw = data.get("daily") or {}
    dates = daily_raw.get("time") or []
    t_mins = daily_raw.get("temperature_2m_min") or []
    t_maxs = daily_raw.get("temperature_2m_max") or []
    w_codes = daily_raw.get("weather_code") or []

    daily_items: list[dict[str, Any]] = []
    for idx in range(min(4, len(dates), len(t_mins), len(t_maxs), len(w_codes))):
        dc = int(w_codes[idx] or 0)
        dzh, den, dicon = _describe_wmo_code(dc)
        daily_items.append(
            {
                "date": str(dates[idx]),
                "temp_min": round(float(t_mins[idx]), 1),
                "temp_max": round(float(t_maxs[idx]), 1),
                "weather_code": dc,
                "condition_zh": dzh,
                "condition_en": den,
                "icon": dicon,
            }
        )

    payload: dict[str, Any] = {
        "city": resolved_city,
        "country": country,
        "temperature_c": round(float(cur.get("temperature_2m") or 0.0), 1),
        "apparent_temperature_c": round(float(cur.get("apparent_temperature") or 0.0), 1),
        "humidity_pct": int(cur.get("relative_humidity_2m") or 0),
        "wind_kmh": round(float(cur.get("wind_speed_10m") or 0.0), 1),
        "weather_code": wcode,
        "condition_zh": cond_zh,
        "condition_en": cond_en,
        "icon": icon,
        "daily": daily_items,
        "updated_at": utc_now_iso(),
    }
    _weather_cache[cache_key] = (now_mono, payload)
    return WeatherResponse(**payload)


@router.post("/qrcode", response_model=QrCodeResponse)
def generate_qrcode(payload: QrCodeRequest) -> QrCodeResponse:
    """Generate an offline SVG QR code with zero external network calls."""
    hex_re = re.compile(r"^#[0-9a-fA-F]{3,8}$")
    dark = payload.dark if hex_re.match(payload.dark) else "#0f172a"
    light = payload.light if hex_re.match(payload.light) else "#ffffff"
    qr = segno.make(payload.text, error="m")
    buf = io.BytesIO()
    qr.save(buf, kind="svg", scale=payload.scale, border=2, dark=dark, light=light)
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return QrCodeResponse(
        svg_data_uri=f"data:image/svg+xml;base64,{encoded}",
        text_length=len(payload.text),
    )


_LANG_NAMES: dict[str, str] = {
    "auto": "Auto-detect",
    "zh-CN": "Simplified Chinese (简体中文)",
    "zh-TW": "Traditional Chinese (繁體中文)",
    "en": "English",
    "ja": "Japanese (日本語)",
    "ko": "Korean (한국어)",
    "fr": "French",
    "de": "German",
    "es": "Spanish",
}

_MYMEMORY_LANG: dict[str, str] = {
    "zh-CN": "zh-CN",
    "zh-TW": "zh-TW",
    "en": "en",
    "ja": "ja",
    "ko": "ko",
    "fr": "fr",
    "de": "de",
    "es": "es",
}


def _guess_source_lang(text: str) -> str:
    if re.search(r"[\u3040-\u30ff]", text):
        return "ja"
    if re.search(r"[\uac00-\ud7af]", text):
        return "ko"
    if re.search(r"[\u4e00-\u9fff]", text):
        return "zh-CN"
    return "en"


@router.post("/translate", response_model=TranslateResponse)
async def translate_text(payload: TranslateRequest) -> TranslateResponse:
    """Translate text using default LLM when configured, with free MyMemory fallback."""
    src_text = payload.text.strip()
    if not src_text:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Text is empty")

    target_code = payload.target_lang if payload.target_lang in _LANG_NAMES else "zh-CN"
    source_code = payload.source_lang if payload.source_lang in _LANG_NAMES else "auto"

    # 1. Try default LLM first for natural high-accuracy translation
    try:
        llm_res = await complete_default_llm_json(
            system_prompt=(
                "You are a concise, accurate translator. Return ONLY strict JSON: "
                '{"translated_text": string, "detected_source_lang": string}. '
                "Preserve paragraph line breaks and technical terms accurately."
            ),
            user_prompt=(
                f"Source language: {_LANG_NAMES.get(source_code, 'Auto-detect')}\n"
                f"Target language: {_LANG_NAMES.get(target_code, target_code)}\n\n"
                f"Text:\n{src_text}"
            ),
            temperature=0.2,
            max_tokens=1600,
            timeout=25.0,
            feature="toolbox_translate",
            source_title=f"翻译({target_code}) · {src_text[:40]}",
        )
        if llm_res is not None:
            parsed, cfg = llm_res
            out_txt = str(parsed.get("translated_text") or "").strip()
            if out_txt:
                return TranslateResponse(
                    translated_text=out_txt,
                    detected_source_lang=str(
                        parsed.get("detected_source_lang")
                        or (source_code if source_code != "auto" else _guess_source_lang(src_text))
                    ),
                    target_lang=target_code,
                    engine="llm",
                    model=str(cfg.get("model") or ""),
                )
    except Exception as exc:
        logger.debug("LLM translate fallback triggered: %s", exc)

    # 2. Free online fallback via MyMemory API (works without LLM key)
    guessed_src = _guess_source_lang(src_text) if source_code == "auto" else source_code
    mm_src = _MYMEMORY_LANG.get(guessed_src, "en")
    mm_dst = _MYMEMORY_LANG.get(target_code, "zh-CN")
    if mm_src == mm_dst:
        return TranslateResponse(
            translated_text=src_text,
            detected_source_lang=guessed_src,
            target_lang=target_code,
            engine="identity",
            model=None,
        )

    mm_url = "https://api.mymemory.translated.net/get"
    try:
        async with _build_async_client(mm_url, timeout=12.0) as client:
            resp = await client.get(
                mm_url,
                params={"q": src_text[:500], "langpair": f"{mm_src}|{mm_dst}"},
            )
            resp.raise_for_status()
            data = resp.json()
        translated = str((data.get("responseData") or {}).get("translatedText") or "").strip()
        if not translated:
            raise RuntimeError("Empty translation response")
        return TranslateResponse(
            translated_text=translated,
            detected_source_lang=guessed_src,
            target_lang=target_code,
            engine="mymemory",
            model=None,
        )
    except Exception as exc:
        logger.warning("Fallback translate failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"翻译服务暂不可用（建议在「大模型配置」启用默认模型获得稳定 AI 翻译）：{exc}",
        ) from exc
