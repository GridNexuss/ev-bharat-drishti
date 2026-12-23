# Proposed Pune Demand Estimation Methodology

**Status: implemented estimation helpers; real zone estimates remain unsupported until validated crosswalk and stock inputs are supplied.**

This proposal describes how local VAHAN registration-period counts and the
2011 Census population extract could inform demand estimates for the 14
provisional Pune subdistrict planning zones. It does not authorize publication
of the VAHAN data or derived estimates. Existing ten-zone synthetic demo
inputs, outputs, and baselines remain unchanged.

## Existing engine and available inputs

`services/analytics/demand/model.py` currently computes daily public charging
energy as:

```text
demand_kwh_day[z,c] = vehicle_count[z,c]
                      * vmt_km_day[c]
                      * energy_kwh_km[c]
                      * public_share[c]
```

It validates values and applies one public charging factor. Its
`vehicle_count` input has no stock-versus-flow meaning, and current parameters
are explicitly provisional. For real demand, the count passed to this formula
must mean estimated **active EV stock**, not a VAHAN registration count for a
period.

The local VAHAN exports are for MH-12, MH-14, and MH-42 and are labelled with
registration period `2025-2026`. The parser checks RTO identity, period
consistency and category completeness. The totals remain local because reuse
terms are unresolved. The report period's exact start/end semantics should be
confirmed from the source before describing these as annual counts.

The local ORGI Primary Census Abstract is for reference year 2011. Fourteen
subdistrict names match the 14 provisional OSM subdistricts after normalized
name matching. Census codes are not LGD codes, and name matches do not prove
that the OSM polygons reproduce the 2011 Census geographies. The provisional
OSM list also lacks two names on the District Pune tahsil list. See
[`pune-bee-spatial-assignment.md`](pune-bee-spatial-assignment.md) and
[`pune-geospatial-foundation.md`](pune-geospatial-foundation.md) for source,
reuse, and boundary details.

## Proposed allocation and stock method

Let `V[r,c,p]` be the VAHAN-reported registrations for RTO `r`, vehicle class
`c`, and source period `p`. These are **period registrations**: a flow, not a
count of vehicles still active at the end of the period.

First create and validate a crosswalk between official RTO jurisdictions and
the 14 provisional subdistrict zones. Prefer an official RTO village/town
jurisdiction list joined to Census PCA units by source codes. Use Census
population only to split a PCA unit if an authoritative jurisdiction boundary
actually divides it. Do not infer the crosswalk from RTO names, zone centroids,
or area alone. The implementation takes unit-level crosswalk rows with Census
unit code, assigned RTO, zone (or null if outside/unmatched), and 2011
population; it does not infer these identities or read local files.

For each zone `z` and RTO `r`, define the population share:

```text
w[z,r] = sum(population_2011[u] for Census units u assigned to both z and r)
         / sum(population_2011[u] for Census units u assigned to r)
```

Then allocate the period flow by class:

```text
R[z,c,p] = sum_r(w[z,r] * V[r,c,p])
```

Population weighting is a transparent proxy for the lack of zone-level
registration observations. It assumes registrations within an RTO are
proportional to 2011 resident population. It will likely misrepresent
commercial 3-wheelers, buses, industrial and commuter fleets, and local
differences in EV adoption. Treat it as a baseline allocation assumption for
sensitivity analysis, not as observed zone registrations. For each RTO, the
shares assigned to the provisional zones must sum to at most one. Counts
outside or unmatched to those zones remain explicitly unallocated; do not
renormalize them into the 14 zones. If a complete, auditable crosswalk cannot
be built, zone registration estimates remain null.

Convert historical registration cohorts to active stock only with an
age-specific survival/retirement curve `s[c,a]` supported by reviewed evidence:

```text
S[z,c,t] = sum_p(R[z,c,p] * s[c, age(t,p)])
```

`S[z,c,t]` is estimated active EV stock at date `t`; `age(t,p)` is the age of
the registrations in period `p`. A single 2025-2026 period is not enough to
estimate all surviving cohorts. Obtain a consistent historical series and
class-specific survival evidence, or a separately verified active-stock
snapshot. Without either, keep active stock and total-zone daily demand null.
The latest period's registrations may be reported separately as a flow, but
must not be relabelled as stock or used as total active stock.

## Daily public charging demand

Once active stock is available, retain the engine's class-specific energy
structure:

```text
D[z,c,s] = S[z,c,t,s]
           * vmt_km_day[c,s]
           * energy_kwh_km[c,s]
           * public_share[c,s]
```

`D` is kWh per day for zone `z`, vehicle class `c`, and scenario `s`.
`public_share` means the fraction of vehicle energy supplied by public
charging. If the model instead uses `public_dependency_ratio`, choose that
factor in place of `public_share`; do not multiply both. Do not infer VMT,
vehicle efficiency, or public charging share from population alone. The
existing engine can retain the arithmetic, but any real-data adapter must
document that its input count is active stock; a later implementation should
make that semantic explicit in its input contract.

## Low, medium, and high scenarios

Use the same validated spatial crosswalk in the three main scenarios so the
scenario spread reflects stock and charging behaviour assumptions. Represent
allocation uncertainty separately with crosswalk sensitivity runs.

| Scenario | Active-stock assumption | Activity and energy assumptions | Public charging assumption |
|---|---|---|---|
| **Low** | Lower plausible class-specific survival / active-stock estimate | Lower reviewed estimate for daily VMT and energy per kilometre | Lower reviewed public charging share |
| **Medium** | Central reviewed class-specific estimate | Central or median reviewed VMT and energy per kilometre | Central or median reviewed public charging share |
| **High** | Upper plausible class-specific survival / active-stock estimate | Upper reviewed estimate for daily VMT and energy per kilometre | Upper reviewed public charging share |

Set bounds from documented, vehicle-class-specific evidence (for example,
reviewed lower/central/upper quantiles); do not insert arbitrary percentage
uplifts. Use coherent joint assumptions where inputs are correlated. If a
required class parameter has no defensible bounds, that class's scenario
demand remains null rather than borrowing a value from another class. Census
population provides allocation weights only; it is not an EV adoption rate or
an independent multiplier on demand.

## Uncertainty and interpretation

- **Temporal mismatch:** VAHAN is labelled 2025-2026 while the population
  reference is 2011. Population shares may no longer reflect where residents
  or vehicles are located.
- **Geography:** RTO jurisdiction mappings are not yet established in the
  repository. The OSM 14-zone set is provisional, lacks two names on the
  District Pune tahsil list, and has not been reconciled to 2011 Census or
  LGD boundaries.
- **Allocation:** population-proportional registrations are a modelled
  crosswalk, not zone-level observations. Class-specific bias may be large.
- **Stock:** registration flows do not account for deregistration, scrappage,
  relocation, or survival. Complete cohort history or a stock snapshot is
  required.
- **Charging behaviour:** VMT, energy intensity, public share, and their
  correlations are provisional until supported by class-specific evidence.
- **Reuse:** raw VAHAN files and exact derived counts remain local. Any
  displayed or distributed derived values require a reviewed permission basis.

Outputs must show scenario, reference dates, provenance, allocation method,
and completeness. Any incomplete RTO/category/crosswalk or missing demand
parameter should preserve `null` and an explicit incomplete status. A zero is
valid only when a complete, eligible source explicitly reports zero.

## Implementation contract and review gates before real-data use

The helper functions are implemented in
`services/analytics/demand/estimation.py`:

- `build_population_proportional_rto_zone_weights` checks unit uniqueness,
  zone membership, population values, and denominators. Units with `zone_id`
  null stay in their RTO denominator and therefore become an unallocated
  registration share.
- `allocate_rto_registration_cohorts` accepts the parser's RTO record shape,
  refuses incomplete category counts as numeric inputs, validates explicit
  weights for every requested zone, and returns zone allocations plus a
  per-RTO/category/period conservation report. Fractions are retained; absent
  crosswalks leave zone estimates null and the complete count unallocated.
- `aggregate_registration_allocations` combines RTO rows into one zone / class
  / period input. If any contributing RTO count or crosswalk is unknown, it
  preserves a null total instead of summing a partial zone count.
- `calculate_registration_cohort_demand_scenarios` calculates each supplied
  period cohort separately and applies a configured class-specific survival
  rate before reusing the demand engine.
- `calculate_active_fleet_demand_scenarios` accepts a separate
  `active_stock_count` (or optional `active_stock_count_by_scenario`) and does
  not apply cohort survival. Both scenario functions require configurable
  `low`, `medium`, and `high` settings. Missing required values produce null
  estimates; invalid values raise validation errors. Calculated rows are
  labelled `assumption_based`.

Each scenario configuration supplies `public_factor_kind` (one of
`public_share` or `public_dependency_ratio`), a `vehicle_parameters` mapping
with class-specific `vmt_km_day`, `energy_kwh_km`, and the selected public
factor, and `parameter_source`. Cohort scenarios also supply
`registration_survival_rate_by_vehicle_type`. Parameters are passed to the
existing `calculate_demand` engine; public share and dependency ratio are never
multiplied together.

These helpers are intentionally not wired into the ten-zone `run_analytics`
path: it is a canonical synthetic/demo contract and the real RTO/Census
crosswalk and active-stock evidence are not available. The helpers do not read
restricted VAHAN files, create Census/RTO identities, write data, or alter demo
results. Synthetic tests exercise only fabricated counts, weights, and
parameters.

Before connecting real estimates:

1. Confirm the VAHAN period's precise date semantics, category mapping, and
   permissions for local analysis and any derived-value disclosure.
2. Obtain a defensible RTO-to-Census-unit crosswalk and account for all
   unallocated RTO counts without inflating zone totals.
3. Reconcile the 14 provisional zone identities and boundaries with Census
   codes, the official tahsil list, and suitable authoritative geography.
4. Obtain a historical cohort series or verified active-stock snapshot, plus
   class-specific survival, VMT, energy-intensity, and public-share evidence
   sufficient to set scenario bounds.
5. Review the resulting methods and uncertainty envelope before connecting
   any estimates to real analytics. Keep the existing synthetic demo isolated.

## Sources

- VAHAN 4 Dashboard: <https://vahan.parivahan.gov.in>
- ORGI, *Basic Population Figures of India/State/District/Sub-District/Village - 2011*, [Census Digital Library record](https://censusindia.gov.in/nada/index.php/catalog/42559)
- [OGD Maharashtra Primary Census Abstract 2011 catalogue](https://www.data.gov.in/catalog/villagetown-wise-primary-census-abstract-2011-maharashtra) and [Government Open Data License - India](https://www.data.gov.in/Godl)
- [District Pune tahsil list](https://pune.gov.in/en/tahsils/)
