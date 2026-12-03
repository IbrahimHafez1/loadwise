use zed_extension_api::{self as zed, settings::LspSettings};

const SERVER_ID: &str = "loadwise";
const PROJECT_MANIFEST: &str = "package.json";
const DEPENDENCY_FIELDS: [&str; 3] = ["dependencies", "devDependencies", "optionalDependencies"];
const LOCAL_CLI: &str = "node_modules/loadwise/dist/bin/loadwise.js";
const REGISTERED_SERVER_FILE: &str = "server.json";
const SETUP_HINT: &str = "Loadwise language server not found. Run `npx loadwise editor setup --editor zed`, add loadwise to the project's devDependencies or set lsp.loadwise.binary.path in Zed settings.";

struct Loadwise;

fn default_server_args() -> Vec<String> {
    vec!["lsp".to_owned(), "--stdio".to_owned()]
}

/// Zed only reads files it has indexed and leaves ignored folders such as `node_modules` unindexed,
/// so the root manifest's dependency declares the project-local install.
fn declares_loadwise(worktree: &zed::Worktree) -> bool {
    let Some(manifest) = worktree
        .read_text_file(PROJECT_MANIFEST)
        .ok()
        .and_then(|content| zed::serde_json::from_str::<zed::serde_json::Value>(&content).ok())
    else {
        return false;
    };
    DEPENDENCY_FIELDS.iter().any(|field| {
        manifest
            .get(field)
            .and_then(|dependencies| dependencies.get(SERVER_ID))
            .is_some()
    })
}

/// Runs the project's own Loadwise CLI through Node so the same launch works on every
/// platform, including Windows where `node_modules/.bin/loadwise` is a shell shim.
fn project_local_command(
    worktree: &zed::Worktree,
    server_args: Vec<String>,
) -> Option<(String, Vec<String>)> {
    if !declares_loadwise(worktree) {
        return None;
    }
    let node = worktree
        .which("node")
        .or_else(|| zed::node_binary_path().ok())?;
    let cli = format!(
        "{}/{}",
        worktree.root_path().trim_end_matches(['/', '\\']),
        LOCAL_CLI
    );
    Some((node, std::iter::once(cli).chain(server_args).collect()))
}

/// Reads the user-level server that `loadwise editor setup --editor zed` records in this
/// extension's work directory, the only host directory a Zed extension can read.
fn registered_command() -> Option<(String, Vec<String>)> {
    let content = std::fs::read_to_string(REGISTERED_SERVER_FILE).ok()?;
    let server: zed::serde_json::Value = zed::serde_json::from_str(&content).ok()?;
    let command = server.get("command")?.as_str()?.to_owned();
    let args = server
        .get("args")?
        .as_array()?
        .iter()
        .map(|argument| argument.as_str().map(str::to_owned))
        .collect::<Option<Vec<_>>>()?;
    Some((command, args))
}

impl zed::Extension for Loadwise {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> zed::Result<zed::Command> {
        let binary = LspSettings::for_worktree(SERVER_ID, worktree)
            .ok()
            .and_then(|settings| settings.binary);
        let configured_path = binary.as_ref().and_then(|binary| binary.path.clone());
        let server_args = binary
            .as_ref()
            .and_then(|binary| binary.arguments.clone())
            .unwrap_or_else(default_server_args);
        let mut env = worktree.shell_env();
        if let Some(extra) = binary.and_then(|binary| binary.env) {
            env.extend(extra);
        }

        // Each launch path is passed as one argument, so paths with spaces never need shell quoting.
        let (command, args) = match configured_path {
            Some(path) => (path, server_args),
            None => project_local_command(worktree, server_args.clone())
                .or_else(registered_command)
                .or_else(|| worktree.which(SERVER_ID).map(|path| (path, server_args)))
                .ok_or_else(|| SETUP_HINT.to_owned())?,
        };
        Ok(zed::Command { command, args, env })
    }
}

zed::register_extension!(Loadwise);
