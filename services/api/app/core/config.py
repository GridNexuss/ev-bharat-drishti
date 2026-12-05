from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "EV-Bharat Drishti API"
    app_version: str = "0.1.0"
    database_url: SecretStr
    cors_allowed_origins: list[str] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
    )

    @field_validator("cors_allowed_origins")
    @classmethod
    def reject_wildcard_origins(cls, origins: list[str]) -> list[str]:
        normalized_origins = [origin.strip() for origin in origins]
        if "*" in normalized_origins:
            raise ValueError("CORS origins must not include a wildcard.")
        return normalized_origins


settings = Settings()
