"""Application configuration with strict validation and safe local defaults."""

from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Validated runtime settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    APP_ENV: Literal["local", "test", "staging", "production"] = "local"
    APP_NAME: str = "us-real-estate-platform"
    API_HOST: str = "127.0.0.1"
    API_PORT: int = 8000
    FRONTEND_ORIGIN: str = "http://127.0.0.1:5173"
    LOG_LEVEL: str = "INFO"

    # Auth mode ("local" until Supabase is connected)
    AUTH_MODE: Literal["local", "supabase"] = "local"
    LOCAL_JWT_SECRET: str = "local-dev-only-jwt-secret-change-before-staging-32b"  # noqa: S105

    # Supabase Auth & Database (connect later via .env)
    SUPABASE_URL: str = "http://127.0.0.1:54321"
    SUPABASE_ANON_KEY: str = "replace-with-local-publishable-key"
    SUPABASE_SERVICE_ROLE_KEY: str = "replace-with-local-service-role-key"
    SUPABASE_JWT_ISSUER: str = "http://127.0.0.1:54321/auth/v1"
    SUPABASE_JWT_AUDIENCE: str = "authenticated"
    SUPABASE_JWKS_URL: str = "http://127.0.0.1:54321/auth/v1/.well-known/jwks.json"
    SUPABASE_MEDIA_BUCKET: str = "property-media"
    DATABASE_URL: str = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"

    # Financial & unapproved feature flags MUST stay False until legal/commercial sign-off
    FEATURE_PAYMENTS_ENABLED: bool = Field(default=False)
    FEATURE_ESCROW_ENABLED: bool = Field(default=False)
    FEATURE_PROFIT_SHARING_ENABLED: bool = Field(default=False)
    FEATURE_AUCTIONS_ENABLED: bool = Field(default=False)

    GEMINI_API_KEY: str | None = None
    GEMINI_MODEL: str = "gemini-2.5-flash"

    @field_validator("FRONTEND_ORIGIN")
    @classmethod
    def validate_frontend_origin(cls, value: str) -> str:
        if value == "*":
            raise ValueError("Wildcard CORS origin '*' is not permitted.")
        return value.rstrip("/")

    @model_validator(mode="after")
    def derive_supabase_auth_urls(self) -> "Settings":
        base = self.SUPABASE_URL.rstrip("/")
        if base != "http://127.0.0.1:54321":
            if self.SUPABASE_JWT_ISSUER == "http://127.0.0.1:54321/auth/v1":
                self.SUPABASE_JWT_ISSUER = f"{base}/auth/v1"
            if self.SUPABASE_JWKS_URL == "http://127.0.0.1:54321/auth/v1/.well-known/jwks.json":
                self.SUPABASE_JWKS_URL = f"{base}/auth/v1/.well-known/jwks.json"
        return self


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
