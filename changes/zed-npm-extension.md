---
section: Changed
---

`loadwise editor setup --editor zed` now installs a prebuilt Zed extension from the npm package, so Zed no longer needs Rust or a development extension. The extension chooses the server at launch from `lsp.loadwise.binary` settings, the project's `node_modules/loadwise`, the server recorded by setup or `loadwise` on `PATH`, so upgrading Loadwise never rebuilds it. Setup also turns off Zed registry auto-updates for this extension.
