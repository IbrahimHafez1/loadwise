use zed_extension_api as zed;

struct Loadwise;

impl zed::Extension for Loadwise {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> zed::Result<zed::Command> {
        let [command, cli]: [String; 2] = zed::serde_json::from_str(include_str!("../server.json"))
            .map_err(|error| format!("Invalid Loadwise server configuration: {error}"))?;
        Ok(zed::Command {
            command,
            args: vec![cli, "lsp".to_owned(), "--stdio".to_owned()],
            env: worktree.shell_env(),
        })
    }
}

zed::register_extension!(Loadwise);
