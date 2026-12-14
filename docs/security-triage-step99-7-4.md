# Step 99.7.4 — Frontend Dependency Security Triage

Audit snapshot: `apps/web/package-lock.json` and npm registry advisories checked
on 14 December 2026. `npm audit --json` reports six vulnerable package entries
(two critical, one high, three moderate). These are six affected dependency
nodes, with multiple GHSA records for some nodes.

Every affected lockfile node has `dev: true`; none is in the production
dependency tree. The current production dependencies are React, React DOM,
MapLibre GL and Lucide React. Vite/Vitest and their affected transitive
dependencies are used for development, test and build tooling.

| Audit severity | Installed node and path | Advisory IDs | Patched version / resolution |
|---|---|---|---|
| Critical | `vitest@2.1.9` (direct dev dependency); transitive paths include `@vitest/mocker`, `tinypool`, `vite`, and `vite-node` | [GHSA-5xrq-8626-4rwp](https://github.com/advisories/GHSA-5xrq-8626-4rwp) (Vitest UI server arbitrary file read/execute) | The advisory's direct fix is Vitest `3.2.6`; the complete currently reported chain needs `vitest@4.1.12` or newer. npm's suggested complete fix is `5.1.2` (major). |
| Critical | `tinypool@1.1.1` via `vitest` | [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3), [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr) (prototype pollution gadgets leading to worker code execution) | `2.1.2` fixes both reported records. |
| High | `vite@5.4.21` (direct dev dependency; deduplicated for `@vitejs/plugin-react` and Vitest consumers) | [GHSA-4w7w-66w2-5vf9](https://github.com/advisories/GHSA-4w7w-66w2-5vf9), [GHSA-v6wh-96g9-6wx3](https://github.com/advisories/GHSA-v6wh-96g9-6wx3), [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv), [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw), [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm), [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw), [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22), [GHSA-fx2h-pf6j-xcff](https://github.com/advisories/GHSA-fx2h-pf6j-xcff) | `6.4.4` patches the affected `<=6.4.3` line. Current `@vitejs/plugin-react@4.7.0` accepts Vite 6. |
| Moderate | `@vitest/mocker@2.1.9` via `vitest` | [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9), [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) (path traversal/file read and unauthenticated mock registration) | `4.1.12` fixes the currently reported ranges; resolved by Vitest `4.1.12`. |
| Moderate | `esbuild@0.21.5` via `vite` | [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99) (cross-origin requests to an esbuild serve instance) | `0.25.0`; Vite `6.4.4` depends on `esbuild ^0.25.0`. |
| Moderate | `vite-node@2.1.9` via `vitest` | Vite advisories above; npm reports the node as affected through Vite | Update through the Vitest toolchain; it is not separately used or pinned by this application. |

## Application exposure

- These packages are not included in the production runtime dependency tree or
  the generated static frontend. The ordinary dashboard does not run Vitest.
- The package test script is `vitest run`; Vitest UI is not enabled and
  `@vitest/ui` is not a declared dependency. The critical Vitest UI-server
  advisory is therefore not exposed by the finale dashboard.
- `tinypool` findings require a prototype-polluted worker-options object in a
  test process. They are relevant when running tests over untrusted code or
  inputs, not to normal dashboard requests.
- During development, Vite is a server. The Windows `launch-editor` findings
  need attacker-controlled paths/editor invocation. The local demo does not
  invoke editor launching; Vite must not be exposed on a LAN or public
  interface. A loopback browser can still visit hostile sites, so loopback is
  risk reduction rather than a general security boundary.
- The esbuild advisory concerns use of `esbuild.serve()`. The application uses
  Vite and does not call that API directly. The Vite development server has
  its own advisories and is avoided during the finale by serving `dist`.
- The static server avoids exposing Vite's dev server during the demonstration,
  but it does not patch the vulnerable development/test dependencies. Build
  `dist` from a trusted checkout and do not run tests on untrusted code with
  this lockfile.

## Remediation recommendation

Do not use `npm audit fix` or force dependency changes. After approval, the
smallest compatible upgrade candidate is Vite `6.4.4` and Vitest `4.1.12`:
Vite 6.4.4 brings patched esbuild, Vitest 4.1.12 brings patched mocker, and the
current React Vite plugin peer range accepts Vite 6. Node 26 meets Vitest
4.1.12's engine range. Regenerate the lockfile intentionally and rerun
frontend tests, typecheck, build, and audit before publishing. No dependency
upgrade is included in Step 99.7.4.

For the local finale demonstration, serving a trusted compiled `dist` directory
from `127.0.0.1` is a sufficient mitigation for the Vite development-server
exposure if the services remain loopback-only. It is not a substitute for
resolving the development dependency audit before ordinary development or
future builds.
