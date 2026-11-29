
# EV-Bharat Drishti
# Demand, Supply and GAI configuration

VEHICLE_PARAMETERS = {
    "E-2W": {
        "vmt_km_day": 28,
        "energy_kwh_km": 0.035,
        "public_share": 0.12,
    },

    "E-3W": {
        "vmt_km_day": 85,
        "energy_kwh_km": None,
        "public_share": 0.55,
    },

    "E-4W": {
        "vmt_km_day": 65,
        "energy_kwh_km": None,
        "public_share": 0.40,
    },

    "E-BUS": {
        "vmt_km_day": 180,
        "energy_kwh_km": 1.25,
        "public_share": 0.35,
    },
}

GAI_WEIGHTS = {
    "deficit": 0.35,
    "ratio": 0.25,
    "traffic": 0.25,
    "grid_risk": 0.15,
}
