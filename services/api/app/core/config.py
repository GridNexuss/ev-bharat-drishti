from pathlib import Path

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPOSITORY_ROOT = Path(__file__).resolve().parents[4]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "EV-Bharat Drishti API"
    app_version: str = "0.1.0"
    database_url: SecretStr
    analytics_real_input_file: Path | None = REPOSITORY_ROOT / (
        "data/model_inputs/pune_real_model_inputs.json"
    )
    analytics_demo_input_file: Path | None = REPOSITORY_ROOT / (
        "data/model_inputs/pune_synthetic_demo_inputs.json"
    )
    analytics_real_candidate_file: Path | None = None
    analytics_demo_candidate_file: Path | None = REPOSITORY_ROOT / (
        "data/candidates/pune_candidate_sites_sample.json"
    )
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

    @field_validator(
        "analytics_real_input_file",
        "analytics_demo_input_file",
        "analytics_real_candidate_file",
        "analytics_demo_candidate_file",
        mode="before",
    )
    @classmethod
    def resolve_analytics_input_file(cls, value: object) -> Path | None:
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        if not isinstance(value, (str, Path)):
            raise ValueError("Analytics input file settings must be filesystem paths.")
        path = Path(value).expanduser()
        if not path.is_absolute():
            path = REPOSITORY_ROOT / path
        return path.resolve()


settings = Settings()
