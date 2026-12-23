"""Phase 2 end-to-end API tests: Investing, Business/CRM, Daily Brief, and Cross-Module links."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_phase2_token_123456")
    vault_dir = tmp_path / "vault"
    vault_dir.mkdir()
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(vault_dir))

    from app import config as cfg_module
    from app.api import auth as auth_module
    from app.api import ws as ws_module
    from app.core import backup as backup_module
    from app.core import invest_engine as inv_module
    from app.core import obsidian_sync as obs_module
    from app.db import database as db_module

    fresh = cfg_module.load_settings()
    cfg_module.settings = fresh
    auth_module.settings = fresh
    ws_module.settings = fresh
    backup_module.settings = fresh
    inv_module.settings = fresh
    obs_module.settings = fresh
    db_module.settings = fresh

    from app.main import create_app

    app = create_app()
    with TestClient(app) as tc:
        yield tc, vault_dir


def test_investing_assets_catalysts_and_plans(client):
    tc, vault_dir = client
    headers = {"Authorization": "Bearer hm_phase2_token_123456"}

    # 1. Add A-share holding
    res = tc.post(
        "/api/v1/investing/assets",
        headers=headers,
        json={
            "market": "CN_A",
            "symbol": "600519",
            "name": "贵州茅台",
            "group_type": "holding",
            "sector_tags": ["白酒", "高股息"],
            "core_thesis": "高端白酒龙头，现金流强劲，长期高股息复利。",
        },
    )
    assert res.status_code == 201
    asset = res.json()

    # 2. Generate Obsidian research note for asset
    note_res = tc.post(f"/api/v1/investing/assets/{asset['id']}/note", headers=headers)
    assert note_res.status_code == 200
    assert (vault_dir / note_res.json()["rel_path"]).exists()

    # 3. Ingest bullish matching event -> high relevance score
    evt_res = tc.post(
        "/api/v1/investing/events",
        headers=headers,
        json={
            "source": "manual",
            "title": "贵州茅台发布回购计划，业绩增长超预期",
            "content": "高端白酒板块迎政策支持，贵州茅台现金分红与回购双利好。",
        },
    )
    assert evt_res.status_code == 201
    evt = evt_res.json()
    assert asset["id"] in evt["matched_asset_ids"]
    assert evt["sentiment"] == "bullish"
    assert evt["relevance_score"] >= 70

    # 4. Ingest unrelated noise -> low relevance
    noise_res = tc.post(
        "/api/v1/investing/events",
        headers=headers,
        json={
            "source": "manual",
            "title": "某海外小众农产品天气播报",
            "content": "无直接关联的常规气候变化信息。",
        },
    )
    assert noise_res.status_code == 201
    assert noise_res.json()["relevance_score"] < 50

    # 5. Create trade plan with review_due_at -> auto-links Reminder
    plan_res = tc.post(
        "/api/v1/investing/plans",
        headers=headers,
        json={
            "asset_id": asset["id"],
            "direction": "add",
            "entry_logic": "估值回落至历史分位低点，分批加仓",
            "catalyst": "三季报业绩验证",
            "stop_loss_rule": "跌破 1400 观察基本面",
            "target_rule": "年化 15% 收益目标",
            "review_due_at": "2026-12-20",
        },
    )
    assert plan_res.status_code == 201
    plan = plan_res.json()

    rems = tc.get("/api/v1/reminders", headers=headers).json()
    assert any(r["linked_entity_id"] == plan["id"] for r in rems)

    # 6. Archive trade plan to Obsidian Reviews/
    arch_res = tc.post(f"/api/v1/investing/plans/{plan['id']}/archive-note", headers=headers)
    assert arch_res.status_code == 200
    assert (vault_dir / arch_res.json()["rel_path"]).exists()


def test_business_crm_brief_and_cross_module_search(client):
    tc, vault_dir = client
    headers = {"Authorization": "Bearer hm_phase2_token_123456"}

    # 1. Create business project & advance stage
    proj_res = tc.post(
        "/api/v1/business/projects",
        headers=headers,
        json={
            "title": "AI 垂类投研 SaaS",
            "stage": "validating",
            "pain_point": "散户信息过载，缺少持仓导向催化过滤",
            "monetization_model": "年费订阅 ¥299/年",
            "estimated_cost": 5000,
            "actual_revenue": 12000,
            "next_action": "约访 10 位种子用户验证付费意愿",
        },
    )
    assert proj_res.status_code == 201
    proj = proj_res.json()

    pnote = tc.post(f"/api/v1/business/projects/{proj['id']}/note", headers=headers)
    assert pnote.status_code == 200
    assert (vault_dir / pnote.json()["rel_path"]).exists()

    # 2. Create CRM contact with due follow-up -> links reminder
    cnt_res = tc.post(
        "/api/v1/business/contacts",
        headers=headers,
        json={
            "name": "张明",
            "role_or_company": "量化私募合伙人",
            "contact_channel": "微信",
            "next_followup_at": "2026-12-06",
            "notes_summary": "对 AI 投研降噪工具感兴趣",
        },
    )
    assert cnt_res.status_code == 201
    cnt = cnt_res.json()

    rems = tc.get("/api/v1/reminders", headers=headers).json()
    assert any(r["linked_entity_id"] == cnt["id"] for r in rems)

    # 3. Inbox -> convert directly to biz_project
    inb = tc.post(
        "/api/v1/inbox",
        headers=headers,
        json={
            "source": "desktop_quick",
            "content_type": "text",
            "raw_content": "商业机会：面向独立开发者的自动化财税工具",
        },
    ).json()
    conv = tc.post(
        f"/api/v1/inbox/{inb['id']}/convert",
        headers=headers,
        json={"target_type": "biz_project"},
    )
    assert conv.status_code == 200
    assert conv.json()["converted_entity_type"] == "biz_project"

    # 4. Daily Morning Brief & Evening 3-min Review -> Obsidian Daily/
    brief = tc.get("/api/v1/brief/today?refresh=true", headers=headers).json()
    assert brief["morning_brief"]["stats"]["active_projects"] >= 1
    assert brief["morning_brief"]["stats"]["due_followups"] >= 1

    ev_res = tc.post(
        "/api/v1/brief/evening",
        headers=headers,
        json={
            "biggest_win": "完成 Hyperman Phase 2 投资与商业闭环开发",
            "key_lesson_or_blocker": "保持聚焦，不贪多",
            "tomorrow_top_priority": "推进 Phase 3 Agent 调度控制台",
            "write_to_obsidian": True,
        },
    )
    assert ev_res.status_code == 200
    ev_body = ev_res.json()
    assert ev_body["obsidian_note_id"] is not None
    daily_file = vault_dir / "Hyperman" / "Daily" / f"{ev_body['date']}.md"
    assert daily_file.exists()
    assert "Hyperman Phase 2" in daily_file.read_text(encoding="utf-8")

    # 5. Unified Cmd+K search finds business project & contact
    sr = tc.get("/api/v1/search?q=投研&scope=all", headers=headers).json()
    assert len(sr["biz_projects"]) >= 1
    assert len(sr["biz_contacts"]) >= 1


def test_multi_asset_markets_and_quote_parsers(client, monkeypatch: pytest.MonkeyPatch):
    tc, _ = client
    headers = {"Authorization": "Bearer hm_phase2_token_123456"}

    from app.core import invest_engine as inv

    # Verify parsers directly on realistic upstream payloads
    t_fields = [""] * 55
    t_fields[1] = "贵州茅台"
    t_fields[2] = "600519"
    t_fields[3] = "1520.50"
    t_fields[4] = "1500.00"
    t_fields[6] = "24500"
    t_fields[31] = "20.50"
    t_fields[32] = "1.37"
    t_fields[33] = "1530.00"
    t_fields[34] = "1498.00"
    t_fields[38] = "0.21"
    t_fields[39] = "22.45"
    t_fields[44] = "19080.0"
    t_fields[45] = "19080.0"
    t_fields[46] = "8.15"
    parsed_t = inv._parse_tencent_line("~".join(t_fields), "CNY")
    assert parsed_t is not None
    assert parsed_t["price"] == 1520.5
    assert parsed_t["pe_ttm"] == 22.45
    assert parsed_t["pb"] == 8.15
    assert parsed_t["total_market_cap_yi"] == 19080.0

    parsed_hf = inv._parse_sina_line(
        "hf_XAU",
        "2685.40,,2685.10,2685.60,2695.00,2660.00,12:00:00,2650.00,2652.00,0,0,0,2026-12-09,伦敦金",
        "USD/oz",
    )
    assert parsed_hf is not None
    assert parsed_hf["price"] == 2685.4
    assert parsed_hf["change_pct"] == 1.34

    parsed_nf = inv._parse_sina_line(
        "nf_AU0",
        "黄金连续,120000,620.0,628.5,618.2,0,625.0,625.2,626.8,624.1,620.0,10,12,50000,88000,上海,AU,2026-12-09",
        "CNY/g",
    )
    assert parsed_nf is not None
    assert parsed_nf["price"] == 626.8
    assert parsed_nf["change_pct"] == 1.1

    assert inv._to_tencent_code("ETF", "510300") == ("sh510300", "CNY")
    assert inv._to_tencent_code("ETF", "QQQ") == ("usQQQ", "USD")
    assert inv._to_sina_code("GOLD", "XAU") == ("hf_XAU", "USD/oz")
    assert inv._to_sina_code("FUTURES", "AU0") == ("nf_AU0", "CNY")
    assert inv._to_sina_code("FUTURES", "CL=F") == ("hf_CL", "USD")
    assert inv._to_okx_inst_id("BTC") == "BTC-USDT"

    # Create assets across all 5 newly added asset classes
    samples = [
        {"market": "ETF", "symbol": "510300", "name": "沪深300ETF", "group_type": "watchlist"},
        {"market": "FUND", "symbol": "110011", "name": "易方达优质精选", "group_type": "watchlist"},
        {"market": "GOLD", "symbol": "XAU", "name": "伦敦金现货", "group_type": "watchlist"},
        {"market": "FUTURES", "symbol": "AU0", "name": "沪金主力", "group_type": "watchlist"},
        {"market": "CRYPTO", "symbol": "BTC", "name": "比特币", "group_type": "holding"},
    ]
    for item in samples:
        r = tc.post("/api/v1/investing/assets", headers=headers, json=item)
        assert r.status_code == 201, r.text

    async def fake_tencent(codes):
        return {
            "sh510300": {
                "price": 4.125,
                "change_pct": 0.85,
                "change_amount": 0.035,
                "currency": "CNY",
                "source": "tencent",
            }
        }

    async def fake_sina(codes):
        return {
            "hf_XAU": {
                "price": 2685.4,
                "change_pct": 1.34,
                "change_amount": 35.4,
                "currency": "USD/oz",
                "source": "sina",
            },
            "nf_AU0": {
                "price": 626.8,
                "change_pct": 1.1,
                "change_amount": 6.8,
                "currency": "CNY",
                "source": "sina",
            },
        }

    async def fake_fund(sym):
        return {
            "price": 4.5678,
            "change_pct": -0.42,
            "change_amount": -0.019,
            "currency": "CNY",
            "source": "eastmoney_fund",
        }

    async def fake_crypto(sym):
        return {
            "price": 98500.25,
            "change_pct": 3.25,
            "change_amount": 3100.0,
            "currency": "USD",
            "source": "okx",
        }

    monkeypatch.setattr(inv, "_fetch_tencent_batch", fake_tencent)
    monkeypatch.setattr(inv, "_fetch_sina_batch", fake_sina)
    monkeypatch.setattr(inv, "_fetch_fund_quote_dict", fake_fund)
    monkeypatch.setattr(inv, "_fetch_crypto_quote_dict", fake_crypto)

    q_res = tc.get("/api/v1/investing/quotes", headers=headers)
    assert q_res.status_code == 200
    quotes_by_mkt = {q["market"]: q for q in q_res.json()}
    assert quotes_by_mkt["ETF"]["price"] == 4.125
    assert quotes_by_mkt["FUND"]["price"] == 4.5678
    assert quotes_by_mkt["GOLD"]["price"] == 2685.4
    assert quotes_by_mkt["GOLD"]["currency"] == "USD/oz"
    assert quotes_by_mkt["FUTURES"]["price"] == 626.8
    assert quotes_by_mkt["CRYPTO"]["price"] == 98500.25
    assert quotes_by_mkt["CRYPTO"]["source"] == "okx"


def test_stock_deep_profile_endpoint(client, monkeypatch: pytest.MonkeyPatch):
    tc, _ = client
    headers = {"Authorization": "Bearer hm_phase2_token_123456"}
    from app.core import invest_engine as inv

    inv._PROFILE_CACHE.clear()

    asset = tc.post(
        "/api/v1/investing/assets",
        headers=headers,
        json={
            "market": "CN_A",
            "symbol": "600519",
            "name": "贵州茅台",
            "group_type": "holding",
            "sector_tags": ["白酒"],
            "core_thesis": "高端白酒龙头",
        },
    ).json()

    tc.post(
        "/api/v1/investing/events",
        headers=headers,
        json={
            "source": "manual",
            "title": "贵州茅台三季报稳健增长",
            "content": "贵州茅台现金流充沛，分红率保持高位。",
        },
    )

    async def fake_quote(_asset):
        return {
            "price": 1500.0,
            "prev_close": 1480.0,
            "change_amount": 20.0,
            "change_pct": 1.35,
            "day_high": 1510.0,
            "day_low": 1478.0,
            "volume": 32000.0,
            "turnover_rate": 0.25,
            "pe_ttm": 22.5,
            "pe_dynamic": 21.8,
            "pb": 8.1,
            "float_market_cap_yi": 18840.0,
            "total_market_cap_yi": 18840.0,
            "currency": "CNY",
            "source": "tencent",
        }

    async def fake_em_json(_client, url, params=None):
        if "CompanySurvey" in url:
            return {
                "jbzl": [
                    {
                        "ORG_NAME": "贵州茅台酒股份有限公司",
                        "EM2016": "酿酒行业",
                        "PROVINCE": "贵州",
                        "CHAIRMAN": "张德芹",
                        "ORG_WEB": "www.moutaichina.com",
                        "LISTING_DATE": "2001-08-27",
                        "ORG_PROFILE": "中国酱香型白酒龙头企业。",
                        "MAIN_BUSINESS": "茅台酒及系列酒的生产与销售。",
                    }
                ]
            }
        if "BusinessAnalysis" in url:
            return {
                "zyfw": [{"BUSINESS_SCOPE": "茅台酒系列产品的生产与销售"}],
                "zygcfx": [
                    {
                        "REPORT_DATE": "2026-06-30",
                        "MAINOP_TYPE": "2",
                        "ITEM_NAME": "茅台酒",
                        "MAIN_BUSINESS_INCOME": 75000000000,
                        "MBI_RATIO": 0.86,
                        "GROSS_RPOFIT_RATIO": 0.94,
                    },
                    {
                        "REPORT_DATE": "2026-06-30",
                        "MAINOP_TYPE": "2",
                        "ITEM_NAME": "系列酒",
                        "MAIN_BUSINESS_INCOME": 12000000000,
                        "MBI_RATIO": 0.14,
                        "GROSS_RPOFIT_RATIO": 0.80,
                    },
                ],
            }
        if "ShareholderResearch" in url:
            return {
                "gdrs": [
                    {
                        "END_DATE": "2026-09-30 00:00:00",
                        "HOLDER_TOTAL_NUM": 182500,
                        "TOTAL_NUM_RATIO": -4.25,
                        "AVG_FREE_SHARES": 6883,
                        "HOLD_FOCUS": "非常集中",
                    }
                ]
            }
        if "ZYZBAjaxNew" in url and (params or {}).get("type") == "2":
            return {
                "data": [
                    {
                        "REPORT_DATE": "2026-09-30 00:00:00",
                        "TOTALOPERATEREVE": 41000000000,
                        "TOTALOPERATEREVETZ": 12.5,
                        "PARENTNETPROFIT": 19500000000,
                        "PARENTNETPROFITTZ": 13.2,
                        "EPSJB": 15.5,
                        "XSMLL": 91.5,
                        "XSJLL": 50.2,
                        "ROEJQ": 8.4,
                    },
                    {
                        "REPORT_DATE": "2026-06-30 00:00:00",
                        "TOTALOPERATEREVE": 38000000000,
                        "TOTALOPERATEREVETZ": 11.0,
                        "PARENTNETPROFIT": 18000000000,
                        "PARENTNETPROFITTZ": 12.1,
                        "EPSJB": 14.3,
                        "XSMLL": 91.2,
                        "XSJLL": 49.8,
                        "ROEJQ": 7.9,
                    },
                ]
            }
        if "ZYZBAjaxNew" in url:
            return {"data": []}
        if "CoreConception" in url:
            return {"ssbk": [{"BOARD_NAME": "白酒概念"}, {"BOARD_NAME": "MSCI中国"}]}
        if "ProfitForecast" in url:
            return {
                "pjtj": [
                    {
                        "DATE_TYPE": "3月内",
                        "COMPRE_RATING": "买入",
                        "RATING_ORG_NUM": 18,
                        "RATING_BUY_NUM": 15,
                        "RATING_ADD_NUM": 3,
                        "RATING_NEUTRAL_NUM": 0,
                        "RATING_REDUCE_NUM": 0,
                        "RATING_SALE_NUM": 0,
                    }
                ]
            }
        if "np-anotice-stock" in url:
            return {
                "data": {
                    "list": [
                        {
                            "title": "贵州茅台关于实施中期分红派息的公告",
                            "notice_date": "2026-12-01 00:00:00",
                            "art_code": "AN20261201001",
                            "columns": [{"column_name": "利润分配"}],
                        }
                    ]
                }
            }
        if "reportapi.eastmoney.com" in url:
            return {
                "data": [
                    {
                        "orgSName": "中信证券",
                        "emRatingName": "买入",
                        "publishDate": "2026-11-20 00:00:00",
                        "title": "贵州茅台：经营稳健，现金流凸显韧性",
                        "indvAimPriceT": "1900.00",
                        "predictThisYearEps": "68.5",
                        "predictNextYearEps": "75.2",
                        "infoCode": "AP20261120001",
                    },
                    {
                        "orgSName": "中金公司",
                        "emRatingName": "跑赢行业",
                        "publishDate": "2026-11-15 00:00:00",
                        "title": "贵州茅台：高股息价值凸显",
                        "indvAimPriceT": "1700.00",
                        "predictThisYearEps": "67.8",
                        "predictNextYearEps": "74.0",
                        "infoCode": "AP20261115002",
                    },
                ]
            }
        return None

    monkeypatch.setattr(inv, "_fetch_single_quote_dict", fake_quote)
    monkeypatch.setattr(inv, "_fetch_em_json", fake_em_json)

    res = tc.get(f"/api/v1/investing/assets/{asset['id']}/profile?refresh=true", headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()

    assert body["price"] == 1500.0
    assert body["total_market_cap_yi"] == 18840.0
    assert body["pe_ttm"] == 22.5
    assert body["pb"] == 8.1
    assert body["company"]["company_name"] == "贵州茅台酒股份有限公司"
    assert body["company"]["main_business"] == "茅台酒及系列酒的生产与销售。"
    assert len(body["business_segments"]) == 2
    assert body["business_segments"][0]["revenue_ratio"] == 86.0
    assert body["shareholders"]["holder_count"] == 182500
    assert body["shareholders"]["change_pct"] == -4.25
    assert [q["quarter"] for q in body["quarterly_financials"]] == ["2026Q3", "2026Q2"]
    assert "白酒概念" in body["concepts"]
    assert len(body["related_news"]) >= 2
    assert body["forecast_summary"]["consensus_rating"] == "买入"
    assert body["forecast_summary"]["target_price_low"] == 1700.0
    assert body["forecast_summary"]["target_price_avg"] == 1800.0
    assert body["forecast_summary"]["target_price_high"] == 1900.0
    assert body["forecast_summary"]["upside_pct"] == 20.0
    assert len(body["broker_forecasts"]) == 2


def test_investing_fuzzy_search_and_ai_core_thesis(client, monkeypatch: pytest.MonkeyPatch):
    tc, _ = client
    headers = {"Authorization": "Bearer hm_phase2_token_123456"}
    from app.core import invest_engine as inv
    from app.core import llm_client

    # 1. Verify Tencent Smartbox parser
    parsed = inv._parse_tencent_smartbox(
        r'v_hint="sh~600519~\u8d35\u5dde\u8305\u53f0~gzmt~GP-A^us~nvda.oq~\u82f1\u4f1f\u8fbe~ywd~GP"'
    )
    assert len(parsed) == 2
    assert parsed[0].market == "CN_A" and parsed[0].symbol == "600519"
    assert parsed[0].name == "贵州茅台"
    assert parsed[1].market == "US" and parsed[1].symbol == "NVDA" and parsed[1].name == "英伟达"

    # 2. Fuzzy search hits both local catalog (Bitcoin/Gold) and mocked Tencent Smartbox
    async def fake_tc_search(q: str):
        return [
            inv.InvestSearchItem(
                market="CN_A",
                symbol="600519",
                name="贵州茅台",
                pinyin="gzmt",
                security_type="GP-A",
                source="tencent",
            )
        ]

    monkeypatch.setattr(inv, "_fetch_tencent_search", fake_tc_search)
    s_stock = tc.get("/api/v1/investing/search?q=茅台", headers=headers)
    assert s_stock.status_code == 200
    assert any(it["symbol"] == "600519" for it in s_stock.json())

    s_btc = tc.get("/api/v1/investing/search?q=比特币", headers=headers)
    assert s_btc.status_code == 200
    assert any(it["market"] == "CRYPTO" and it["symbol"] == "BTC" for it in s_btc.json())

    # 3. AI core thesis suggestion (AI primary + heuristic fallback)
    async def fake_llm_json(**kwargs):
        return (
            {
                "core_thesis": (
                    "高端酱香白酒绝对龙头，品牌定价权与现金流护城河极深，重点跟踪批价与季度增速。"
                ),
                "suggested_tags": ["白酒龙头", "高股息", "核心资产"],
            },
            {"provider_name": "DeepSeek", "model": "deepseek-flash"},
        )

    monkeypatch.setattr(llm_client, "complete_default_llm_json", fake_llm_json)
    th_ai = tc.post(
        "/api/v1/investing/assets/suggest-thesis",
        headers=headers,
        json={"market": "CN_A", "symbol": "600519", "name": "贵州茅台"},
    )
    assert th_ai.status_code == 200
    assert th_ai.json()["generated_by_llm"] is True
    assert "酱香白酒" in th_ai.json()["core_thesis"]
    assert "白酒龙头" in th_ai.json()["suggested_tags"]

    async def fake_llm_none(**kwargs):
        return None

    monkeypatch.setattr(llm_client, "complete_default_llm_json", fake_llm_none)
    th_fb = tc.post(
        "/api/v1/investing/assets/suggest-thesis",
        headers=headers,
        json={"market": "GOLD", "symbol": "XAU", "name": "伦敦金现货"},
    )
    assert th_fb.status_code == 200
    assert th_fb.json()["generated_by_llm"] is False
    assert "伦敦金现货" in th_fb.json()["core_thesis"]


def test_investing_events_paged_and_fuzzy_search(client):
    tc, _ = client
    headers = {"Authorization": "Bearer hm_phase2_token_123456"}

    # Insert 25 events (including targeted keywords & distinct sources)
    for i in range(1, 26):
        is_special = i in {3, 17, 24}
        r = tc.post(
            "/api/v1/investing/events",
            headers=headers,
            json={
                "source": "cls_telegraph" if i % 2 == 0 else "manual",
                "title": f"国产大型邮轮订单催化 #{i}" if is_special else f"宏观常规快讯 #{i}",
                "content": (
                    f"外高桥造船交付提速，第 {i} 条重点跟踪。"
                    if is_special
                    else f"市场流动性观察第 {i} 条。"
                ),
                "published_at": f"2026-12-23T08:{i:02d}:00+08:00",
            },
        )
        assert r.status_code == 201, r.text

    # Page 1 defaults to 20 items
    p1 = tc.get("/api/v1/investing/events/paged?page=1&page_size=20", headers=headers)
    assert p1.status_code == 200
    body1 = p1.json()
    assert body1["total"] == 25
    assert body1["page"] == 1
    assert body1["page_size"] == 20
    assert len(body1["items"]) == 20

    # Page 2 returns remaining 5 items
    p2 = tc.get("/api/v1/investing/events/paged?page=2&page_size=20", headers=headers)
    assert p2.status_code == 200
    body2 = p2.json()
    assert body2["total"] == 25
    assert len(body2["items"]) == 5

    # Fuzzy multi-keyword search matches title + body across stored events
    s_res = tc.get("/api/v1/investing/events/paged?q=邮轮 外高桥", headers=headers)
    assert s_res.status_code == 200
    s_body = s_res.json()
    assert s_body["total"] == 3
    assert all("邮轮" in it["title"] for it in s_body["items"])

    # Combine source filter + keyword search
    s_cls = tc.get(
        "/api/v1/investing/events/paged?q=邮轮&source=cls_telegraph", headers=headers
    )
    assert s_cls.status_code == 200
    assert s_cls.json()["total"] == 1
    assert "#24" in s_cls.json()["items"][0]["title"]
