import { isWeb, type DomDiv, type DomStyle, type TooltipEvent } from "./dom";

// Web 端共享 DOM Tooltip 管理器。外观由调用方注入，避免与 theme/typography 形成循环依赖。

declare const document: {
  createElement(tag: "div"): DomDiv;
  body: { appendChild(node: unknown): void };
  addEventListener(type: string, listener: (event: TooltipEvent) => void, capture: boolean): void;
  removeEventListener(
    type: string,
    listener: (event: TooltipEvent) => void,
    capture: boolean,
  ): void;
};
declare const window: {
  innerWidth: number;
  innerHeight: number;
  getComputedStyle(element: unknown): DomStyle;
};

type TooltipSide = "top" | "bottom";
interface TooltipElement {
  closest(selector: string): TooltipElement | null;
  contains(node: unknown): boolean;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
}

export interface WebTooltipAppearance {
  borderColor: string;
  backgroundColor: string;
  color: string;
  mutedColor: string;
  boxShadow: string;
  fontSize: number;
  detailFontSize: number;
}

const SELECTOR = "[data-pb-tip]";
const DELAY_MS = 300;
const OFFSET = 8;
const EDGE = 8;
/** Paseo's compact breakpoint (styles/unistyles.ts: md starts at 720). */
const COMPACT_WIDTH = 720;
const UI_FONT =
  "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export function webTooltipsShown(): boolean {
  return isWeb && typeof window !== "undefined" && window.innerWidth >= COMPACT_WIDTH;
}

/** Starts the shared tooltip on web; returns its cleanup. */
export function installWebTooltips(appearance: () => WebTooltipAppearance): () => void {
  if (!isWeb || typeof document === "undefined") return () => {};
  let anchor: TooltipElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let bubble: DomDiv | null = null;

  const hide = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    anchor = null;
    if (bubble) bubble.style.opacity = "0";
  };

  const show = (target: TooltipElement) => {
    const label = target.getAttribute("data-pb-tip");
    if (!label || !webTooltipsShown()) return;
    const look = appearance();
    bubble ??= document.createElement("div");
    Object.assign(bubble.style, {
      position: "fixed",
      zIndex: "2147483000",
      pointerEvents: "none",
      maxWidth: "280px",
      padding: "4px 8px",
      borderRadius: "12px",
      borderWidth: "1px",
      borderStyle: "solid",
      borderColor: look.borderColor,
      backgroundColor: look.backgroundColor,
      color: look.color,
      boxShadow: look.boxShadow,
      fontFamily: window.getComputedStyle(target).fontFamily || UI_FONT,
      fontSize: `${look.fontSize}px`,
      lineHeight: "1.4",
      whiteSpace: "normal",
      transition: "opacity 80ms ease-out",
      opacity: "0",
      left: "-9999px",
      top: "-9999px",
    });
    const lines = target.getAttribute("data-pb-tip-lines")?.split("\n") ?? [];
    const details = target.getAttribute("data-pb-tip-details")?.split("\n") ?? [];
    bubble.style.minWidth = details.length ? "200px" : "0";
    bubble.textContent = "";
    // Paseo's context meter tooltip: foreground 14pt lines, then muted 12pt details, 6 apart.
    [label, ...lines, ...details].forEach((text, index) => {
      const line = document.createElement("div");
      line.textContent = text;
      const detail = index > lines.length;
      Object.assign(line.style, {
        marginTop: index === 0 ? "0" : "6px",
        color: detail ? look.mutedColor : "inherit",
        fontSize: detail ? `${look.detailFontSize}px` : "inherit",
      });
      bubble?.appendChild(line);
    });
    bubble.setAttribute("role", "tooltip");
    document.body.appendChild(bubble);
    const rect = target.getBoundingClientRect();
    const width = bubble.offsetWidth;
    const height = bubble.offsetHeight;
    const wanted = (target.getAttribute("data-pb-tip-side") as TooltipSide | null) ?? "top";
    const above = rect.top - height - OFFSET;
    const below = rect.top + rect.height + OFFSET;
    // Paseo flips to the other side when the preferred one hasn't the room.
    const side: TooltipSide =
      wanted === "top"
        ? above < EDGE && below + height <= window.innerHeight - EDGE
          ? "bottom"
          : "top"
        : below + height > window.innerHeight - EDGE && above >= EDGE
          ? "top"
          : "bottom";
    const left = Math.max(
      EDGE,
      Math.min(window.innerWidth - width - EDGE, rect.left + (rect.width - width) / 2),
    );
    bubble.style.left = `${left}px`;
    bubble.style.top = `${Math.max(EDGE, Math.min(window.innerHeight - height - EDGE, side === "top" ? above : below))}px`;
    bubble.style.opacity = "1";
  };

  const over = (event: TooltipEvent) => {
    if (event.pointerType === "touch") return;
    const target = (event.target as TooltipElement | null)?.closest?.(SELECTOR) ?? null;
    if (target === anchor) return;
    hide();
    if (!target) return;
    anchor = target;
    timer = setTimeout(
      () => {
        timer = null;
        if (anchor === target) show(target);
      },
      Number(target.getAttribute("data-pb-tip-delay") ?? DELAY_MS),
    );
  };
  const out = (event: TooltipEvent) => {
    if (anchor && !anchor.contains(event.relatedTarget)) hide();
  };
  const key = (event: { key?: string }) => {
    if (event.key === "Escape") hide();
  };

  document.addEventListener("pointerover", over, true);
  document.addEventListener("pointerout", out, true);
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", key, true);
  document.addEventListener("scroll", hide, true);
  document.addEventListener("wheel", hide, true);
  return () => {
    hide();
    bubble?.remove();
    document.removeEventListener("pointerover", over, true);
    document.removeEventListener("pointerout", out, true);
    document.removeEventListener("pointerdown", hide, true);
    document.removeEventListener("keydown", key, true);
    document.removeEventListener("scroll", hide, true);
    document.removeEventListener("wheel", hide, true);
  };
}
