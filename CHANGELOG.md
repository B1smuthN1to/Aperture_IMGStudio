# Changelog

## 1.2.0 (2026-12-30)

- **Docker packaging fix:** Copied `docs/prompt-guides/` into both the `verify` and `release` Docker stages so containerized runs and `RUN bun test` include all four bundled NovelAI V5 guides.
- **API error regression coverage:** Added mock-server tests for OpenAI `/images/edits` HTTP 415 JSON-to-multipart retry and HTTP 429 quota error triage (36 passing tests across 5 suites).
- **CI workflow:** Added GitHub Actions checks running `bun test` and verifying the multi-stage Docker build.
- **Prompt Studio & Vault v2 (from Dec 26-27 commits):** Added the LLM Prompt Composer (four indexed V5 guides, seven specialist skills, offline V5 linter with apply/undo), searchable 457-entry Danbooru/Gelbooru Tag Wiki, full-window drag-and-drop PNG/WebP/JPEG/stealth-alpha metadata import, per-branch connection auto-binding, model polling, and AES-256-GCM Vault v2 migration.

## 1.1.0 (2026-12-25)

- Added NovelAI Diffusion V5/V4.5 routing (ZIP extraction, Vibe Transfer, Director Tools, 4x Upscale, multi-character positioning, Anlas estimates), AES-256-GCM saved endpoint vault, SQLite WAL history, session ZIP macro naming, and multi-stage Docker support.
