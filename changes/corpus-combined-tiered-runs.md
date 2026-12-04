---
section: Changed
---

Run `score-corpus` as a single combined `loadwise check` per repository by default (keeping `--per-pillar` for isolated pillar timings and adding `--save-reports <dir>`), and run light corpus repositories concurrently while serializing the four largest monorepos (`n8n`, `cal.com`, `strapi`, `medusa`).
