# Zed registry adapter design

Superseded: Loadwise distributes the Zed extension only through its npm package, and `loadwise editor setup --editor zed` installs it. See the Zed section of docs/editor.mdx. This design is kept for reference.

Zed can distribute a compiled adapter while Loadwise remains a user-installed language server. Keep `loadwise editor setup --editor zed` as the development-extension route until the registry route passes the checks below.

## Adapter and launch settings

Use `loadwise-lsp` as the registry extension ID and keep `loadwise` as the language-server ID. Register the same languages as the development adapter. Put the registry adapter in its own source directory so it builds from a clean checkout without a generated `server.json`. The [Zed registry publishing guide](https://zed.dev/docs/extensions/publishing/publishing-guide) supports a `path` in the registry entry for an extension in a public Git submodule. Follow [Zed's language-server extension requirements](https://zed.dev/docs/extensions/publishing/prerequisites#language-server-extensions) and keep the server package separate.

Run `loadwise editor setup --editor stdio` to install the server and obtain its launch JSON. In Zed's user settings, copy `command` to `lsp.loadwise.binary.path` and `args` to `lsp.loadwise.binary.arguments`. The path selects the absolute Node executable. The arguments retain the absolute Loadwise CLI path, `lsp` and `--stdio` as three separate strings. Copy the values as JSON, including Windows path escaping.

The [Zed host's explicit binary path](https://github.com/zed-industries/zed/blob/0c0ff0988182a63fdb393835503f442ad5b3f604/crates/project/src/lsp_store.rs#L787-L825) consumes this setting before calling the adapter and waits for worktree trust before using it. Use that path on verified host versions. For supported versions that delegate explicit configuration to the adapter, `zed_extension_api` 0.7.0 exposes [`LspSettings::for_worktree`](https://docs.rs/zed_extension_api/0.7.0/zed_extension_api/settings/struct.LspSettings.html) with optional `binary.path` and `binary.arguments`. Return a setup hint when there is no configured server. Keep launch through Zed's API with a program and argument array. Leave project-local discovery and automatic downloads out of this adapter. Zed applies effective settings for a worktree, so keep the intended launch settings in the user's configuration and exercise the host's [Restricted Mode](https://zed.dev/docs/worktree-trust) with a project-level override.

For a server upgrade, rerun `loadwise editor setup --editor stdio` with the new Loadwise version, copy the new launch values and restart the language server. The installed adapter version need only change for adapter updates. When testing migration from a dev extension, disable it first to avoid registering the `loadwise` language server twice.

## Verification and release

| Scenario                                                                             | Expected observation                                                                                                                               |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean Zed profile and trusted worktree                                               | Install the registry extension, add the settings above and see a diagnostic in a supported file without installing Rust or compiling an extension. |
| Missing settings                                                                     | Zed reports how to configure the Loadwise server.                                                                                                  |
| Worktree, Node and CLI paths containing spaces                                       | The configured executable starts, initializes over stdio and produces diagnostics.                                                                 |
| Restricted worktree with a different harmless launch command in `.zed/settings.json` | The configured Loadwise server and the override stay stopped while the worktree is restricted. Trusting a worktree is an explicit action.          |
| Upgrade the CLI and restart its server                                               | The server's reported version changes while the registry extension stays installed.                                                                |

Locally on Windows, the existing Zed and stdio setup tests passed. Two distinct CLI paths containing spaces each initialized and shut down the same source server, exercising the launch argument shape and simulating the path change during an upgrade. Use a dev install of the exact registry adapter commit for the required pre-submission test. A real version change and Restricted Mode still need to be tested in Zed, and the registry install needs its own check once a listing is available. Record the Zed and Loadwise versions and the launch, diagnostic and upgrade results before replacing the development-extension instructions.
