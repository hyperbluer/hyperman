# Stage 1: Build unified React 19 + Tailwind v4 Web/PWA frontend
FROM node:22-alpine AS web-builder
WORKDIR /workspace
RUN corepack enable && corepack prepare pnpm@10 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json ./apps/web/package.json
RUN pnpm install --frozen-lockfile --filter @hyperman/web...

COPY apps/web ./apps/web
RUN pnpm --filter @hyperman/web build


# Stage 2: Python 3.13 FastAPI Hyperman Daemon + Static PWA Hosting
FROM python:3.13-slim AS runtime
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl git \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.13.5 /uv /usr/local/bin/uv

COPY services/daemon/pyproject.toml services/daemon/uv.lock* ./
RUN uv sync --no-dev --frozen --no-install-project

COPY services/daemon/app ./app
COPY --from=web-builder /workspace/apps/web/dist /app/web-dist

RUN useradd --create-home --uid 1000 --shell /usr/sbin/nologin appuser \
    && mkdir -p /data \
    && chown -R appuser:appuser /app /data

USER appuser

ENV HYPERMAN_HOME=/data \
    HYPERMAN_HOST=0.0.0.0 \
    HYPERMAN_PORT=18790 \
    HYPERMAN_WEB_DIST_DIR=/app/web-dist \
    PYTHONUNBUFFERED=1

VOLUME ["/data"]
EXPOSE 18790

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -fsS http://127.0.0.1:18790/api/v1/health || exit 1

CMD ["uv", "run", "--no-dev", "python", "-m", "app.daemon_entry"]
