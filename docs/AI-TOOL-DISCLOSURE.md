# AI Tool and Third-Party Use Disclosure

**Project:** EV-Bharat Drishti — Team GridNexus
**Purpose:** Disclosure for Techfest competition General Rule 6
**Status:** Repository-based disclosure; items marked for team confirmation must be verified by the team before submission.

## AI-assisted development

Team GridNexus confirms use of **OpenAI Codex, GitHub Copilot, and ChatGPT** for AI-assisted development. Across these tools, the team reports coding assistance, debugging, technical research, design support, documentation, and testing/check workflows. The repository does not record which tool was used for each task, which contributor used it, or which code or tests were AI-authored. Do not infer a per-tool task mapping from this disclosure. Any AI tools beyond these three, especially the service used to generate the illustrations, remain unconfirmed and must be checked with the team.

| Purpose | Disclosed use |
|---|---|
| Coding assistance | OpenAI Codex, GitHub Copilot, and ChatGPT were used; exact tool-to-task attribution is not recorded. |
| Debugging and technical research | These are confirmed purposes across the tools; exact tool-to-task attribution is not recorded. |
| Documentation | Documentation assistance is confirmed across the tools; exact tool-to-task attribution is not recorded. |
| Testing | Testing/check assistance is confirmed across the tools. The repository records pytest, Ruff, Vitest, TypeScript, build, and manual acceptance outcomes, but does not identify which tests or test cases were authored by AI. |
| Design and visual assets | Design support is confirmed across the tools, but the specific design tasks and tool mapping are not recorded. The frontend labels four hub images as AI-generated conceptual illustrations. The image-generation service, model, operator, prompts, dates, and editing workflow are not recorded and require team confirmation. Ayesha's frontend presentation changes are associated with PR #71. |

### Human review

AI output is a draft and requires review by the team before it is relied on, demonstrated, or submitted. The repository records automated checks and manual acceptance for some revisions, but it does not identify the human reviewer for each AI-assisted change or establish that every generated code segment was individually reviewed. Team GridNexus should confirm who reviewed the AI-assisted work and whether any generated suggestions were rejected or materially changed. Passing tests alone is not evidence of correctness or human review.

## AI-generated conceptual illustrations

The Overview page includes four conceptual charging-hub illustrations: an IT-corridor fast hub, a neighbourhood 2W/3W hub, an expressway hub, and an e-bus depot gantry. The interface discloses that they are AI-generated concepts, not verified or operating sites, photographs, live metrics, or evidence of site feasibility. Their generation tool and usage rights are not specified in project files; the team must confirm the provider, creator/operator, and applicable terms before external submission or redistribution.

## Third-party software and libraries

The project uses the following direct software and libraries, as recorded in `pyproject.toml`, `apps/web/package.json`, and the project documentation:

- **Frontend:** React, TypeScript, Vite, MapLibre GL, Tailwind CSS, and lucide-react; Vitest and Testing Library are used for frontend tests.
- **Backend and analytics:** FastAPI, Pydantic, Uvicorn, NumPy, pandas, SciPy with the HiGHS mixed-integer solver, SQLAlchemy, GeoAlchemy2, psycopg, Alembic, and python-dotenv.
- **Spatial data and local services:** PostgreSQL, PostGIS, Docker Compose, and optional Valhalla routing (documented at version 3.9.3).
- **Development checks:** pytest and Ruff; GitHub Actions runs project checks.

This is a summary of direct project technologies, not a complete inventory of transitive packages or their individual license texts. Check the relevant package metadata and upstream terms for redistribution. The repository's `LICENSE` currently says **“License to be determined”** and does not grant an open-source license to this project.

## Datasets, attribution, and assumptions

The source catalogue and provenance documents are the authoritative record of source status and usage. Listing a source below does not mean the corresponding data is present, integrated, verified, licensed for every use, or approved for redistribution.

- **OpenStreetMap:** The repository contains a 38-record Pune charging-station extract. The recorded query targets an administrative area named Pune, but the repository lacks its boundary geometry; district completeness is unverified. Attribute **© OpenStreetMap contributors** and follow ODbL attribution and share-alike requirements: <https://www.openstreetmap.org/copyright>. Station operating status and power ratings are unknown or unavailable.
- **Geofabrik / OpenStreetMap routing extract:** The optional Valhalla setup documents a Western Zone OSM PBF snapshot and its retrieval details ([Geofabrik Western Zone](https://download.geofabrik.de/asia/india/western-zone.html)). Retain OSM attribution and ODbL notices for the data or derived databases.
- **Synthetic pilot geography and candidates:** The ten Pune pilot analysis-zone polygons and candidate-site fixture are internally maintained illustrative data. The polygons are not official administrative boundaries. Candidate costs are assumptions, and grid feasibility is unknown.
- **Synthetic analytics inputs:** `data/model_inputs/pune_synthetic_demo_inputs.json` is separate from the real-input file and explicitly marked synthetic. Its illustrative demand assumptions use daily travel of 28 km (E-2W), 85 km (E-3W), 65 km (E-4W), and 180 km (E-BUS); energy rates of 0.035, 0.080, 0.140, and 1.250 kWh/km; and public-share factors of 12%, 55%, 40%, and 35%, respectively. Demand applies the configured public-share factor once. Synthetic supply assumes 12 operating hours per day and a 0.35 utilisation factor. These values are scenario assumptions, not measured or locally calibrated values.
- **Illustrative GAI:** The provisional weights are 35% energy deficit, 25% EV-to-charger ratio, 25% traffic throughput, and 15% grid risk. Synthetic traffic and grid-risk fixtures are illustrative. These weights and inputs are not validated measurements.
- **Other catalogued sources:** VAHAN, BEE/EV-Yatra, Open Charge Map, OGD India, operator feeds, MSEDCL/DISCOM, PMPML, and government policy sources appear in the source register with differing access and verification statuses. Some are conditional, restricted, or unverified; the register explicitly notes that provisional VAHAN, BEE, and OCM-derived files are absent or not enabled in real analytics. Confirm source-specific attribution and reuse terms before using or redistributing any such material.

Real-data mode is the default and does not silently substitute synthetic inputs. Missing real demand, traffic, grid-risk, power, and operating-status measurements remain unavailable/null; synthetic mode requires explicit opt-in and must remain visibly labelled.

## Current prototype limitations

- The project is a research and demonstration prototype, not a certified operational planning system, charger approval, grid-feasibility assessment, or investment recommendation.
- Verified zone-level EV registrations, demand, traffic, grid-risk, eligible charging supply, authoritative pilot boundaries, and real candidate sites are not available in the committed inputs. Real-mode demand and GAI results therefore remain unavailable, and real-data MCLP fails closed without validated real candidates and geography.
- Synthetic demand, supply, candidate sites, boundaries, and GAI outputs are illustrative and provisional. Model calibration and detailed numerical validation against approved local measurements are not established.
- The current backend optimisation CSV/GeoJSON export path is for the explicit demo fixture; exports of persisted-run MCLP recommendations are not implemented.
- Offline presentation requires the repository, dependencies, container images, database, and any required routing assets to be prepared beforehand. The coordinate-grid basemap and bundled synthetic fixtures work locally; OpenStreetMap and satellite basemaps require network access. Offline behavior does not make the backend or database-independent workflows available.
- Automated browser end-to-end coverage, production certification, and production deployment are not established. See the README and project runbook for current validation status.

## Team confirmation required before competition submission

1. Ask every contributor whether they used any AI services beyond Codex, GitHub Copilot, and ChatGPT; record provider/product and purpose for each additional tool.
2. Identify the service/model, operator, and applicable use/redistribution terms for the four AI-generated illustrations. Confirm whether any other AI-generated media is included.
3. Confirm human review of AI-assisted code and other outputs, including who reviewed them and which automated/manual checks were completed for the submitted revision.
4. Recheck dataset attribution, reuse permissions, and the project's intended license for the competition submission and any public redistribution.

## Repository records consulted

- [README and current implementation status](../README.md)
- [Source register](source-register.md)
- [Model inputs and assumptions](model-inputs-and-assumptions.md)
- [Model assumptions](model-assumptions.md)
- [Real-data enrichment provenance](real-data-enrichment-provenance.md)
- [Data governance status and unresolved rights](data-governance-status.md)
- [Offline demo runbook](demo-runbook.md)
