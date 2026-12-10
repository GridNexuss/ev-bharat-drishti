# Model Inputs, Scenario Assumptions, and Missing Data Notes

## Strict Separation Rules
- **Real vs. Synthetic:** Real/source-backed inputs (`data/model_inputs/pune_real_model_inputs.json`) and Illustrative Demo Mode inputs (`data/model_inputs/pune_synthetic_demo_inputs.json`) are kept in separate files and explicitly tagged (`is_synthetic: false` vs. `is_synthetic: true`, `data_status: "synthetic_demo"`).
- **No Fabrication or Zero Coercion:** Missing VAHAN EV counts, traffic throughput, grid-risk scores, or unverified station power/status remain `null` / `"missing"` -- never replaced with `0` or fabricated as real measurements.

## Current Real Data Availability
- **OSM Stations (`SRC-OSM-01`):** 38 records loaded in `data/processed/pune_osm_stations_raw.geojson`; `total_power_kw` is `null` and `reported_status` is `"unknown"` across all 38 records.
- **VAHAN EV Registrations, Traffic Throughput & Grid Risk:** No committed real datasets for `PNQ-PAZ-01`..`PNQ-PAZ-10`; kept as `null` (`data_status: "missing"`) in `pune_real_model_inputs.json`.

## Scenario Assumptions
- **Supply Scenario:** Requires explicit `operating_hours_per_day` in `(0, 24]` and `utilisation_factor` in `[0, 1]`. Until calibrated scenario inputs are supplied, supply remains `null` (`"missing"`) in real mode.
- **Demand & GAI Parameters:** Vehicle demand parameters (`E-2W`, `E-3W`, `E-4W`, `E-BUS`) and GAI weights (`deficit`, `ev_charger_ratio`, `traffic_throughput`, `grid_risk`) are provisional/scenario-driven and must not be presented as verified field measurements.
