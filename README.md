# EV-Bharat Drishti

EV-Bharat Drishti is a spatial decision-support MVP for exploring public EV
charging infrastructure in Pune District, Maharashtra.

## Current implementation

The Python backend provides:

- FastAPI endpoints for stations, zones, optimisation, and GeoJSON/CSV exports.
- A PostgreSQL/PostGIS schema, Alembic migration, and station/zone ETL modules.
- Budget-constrained Pune pilot optimisation with optional Valhalla road routing
  and a Haversine-based fallback.

The tracked pilot inputs are examples, not verified infrastructure inventories:
the zone fixture is marked `synthetic_pilot_boundary`, candidate sites are marked
`synthetic_demo`, and the station file is a sample. Optimisation outputs based
on these inputs are illustrative and are not investment recommendations.

Analytics routes and the demand/Gap Assessment Index models are not implemented.
The `apps/web` directory contains empty placeholders and no runnable frontend
package or scripts.

## Start and verify

- [Backend setup and development guide](docs/development-guide.md)
- [MVP demo runbook](docs/demo-runbook.md)
- [API contract and implementation status](docs/api-contract.md)
- [Optional Valhalla setup and verified dataset provenance](infra/valhalla/README.md)

The Valhalla service is optional. Its local graph and source data are not stored
in Git; follow the Valhalla guide to prepare them. Do not treat road-routing
estimates as evidence of charger availability, traffic conditions, or site
feasibility.
