# Data governance status and unresolved rights

This note records unresolved rights questions based on the repository contents
and history visible during review. It does not grant permission, certify data,
or establish ownership.

## Contributor ownership

The source register names Tanveer as its data engineering and ETL owner. That
identifies a stewardship contact in that document; it does not establish
ownership of the repository or every contribution. Git history contains
multiple contributor identities, and this checkout has no `CONTRIBUTING`,
`CODEOWNERS`, author roster, or contributor licence agreement that resolves
assignment or redistribution rights. The project licence has not been selected.
Confirm the rights and attribution expectations with contributors before
selecting a project licence or redistributing their work.

## Provisional datasets and PR #67 exposure

PR #67 was closed without merging, and the current `main` history does not
contain its provisional derived dataset files. The PR branch exposed derived
OSM, OCM, and VAHAN material, including CSV, JSON, and GeoJSON artifacts. This
note intentionally does not reproduce those records. Closing the PR did not
rewrite its history or by itself remove the branch or any existing copy. Their
historical exposure is therefore distinct from their absence in current `main`.

Before any further redistribution, confirm the applicable rights for each
source and derivative, including OSM ODbL obligations, OCM provider-specific
licences and attribution, and VAHAN reuse terms. Keep artifacts out of
production and public release until that review is complete. Any decision to
restrict or remove an existing public branch or copy requires a separate
authorized action; this documentation change does not do so.

## AI-generated assets

The interface identifies four Overview images as AI-generated conceptual
illustrations. Existing disclosure records do not identify the image service
or model, operator, prompts, generation dates, editing workflow, or applicable
use and redistribution terms. The repository also does not document whether
the service terms permitted public or commercial reuse at generation time.
Confirm and record those details with the asset creator before external
submission or redistribution. Do not imply that the project disclosure itself
resolves the provider's rights or the creators' obligations.

The AI-assisted development disclosure names Codex, GitHub Copilot, and
ChatGPT, but does not map tools or human reviewers to individual changes.
Contributor confirmation and review records remain outstanding.

## Related records

- [Source register](source-register.md)
- [Real-data enrichment provenance](real-data-enrichment-provenance.md)
- [AI tool and third-party use disclosure](AI-TOOL-DISCLOSURE.md)
- [Repository licence](../LICENSE)
