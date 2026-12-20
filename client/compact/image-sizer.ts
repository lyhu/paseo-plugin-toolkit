/**
 * Natural image sizing for assistant response images.
 * Uses declarative CSS constraints to prevent images from stretching to 100% full width,
 * while preserving natural aspect ratio and rounded card styling.
 * Zero MutationObserver on document.body, zero layout shifts, zero scroll jitter.
 */
export function setupNaturalImageSizing(): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  // 提供商图标也可能带有 role="img"，导航内的按钮和父行必须保留自身布局。
  const navigation = '[data-testid="toolkit-navigation"]';
  const head = document.head || document.body;
  let styleEl: HTMLElement | null = null;
  if (head && typeof document.createElement === "function") {
    try {
      // Defensively drop any stale tag left behind by a prior load whose
      // cleanup didn't run, so cascade order never depends on leftover copies.
      if (typeof document.querySelectorAll === "function") {
        document.querySelectorAll('style[data-plugin="colorful-image-sizer"]').forEach((el) => {
          el.parentNode?.removeChild(el);
        });
      }
      styleEl = document.createElement("style");
      styleEl.setAttribute("data-plugin", "colorful-image-sizer");
      // Every thumbnail-compaction selector excludes descendants of the
      // fullscreen attachment lightbox, so the compact box (max-height,
      // min-height:0, flex-start alignment) never reaches the viewer that
      // relies on those same properties to center and size the full image.
      const thumbnailScope = `:not([role="dialog"] *):not([data-testid="attachment-lightbox"] *):not(${navigation} *)`;
      styleEl.textContent = `
        [role="button"]:has(> div[role="img"])${thumbnailScope},
        [role="button"]:has([role="img"])${thumbnailScope},
        div[role="img"]${thumbnailScope},
        [role="img"]${thumbnailScope} {
          max-width: 440px !important;
          max-height: 320px !important;
          margin-top: 0px !important;
          margin-bottom: 0px !important;
          margin-left: 0px !important;
          margin-right: auto !important;
          align-self: flex-start !important;
          border-radius: 8px !important;
          overflow: hidden !important;
        }

        :has(> [role="img"])${thumbnailScope} {
          min-height: 0px !important;
          margin-top: 0px !important;
          margin-bottom: 0px !important;
          align-items: flex-start !important;
          justify-content: flex-start !important;
        }

        :has(> [role="button"]:has([role="img"]))${thumbnailScope} {
          align-items: flex-start !important;
          justify-content: flex-start !important;
        }

        div[role="img"] img${thumbnailScope},
        [role="img"] img${thumbnailScope},
        [role="button"] img${thumbnailScope},
        a img${thumbnailScope},
        [role="link"] img${thumbnailScope} {
          max-width: 100% !important;
          max-height: 320px !important;
          width: auto !important;
          height: auto !important;
          border-radius: 8px !important;
          object-fit: contain !important;
        }

      `;
      head.appendChild(styleEl);
    } catch {
      // Ignore if DOM doesn't support style creation
    }
  }

  const restore: Array<() => void> = [];
  function setStyle({ style }: HTMLElement, key: string, value: string) {
    const previous = style.getPropertyValue(key);
    const priority = style.getPropertyPriority(key);
    style.setProperty(key, value, "important");
    restore.push(() => {
      if (style.getPropertyValue(key) === value && style.getPropertyPriority(key) === "important")
        style.setProperty(key, previous, priority);
    });
  }

  const applyImageSizing = (img: HTMLImageElement) => {
    if (
      img.closest?.(navigation) ||
      img.closest?.('[data-testid*="avatar"]') ||
      img.closest?.('[aria-label*="avatar"]') ||
      img.closest?.('[role="button"]') ||
      img.closest?.('[data-testid="attachment-lightbox"]') ||
      img.closest?.('[role="dialog"]')
    ) {
      return;
    }

    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh || nw <= 0 || nh <= 0) {
      return;
    }

    // Fit within a bounding box on both axes so tall portrait screenshots
    // (e.g. full-height phone captures) don't render at near-natural height
    // and blow out the compact activity feed's vertical rhythm.
    const MAX_WIDTH = 440;
    const MAX_HEIGHT = 320;
    const scale = Math.min(MAX_WIDTH / nw, MAX_HEIGHT / nh, 1);
    const targetWidth = Math.max(1, Math.round(nw * scale));

    let surface: HTMLElement | null = null;
    let frame: HTMLElement | null = null;

    if (img.parentElement?.parentElement?.getAttribute("role") === "img") {
      surface = img.parentElement.parentElement as HTMLElement;
      frame = surface.parentElement as HTMLElement;
    } else if (img.parentElement?.getAttribute("role") === "img") {
      surface = img.parentElement as HTMLElement;
      frame = surface.parentElement as HTMLElement;
    } else if (img.parentElement && img.parentElement !== document.body) {
      surface = img.parentElement as HTMLElement;
      frame = surface.parentElement as HTMLElement;
    }

    if (surface && surface !== document.body) {
      setStyle(surface, "width", `${targetWidth}px`);
      setStyle(surface, "max-width", "100%");
      setStyle(surface, "aspect-ratio", `${nw} / ${nh}`);
      setStyle(surface, "height", "auto");
      setStyle(surface, "border-radius", "8px");
      setStyle(surface, "overflow", "hidden");
      setStyle(surface, "align-self", "flex-start");
      setStyle(surface, "margin-top", "0px");
      setStyle(surface, "margin-bottom", "0px");
      setStyle(surface, "margin-left", "0px");
      setStyle(surface, "margin-right", "auto");

      if (frame && frame !== document.body) {
        setStyle(frame, "min-height", "0px");
        setStyle(frame, "align-items", "flex-start");
        setStyle(frame, "max-width", "100%");
        setStyle(frame, "align-self", "flex-start");
        setStyle(frame, "margin-top", "0px");
        setStyle(frame, "margin-bottom", "0px");
        setStyle(frame, "margin-left", "0px");
        setStyle(frame, "margin-right", "auto");

        const outer = frame.parentElement;
        if (outer && outer !== document.body) {
          setStyle(outer, "align-items", "flex-start");
          setStyle(outer, "justify-content", "flex-start");
        }
      }
    }

    const linkParent = img.closest?.('a, [role="link"]') as HTMLElement | null;
    if (linkParent && linkParent !== document.body) {
      setStyle(linkParent, "max-width", "100%");
      setStyle(linkParent, "align-self", "flex-start");
      setStyle(linkParent, "border-radius", "8px");
      setStyle(linkParent, "margin-top", "0px");
      setStyle(linkParent, "margin-bottom", "0px");
    }

    setStyle(img, "width", "100%");
    setStyle(img, "max-width", "100%");
    setStyle(img, "height", "auto");
    setStyle(img, "border-radius", "8px");
  };

  try {
    if (typeof document.querySelectorAll === "function") {
      document
        .querySelectorAll<HTMLImageElement>('div[role="img"] img, img')
        .forEach(applyImageSizing);
    }
  } catch {
    // Ignore query error in mock environments
  }

  return () => {
    for (const undo of restore.reverse()) undo();
    restore.length = 0;
    if (styleEl && styleEl.parentNode) {
      styleEl.parentNode.removeChild(styleEl);
    }
  };
}
