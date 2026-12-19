import { Script } from "node:vm";
import { payload } from "./payload.generated";

export const patchStart = "/* toolkit-editor-highlight:v2:start */";
export const patchEnd = "/* toolkit-editor-highlight:v2:end */";

/**
 * Paseo 0.18 resolves a language from an extension table and a filename table inside one minified
 * module:
 *
 *   e.getLanguageForFile=ge,e.getParserForFile=ue,...
 *   e.getSupportedExtensions=function(){return Object.keys(te)};
 *   ...
 *   function ge(s){const n=s.slice(Math.max(s.lastIndexOf("/"),s.lastIndexOf("\\"))+1);...
 *
 * The patch hooks that lookup instead of the table keys so filenames without an extension
 * (`.env`, `.gitignore`, `.zshrc`) can be matched, and only adds the languages Paseo does not
 * already ship.
 */
export function patchBundle(source: string): string {
  if (source.includes(patchStart) && source.includes(patchEnd)) return source;
  if (source.includes("toolkit-editor-highlight:"))
    throw new Error("检测到其他版本或不完整的高亮补丁，请先恢复备份。");

  const exports = [...source.matchAll(/\.getLanguageForFile=([$\w]+)/g)];
  if (exports.length !== 1) throw new Error("此 Paseo 前端结构不兼容，未修改任何文件。");
  const { index: exportIndex } = exports[0];
  const lookup = exports[0][1];

  const moduleStart = source.lastIndexOf("__d(", exportIndex);
  const moduleEnd = source.indexOf("__d(", exportIndex);
  const module =
    moduleStart === -1
      ? ""
      : source.slice(moduleStart, moduleEnd === -1 ? exportIndex + 4096 : moduleEnd);
  const table = /\.getSupportedExtensions=function\(\)\{return Object\.keys\(([$\w]+)\)\}/.exec(
    module,
  )?.[1];
  const codeMirror = /([$\w]+)\.StreamLanguage\.define\(/.exec(module)?.[1];
  const lookupStart = moduleStart + module.indexOf(`function ${lookup}(`);
  const signature =
    lookupStart > moduleStart
      ? /^function [$\w]+\(([$\w]+)\)\{/.exec(source.slice(lookupStart))
      : null;
  const body = signature ? source.slice(lookupStart, lookupStart + 600) : "";
  if (
    !table ||
    !codeMirror ||
    !signature ||
    !body.includes(".slice(Math.max(") ||
    !body.includes("??null:null}")
  )
    throw new Error("无法确认 Paseo 的高亮注册表，未修改任何文件。");

  const hook = `function ${lookup}(${signature[1]}){var __toolkitExtra=__toolkitEditorHighlight.lookup(${signature[1]});if(__toolkitExtra)return __toolkitExtra;`;
  const replacement = `${patchStart}
var __toolkitEditorHighlight=(function(){${payload}
return ToolkitEditorHighlight.createLanguages(${codeMirror}.StreamLanguage)})();
for(var __toolkitKey in __toolkitEditorHighlight.languages){if(!(__toolkitKey in ${table}))${table}[__toolkitKey]=__toolkitEditorHighlight.languages[__toolkitKey];}
${hook}${patchEnd}`;
  const originalHook = `function ${lookup}(${signature[1]}){`;
  const result =
    source.slice(0, lookupStart) + replacement + source.slice(lookupStart + originalHook.length);
  new Script(result, { filename: "paseo-highlight-patched.js" });
  return result;
}
