# VizFlow Release 2 Plan

Status: in progress. No commits are made as part of this work.

## Goals

- [x] Correctness first: comparison semantics and RBQL exports must be trustworthy.
- [ ] Repeatability: save/reuse comparison configs and queries, and expose both as workflow activities. (`compareCsv` activity done; saved queries pending.)
- [ ] Scale: page/stream large results instead of sending whole files to WebViews.
- [x] Consolidation: remove overlapping Command Palette entries and dead code.

## Highest-value changes

- [x] Add row-level/keyed comparison (not just distinct-value set comparison).
- [x] Add normalization: trim, case-insensitive, numeric/date equivalence.
- [x] Fix RBQL CSV export with `Papa.unparse`.
- [ ] Persist RBQL query history and named queries. (History done incl. search/pin/schema version; named queries pending.)
- [x] Fix join-column autocomplete not clearing after join removal.
- [x] Add encoding + delimiter controls for comparison inputs.
- [x] Add a `compareCsv` workflow activity.
- [x] Remove/retire redundant CLI transform and quality commands.
- [x] Rework/verify RBQL templates.
- [x] Add unit tests for comparison and RBQL.

---

## Phase 1 — R2.0 Correctness & Consolidation

### CSV comparison

- [x] Add `values` (set) comparison mode with normalization.
- [x] Add `rows` (keyed) comparison mode: added / removed / changed / unchanged.
- [x] Support composite keys (multiple key columns with safe separators).
- [ ] Support per-column compare mapping by name; ignore key columns. (Engine supports pairs; UI maps by identical name.)
- [x] Normalization options: trim, ignore case, empty-as-null, numeric equality, date equality.
- [x] Fix summary semantics: distinguish distinct-value counts from row-level counts.
- [x] Add encoding selection (UTF-8, UTF-16LE/BE, Latin-1, auto BOM).
- [x] Add delimiter override (comma, tab, semicolon, pipe) for loaded files.
- [x] Safe exports: CSV via `Papa.unparse`, JSON, Markdown, with metadata.
- [x] Add row-number navigation to the source file.
- [x] Remember the last comparison configuration.
- [ ] Add unit tests for normalization, composite keys, duplicates, row modes, exports. (Engine modes covered; compare export helpers not exercised.)

### RBQL Query Console

- [x] Fix CSV export quoting via `Papa.unparse`.
- [x] Fix JSON export and add Markdown / clipboard export.
- [x] Persist query history (search, pin/delete, clear, schema version). (Versioned envelope with v1 migration in `services/rbqlHistory.js`; pinned entries survive "Clear unpinned" and the 100-entry cap.)
- [x] Keep history metadata: timestamp, source file, duration, rows, success.
- [x] Fix join-column autocomplete reset on join removal.
- [x] Add independent "join file has header" option.
- [x] Add run IDs + Cancel button so late results are ignored.
- [x] Show elapsed time per run.
- [x] Make clear that `UPDATE` is preview-only.
- [x] Remove/rewrite misleading templates; add verified, categorized templates. (Five categories; a test executes every template against sample data. That test found and fixed `AND`/`LIKE`, `ORDER BY` on an aggregate, `COUNT(DISTINCT)` and `UPPER()`, none of which RBQL's JS backend supports.)
- [x] Delete unused `formatResult` or reuse it for exports.
- [x] Add unit tests for query validation and export serialization.

### Consolidation / cleanup

- [x] Remove `VizFlow: Transform Column` CLI command (visual builder supersedes it).
- [x] Remove `VizFlow: Show Column Statistics` command (Dashboard covers it).
- [x] Remove dead `formatResult` helper if unused.
- [x] Remove Dashboard "Coming Soon" placeholders.
- [x] Remove `vsc-extension-quickstart.md` scaffolding.
- [x] Keep `Find Duplicate Values` / `Show Distinct Values` because Dashboard quick actions use them.
- [x] Keep root `scheduler-config.json` migration for R2; remove in R3.

### Documentation

- [x] Update `README.md` (commands, comparison modes, RBQL behavior).
- [x] Update `CHANGELOG.md` under `Unreleased`.
- [x] Regenerate workflow docs only if activities changed (not in Phase 1).
- [x] Run `npm run lint`. (Changed files pass with 0 errors; full-tree run emits pre-existing warnings.)
- [ ] Run `npm test`. (Added suites pass via direct Mocha: 18 passing. `vscode-test` launches VS Code but hangs during extension-host activation.)

---

## Phase 2 — R2.1 Repeatability & Scale

- [x] Add `compareCsv` workflow activity with diff dataset + summary variables.
- [ ] Extend the workflow `query` activity with join input and saved queries.
- [ ] Add saved/named RBQL queries and "Save as workflow".
- [ ] Add paging/virtualization for comparison and RBQL result grids.
- [ ] Add "Open results in editor", row navigation, and clipboard copy.
- [ ] Add extension settings: default encoding, page size, comparison mode.
- [ ] Add recent files and drag/drop for comparison and RBQL primary input.
- [ ] Add Export report (Markdown/HTML) from Dashboard.
- [ ] Remove Dashboard reliance on separate quality commands (or make them aliases).

---

## Phase 3 — R2.2 Stretch

- [ ] Streaming/worker-thread execution for large files.
- [ ] Robust DuckDB backend/export (or remove the current fragile export).
- [ ] Fuzzy/near-match comparison mode.
- [ ] Multi-join RBQL and query explain/preview.
- [ ] Multiple RBQL query tabs and run-selection-only.
- [ ] Saved comparison profiles.
- [ ] Compare CSV against a database query result.

---

## Removal / consolidation decisions

| Item | Why | Decision |
|------|-----|----------|
| `vizflow.transform` CLI | Superseded by visual transform queue | Remove in Phase 1 |
| `vizflow.statistics` | Dashboard covers column statistics | Remove in Phase 1 |
| `vizflow.distinctValues` | Used by Dashboard quick actions | Keep |
| `vizflow.duplicates` | Used by Dashboard quick actions | Keep |
| `services/output.js` | Still used by distinct/duplicate commands | Keep |
| `services/rbqlService.formatResult` | Unused | Remove or reuse |
| DuckDB SQL export | Fragile token substitution | Rewrite/remove in Phase 2/3 |
| Naive RBQL CSV export | Breaks on commas/quotes/newlines | Replace in Phase 1 |
| Duplicate/misleading RBQL templates | Misleading examples | Rewrite in Phase 1 |
| `vsc-extension-quickstart.md` | Default scaffolding | Remove in Phase 1 |
| Root `scheduler-config.json` migration | Legacy support | Keep for R2, remove in R3 |
| Dashboard "Coming Soon" | Dead UI | Remove in Phase 1 |
| `vizflow.about` | Low value | Keep (optional future removal) |
| PowerShell `listFiles` remnants | Replaced by native fileLister | Verify no dead code |
| `.vsix` build artifacts | Should not be committed | Keep out of source control |

---

## Decisions still open

- [ ] Default comparison mode: `values` or `rows`?
- [ ] Should standalone Statistics stay removed, or return as a Dashboard alias?
- [ ] DuckDB SQL export: robust rewrite or removal?
- [ ] Encoding scope: UTF-8/UTF-16/Latin-1 plus auto-BOM, or more?
- [ ] Should RBQL `UPDATE` ever write back to the source file?
