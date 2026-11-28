import type { StreamLanguage } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";

// Paseo 0.18 already ships INI, TOML, Shell (.sh/.bash/.zsh), SQL and Dockerfile highlighting in
// its own parser table, so this payload only fills the gaps the host still has: dotenv files,
// shell dotfiles (which have no extension) and .gitignore. Keeping the payload to those three
// avoids overriding native languages with a second copy of the same parser.

// The factory receives the installed app's CodeMirror instance. Bundling a second copy
// would create incompatible language facets in its editor.
export function createLanguages(streamLanguage: typeof StreamLanguage) {
  const shellLanguage = streamLanguage.define(shell);
  const languages = {
    env: shellLanguage,
    gitignore: streamLanguage.define({
      name: "gitignore",
      token(stream) {
        if (stream.sol() && stream.peek() === "#") {
          stream.skipToEnd();
          return "comment";
        }
        if (stream.sol() && stream.eat("!")) return "operator";
        if (stream.match(/^\\./)) return "escape";
        if (stream.match(/^[*?]+/)) return "operator";
        if (stream.match(/^\[(?:\\.|[^\]\\])+\]/)) return "regexp";
        if (stream.eat("/")) return "punctuation";
        stream.next();
        stream.eatWhile(/[^\\*?[/]/);
        return "string";
      },
      languageData: { commentTokens: { line: "#" } },
    }),
  };
  const shellFilenames = new Set([
    ".bashrc",
    ".bash_profile",
    ".bash_login",
    ".bash_logout",
    ".profile",
    ".zshrc",
    ".zshenv",
    ".zprofile",
    ".zlogin",
    ".zlogout",
  ]);
  return {
    languages,
    lookup(filename: string) {
      const basename = filename.replace(/^.*[\\/]/, "").toLowerCase();
      if (basename === ".gitignore") return languages.gitignore;
      if (basename === ".env" || basename.startsWith(".env.")) return shellLanguage;
      if (shellFilenames.has(basename)) return shellLanguage;
      return null;
    },
  };
}
