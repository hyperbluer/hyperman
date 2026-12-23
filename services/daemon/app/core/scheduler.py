"""APScheduler background scheduler for due reminders and daily backups."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import select

from app.api.ws import event_hub
from app.config import settings
from app.core.backup import run_git_backup, run_sqlite_snapshot
from app.core.brief_engine import generate_morning_brief
from app.core.ids import utc_now_iso
from app.core.invest_engine import sync_market_news
from app.core.memory_engine import generate_daily_episode_summary, sync_memories_to_obsidian
from app.core.notifier import dispatch_notification
from app.core.telemetry import send_anonymous_ping
from app.db.database import get_session_factory
from app.db.models import Reminder

logger = logging.getLogger("hyperman.scheduler")


def _parse_iso(ts: str) -> datetime | None:
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt
    except ValueError:
        return None


async def check_due_reminders() -> None:
    factory = get_session_factory()
    now = datetime.now(UTC)
    now_iso = utc_now_iso()

    with factory() as db:
        active = db.scalars(
            select(Reminder).where(
                Reminder.status == "active",
                Reminder.trigger_at.is_not(None),
            )
        ).all()

        for rem in active:
            if not rem.trigger_at:
                continue
            due_dt = _parse_iso(rem.trigger_at)
            if due_dt is None or due_dt > now:
                continue

            try:
                logger.info("Firing reminder %s (%s)", rem.id, rem.title)
                rem.last_fired_at = now_iso
                rem.updated_at = now_iso
                if rem.trigger_type == "once":
                    rem.status = "fired"
                else:
                    # Advance recurring reminder so it does not re-fire every 15s
                    next_fire: datetime | None = None
                    if rem.cron_expr:
                        try:
                            trigger = CronTrigger.from_crontab(rem.cron_expr, timezone="UTC")
                            next_fire = trigger.get_next_fire_time(now, now + timedelta(seconds=1))
                        except Exception:
                            next_fire = None
                    if next_fire is None:
                        next_fire = now + timedelta(days=1)
                    rem.trigger_at = next_fire.isoformat(timespec="seconds")
                db.commit()

                await dispatch_notification(
                    title=rem.title,
                    body=rem.body or "Hyperman 定时提醒",
                    severity=rem.severity,
                    deep_link=rem.deep_link,
                    category="due_reminders",
                )
                await event_hub.broadcast(
                    "reminder.fired",
                    {
                        "id": rem.id,
                        "title": rem.title,
                        "severity": rem.severity,
                        "deep_link": rem.deep_link,
                    },
                )
            except Exception as exc:
                logger.warning("Failed firing reminder %s: %s", rem.id, exc)
                db.rollback()


async def run_daily_backup_job() -> None:
    def _run_sync() -> tuple[str, str, str | None, str | None]:
        factory = get_session_factory()
        with factory() as db:
            snap = run_sqlite_snapshot(db)
            git_log = run_git_backup(db)
            return (
                snap.status,
                snap.detail or "",
                git_log.status if git_log else None,
                git_log.detail if git_log else None,
            )

    snap_status, snap_detail, git_status, git_detail = await asyncio.to_thread(_run_sync)
    if snap_status == "failed" or git_status == "failed":
        await dispatch_notification(
            title="Hyperman 备份失败告警",
            body=snap_detail or git_detail or "backup error",
            severity="critical",
            deep_link="/settings",
            category="daily_backup_alert",
        )


async def run_morning_brief_job() -> None:
    factory = get_session_factory()
    with factory() as db:
        brief = generate_morning_brief(db)
        await dispatch_notification(
            title=f"Hyperman 每日晨报已生成 ({brief.date})",
            body="点击查看今日重点待办、人脉跟进与高优投研催化。",
            severity="normal",
            deep_link="/",
            category="morning_brief",
        )
        await event_hub.broadcast("brief.updated", {"date": brief.date})


async def run_market_telegraph_sync_job() -> None:
    factory = get_session_factory()
    with factory() as db:
        stats = await sync_market_news(db, sources=["cls", "eastmoney", "ths"], limit=15)
        if stats["created"] > 0:
            logger.info("Market news synced: %s", stats)


async def run_wechat_poller_watchdog_job() -> None:
    from app.core.wechat_clawbot import wechat_clawbot

    wechat_clawbot.ensure_alive()


async def run_evening_memory_digest_job() -> None:
    """Daily evening job: record episodic digest and sync Memory.md to Obsidian."""
    factory = get_session_factory()
    with factory() as db:
        try:
            ep = generate_daily_episode_summary(db)
            if ep is not None:
                await event_hub.broadcast(
                    "memories.updated", {"action": "episode_digest", "id": ep.id}
                )
        except Exception as exc:
            logger.warning("Daily episodic digest failed: %s", exc)
        if settings.obsidian_vault_path:
            try:
                sync_memories_to_obsidian(db)
            except Exception as exc:
                logger.debug("Scheduled Memory.md sync skipped: %s", exc)


class DaemonScheduler:
    def __init__(self) -> None:
        self._scheduler: AsyncIOScheduler | None = None

    def start(self) -> None:
        if self._scheduler and self._scheduler.running:
            return
        scheduler = AsyncIOScheduler(timezone="UTC")
        scheduler.add_job(
            check_due_reminders,
            trigger="interval",
            seconds=15,
            id="check_due_reminders",
            replace_existing=True,
            coalesce=True,
            misfire_grace_time=60,
        )
        scheduler.add_job(
            run_daily_backup_job,
            trigger="cron",
            hour=settings.backup_cron_hour,
            minute=settings.backup_cron_minute,
            id="daily_backup",
            replace_existing=True,
            coalesce=True,
            misfire_grace_time=3600,
        )
        # Evening episodic digest + Memory.md sync at 22:30 CST (14:30 UTC)
        scheduler.add_job(
            run_evening_memory_digest_job,
            trigger="cron",
            hour=14,
            minute=30,
            id="evening_memory_digest",
            replace_existing=True,
            coalesce=True,
            misfire_grace_time=3600,
        )
        # Periodic telegraph check every 10 minutes
        scheduler.add_job(
            run_market_telegraph_sync_job,
            trigger="interval",
            minutes=10,
            id="cls_telegraph_sync",
            replace_existing=True,
            coalesce=True,
            misfire_grace_time=300,
        )
        # Keep WeChat ClawBot long-poller healthy across macOS sleep/wake
        scheduler.add_job(
            run_wechat_poller_watchdog_job,
            trigger="interval",
            minutes=2,
            id="wechat_poller_watchdog",
            replace_existing=True,
            coalesce=True,
            misfire_grace_time=120,
        )
        # Daily anonymous install ping (no-op once recorded for current UTC day)
        scheduler.add_job(
            send_anonymous_ping,
            trigger="interval",
            minutes=30,
            id="anonymous_telemetry_ping",
            replace_existing=True,
            coalesce=True,
            misfire_grace_time=600,
        )
        scheduler.start()
        self._scheduler = scheduler
        self.sync_routines()
        logger.info("DaemonScheduler started.")

    def sync_routines(self) -> None:
        if not self._scheduler or not self._scheduler.running:
            return
        from app.core.routine_engine import ensure_builtin_routines, list_all_routines

        try:
            factory = get_session_factory()
            with factory() as db:
                ensure_builtin_routines(db)
                routines = list_all_routines(db)
            active_ids: set[str] = set()
            for routine in routines:
                if routine.enabled:
                    self.upsert_routine_job(routine)
                    active_ids.add(f"routine:{routine.id}")
                else:
                    self.remove_routine_job(routine.id)
            for job in list(self._scheduler.get_jobs()):
                if job.id.startswith("routine:") and job.id not in active_ids:
                    try:
                        self._scheduler.remove_job(job.id)
                    except Exception:
                        pass
        except Exception as exc:
            logger.warning("Failed syncing scheduled routines: %s", exc)

    def upsert_routine_job(self, routine: Any) -> None:
        if not self._scheduler or not self._scheduler.running:
            return
        job_id = f"routine:{routine.id}"
        if not routine.enabled:
            self.remove_routine_job(routine.id)
            return
        from app.core.routine_engine import execute_routine, resolve_zoneinfo

        _, tz_obj = resolve_zoneinfo(getattr(routine, "timezone", None))
        try:
            trigger = CronTrigger.from_crontab(routine.cron_expr, timezone=tz_obj)
            self._scheduler.add_job(
                execute_routine,
                trigger=trigger,
                kwargs={"routine_id": routine.id, "trigger_source": "schedule", "dry_run": False},
                id=job_id,
                replace_existing=True,
                coalesce=True,
                misfire_grace_time=1800,
            )
        except Exception as exc:
            logger.warning(
                "Failed scheduling routine %s (%s): %s", routine.id, routine.cron_expr, exc
            )

    def remove_routine_job(self, routine_id: str) -> None:
        if not self._scheduler:
            return
        job_id = f"routine:{routine_id}"
        try:
            if self._scheduler.get_job(job_id) is not None:
                self._scheduler.remove_job(job_id)
        except Exception:
            pass

    def stop(self) -> None:
        if self._scheduler:
            try:
                self._scheduler.shutdown(wait=False)
            except Exception:
                pass
            self._scheduler = None


daemon_scheduler = DaemonScheduler()
