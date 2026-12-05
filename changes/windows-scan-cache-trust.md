---
section: Security
---

On Windows, the scan cache is used only when its folder resolves inside your user profile or `LOCALAPPDATA` with no junction or symbolic link on the path. Before, Windows skipped the owner and permission checks, so another local user who could write to a shared `LOADWISE_SCAN_CACHE_ROOT` could plant a cached report that hid findings. Any other cache root now runs uncached, with a note.
