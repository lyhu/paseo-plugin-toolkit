import React from "react";
import * as Lucide from "/Users/lyhu/project/paseo/node_modules/lucide-react/dist/esm/lucide-react.js";

export function Icon({ name, size = 16, color = "currentColor", strokeWidth = 1.8 }: any) {
  const Component = (Lucide as any)[name] ?? (Lucide as any).Circle;
  return <Component size={size} color={color} strokeWidth={strokeWidth} aria-hidden="true" />;
}
export function ProjectIcon({ size = 16, color = "currentColor" }: any) {
  return <Icon name="FolderGit2" size={size} color={color} />;
}
export function ProviderIcon({ provider, size = 14, color = "currentColor" }: any) {
  return <Icon name={provider === "codex" ? "CodeXml" : "Bot"} size={size} color={color} />;
}
export const Shortcut = ({ children }: any) => <span style={{ fontSize: 11, opacity: 0.65 }}>{children}</span>;
export const useToast = () => ({
  show: (message: string) => console.log(message),
  error: (message: string) => console.error(message),
});
export const copyText = async (text: string) => {
  await navigator.clipboard?.writeText(text);
};
export const Modal = ({ children }: any) => children;
