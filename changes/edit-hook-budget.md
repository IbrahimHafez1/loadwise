---
section: Fixed
---

The agent edit hook gives the second check of each batch the same share of its time budget as the first, instead of half the remaining time. Two slow source checks no longer push the accessibility check and later checks so late that their feedback is lost on slow machines.
