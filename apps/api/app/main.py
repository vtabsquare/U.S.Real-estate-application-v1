"""FastAPI application factory with security headers, CORS, and error handling."""

import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.deps import (
    get_auction_service,
    get_auction_ws_manager,
    get_identity_service,
    set_active_settings,
)
from app.api.v1.admin import router as admin_router
from app.api.v1.auth import router as auth_router
from app.api.v1.auth import seed_local_admin
from app.api.v1.marketplace import router as marketplace_router
from app.api.v1.me import router as me_router
from app.api.v1.seller import router as seller_router
from app.api.v1.visits import router as visits_router
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.logging import configure_logging, correlation_id_ctx
from app.core.policy import Role
from app.integrations.supabase.client import SupabaseBackendClient
from app.modules.health.router import router as health_router

logger = logging.getLogger(__name__)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI application."""
    resolved_settings = settings or get_settings()
    configure_logging(resolved_settings.LOG_LEVEL)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):  # type: ignore[no-untyped-def]
        stop_event = asyncio.Event()

        async def _scheduler_loop() -> None:
            while not stop_event.is_set():
                try:
                    activated_list = get_auction_service().process_scheduled_auctions()
                    if activated_list:
                        ws_manager = get_auction_ws_manager()
                        for activated in activated_list:
                            await ws_manager.broadcast(
                                activated.id,
                                "auction.started",
                                {
                                    "auction_id": str(activated.id),
                                    "status": activated.status.value,
                                },
                            )
                except Exception as exc:
                    logger.debug("Scheduled auction tick error: %s", type(exc).__name__)
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=1.0)
                except TimeoutError:
                    continue

        task = asyncio.create_task(_scheduler_loop())
        try:
            yield
        finally:
            stop_event.set()
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    app = FastAPI(
        title="U.S. Real Estate Platform API",
        version="0.1.0",
        docs_url="/docs" if resolved_settings.APP_ENV == "local" else None,
        redoc_url=None,
        lifespan=lifespan,
    )
    set_active_settings(resolved_settings)
    app.dependency_overrides[get_settings] = lambda: resolved_settings

    cors_origins = [
        origin.strip().rstrip("/")
        for origin in resolved_settings.FRONTEND_ORIGIN.split(",")
        if origin.strip()
    ]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Correlation-ID", "Idempotency-Key"],
    )

    @app.middleware("http")
    async def security_and_correlation_middleware(request: Request, call_next):  # type: ignore[no-untyped-def]
        correlation_id = request.headers.get("X-Correlation-ID") or str(uuid4())
        token = correlation_id_ctx.set(correlation_id)
        try:
            response = await call_next(request)
        finally:
            correlation_id_ctx.reset(token)

        response.headers["X-Correlation-ID"] = correlation_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
        return response

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception(
            "Unhandled server error",
            extra={"extra_data": {"type": type(exc).__name__}},
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "An unexpected error occurred.",
                }
            },
        )

    if resolved_settings.APP_ENV == "local":
        if resolved_settings.AUTH_MODE == "local":
            seed_local_admin(get_identity_service())
        else:
            try:
                sb = SupabaseBackendClient(resolved_settings)
                try:
                    _, admin_uid = sb.sign_in_with_password(
                        email="admin@local.test", password="AdminLocal123!"  # noqa: S106
                    )
                except Exception:
                    admin_uid = sb.create_auth_user(
                        email="admin@local.test",
                        password="AdminLocal123!",  # noqa: S106
                        display_name="Platform Admin",
                    )
                sb.upsert_profile_and_role(
                    user_id=admin_uid, display_name="Platform Admin", role=Role.ADMIN
                )
            except Exception as exc:
                logger.warning("Local Supabase admin seed skipped: %s", type(exc).__name__)

    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(me_router)
    app.include_router(seller_router)
    app.include_router(marketplace_router)
    app.include_router(admin_router)
    app.include_router(visits_router)
    return app


app = create_app()
