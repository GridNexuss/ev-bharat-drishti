"""Typed contracts shared by the unified analytics orchestration layer.

The engine returns data only. API validation, persistence, and serialization
remain responsibilities of the API layer.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping


@dataclass(frozen=True, slots=True)
class AnalyticsEngineResult:
    """Complete in-memory result of one analytics run.

    ``response`` is intentionally a plain mapping so the analytics package
    does not depend on FastAPI/Pydantic API schemas. The API layer validates
    it against its public response model before persistence.
    """

    response: Mapping[str, Any]
    excluded_stations: tuple[Mapping[str, Any], ...] = ()
    scenario_provenance: Mapping[str, Any] = field(default_factory=dict)
    input_provenance: Mapping[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not isinstance(self.response, Mapping):
            raise TypeError("response must be a mapping.")
        if not isinstance(self.scenario_provenance, Mapping):
            raise TypeError("scenario_provenance must be a mapping.")
        if not isinstance(self.input_provenance, Mapping):
            raise TypeError("input_provenance must be a mapping.")
        if isinstance(self.excluded_stations, (str, bytes)):
            raise TypeError("excluded_stations must be a sequence of mappings.")
        if any(not isinstance(item, Mapping) for item in self.excluded_stations):
            raise TypeError("Each excluded station must be a mapping.")

    @classmethod
    def build(
        cls,
        *,
        response: Mapping[str, Any],
        excluded_stations: list[Mapping[str, Any]] | tuple[Mapping[str, Any], ...] = (),
        scenario_provenance: Mapping[str, Any] | None = None,
        input_provenance: Mapping[str, Any] | None = None,
    ) -> "AnalyticsEngineResult":
        """Build an immutable result while normalizing collection containers."""
        return cls(
            response=dict(response),
            excluded_stations=tuple(dict(item) for item in excluded_stations),
            scenario_provenance=dict(scenario_provenance or {}),
            input_provenance=dict(input_provenance or {}),
        )
