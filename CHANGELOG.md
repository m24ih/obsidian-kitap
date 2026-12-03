# Changelog

## [0.6.2] - 2026-12-03

### Fixed
- Synchronized `bun.lock` with the current dependency manifest.
- Updated and aligned security-related dependencies to address dependency audit findings.

## [0.6.1] - 2026-12-03

### Fixed
- Updated lint dependencies and resolved dependency audit findings.
- Made invoice ISBN parsing compatible with iOS JavaScript engines.
- Fixed search status bar handling in Obsidian popout windows.

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.0] - 2026-12-03

### Added
- **Invoice PDF Book Import:** Import books from text-based Kitapyurdu and D&R invoice PDFs by extracting ISBN-13 values, previewing detected books, and matching existing vault notes before import.
- **Invoice Metadata and Purchase Prices:** Look up selected ISBNs with the detected seller's provider, create notes for verified matches, or fill missing bibliographic fields in selected existing notes while preserving reading progress and existing prices. Safely parsed per-copy invoice prices are included when available.

### Changed
- Updated the reading log's final column label to **Saat** in generated book templates.
- Improved the invoice import preview layout so its book list and actions remain accessible within the window.

### Fixed
- Improved Kitapyurdu ISBN search handling for product pages and surfaced blocked or failed provider responses.
- Corrected beta release numbering to count tags per base version and skip release commits.

## [0.5.3] - 2026-11-10

### Added
- **Goodreads Library Importer:** Complete offline-first CSV importer for `goodreads_library_export.csv`.
- **Smart Vault Scanner & Deduplication:** Pre-scans vault using ISBN, ISBN-13, titles, and aliases to detect existing notes and prevent duplicate files.
- **Interactive Import Modal:** Real-time search/filter with Turkish and fuzzy support, individual checkboxes for books, select all/none controls, and live count indicators.
- **Non-destructive Frontmatter Updater:** Safely updates existing notes (reading status, personal rating, read dates) without overwriting custom tags or note body content.
- **Provider Enrichment:** Optional automated metadata/cover enrichment via Kitapyurdu, D&R, Hardcover, and Open Library during CSV import.
- **Global Provider Integration:** Connected Hardcover and Open Library to the hybrid metadata selector with on-demand ISBN enrich.

### Fixed
- **Dataview Inline JS Quote Escaping (`635c9d9`):** Escaped quotes/apostrophes in values interpolated inside Dataview inline JS (`$= ...`) expressions (e.g., `'{{coverUrl}}'` with `Ay'a Yolculuk.jpg`), preventing `SyntaxError: Unexpected identifier`.
- **Templater & YAML Injection Protection:** Sanitized raw strings from Goodreads exports to prevent unintended Templater `<% ... %>` execution and YAML parse errors.
- **Author vs Translator Split:** Separated translator names from author fields to keep bibliographies accurate.

## [0.5.2] - 2026-10-27

### Changed
- Bumped version to 0.5.2 and synchronized plugin release manifests.

## [0.5.1] - 2026-10-27

### Fixed
- Updated lockfiles and resolved Obsidian review recommendations.
- Refactored settings layout to full-width configuration blocks.

## [0.5.0] - 2026-10-27

### Added
- Initial support for global providers (Hardcover, Open Library).
- Dedicated library card (`kitap-kart`) renderer and Obsidian Secret Storage for API tokens.
