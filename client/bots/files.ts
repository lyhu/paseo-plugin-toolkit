import { translate } from "./i18n";
import {
  isWeb,
  type DataTransferLike,
  type DomCanvas,
  type DomDiv,
  type DomElement,
  type DomEvent,
  type DomFile,
  type DomImage,
  type DomInput,
} from "../platform/web/dom";

// Web 端文件选择、剪贴板图片粘贴、拖拽上传与头像缩放工具。

declare const document: {
  createElement(tag: "input"): DomInput;
  createElement(tag: "div"): DomDiv;
  createElement(tag: "img"): DomImage;
  createElement(tag: "canvas"): DomCanvas;
  body: { appendChild(node: unknown): void };
};
declare class FileReader {
  result: string | null;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  readAsDataURL(file: DomFile): void;
}

export interface PickedFile {
  name: string;
  mimeType: string;
  size: number;
  /** File contents, base64 without the data: prefix. */
  base64: string;
}

/** A picked, pasted or dropped file whose size is known before its bytes are read. */
export interface FileHandle {
  name: string;
  mimeType: string;
  size: number;
  readBase64(): Promise<string>;
}

/** Native has no file picker available to plugins; web uses a hidden file input like Paseo's own composer. */
export const canPickFiles = isWeb;

function readBase64(file: DomFile): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? "").replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function toHandle(file: DomFile): FileHandle {
  return {
    name: file.name || "file",
    mimeType: file.type || "application/octet-stream",
    size: file.size,
    readBase64: () => readBase64(file),
  };
}

/** Opens the browser's file picker. Resolves with lazy handles so sizes can be checked before reading. */
export function pickFileHandles(
  options: { accept?: string; multiple?: boolean } = {},
): Promise<FileHandle[]> {
  if (!isWeb) return Promise.resolve([]);
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = options.multiple ?? true;
    if (options.accept) input.accept = options.accept;
    input.style.display = "none";
    let done = false;
    const finish = (files: FileHandle[]) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(files);
    };
    input.onchange = () => finish(Array.from(input.files ?? []).map(toHandle));
    input.addEventListener("cancel", () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}

/** A picture as a small square WebP data URL: its centre, scaled down to `size` pixels (avatars). */
export async function squareImage(source: string, size: number, locale = "en"): Promise<string> {
  const image = document.createElement("img");
  image.src = source;
  await image.decode();
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!side || !context) throw new Error(translate(locale, "That picture couldn't be read."));
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    (image.naturalWidth - side) / 2,
    (image.naturalHeight - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size,
  );
  return canvas.toDataURL("image/webp", 0.85);
}

export function decodeUtf8(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function clipboardFiles(data: DataTransferLike | null | undefined): DomFile[] {
  if (!data) return [];
  const files: DomFile[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  if (files.length === 0) files.push(...Array.from(data.files ?? []));
  return files;
}

/**
 * Paseo's usePasteImagesEffect: pasting images into the textarea attaches them instead of
 * inserting anything. Text pastes are left alone.
 */
export function listenForImagePaste(
  element: DomElement | null,
  onImages: (files: FileHandle[]) => void,
): () => void {
  if (!isWeb || !element) return () => {};
  const handler = (event: DomEvent) => {
    const images = clipboardFiles(event.clipboardData).filter((file) =>
      file.type.toLowerCase().startsWith("image/"),
    );
    if (images.length === 0) return;
    event.preventDefault();
    onImages(
      images.map((file, index) => {
        // Screenshots arrive as a generic "image.png"; name them like pasted files.
        const generic = !file.name || /^image\.\w+$/i.test(file.name);
        const extension = (file.type.split("/")[1] ?? "png").replace("jpeg", "jpg");
        return {
          ...toHandle(file),
          name: generic ? `Pasted image ${index + 1}.${extension}` : file.name,
        };
      }),
    );
  };
  element.addEventListener("paste", handler);
  return () => element.removeEventListener("paste", handler);
}

// Lucide "upload" (Paseo's drop backdrop icon), inlined because this overlay is plain DOM.
const UPLOAD_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/></svg>';

function hasFiles(data: DataTransferLike | null | undefined): boolean {
  return Array.from(data?.types ?? []).includes("Files");
}

/**
 * Paseo's FileDropZone for the chat pane: dragging files over `zone` dims it with the
 * "Drop files here" backdrop, and dropping hands the files over.
 */
export function listenForFileDrop(
  zone: DomElement | null,
  options: {
    label: string;
    background: string;
    foreground: string;
    isEnabled(): boolean;
    onFiles(files: FileHandle[]): void;
  },
): () => void {
  if (!isWeb || !zone || typeof zone.appendChild !== "function") return () => {};
  let depth = 0;
  let overlay: DomDiv | null = null;
  const show = () => {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.setAttribute("aria-hidden", "true");
    Object.assign(overlay.style, {
      position: "absolute",
      top: "0",
      left: "0",
      right: "0",
      bottom: "0",
      zIndex: "1000",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: "8px",
      pointerEvents: "none",
      color: options.foreground,
    });
    const backdrop = document.createElement("div");
    Object.assign(backdrop.style, {
      position: "absolute",
      inset: "0",
      background: options.background,
      opacity: "0.7",
    });
    const content = document.createElement("div");
    Object.assign(content.style, {
      position: "relative",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "8px",
    });
    const icon = document.createElement("div");
    icon.innerHTML = UPLOAD_SVG;
    const text = document.createElement("div");
    Object.assign(text.style, { fontSize: "14px", fontWeight: "500" });
    text.textContent = options.label;
    content.appendChild(icon);
    content.appendChild(text);
    overlay.appendChild(backdrop);
    overlay.appendChild(content);
    zone.appendChild!(overlay);
  };
  const hide = () => {
    depth = 0;
    overlay?.remove();
    overlay = null;
  };
  const onEnter = (event: DomEvent) => {
    if (!hasFiles(event.dataTransfer) || !options.isEnabled()) return;
    event.preventDefault();
    depth += 1;
    show();
  };
  const onOver = (event: DomEvent) => {
    if (!hasFiles(event.dataTransfer) || !options.isEnabled()) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    show();
  };
  const onLeave = (event: DomEvent) => {
    if (!hasFiles(event.dataTransfer)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) hide();
  };
  const onDrop = (event: DomEvent) => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    hide();
    if (!options.isEnabled()) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length > 0) options.onFiles(files.map(toHandle));
  };
  zone.addEventListener("dragenter", onEnter);
  zone.addEventListener("dragover", onOver);
  zone.addEventListener("dragleave", onLeave);
  zone.addEventListener("drop", onDrop);
  return () => {
    zone.removeEventListener("dragenter", onEnter);
    zone.removeEventListener("dragover", onOver);
    zone.removeEventListener("dragleave", onLeave);
    zone.removeEventListener("drop", onDrop);
    hide();
  };
}
