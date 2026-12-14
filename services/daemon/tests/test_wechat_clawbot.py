"""Tests for native WeChat ClawBot integration (QR SVG, commands, approval, privacy mode)."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_wx_test_token_123456")

    from app import config as cfg_module
    from app.api import auth as auth_module
    from app.api import ws as ws_module
    from app.core import wechat_clawbot as wx_module
    from app.db import database as db_module

    fresh = cfg_module.load_settings()
    cfg_module.settings = fresh
    auth_module.settings = fresh
    ws_module.settings = fresh
    wx_module.settings = fresh
    db_module.settings = fresh

    from app.main import create_app

    app = create_app()
    with TestClient(app) as tc:
        yield tc, wx_module


@pytest.mark.asyncio
async def test_wechat_clawbot_status_qr_and_inbound_commands(client):
    tc, wx_module = client
    headers = {"Authorization": "Bearer hm_wx_test_token_123456"}

    # 1. Pairing endpoint now includes offline SVG QR
    pair = tc.get("/api/v1/settings/pairing", headers=headers).json()
    assert pair["pairing_qr_svg"].startswith("data:image/svg+xml;base64,")

    # 2. WeChat status & config toggle
    st = tc.get("/api/v1/wechat/status", headers=headers).json()
    assert st["status"] == "disconnected"

    upd = tc.patch(
        "/api/v1/wechat/config",
        headers=headers,
        json={"enabled": True, "desensitized_push": True},
    ).json()
    assert upd["desensitized_push"] is True

    # 3. Inbound WeChat commands: /todo, text->inbox, secret block, /today
    reply_todo = await wx_module.wechat_clawbot.process_user_command("/todo 复盘茅台季报")
    assert "已添加待办" in reply_todo

    reply_inb = await wx_module.wechat_clawbot.process_user_command("灵光一闪：做个自动复盘脚本")
    assert "已收入 Hyperman 收件箱" in reply_inb

    reply_sec = await wx_module.wechat_clawbot.process_user_command("sk-secret1234567890abcdef")
    assert "安全拦截" in reply_sec

    reply_today = await wx_module.wechat_clawbot.process_user_command("/today")
    assert "复盘茅台季报" in reply_today

    # 4. Inbound approval command resolves waiting Agent session
    sess = tc.post(
        "/api/v1/agents/sessions",
        headers=headers,
        json={"provider": "codex", "workspace_path": "/tmp", "title": "微信审批测试"},
    ).json()
    tc.post(
        f"/api/v1/agents/sessions/{sess['id']}/prompt",
        headers=headers,
        json={"prompt": "检查依赖", "require_approval": True, "dry_run": True},
    )
    reply_ok = await wx_module.wechat_clawbot.process_user_command("允许")
    assert "ALLOW" in reply_ok


@pytest.mark.asyncio
async def test_wechat_clawbot_k12_commands_and_encrypted_forwarding(
    client,
    monkeypatch: pytest.MonkeyPatch,
):
    import base64
    import re

    from cryptography.hazmat.primitives import padding as crypto_padding
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

    tc, wx_module = client
    headers = {"Authorization": "Bearer hm_wx_test_token_123456"}
    bot = wx_module.wechat_clawbot

    # 1. /k12 overview
    ov = await bot.process_user_command("/k12", user_id="wx_parent_1")
    assert "K12 学习辅导" in ov
    assert "/出题" in ov

    # 2. One-shot text homework save: /作业 数学 <content>
    hw1 = await bot.process_user_command(
        "/作业 数学 今天数学作业：1. 列竖式计算 12.6÷0.3 = ？ 2. 买3本练习本花18元，每本多少元？",
        user_id="wx_parent_1",
    )
    assert "已将老师文字作业存入【数学】资料库" in hw1

    # 3. K12 10-minute capture mode for forwarding teacher messages
    cap_on = await bot.process_user_command("/作业 英语", user_id="wx_parent_1")
    assert "已开启【英语】作业资料收集模式" in cap_on

    cap_saved = await bot.process_user_command(
        "Unit 3 Homework: 1. 背诵课文第28页 2. 默写单词 apple, banana, orange",
        user_id="wx_parent_1",
    )
    assert "已归档到【英语】资料库" in cap_saved

    # Exit capture mode
    cap_off = await bot.process_user_command("结束", user_id="wx_parent_1")
    assert "已退出【英语】作业资料收集模式" in cap_off

    # 4. Encrypted WeChat file_item (AES-128-ECB) forwarded directly without prior command
    aes_key = bytes.fromhex("00112233445566778899aabbccddeeff")
    aes_key_b64 = base64.b64encode(aes_key).decode("ascii")
    plain_hw = "数学第三单元测试\n1. 解方程：2x + 5 = 17\n2. 计算：4.5 × 0.8 = ( )".encode()

    padder = crypto_padding.PKCS7(128).padder()
    padded = padder.update(plain_hw) + padder.finalize()
    encryptor = Cipher(algorithms.AES(aes_key), modes.ECB()).encryptor()
    encrypted_bytes = encryptor.update(padded) + encryptor.finalize()

    assert wx_module.decode_wechat_aes_key(aes_key_b64) == aes_key
    assert wx_module.decrypt_wechat_aes_ecb(encrypted_bytes, aes_key) == plain_hw

    class _FakeResp:
        content = encrypted_bytes

        def raise_for_status(self) -> None:
            return None

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def aiter_bytes(self, chunk_size: int = 1024 * 1024):
            yield encrypted_bytes

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, method: str, url: str, **kwargs):
            return _FakeResp()

        async def get(self, url, **kwargs):
            return _FakeResp()

    sent_replies: list[str] = []

    async def _fake_send_text(text: str, **kwargs):
        sent_replies.append(text)
        return True, "ok"

    monkeypatch.setattr(wx_module.httpx, "AsyncClient", _FakeAsyncClient)
    monkeypatch.setattr(bot, "send_text", _fake_send_text)

    await bot._handle_inbound_message(
        {
            "from_user_id": "wx_parent_1",
            "message_type": 1,
            "context_token": "ctx_k12_test",
            "item_list": [
                {
                    "type": 4,
                    "file_item": {
                        "file_name": "五年级数学第三单元测试.txt",
                        "media": {
                            "encrypt_query_param": "dummy_enc_param",
                            "aes_key": aes_key_b64,
                        },
                    },
                }
            ],
        }
    )
    assert len(sent_replies) == 1
    assert "[数学]" in sent_replies[0]
    assert "五年级数学第三单元测试.txt" in sent_replies[0]

    # Verify materials persisted in Study API
    mats = tc.get("/api/v1/study/materials", headers=headers).json()
    assert len(mats) >= 3
    assert any(m["subject"] == "数学" and "五年级数学第三单元测试" in m["title"] for m in mats)
    assert any(m["subject"] == "英语" for m in mats)

    # 5. /错题 quick mistake capture
    mk_reply = await bot.process_user_command(
        "/错题 数学 12.6÷0.28 小数点向右移动位数出错",
        user_id="wx_parent_1",
    )
    assert "已记入【数学】错题本" in mk_reply

    # 6. /讲题 parent-mode tutor
    tutor_reply = await bot.process_user_command(
        "/讲题 数学 鸡兔同笼共35个头，94只脚，问鸡兔各几只？",
        user_id="wx_parent_1",
    )
    assert "家长速看解析" in tutor_reply

    # 7. /出题 generates targeted quiz & returns valid clickable PDF print URLs
    quiz_reply = await bot.process_user_command("/出题 数学 3 标准", user_id="wx_parent_1")
    assert "学生空白卷 PDF" in quiz_reply
    assert "家长答案解析 PDF" in quiz_reply
    match = re.search(
        r"(/api/v1/study/quizzes/[^\s]+include_answers=false&token=[^\s]+)",
        quiz_reply,
    )
    assert match is not None
    pdf_resp = tc.get(match.group(1))
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert pdf_resp.content.startswith(b"%PDF")


@pytest.mark.asyncio
async def test_wechat_clawbot_clears_dns_error_and_watchdog_restarts(
    client,
    monkeypatch: pytest.MonkeyPatch,
):
    import asyncio
    import time

    _, wx_module = client
    bot = wx_module.wechat_clawbot

    # Friendly DNS error message for [Errno 8]
    msg = wx_module._format_wechat_network_error(
        RuntimeError("[Errno 8] nodename nor servname provided, or not known")
    )
    assert "DNS" in msg
    assert "自动重连" in msg

    # Configure connected state with a stale Errno 8 error
    bot._running = True
    bot._state.status = "connected"
    bot._state.bot_token = "tok_test_keepalive"
    bot._state.last_error = "[Errno 8] nodename nor servname provided, or not known"

    poll_calls = 0

    async def _fake_request_json(method, url, **kwargs):
        nonlocal poll_calls
        poll_calls += 1
        if poll_calls == 1:
            # First poll succeeds -> must clear stale last_error
            return {"ret": 0, "errcode": 0, "get_updates_buf": "buf_2", "msgs": []}
        # Stop after second iteration
        bot._running = False
        return {"ret": 0, "errcode": 0, "msgs": []}

    monkeypatch.setattr(bot, "_request_json", _fake_request_json)
    await bot._poll_loop()
    assert poll_calls >= 1
    assert bot._state.last_error is None
    assert bot._state.get_updates_buf == "buf_2"

    # Watchdog restarts inactive/stalled poller
    bot._running = True
    bot._state.status = "connected"
    bot._poll_task = None
    restarted = bot.ensure_alive()
    assert restarted is True
    assert bot._poll_task is not None

    # Simulate stalled poller (> 180s without activity)
    old_task = bot._poll_task
    bot._last_poll_activity = time.monotonic() - 300.0
    restarted_stalled = bot.ensure_alive(max_stall_seconds=180.0)
    assert restarted_stalled is True
    assert bot._poll_task is not old_task

    bot.stop()
    await asyncio.sleep(0)
