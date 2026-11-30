# Loadwise

See performance, reliability, maintainability, security, and accessibility findings in VS Code or VSCodium. The extension includes the Loadwise language server and checkers.

Open a trusted local project folder or multi-root workspace to start scanning. The extension uses compatible project-local Loadwise checkers when available and falls back to its bundled checkers. Findings appear in **View → Problems**. Hover a diagnostic to read the explanation or open **Quick Fix** to inspect available actions. You can opt into eligible fixes on explicit saves with `editor.codeActionsOnSave` and `source.fixAll.loadwise`.

If you previously registered Loadwise with a generic LSP client, remove that client's Loadwise server entry and reload the window to avoid duplicate diagnostics.

[Installation, editor settings, and troubleshooting](https://loadwise.mintlify.app/editor) · [Loadwise project](https://github.com/IbrahimHafez1/loadwise)
