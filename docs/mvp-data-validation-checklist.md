# MVP Data-Validation Checklist -- Final Production Analytics Integration

Independent reference baseline generated on branch `docs/mvp-data-validation-checklist` using `AnalyticsInputProvider` (`PR #58`), canonical model fixtures (`PR #57`), and `prepare_zone_supply_inputs` under frozen MVP rules (`PR #53`).

## 1. Provenance & Metadata Verification

- [ ] **Real Mode (`real_data`):** Loads `data/model_inputs/pune_real_model_inputs.json` (`dataset_kind=real_analytical_inputs`, `data_status=partial_with_missing_real_series`, `is_synthetic=False`) alongside PostGIS `SRC-OSM-01` stations.
- [ ] **Planning Boundary Separation:** Pilot polygons (`data/sample/pune_pilot_zones.geojson`) retain `source_name="GridNexus Pilot Zone Fixture (WGS84)"`, `data_status="synthetic_pilot_boundary"`, `is_synthetic=True` without flipping real analytical inputs to synthetic.
- [ ] **Illustrative Demo Mode (`illustrative_demo`):** Loads `data/model_inputs/pune_synthetic_demo_inputs.json` (`dataset_kind=synthetic_demo_only`, `data_status=synthetic_demo` internally, mapped to `synthetic` on public API contracts, `is_synthetic=True`, `111` stations across `PNQ-PAZ-01..10`).
- [ ] **Unverified Sample Seed Guard:** Dev DB (`41` rows = `38` OSM + `3` sample seeds) remains untouched; `OSM-NODE-1002` keeps `source_id = NULL` and `data_status = unverified_sample_seed`.

## 2. Real vs. Demo Isolation Verification

- [ ] **Default Strict Exclusion:** Running with `include_synthetic_inputs=False` (default) excludes all synthetic inputs (`0` synthetic stations admitted) and rejects any `illustrative_demo` payload.
- [ ] **No Cross-Mode Fallback:** `real_data` (`stations=None`, `demand_rows=0` in static fixture) never falls back to `illustrative_demo` fixtures when real series or station `total_power_kw` values are absent.
- [ ] **Single Public Charging Factor:** Demand applies `public_share` once (`vehicle_count * vmt_km_day * energy_kwh_km * public_share`) with no double-counting against `public_dependency_ratio`.
- [ ] **Pre-Assigned Demo Stations:** `stations_pre_assigned=True` preserves canonical `zone_code` assignments (`111` eligible, `0` excluded) under `operating_hours_per_day=12.0` and `utilisation_factor=0.35` (`power_kw * 4.2`).

## 3. Missing-Data Handling & GAI Integrity

- [ ] **No Zero-Imputation on Missing Inputs:** In `real_data` mode, missing VAHAN EV counts, traffic throughput, grid risk, and `38` OSM stations lacking `total_power_kw` produce `None` / explicit exclusion reasons (`calculation_status = incomplete` or `unavailable`, `gai_score = None`).
- [ ] **Incomplete Category Guard:** Missing any vehicle category (`E-2W`, `E-3W`, `E-4W`, `E-Bus`) in a zone leaves zone `demand_kwh_day = None` rather than summing partial rows.
- [ ] **All-10-Zone Min-Max Normalization & Scale:** GAI component scores (`energy_deficit=0.35`, `ev_to_charger_ratio=0.25`, `traffic_throughput=0.25`, `grid_risk=0.15`) normalize on a `0?1` scale across all 10 canonical zones (`PNQ-PAZ-01..10`) before any zone filter is applied (no weight redistribution on missing components), while final API `gai_score` is scaled to `0?100`.

## 4. Expected Reference Outputs -- Selected Synthetic Demo Zones

| Zone Code | Zone Name | Demand (kWh/day) | Supply (kWh/day) | Deficit (kWh/day) | EV / Charger Ratio | GAI Score (0-100) | Rank (of 10) |
|---|---|---:|---:|---:|---:|---:|---:|
| `PNQ-PAZ-01` | Hinjewadi IT Corridor | 23,008.36 | 3,528.00 | 19,480.36 | 300.00 (4200/14) | 74.91 | #2 |
| `PNQ-PAZ-04` | Shivajinagar - Deccan Central | 16,982.36 | 2,100.00 | 14,882.36 | 310.00 (3100/10) | 73.78 | #3 |
| `PNQ-PAZ-05` | Kothrud - Karve Nagar | 15,886.72 | 1,134.00 | 14,752.72 | 322.22 (2900/9) | 52.28 | #8 |
| `PNQ-PAZ-07` | Hadapsar - Magarpatta - Kharadi | 19,721.45 | 3,276.00 | 16,445.45 | 276.92 (3600/13) | 63.23 | #5 |
| `PNQ-PAZ-10` | Lonavala - Mumbai-Pune Expressway Gateway | 9,860.72 | 1,512.00 | 8,348.72 | 300.00 (1800/6) | 16.87 | #10 |

## 5. Full 10-Zone Synthetic Demo Reference Baseline (Normalization Anchor)

| Rank | Zone Code | Zone Name | Demand (kWh/day) | Supply (kWh/day) | Deficit (kWh/day) | Deficit Score (0-1, w=0.35) | EV/Charger Score (0-1, w=0.25) | Traffic Score (0-1, w=0.25) | Grid Risk Score (0-1, w=0.15) | Final GAI Score (0-100) |
|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| #1 | `PNQ-PAZ-08` | Swargate - Katraj South Corridor | 18,625.81 | 2,310.00 | 16,315.81 | 0.7157 | 0.7437 | 0.8841 | 0.6842 | **76.01** |
| #2 | `PNQ-PAZ-01` | Hinjewadi IT Corridor | 23,008.36 | 3,528.00 | 19,480.36 | 1.0000 | 0.6747 | 0.6377 | 0.4737 | **74.91** |
| #3 | `PNQ-PAZ-04` | Shivajinagar - Deccan Central | 16,982.36 | 2,100.00 | 14,882.36 | 0.5869 | 0.7506 | 1.0000 | 0.6316 | **73.78** |
| #4 | `PNQ-PAZ-03` | Pimpri - Chinchwad Industrial Belt | 19,173.63 | 3,024.00 | 16,149.63 | 0.7008 | 0.6114 | 0.7681 | 0.8421 | **71.65** |
| #5 | `PNQ-PAZ-07` | Hadapsar - Magarpatta - Kharadi | 19,721.45 | 3,276.00 | 16,445.45 | 0.7274 | 0.4995 | 0.6957 | 0.5263 | **63.23** |
| #6 | `PNQ-PAZ-06` | Koregaon Park - Kalyani Nagar - Viman Nagar | 17,764.77 | 2,310.00 | 15,454.77 | 0.6384 | 0.6402 | 0.5362 | 0.3684 | **57.28** |
| #7 | `PNQ-PAZ-09` | Chakan - Talegaon Highway Belt | 13,147.63 | 1,764.00 | 11,383.63 | 0.2726 | 1.0000 | 0.1594 | 1.0000 | **53.53** |
| #8 | `PNQ-PAZ-05` | Kothrud - Karve Nagar | 15,886.72 | 1,134.00 | 14,752.72 | 0.5753 | 0.8434 | 0.3478 | 0.1579 | **52.28** |
| #9 | `PNQ-PAZ-02` | Wakad - Baner - Balewadi | 20,817.08 | 3,780.00 | 17,037.08 | 0.7805 | 0.0000 | 0.4493 | 0.2632 | **42.50** |
| #10 | `PNQ-PAZ-10` | Lonavala - Mumbai-Pune Expressway Gateway | 9,860.72 | 1,512.00 | 8,348.72 | 0.0000 | 0.6747 | 0.0000 | 0.0000 | **16.87** |
