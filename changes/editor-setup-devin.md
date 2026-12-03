---
section: Fixed
---

`loadwise editor setup --editor windsurf` finds Windsurf's renamed Devin editor (`devin-desktop` launcher, `Devin.exe`), and `--editor devin` is accepted as an alias. A missing editor launcher is now reported as a usage error that suggests installing the editor, adding it to `PATH` or choosing another `--editor`, instead of an unexpected error pointing to a manual VSIX install.
