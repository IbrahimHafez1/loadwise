---
section: Changed
---

- The scanner benchmark trends workflow also runs weekly on main, so its comparison baseline no longer expires between manual runs.
- Remove the manual composite Action setup timing workflow and its note. The composite Action smoke workflow already logs cold and cached setup and scan times on every relevant pull request.
- Link the maintainability syntax and Apple Silicon CI notes from the contributing guide, and update the Apple Silicon note for the current macOS jobs.
