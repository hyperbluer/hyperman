"""WebSocket real-time event broadcaster (/api/v1/ws?token=<TOKEN>)."""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from app.config import settings
from app.core.ids import utc_now_iso

logger = logging.getLogger("hyperman.ws")
router = APIRouter(tags=["ws"])


class EventHub:
    """Manages active WebSocket clients and thread-safe event broadcasts."""

    def __init__(self) -> None:
        self._connections: set[WebSocket] = set()
        self._desktop_connections: set[WebSocket] = set()
        self._loop: asyncio.AbstractEventLoop | None = None

    @property
    def has_desktop_client(self) -> bool:
        return bool(self._desktop_connections)

    @property
    def active_connection_count(self) -> int:
        return len(self._connections)

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, websocket: WebSocket, *, is_desktop: bool = False) -> None:
        await websocket.accept()
        self._connections.add(websocket)
        if is_desktop:
            self._desktop_connections.add(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        self._connections.discard(websocket)
        self._desktop_connections.discard(websocket)

    async def broadcast(self, event_type: str, payload: dict[str, Any]) -> None:
        if not self._connections:
            return
        message = json.dumps(
            {
                "event": event_type,
                "payload": payload,
                "ts": utc_now_iso(),
            },
            ensure_ascii=False,
        )
        clients = list(self._connections)

        async def _send_one(ws: WebSocket) -> WebSocket | None:
            try:
                await asyncio.wait_for(ws.send_text(message), timeout=2.0)
                return None
            except Exception:
                return ws

        results = await asyncio.gather(*(_send_one(ws) for ws in clients), return_exceptions=True)
        for ws, res in zip(clients, results, strict=False):
            if res is not None:
                self._connections.discard(ws)
                self._desktop_connections.discard(ws)

    def broadcast_threadsafe(self, event_type: str, payload: dict[str, Any]) -> None:
        """Broadcast from background threads (e.g., watchdog or APScheduler)."""
        if self._loop and self._loop.is_running():
            asyncio.run_coroutine_threadsafe(
                self.broadcast(event_type, payload),
                self._loop,
            )


event_hub = EventHub()


@router.websocket("/api/v1/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    token: str = Query(default=""),
    client: str = Query(default="web"),
) -> None:
    if not token or not secrets.compare_digest(token, settings.auth_token):
        await websocket.close(code=4401, reason="Invalid or missing auth token")
        return

    await event_hub.connect(websocket, is_desktop=(client.strip().lower() == "desktop"))
    try:
        await websocket.send_text(
            json.dumps({"event": "connected", "payload": {"version": settings.version}})
        )
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text(json.dumps({"event": "pong", "ts": utc_now_iso()}))
    except WebSocketDisconnect:
        event_hub.disconnect(websocket)
    except Exception as exc:
        logger.debug("WebSocket closed with error: %s", exc)
        event_hub.disconnect(websocket)
