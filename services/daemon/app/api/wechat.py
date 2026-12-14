"""WeChat ClawBot (Tencent iLink Bot API) routes: QR bind, poll, config, test push, disconnect."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from app.api.auth import require_auth
from app.core.wechat_clawbot import wechat_clawbot

router = APIRouter(
    prefix="/api/v1/wechat",
    tags=["wechat"],
    dependencies=[Depends(require_auth)],
)


class WeChatConfigUpdate(BaseModel):
    enabled: bool | None = None
    desensitized_push: bool | None = None


class WeChatTestRequest(BaseModel):
    title: str = "Hyperman 微信通道测试"
    body: str = "微信 ClawBot 双向通道连接成功！你也可以直接回复 /today 或发送闪念给机器人。"


@router.get("/status")
def get_wechat_status() -> dict[str, Any]:
    return wechat_clawbot.get_public_status()


@router.post("/login/qr")
async def request_wechat_qr() -> dict[str, Any]:
    try:
        return await wechat_clawbot.start_qr_login()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"获取微信 ClawBot 二维码失败：{exc}",
        ) from exc


@router.get("/login/poll")
async def poll_wechat_qr(qrcode: str = Query(min_length=4)) -> dict[str, Any]:
    try:
        return await wechat_clawbot.poll_qr_status(qrcode)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"查询扫码状态失败：{exc}",
        ) from exc


@router.patch("/config")
def update_wechat_config(payload: WeChatConfigUpdate) -> dict[str, Any]:
    return wechat_clawbot.update_config(
        enabled=payload.enabled,
        desensitized_push=payload.desensitized_push,
    )


@router.post("/test")
async def test_wechat_push(payload: WeChatTestRequest) -> dict[str, Any]:
    ok, detail = await wechat_clawbot.send_notification(
        payload.title,
        payload.body,
        deep_link="/",
    )
    return {"ok": ok, "detail": detail}


@router.post("/disconnect")
async def disconnect_wechat() -> dict[str, Any]:
    return await wechat_clawbot.disconnect()
