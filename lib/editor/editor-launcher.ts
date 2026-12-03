import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { absoluteSetting } from './setup-server.js';

const products = {
  'antigravity-ide': { folder: 'Antigravity IDE', app: 'Antigravity IDE.app', exe: 'Antigravity IDE.exe' },
  cursor: { folder: 'cursor', app: 'Cursor.app', exe: 'Cursor.exe' },
  windsurf: { folder: 'Windsurf', app: 'Windsurf.app', exe: 'Windsurf.exe' },
  code: { folder: 'Microsoft VS Code', app: 'Visual Studio Code.app', exe: 'Code.exe' },
  codium: { folder: 'VSCodium', app: 'VSCodium.app', exe: 'VSCodium.exe' },
};
type Product = keyof typeof products;

export interface EditorLauncher {
  product: Product;
  executable: string;
  args: string[];
}

function pathDirectories(): string[] {
  return (process.env.PATH ?? '').split(path.delimiter).filter((dir) => path.isAbsolute(dir));
}

function binDirectories(product: Product): string[] {
  const directories = pathDirectories();
  if (process.platform === 'win32') {
    const local = absoluteSetting(process.env.LOCALAPPDATA);
    const bases = [
      local && path.join(local, 'Programs'),
      absoluteSetting(process.env.ProgramFiles),
      absoluteSetting(process.env['ProgramFiles(x86)']),
    ];
    for (const base of bases) {
      if (!base) continue;
      const root = path.join(base, products[product].folder);
      directories.push(path.join(root, 'bin'), path.join(root, 'resources', 'app', 'bin'));
    }
  }
  if (process.platform === 'darwin') {
    for (const base of ['/Applications', path.join(os.homedir(), 'Applications')])
      directories.push(path.join(base, products[product].app, 'Contents', 'Resources', 'app', 'bin'));
  }
  return directories;
}

function locate(product: Product): EditorLauncher | undefined {
  for (const directory of binDirectories(product)) {
    const file = path.join(directory, process.platform === 'win32' ? product + '.cmd' : product);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    if (process.platform !== 'win32') {
      if (fs.statSync(file).mode & 0o111) return { product, executable: file, args: [] };
      continue;
    }
    // Windows distributions may move the CLI under a build hash. Read the official
    // launcher's relative path, then execute Electron directly with an argument array.
    const launch =
      /^"%~dp0((?:\.\.\\){1,3}[^"\\]+\.exe)"\s+"%~dp0((?:\.\.\\){1,3}(?:[\da-f]+\\)?(?:resources\\app\\)?out\\cli\.js)"(?:\s|$)/im.exec(
        fs.readFileSync(file, 'utf8'),
      );
    if (!launch || path.basename(launch[1]).toLowerCase() !== products[product].exe.toLowerCase()) continue;
    const executable = path.resolve(directory, launch[1]);
    const script = path.resolve(directory, launch[2]);
    if (fs.existsSync(executable) && fs.existsSync(script)) return { product, executable, args: [script] };
  }
}

function terminalProduct(): Product | undefined {
  const evidence = [
    process.env.VSCODE_GIT_ASKPASS_NODE,
    process.env.VSCODE_GIT_ASKPASS_MAIN,
    process.env.__CFBundleIdentifier,
    process.env.TERM_PROGRAM,
  ]
    .filter(Boolean)
    .join('\n');
  if (/antigravity[ -]ide/i.test(evidence)) return 'antigravity-ide';
  if (/windsurf/i.test(evidence)) return 'windsurf';
  if (/cursor/i.test(evidence)) return 'cursor';
  if (/vscodium|com\.vscodium\.codium|[/\\]codium[/\\]/i.test(evidence)) return 'codium';
  if (/visual studio code|microsoft vs code|com\.microsoft\.vscode|[/\\]code(?:\.exe|[/\\]resources)/i.test(evidence))
    return 'code';
  // Both products set TERM_PROGRAM=vscode in integrated terminals.
}

export function isProduct(value: string): value is Product {
  return Object.hasOwn(products, value);
}

async function chooseEditor(available: string[]): Promise<string> {
  const names = available.join(', ');
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error(
      `Choose one of the detected editors with --editor: ${names}. See loadwise editor --help for all integrations.`,
    );
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const choices = available.map((product, index) => `${index + 1}) ${product}`).join('  ');
    process.stdout.write(`Install Loadwise in which editor? ${choices}\nEnter a name or number: `);
    for await (const line of input) {
      const answer = line.trim().toLowerCase();
      const selected = available.find((product, index) => answer === product || answer === String(index + 1));
      if (selected) return selected;
      break;
    }
    throw new Error(`Invalid editor selection. Use --editor with one of: ${names}.`);
  } finally {
    input.close();
  }
}

export function editorEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (process.platform === 'win32') {
    env.ELECTRON_RUN_AS_NODE = '1';
    delete env.VSCODE_DEV;
  }
  return env;
}

export function editorLauncher(product: Product): EditorLauncher {
  const launcher = locate(product);
  if (launcher) return launcher;
  throw new Error(
    `Cannot find the ${product} editor CLI. Add its bin directory to PATH or use Install from VSIX in the editor.`,
  );
}

const nativeCommands = {
  nvim: ['nvim'],
  helix: ['hx', 'helix'],
  vim: ['vim', 'gvim'],
  emacs: ['emacs', 'emacsclient'],
  jetbrains: [
    'idea',
    'idea64',
    'pycharm',
    'pycharm64',
    'webstorm',
    'goland',
    'clion',
    'rider',
    'rustrover',
    'rubymine',
    'phpstorm',
    'datagrip',
  ],
  zed: ['zed'],
  sublime: ['subl', 'sublime_text'],
};

function hasNativeExecutable(command: string, directories: readonly string[]): boolean {
  const suffixes = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  return directories.some((directory) =>
    suffixes.some((suffix) => {
      const file = fs.statSync(path.join(directory, command + suffix), { throwIfNoEntry: false });
      return file?.isFile() && (process.platform === 'win32' || (file.mode & 0o111) !== 0);
    }),
  );
}

export async function detectEditor(vsixOnly: boolean): Promise<string> {
  const preferred = (!vsixOnly && nativeTerminal()) || terminalProduct();
  if (preferred) return preferred;
  const available: string[] = Object.keys(products)
    .filter(isProduct)
    .filter((product) => locate(product));
  if (!vsixOnly) {
    const directories = pathDirectories();
    for (const [editor, commands] of Object.entries(nativeCommands)) {
      if (commands.some((command) => hasNativeExecutable(command, directories))) available.push(editor);
    }
  }
  if (available.length === 1) return available[0];
  if (available.length > 1) return chooseEditor(available);
  throw new Error(
    '--editor must be supplied when no supported editor is detected. See loadwise editor --help for the full --editor list.',
  );
}

function nativeTerminal(): string | undefined {
  if (process.env.NVIM) return 'nvim';
  if (process.env.VIM_TERMINAL) return 'vim';
  if (process.env.INSIDE_EMACS) return 'emacs';
  if (process.env.TERM_PROGRAM?.toLowerCase() === 'zed') return 'zed';
  if (process.env.TERMINAL_EMULATOR === 'JetBrains-JediTerm') return 'jetbrains';
}
