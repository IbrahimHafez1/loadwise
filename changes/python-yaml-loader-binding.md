---
section: Fixed
---

Respect PyYAML safe loaders passed positionally or by keyword, including verified imported BaseLoader and SafeLoader variants, imports from `yaml.loader` or `yaml.cyaml`, and imports inside `try`/`except ImportError` fallbacks.
