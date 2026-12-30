import type { PluginClientContext } from "@getpaseo/plugin/client";
import { tr } from "../platform/i18n";
import { MarkdownFindPanel } from "./MarkdownFindPanel";

/** 注册带页内查找的 Markdown 预览，作为内置 Markdown 预览之外的一个文件面板候选。 */
export function registerMarkdownFindPanel(client: PluginClientContext): () => void {
  return client.addFilePanel({
    id: "markdown-find",
    title: tr("Markdown 查找预览"),
    icon: "Search",
    files: { extensions: ["md", "markdown", "mdx"] },
    Component: MarkdownFindPanel,
  });
}
