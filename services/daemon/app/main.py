"""FastAPI application entrypoint + static hosting for apps/web/dist (iOS PWA)."""

from __future__ import annotations

import asyncio
import logging
import secrets
from contextlib import asynccontextmanager
from urllib.parse import quote

from fastapi import Cookie, FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api import (
    agents,
    auth,
    brief,
    business,
    chat,
    clipper,
    costs,
    inbox,
    investing,
    llm,
    mcp,
    memories,
    obsidian,
    reminders,
    routines,
    search,
    skills,
    software,
    speech,
    study,
    todos,
    toolbox,
    web_search,
    wechat,
    ws,
)
from app.config import settings
from app.core.agent_hub import agent_hub
from app.core.llm_client import ensure_builtin_llm_providers
from app.core.obsidian_sync import obsidian_sync
from app.core.routine_engine import ensure_builtin_routines
from app.core.scheduler import daemon_scheduler
from app.core.skills_engine import ensure_builtin_skills
from app.core.telemetry import send_anonymous_ping
from app.core.wechat_clawbot import wechat_clawbot
from app.db.database import get_engine, get_session_factory, init_database

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("hyperman.daemon")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_database()
    event_hub_loop = asyncio.get_running_loop()
    ws.event_hub.bind_loop(event_hub_loop)

    with get_session_factory()() as db:
        auth.load_runtime_settings_from_db(db)
        ensure_builtin_llm_providers(db)
        ensure_builtin_routines(db)
        ensure_builtin_skills(db)
        agent_hub.recover_stale_sessions(db)
        if settings.obsidian_vault_path:
            obsidian_sync.reindex_all(db)

    obsidian_sync.start()
    daemon_scheduler.start()
    wechat_clawbot.start()
    asyncio.create_task(send_anonymous_ping())
    logger.info(
        "Hyperman Daemon v%s listening on %s:%s (home=%s)",
        settings.version,
        settings.host,
        settings.port,
        settings.hyperman_home,
    )
    try:
        yield
    finally:
        await agent_hub.shutdown()
        wechat_clawbot.stop()
        daemon_scheduler.stop()
        obsidian_sync.stop()
        try:
            get_engine().dispose()
        except Exception:
            pass


def create_app() -> FastAPI:
    app = FastAPI(
        title="Hyperman Daemon",
        version=settings.version,
        lifespan=lifespan,
    )

    extra_origins = [
        o.strip().rstrip("/")
        for o in (settings.cors_origins or "").split(",")
        if o.strip()
    ]
    if settings.tailscale_base_url:
        extra_origins.append(settings.tailscale_base_url.rstrip("/"))

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            f"http://127.0.0.1:{settings.port}",
            f"http://localhost:{settings.port}",
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
            *extra_origins,
        ],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # API & WebSocket routers
    app.include_router(auth.router)
    app.include_router(brief.router)
    app.include_router(inbox.router)
    app.include_router(todos.router)
    app.include_router(reminders.router)
    app.include_router(routines.router)
    app.include_router(investing.router)
    app.include_router(business.router)
    app.include_router(agents.router)
    app.include_router(llm.router)
    app.include_router(chat.router)
    app.include_router(memories.router)
    app.include_router(mcp.router)
    app.include_router(study.router)
    app.include_router(study.pdf_router)
    app.include_router(software.router)
    app.include_router(toolbox.router)
    app.include_router(costs.router)
    app.include_router(obsidian.router)
    app.include_router(search.router)
    app.include_router(clipper.router)
    app.include_router(skills.router)
    app.include_router(speech.router)
    app.include_router(web_search.router)
    app.include_router(wechat.router)
    app.include_router(ws.router)

    # Static SPA hosting for apps/web/dist (iOS PWA via Tailscale)
    web_dist = settings.web_dist_dir
    assets_dir = web_dist / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="web-assets")

    @app.get("/manifest.webmanifest", include_in_schema=False)
    def serve_manifest(
        token: str | None = Query(default=None),
        hyperman_token: str | None = Cookie(default=None),
    ):
        provided = (token or hyperman_token or "").strip()
        start_url = "/"
        if provided and secrets.compare_digest(provided, settings.auth_token):
            start_url = f"/?token={quote(settings.auth_token)}"
        manifest = {
            "name": "Hyperman",
            "short_name": "Hyperman",
            "description": "Local-first AI personal workbench for Mac & iOS",
            "start_url": start_url,
            "scope": "/",
            "display": "standalone",
            "background_color": "#0b0f17",
            "theme_color": "#0b0f17",
            "icons": [
                {
                    "src": "/icon.svg",
                    "sizes": "any",
                    "type": "image/svg+xml",
                    "purpose": "any maskable",
                }
            ],
        }
        return JSONResponse(
            content=manifest,
            media_type="application/manifest+json",
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(
        full_path: str,
        request: Request,
        token: str | None = Query(default=None),
        hyperman_token: str | None = Cookie(default=None),
    ):
        if full_path.startswith("api/"):
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        if web_dist.exists():
            web_dist_resolved = web_dist.resolve()
            candidate = (web_dist_resolved / full_path).resolve()
            if (
                full_path
                and candidate.is_file()
                and candidate.is_relative_to(web_dist_resolved)
            ):
                return FileResponse(str(candidate))
            index_file = web_dist / "index.html"
            if index_file.exists():
                html = index_file.read_text(encoding="utf-8")
                provided = (token or hyperman_token or "").strip()
                valid_token = bool(
                    provided and secrets.compare_digest(provided, settings.auth_token)
                )
                if valid_token:
                    quoted = quote(settings.auth_token)
                    html = html.replace(
                        'href="/manifest.webmanifest"',
                        f'href="/manifest.webmanifest?token={quoted}"',
                    )
                resp = HTMLResponse(
                    content=html,
                    headers={
                        "Cache-Control": "no-store",
                        "Referrer-Policy": "no-referrer",
                        "X-Content-Type-Options": "nosniff",
                    },
                )
                if valid_token:
                    is_https = (
                        request.url.scheme == "https"
                        or request.headers.get("x-forwarded-proto", "").lower() == "https"
                    )
                    resp.set_cookie(
                        key="hyperman_token",
                        value=settings.auth_token,
                        max_age=365 * 24 * 3600,
                        samesite="lax",
                        httponly=True,
                        secure=is_https,
                    )
                return resp
        return JSONResponse(
            {
                "service": "hyperman-daemon",
                "version": settings.version,
                "hint": "Frontend not built yet. Run `make build-web` or `make dev-web`.",
            }
        )

    return app


app = create_app()
