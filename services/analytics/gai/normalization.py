
"""Min-max normalisation for GAI components."""

import math
from collections.abc import Sequence

from services.analytics.gai.config import (
    EQUAL_VALUE_NORMALIZED_SCORE,
)


def normalize_values(
    values: Sequence[float | None],
) -> list[float | None]:
    """
    Min-max normalise comparable values to [0, 1].

    Missing values remain None. Finite negative values are accepted.
    Equal available values receive the neutral score of 0.5.
    """
    if isinstance(values, (str, bytes)) or not isinstance(values, Sequence):
        raise ValueError("values must be a sequence of numbers or None.")

    for value in values:
        if value is None:
            continue

        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
        ):
            raise ValueError(
                f"Normalisation values must be finite numbers: {value}"
            )

    available_values = [
        value for value in values if value is not None
    ]

    if not available_values:
        return [None for _ in values]

    minimum = min(available_values)
    maximum = max(available_values)

    if minimum == maximum:
        return [
            None if value is None else EQUAL_VALUE_NORMALIZED_SCORE
            for value in values
        ]

    return [
        None
        if value is None
        else round((value - minimum) / (maximum - minimum), 6)
        for value in values
    ]
