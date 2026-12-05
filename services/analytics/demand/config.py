
"""
EV Bharat Drishti - Demand model configuration.

Existing numerical values are provisional assumptions inherited
from the earlier engine implementation. They are not verified
Pune-specific measurements.
"""

VEHICLE_PARAMETERS = {
    "E-2W": {
        "vmt_km_day": 28,
        "energy_kwh_km": 0.035,
        "public_share": 0.12,
        "public_dependency_ratio": None,
    },
    "E-3W": {
        "vmt_km_day": 85,
        "energy_kwh_km": None,
        "public_share": 0.55,
        "public_dependency_ratio": None,
    },
    "E-4W": {
        "vmt_km_day": 65,
        "energy_kwh_km": None,
        "public_share": 0.40,
        "public_dependency_ratio": None,
    },
    "E-BUS": {
        "vmt_km_day": 180,
        "energy_kwh_km": 1.25,
        "public_share": 0.35,
        "public_dependency_ratio": None,
    },
}

# These parameters are provisional and require calibration.
PARAMETER_STATUS = "provisional_assumptions"
