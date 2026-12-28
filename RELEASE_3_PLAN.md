# VizFlow Release 3 Plan

Status: proposed; planning only. VizFlow 1.0.0 is stable, and this plan does
not imply an immediate implementation or publication date.

## Direction

Release 3 should make VizFlow more dependable for repeat use and more
comfortable with larger datasets, rather than adding another broad set of
integrations. The release should build on the existing workflow, RBQL, and
comparison features while preserving the local-first experience.

**Working theme: Make analysis repeatable, responsive, and trustworthy.**

## Release and versioning

"Release 3" is the project milestone name, not necessarily the extension's
SemVer major version. If the release remains backward-compatible, publish it
as a 1.x release (most likely 1.1.0); reserve 2.0.0 for intentional breaking
changes. Decide the exact version after the scope and compatibility impact are
known.

## Proposed priorities

### 0. Observe and stabilize

Do this before choosing feature work; it can happen gradually while 1.0.0 is in
use.

- Collect user-reported bugs and workflow friction in GitHub Issues; sort by
  impact and reproducibility.
- Track a small set of representative CSV/TSV files and workflows for manual
  regression checks. Keep sample data synthetic or non-sensitive.
- Reproduce and fix high-impact defects, especially data corruption, misleading
  results, failed workflow runs, and extension-host hangs.
- Keep VS Code compatibility, install/activation, and upgrade behavior in the
  release checklist.
- Do not add usage telemetry by default. If feedback collection beyond issues
  is ever considered, make it explicit, opt-in, and privacy-reviewed.

**Exit condition:** Release 3 feature work is based on observed needs, and the
existing workflows have a repeatable regression baseline.

### 1. Make common analyses reusable

Prioritize this if users repeatedly recreate queries or comparisons.

- Add named RBQL queries with clear save, rename, delete, search, and run-again
  behavior. Reuse the existing history persistence conventions where suitable;
  keep saved queries distinct from transient run history.
- Support bringing a saved query into a workflow so a one-off analysis can
  become a repeatable pipeline. Define and document how source paths, headers,
  join files, and parameters are represented before implementing conversion.
- Extend the workflow `query` activity to support a second/join input only if
  its configuration can be made clear and stable in the Workflow Builder.
- Consider saved comparison profiles after the query-library design is
  settled. Profiles should capture comparison options, not embed source data.

**Acceptance:** Saved analysis survives reload, can be edited/deleted, and
produces the same output when rerun against the same inputs. Any workflow
conversion must be covered by tests for joins and parameter/path handling.

### 2. Improve results handling and large-file responsiveness

First measure where time and memory are spent. A paged grid alone reduces
rendering and WebView messaging costs, but does not solve full-file parsing or
query memory use.

- Profile representative workloads across parse, transform/query, host-to-
  WebView transfer, and rendering. Record file dimensions and machine details
  so comparisons are meaningful.
- Add paged or virtualized result rendering for RBQL and CSV comparison; avoid
  posting an entire result to a WebView when only a page is visible.
- Add practical result actions where they close real workflows: open/export
  results, copy selected rows, and navigate to source rows when a reliable
  source-row mapping exists.
- Keep cancellation and progress reporting accurate through the complete
  operation, including parsing and result preparation.
- Based on profiling, move CPU-heavy work off the extension host and/or add a
  streaming or sample-first path. Choose the smallest backend change that
  solves measured bottlenecks; do not commit to DuckDB before comparing its
  packaging, compatibility, and maintenance costs with the current RBQL path.

**Acceptance:** Large-result views remain usable without shipping the full
dataset through WebView messages; long operations can be cancelled without
stale results being shown; benchmarks demonstrate an improvement on agreed
representative datasets without changing result correctness.

### 3. Close correctness gaps in CSV comparison

- Add per-column mapping by name (and explicit ignore-column behavior) to make
  keyed row comparisons practical when schemas differ.
- Add focused tests for normalization, composite keys, duplicate keys, row
  modes, and CSV/JSON/Markdown exports. Cover tricky quoted fields and
  newline-containing values.
- Improve the comparison workflow only where feedback points to a specific
  friction point, such as profile reuse or clearer mismatch navigation.

**Acceptance:** Mapped comparisons are deterministic, report their mapping and
normalization choices, and preserve correct row counts and exports.

## Suggested sequencing

1. **Discovery and stabilization:** gather feedback, inspect issues, capture
   representative files/workflows, and identify the leading performance or
   usability pain.
2. **One repeatability milestone:** implement named queries and workflow
   handoff, or saved comparison profiles if that is the stronger user need.
   Avoid implementing every persistence idea at once.
3. **Results/performance milestone:** implement the highest-value rendering
   fix, then address parsing/execution only as benchmark evidence supports.
4. **Comparison correctness and release hardening:** finish the selected
   comparison gaps, documentation, migration checks, and release testing.

Phases may be reordered after feedback. Keep each milestone independently
useful and releasable; do not hold stable fixes for a large feature bundle.

## Keep out of the initial scope

Defer these until there is demonstrated demand and a clear maintenance case:

- Fuzzy/near-match comparison.
- Multi-join RBQL, query explain plans, and multiple query tabs.
- A new DuckDB execution backend (evaluate only if profiling justifies it).
- Comparing a CSV directly against a database query result.
- Broad new connector or AI/cloud features.
- A large dashboard/report redesign.

These are plausible future directions, but combining them with persistence and
large-file work would make the release too broad to validate.

## Release quality gates

- Existing lint and test commands pass; add focused tests for changed behavior.
- Workflow schema/catalog artifacts are regenerated and checked whenever
  activity definitions change.
- Test on Windows and at least one other supported platform for file and
  workflow behavior.
- Verify upgrade behavior for persisted query/history/profile formats; preserve
  existing user data or document a deliberate migration.
- Review VS Code WebView message sizes, cancellation, and extension-host
  responsiveness on the representative datasets.
- Update the README, workflow guide, changelog, and marketplace description
  only for shipped behavior.
- Package and install-test the VSIX before publication; keep the stable 1.0.0
  release available until the candidate passes the checklist.

## Decisions for the start of implementation

- Which user-reported problem is most important: query reuse, workflow reuse,
  comparison reuse, or large-file responsiveness?
- What dataset sizes and operations should define the performance baseline?
- Should named queries be stored per workspace, globally, or offer both?
- Which result actions are essential for the first milestone?
- Does the chosen feature scope remain backward-compatible and qualify as a
  1.x release?

## Maintenance note

`RELEASE_2_PLAN.md` lists items that were intentionally deferred, including
the legacy scheduler configuration migration. Before removing any migration
code, verify that supported users have had an upgrade path and that the legacy
file is no longer needed; do not remove it solely because the Release 2 plan
named Release 3 as its target.
