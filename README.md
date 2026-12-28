# VizFlow

<div align="center">

<img src="./images/icon.png" alt="VizFlow" width="96" />

**Lightweight • Local-First • Powerful**

[![VS Code Marketplace](https://img.shields.io/badge/VS%20Code-Marketplace-blue?logo=visual-studio-code)](https://marketplace.visualstudio.com/items?itemName=adoenixes-vizflow.vizflow-studio)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![GitHub Stars](https://img.shields.io/github/stars/ESAditya1729/VizFlow.svg?style=social)](https://github.com/ESAditya1729/VizFlow)

**Explore, transform, and visualize CSV/TSV data without leaving VS Code**

</div>

---

## 🚀 Why VizFlow?

VizFlow brings **data exploration** and **lightweight analytics** directly into your editor. No need to switch contexts, open external tools, or worry about data leaving your machine.

- 📊 **Immediate dataset profiling** — understand your data at a glance
- 🔄 **Visual, repeatable transforms** — preview before applying changes
- 🗄️ **RBQL-powered SQL-like querying** — familiar syntax, instant results
- 📈 **Interactive charts** — bar, line, scatter, and pie visualizations
- 🎯 **Local-first by default** — your data stays on your machine

---

## ✨ Core Features

### 📋 Dataset Profiling
- Column types, null counts, distinct values, top values
- Quick stats (sum, avg, min, max, count) via the **Dataset Summary Dashboard**, or as a repeatable pipeline step with the Workflow Builder's **Aggregate** / **Group By** activities

### 🔍 Data Quality Helpers
- Find duplicates in your dataset
- List distinct values for any column

### 🎨 Visual Transformation Studio
- Build queues of transformation rules
- Preview first rows before applying changes
- Apply & save with confidence

### ⚡ RBQL Query Console
- Write SQL-like queries using `a1`, `a2` or header names, with **syntax-highlighted keywords** as you type
- **JOIN support** across two files, right in the query editor, with an independent "join file has header" option
- **Categorized, verified query templates** (Explore, Filter, Aggregate, Transform, Join) — every template is executed by the test suite
- **Persistent query history** with search, pinning, timestamp, source file, duration, row count, and success state
- **Safe exports**: copy to clipboard or save CSV / JSON / Markdown with correct quoting
- **Run cancellation and elapsed time**, with late results ignored after cancelling
- Progress indicators for long-running queries

### 📊 Interactive Charts
- Bar charts, line charts, scatter plots, pie charts
- Live mapping with instant updates

### 🔄 CSV Comparison
- **Values mode**: distinct-value set comparison with optional normalization
- **Rows mode**: keyed comparison with added / removed / changed / unchanged rows
- Composite keys, per-column change details, duplicate-key counts, and source-row links
- Encoding controls (auto BOM / UTF-8 / UTF-16LE / UTF-16BE / Latin-1) and delimiter overrides
- Trim, case-insensitive, empty-as-null, numeric, and date equivalence
- CSV / JSON / Markdown reports with metadata

### 💾 Exports
- CSV / JSON / Markdown export with correct quoting for commas, quotes, and newlines
- Clipboard copy from the RBQL result grid
- DuckDB-compatible SQL with `{{INPUT_PATH}}` / `{{OUTPUT_PATH}}` placeholders

### 🔗 Reusable Workflows
- **Workflow parameters**: declare inputs (name, label, type, required, default) that flow into any step config as `{{paramName}}`
- **Call Workflow**: run another `.vizflow` file as a sub-workflow, pass parameters, and receive its output dataset and variables back
- **Compare CSV** (`compareCsv`): diff two CSV files inside a workflow; outputs a diff dataset and summary variables (`compare`, `compareAdded`, `compareRemoved`, `compareChanged`, `compareUnchanged`, `compareDiffRows`) for downstream steps
- **Graph execution**: connect nodes with typed input/output ports, save canvas positions, merge branches, fan out data, and join or union multiple datasets
- **Resilient steps**: continue after a step failure with per-node `onError: "continue"` or route branch outcomes through `ifElse` Merge
- **Preflight checks and quality gates**: catch workflow issues before running, validate data with configurable rules, and stop on quality failures
- **Preview and run to a step**: safely preview upstream data or execute through a selected activity—including nested `ifElse` branches—without running later steps
- **Reusable starter workflows**: start with CSV profiling, deduplication, or quality-gate templates; provide typed parameters and save workspace-local parameter sets
- **Wide data preview**: inspect node results with horizontal/vertical scrolling, sticky headers, null markers, and full-value tooltips
- Circular-call detection and a max call-depth guard keep nested workflows safe
- Edit parameters and Call Workflow mappings with the built-in key/value editors (🧩)

### ⏰ Workflow Scheduler
- Schedule `.vizflow` workflows on a **cron schedule** or as a **one-time run** at a future date/time
- Built-in variables (`{{timestamp}}`, `{{date}}`, `{{time}}`, `{{workflowName}}`, …) and per-job parameters are injected into every scheduled run
- Optional **timezone**, **watch folder** (trigger on new files, with a filter like `*.csv`), and **webhook / email notifications**
- Jobs persist in VS Code's global storage and **auto-start with the extension**, so schedules run even if the Scheduler panel is never opened
- Edit jobs in place, pause/resume/stop, and browse past runs from the panel

### 🗄️ External Data Sources
- Connect to **MongoDB**, **MySQL**, and **PostgreSQL** from the **VizFlow: Data Sources** panel
- Credentials (passwords / connection strings) are stored in your **OS keychain** via VS Code SecretStorage — workflows reference connections by friendly name and stay safe to commit to git
- **Visual query builder**: pick a collection/table, tick columns, add filters (equals / contains / greater than / between / …), sort, and preview rows before loading
- **Advanced tab** for raw SQL `WHERE` clauses or Mongo filter JSON — all reads are strictly **read-only**
- **"Add to Workflow Builder"** generates a ready-to-run `readMongo` / `readSql` activity that pipes the data into your pipeline

---

## 🏃 Quick Start

1. Install **VizFlow** from the VS Code Marketplace
2. Open a CSV/TSV file in the editor
3. Press `Ctrl+Shift+P` (`Cmd+Shift+P` on macOS)
4. Run any `VizFlow:` command, for example: `VizFlow: Dataset Summary Dashboard`

## 🎬 Demo Videos

Click a preview to play the video.

[![Latest VizFlow demo](https://res.cloudinary.com/drariarqq/video/upload/so_0,w_720,q_auto,f_jpg/v1798477496/Short-Demo-Linkedin-v2_bxhena.jpg)](https://res.cloudinary.com/drariarqq/video/upload/v1798477496/Short-Demo-Linkedin-v2_bxhena.mp4)

[![Original VizFlow demo](https://res.cloudinary.com/drariarqq/video/upload/so_0,w_720,q_auto,f_jpg/v1798477495/Short-Demo-Linkedin_ha3lcb.jpg)](https://res.cloudinary.com/drariarqq/video/upload/v1798477495/Short-Demo-Linkedin_ha3lcb.mp4)

1. [Latest short demo](https://res.cloudinary.com/drariarqq/video/upload/v1798477496/Short-Demo-Linkedin-v2_bxhena.mp4)
2. [Original short demo](https://res.cloudinary.com/drariarqq/video/upload/v1798477495/Short-Demo-Linkedin_ha3lcb.mp4)

## 🌐 Community Website

Feature tours, install instructions and guides live at **[esaditya1729.github.io/VizFlow](https://esaditya1729.github.io/VizFlow/)**.

---

## 📝 Commands

| Category | Command |
|----------|---------|
| **Profiling & Quality** | Dataset Summary Dashboard, Find Duplicates, Show Distinct Values |
| **Transformation** | Transform Column (Visual) |
| **Analysis** | Dataset Summary Dashboard, Interactive Charts |
| **Comparison** | Compare CSV Files |
| **RBQL** | Run RBQL Queries (with syntax highlighting, JOINs, and templates), Export Results |
| **Workflow Builder** | Aggregations (Sum / Average / Min / Max / Count) and Group By, as pipeline activities |
| **Scheduler** | Workflow Scheduler (add, run, pause/resume, stop, and view history for jobs, all in one panel) |
| **Data Sources** | External Data Sources (MongoDB / MySQL / PostgreSQL) |
| **About** | View Extension Author Info |

---

## 🧠 RBQL Notes

- Use **positional references** (`a1`, `a2`, ...) or enable **Has Header Row** to use header names
- When joining, use `b1`, `b2`, ... and set **Join file has header row** independently if needed
- Export results to CSV, JSON, Markdown, or DuckDB SQL scripts, or copy them to the clipboard
- Query history and the last comparison configuration are remembered across sessions
- `UPDATE` queries preview changed rows only; source files are never modified
- Placeholders like `{{INPUT_PATH}}` / `{{OUTPUT_PATH}}` make scripts reproducible

---

## 🔒 Privacy & Offline

VizFlow runs **locally by default** — parsing, transforms, and queries are performed on your machine. Any cloud or AI features would be **opt-in** and clearly indicated.

---

## 📚 Documentation

- **Community Website**: [esaditya1729.github.io/VizFlow](https://esaditya1729.github.io/VizFlow/) — features, install and guides
- **Workflow Builder Guide**: [docs/workflow-builder-guide.md](./docs/workflow-builder-guide.md) — complete user guide with activity reference, real-world use cases, and troubleshooting
- **Activity Catalog**: [docs/workflow-catalog.md](./docs/workflow-catalog.md) — auto-generated reference for every activity type and config field
- **Architecture & Implementation**: [ARCHITECTURE.md](./ARCHITECTURE.md)
- **AI workflow-authoring skill**: [Workflow Builder Skills](docs/workflow-builder-skills.md) — how to build `.vizflow` JSON, choose activities, trace data flow, and validate examples; use with `AI_CONTEXT.md`, `docs/workflow-catalog.md`, and `docs/workflow-schema.json` (dev-facing; not shipped in the VSIX)
- **AI RBQL Console skill**: [docs/rbql-console-skills.md](./docs/rbql-console-skills.md) — query construction for the interactive console, kept separate from workflow authoring

---

## 🔧 Installation

### From VS Code Marketplace
Search **VizFlow** in the Extensions view and install.

### From Source
```bash
git clone https://github.com/ESAditya1729/VizFlow.git
cd VizFlow
npm install
# Press F5 in VS Code to launch the Extension Development Host
```

## 🛠️ Development

Run these locally during development:

```bash
npm install          # Install dependencies
npm run lint         # Run linter
npm test             # Run tests
npm run gen:context  # Regenerate AI workflow docs (catalog + schema)
```

### Website

The community site is an [Astro](https://astro.build) project in [`website/`](./website).

```bash
cd website
npm ci
npm run dev          # Local dev server
npm run build        # Static output in website/dist
```

It is deployed by [`.github/workflows/pages.yml`](./.github/workflows/pages.yml) on pushes to `main` and `feature/**` that touch `website/**` (or run it manually via **Actions → Run workflow**). Only `website/dist` is published, not the whole repository. One-time setup:

- **Settings → Pages → Source** must be **GitHub Actions**
- **Settings → Environments → github-pages → Deployment branches** must allow `main` and `feature/**`

There is a single live site, so the most recent deploy (from any branch) wins.

## 🤝 Support & Links

- **Website**: [esaditya1729.github.io/VizFlow](https://esaditya1729.github.io/VizFlow/)
- **GitHub**: [ESAditya1729/VizFlow](https://github.com/ESAditya1729/VizFlow)
- **Contributing**: [CONTRIBUTING.md](./CONTRIBUTING.md)
- **Creator**: Aditya Mukherjee (IBM)
- **LinkedIn**: [Aditya Mukherjee](https://www.linkedin.com/in/aditya-mukherjee-b15428239/)

---

## 📄 License

MIT — see [LICENSE](./LICENSE.txt)

---

<div align="center">

**Built with ❤️ by Aditya Mukherjee · IBM**

</div>