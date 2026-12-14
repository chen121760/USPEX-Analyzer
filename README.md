# USPEX Analyzer —— v1.6.0

A browser-based analysis tool for USPEX crystal structure prediction outputs. Supports 3D bulk, 2D structure search, and variable/fixed-composition calculations. **Supports USPEX 10.5/10.6, 25, and 26.5** — the tool auto-detects your data format and adapts file requirements accordingly. Upload your USPEX output files and interactively explore, visualize, filter, and export your results — all without installing anything.

**Live Demo**: [https://chen121760.github.io/USPEX-Analyzer/](https://chen121760.github.io/USPEX-Analyzer/)

> This tool is listed on the official [USPEX Tools & Utilities](https://uspex-team.org/zh/uspex/tools) page.

## Watch the video

[![Watch USPEX Analyzer in action](public/promo/cover.png?v=f1557dfe)](https://chen121760.github.io/USPEX-Analyzer/promo/)

**[Watch the overview](https://chen121760.github.io/USPEX-Analyzer/promo/)** · English narration · 1080p · 1 min

[Download MP4](https://chen121760.github.io/USPEX-Analyzer/promo/uspex-analyzer-promo-en.mp4) · [English subtitles](public/promo/uspex-analyzer-promo-en.srt)

## USPEX 26.5 support

- Import two- and three-objective Pareto rankings from `Pareto_ranking` or `pareto.tsv`. The 2D and 3D plots use the objective names, units, optimization directions, and global front numbers from the file.
- Import extended structure properties and variable-composition cluster results, including `002` searches. Cluster records are linked by structure ID.
- Tested with [samples from 13 official examples and five-generation dual- and triple-objective MatterSim runs](tests/fixtures/uspex265/README.md).

## What's New in v1.6.0

In **Convex Hull** or **Hull Workshop**, hover over a point to preview its reaction. Click to pin the analysis and highlight visible competitors. Double-click a point to open the crystal viewer. Click blank plot space or press Esc to restore the previous view.

The solver minimizes enthalpy at conserved elemental composition over all eligible structures in the project or visible workshop groups. Filters do not change this set. Results use meV/atom, even for block-based diagrams. Percentages are atom fractions. Reaction coefficients refer to reduced formula units.

For an on-hull structure, the stability margin is the cost of replacing it with the best available alternative. Select **Exclude all phases of this composition** to remove polymorphs from that comparison. An unavailable reaction means the data cannot establish a balanced alternative. The calculation preserves original USPEX Fitness and can differ from it when the reference sets differ.

## What's New in v1.5.5

- Fixed-composition searches now calculate relative energy per atom without requiring pure-element reference structures. Ternary hull reconstruction and Hull Workshop share geometry that handles single points, binary edges, and planar data.
- Missing or non-finite scientific values remain unknown during USPEX 25 parsing and project JSON round trips; valid zero values and existing USPEX fitness are preserved.
- Project imports reject duplicate structure IDs. POSCAR compositions are checked against energy records; conflicting geometry is isolated with a warning while the energy record remains available.
- Formula labels and chart tooltips escape imported text while preserving supported subscripts, superscripts, and formatting.
- Project switching and failed imports preserve pending annotations; filtered exports contain statistics for the selected structures.
- Validation: 501 automated checks pass, including three real USPEX archives; production build and lint pass (25 existing lint warnings).

See [CHANGELOG](CHANGELOG) for version history and the [fix verification report](docs/audits/2026-10-05-first-principles-fixes.md) for regression coverage.

## Features

- Data Table — Sortable, searchable table with all structure properties merged from multiple files
- Convex Hull — Explore binary, ternary, and quaternary phase diagrams, switch between 2D and 3D ternary views, and filter structures by fitness. Zoom into a triangular composition region, pan, return to a previous view, or reset. Inspect stable phases, mark candidates, and export charts and data.
- **Hull Workshop** — Combine calculation results for the same element system, pressure, and composition blocks. Import the current project, select saved projects, or load a workshop JSON file. Add candidate structures by composition and enthalpy to evaluate their stability; compare the original and expanded hulls as dashed and solid lines. Fixed-composition groups provide relative-energy rankings.
- Pareto Front — Automatically display USPEX 26.5 rankings in 2D for two objectives or 3D for three objectives
- Explorer — Universal scatter plot with color mapping, dual-range slider filter, autoplay, and GIF export
- **Filter structures（筛选结构）** — In Convex Hull, Pareto Front, or Explorer, add conditions or copy them from the Filter page. Matches are highlighted by default. Choose **Exclude matches** to hide them from the chart and its CSV. Convex Hull keeps the original reference geometry.
- HV Tracker — On-the-fly Pareto front computation on any two axes with hypervolume-vs-generation convergence tracking
- Genealogy — View the parent and offspring relationships of any structure
- Tags — Label structures as Candidate / To Verify / Excluded / custom tags
- Filter & Export — Select structures using AND/OR conditions, tags, component counts, and element fractions, then export the selection as .zip / seeds / .csv / .json.
- **Export Data** — Download chart datasets as Origin-compatible CSV files using the selected fitness range, color range, or Pareto fronts. Export PNG images of the current chart view.
- Project Save/Load — Save all data + annotations as .json, reload anytime
- Times New Roman typography for all Latin text and numbers across the UI and charts
- **Page Guide** — Right-side guide drawer with feature overview and background knowledge for key pages; guide state is project-wide and remembered across pages

## Demo

**Upload & Load**
![Upload & Load](public/GIF/01-update-ezgif.com-video-to-gif-converter.gif)

**Data Table**
![Data Table](public/GIF/02-Table-ezgif.com-video-to-gif-converter.gif)

**Convex Hull**
![Convex Hull](public/GIF/03-ConvexHull-ezgif.com-video-to-gif-converter.gif)

**Hull Workshop**
![Hull Workshop](public/GIF/08-HullWorkshop-ezgif.com-video-to-gif-converter.gif)

**Pareto Front**
![Pareto Front](public/GIF/04-Pareto_front-ezgif.com-video-to-gif-converter.gif)

**Explorer**
![Explorer](public/GIF/05--ezgif.com-video-to-gif-converter.gif)

**Filter**
![Filter](public/GIF/06--ezgif.com-video-to-gif-converter.gif)

**HV Tracker**
![HV Tracker](public/GIF/07-HV-ezgif.com-video-to-gif-converter.gif)

## Supported USPEX Files

The importer detects the file format and applies the corresponding core-file requirements.

### USPEX 10.5/10.6 — Core files (all 4 required)

| File | Description |
|------|-------------|
| `Individuals` | All predicted structures, including generation, composition, enthalpy/fitness, and fingerprint information |
| `origin` | Parent-child genealogy and variation history of structures |
| `Parameters.txt` | Element information and run metadata |
| `gatheredPOSCARS` | Relaxed crystal structures in POSCAR format |

### USPEX 25 and 26.5 — Core files (minimum 2)

| File | Description |
|------|-------------|
| `Individuals` | All predicted structures with the newer column schema (`generation number num_atoms_all energy ...`) |
| `gatheredPOSCARS` | Relaxed crystal structures in POSCAR format (`number=ID` markers) |

### Optional files by workflow

| File | Description | When to upload |
|------|-------------|----------------|
| `extended_convex_hull` | Convex hull data for variable-composition calculations | Upload for variable-composition searches |
| `Pareto_ranking` or `pareto.tsv` (26.5) | Ranking results for multi-objective optimization | Upload for multi-objective runs |
| `Individuals_extended` | Additional per-structure properties | Include when available in 26.5 outputs |
| `best_clusters`, `magic_clusters` | Selected cluster results | Include for 26.5 cluster searches |
| `MLProperties` | ML-predicted properties from elastic-modulus machine-learning models | Upload for `optType 1201–1207` |

### Notes

- If the run is a variable-composition calculation, also upload `extended_convex_hull`.
- If the run is a multi-objective optimization, also upload `Pareto_ranking` (or `pareto.tsv` for 26.5).
- If the run uses the elastic-modulus machine-learning model (`optType 1201–1207`), you may also upload `MLProperties`.

