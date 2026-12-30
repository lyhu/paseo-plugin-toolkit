const MESSAGE_CONTAINER_SELECTORS = [
  '[data-testid="assistant-message"]',
  '[data-testid="user-message"]',
  '[data-testid="folded-activity-group"]',
] as const;

const MESSAGE_CONTAINER_QUERY = MESSAGE_CONTAINER_SELECTORS.join(", ");
const EXCLUDED_ANCESTOR_SELECTOR =
  '[data-testid="toolkit-navigation"], [data-testid*="avatar"], [aria-label*="avatar"], [role="button"], [data-testid="attachment-lightbox"], [role="dialog"]';

interface SavedStyleEntry {
  value: string;
  priority: string;
  applied: string;
}

interface WeakRefLike<T extends object> {
  deref(): T | undefined;
}

type WeakRefCtor = new <T extends object>(target: T) => WeakRefLike<T>;

function getWeakRefCtor(): WeakRefCtor | undefined {
  return typeof WeakRef === "function" ? (WeakRef as unknown as WeakRefCtor) : undefined;
}

/**
 * 对话消息容器内图片自然尺寸约束。
 * - CSS 规则严格限定在消息容器内，避免影响导航栏、侧栏或弹窗等全局元素；
 * - 使用 WeakMap + WeakRef 保存原始样式，防止已脱离文档的 DOM 被闭包强引用导致内存泄漏；
 * - 通过 MutationObserver 与图片 load 事件覆盖动态新增/延迟加载的图片。
 */
export function setupNaturalImageSizing(): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  const navigation = '[data-testid="toolkit-navigation"]';
  const head = document.head || document.body;
  let styleEl: HTMLElement | null = null;
  if (head && typeof document.createElement === "function") {
    try {
      if (typeof document.querySelectorAll === "function") {
        document.querySelectorAll('style[data-plugin="colorful-image-sizer"]').forEach((el) => {
          el.parentNode?.removeChild(el);
        });
      }
      styleEl = document.createElement("style");
      styleEl.setAttribute("data-plugin", "colorful-image-sizer");
      const thumbnailExclusion = `:not([role="dialog"] *):not([data-testid="attachment-lightbox"] *):not(${navigation} *)`;
      const rules = MESSAGE_CONTAINER_SELECTORS.map(
        (scope) => `
        ${scope} [role="button"]:has(> div[role="img"])${thumbnailExclusion},
        ${scope} [role="button"]:has([role="img"])${thumbnailExclusion},
        ${scope} div[role="img"]${thumbnailExclusion},
        ${scope} [role="img"]${thumbnailExclusion} {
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

        ${scope} :has(> [role="img"])${thumbnailExclusion} {
          min-height: 0px !important;
          margin-top: 0px !important;
          margin-bottom: 0px !important;
          align-items: flex-start !important;
          justify-content: flex-start !important;
        }

        ${scope} :has(> [role="button"]:has([role="img"]))${thumbnailExclusion} {
          align-items: flex-start !important;
          justify-content: flex-start !important;
        }

        ${scope} div[role="img"] img${thumbnailExclusion},
        ${scope} [role="img"] img${thumbnailExclusion},
        ${scope} [role="button"] img${thumbnailExclusion},
        ${scope} a img${thumbnailExclusion},
        ${scope} [role="link"] img${thumbnailExclusion} {
          max-width: 100% !important;
          max-height: 320px !important;
          width: auto !important;
          height: auto !important;
          border-radius: 8px !important;
          object-fit: contain !important;
        }
      `,
      ).join("\n");
      styleEl.textContent = rules;
      head.appendChild(styleEl);
    } catch {
      // 忽略测试桩或受限环境下的样式注入失败。
    }
  }

  const savedStyles = new WeakMap<HTMLElement, Map<string, SavedStyleEntry>>();
  const WeakRefImpl = getWeakRefCtor();
  const trackedWeakRefs = new Set<WeakRefLike<HTMLElement>>();
  const trackedFallback = new Set<HTMLElement>();
  const sizedImages = new WeakSet<HTMLImageElement>();
  const pendingLoadCleanup = new Map<HTMLImageElement, () => void>();
  let disposed = false;

  function pruneDisconnectedFallback(): void {
    for (const el of trackedFallback) {
      if ((el as { isConnected?: boolean }).isConnected === false) {
        trackedFallback.delete(el);
      }
    }
  }

  // WeakRef 本身不会被回收：集合增长到上次清理后的两倍时，清掉已失效的引用（摊还 O(1)）。
  let weakRefPruneAt = 256;
  function pruneWeakRefs(): void {
    if (trackedWeakRefs.size < weakRefPruneAt) return;
    for (const ref of trackedWeakRefs) if (ref.deref() === undefined) trackedWeakRefs.delete(ref);
    weakRefPruneAt = Math.max(256, trackedWeakRefs.size * 2);
  }

  // 未加载完就被移出文档的图片不应被监听闭包永久持有。
  let pendingPruneAt = 64;
  function prunePendingLoads(): void {
    if (pendingLoadCleanup.size < pendingPruneAt) return;
    for (const [img, removeLoad] of pendingLoadCleanup)
      if ((img as { isConnected?: boolean }).isConnected === false) {
        removeLoad();
        pendingLoadCleanup.delete(img);
      }
    pendingPruneAt = Math.max(64, pendingLoadCleanup.size * 2);
  }

  function setStyle(el: HTMLElement, key: string, value: string): void {
    let entries = savedStyles.get(el);
    if (!entries) {
      entries = new Map();
      savedStyles.set(el, entries);
      if (WeakRefImpl) {
        pruneWeakRefs();
        trackedWeakRefs.add(new WeakRefImpl(el));
      } else {
        pruneDisconnectedFallback();
        trackedFallback.add(el);
      }
    }
    if (!entries.has(key)) {
      entries.set(key, {
        value: el.style.getPropertyValue(key),
        priority: el.style.getPropertyPriority(key),
        applied: value,
      });
    } else {
      entries.get(key)!.applied = value;
    }
    el.style.setProperty(key, value, "important");
  }

  function isInsideMessageContainer(img: HTMLImageElement): boolean {
    if (typeof img.closest !== "function") return false;
    return img.closest(MESSAGE_CONTAINER_QUERY) != null;
  }

  function applyImageSizing(img: HTMLImageElement): void {
    if (disposed || sizedImages.has(img)) return;
    if (!isInsideMessageContainer(img)) return;
    if (img.closest?.(EXCLUDED_ANCESTOR_SELECTOR)) return;

    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh || nw <= 0 || nh <= 0) {
      if (
        !img.complete &&
        typeof img.addEventListener === "function" &&
        !pendingLoadCleanup.has(img)
      ) {
        const onSettled = () => {
          img.removeEventListener?.("load", onLoad);
          img.removeEventListener?.("error", onError);
          pendingLoadCleanup.delete(img);
        };
        const onLoad = () => {
          onSettled();
          applyImageSizing(img);
        };
        // 加载失败不会触发 load，必须同时监听 error，否则条目永远留在 Map 中。
        const onError = () => onSettled();
        prunePendingLoads();
        img.addEventListener("load", onLoad, { once: true });
        img.addEventListener("error", onError, { once: true });
        pendingLoadCleanup.set(img, () => {
          img.removeEventListener?.("load", onLoad);
          img.removeEventListener?.("error", onError);
        });
      }
      return;
    }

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
    sizedImages.add(img);
  }

  function hasPossibleImageChild(candidate: Partial<HTMLImageElement & ParentNode>): boolean {
    if (candidate.firstElementChild === null) return false;
    if (candidate.firstElementChild !== undefined) return true;
    return Boolean(candidate.firstChild);
  }

  function scanRoot(root: ParentNode | Node): void {
    if (root.nodeType !== 1) return;
    const candidate = root as Partial<HTMLImageElement & ParentNode>;
    if (candidate.tagName === "IMG") {
      applyImageSizing(candidate as HTMLImageElement);
      return;
    }
    if (!hasPossibleImageChild(candidate)) return;
    if (typeof candidate.querySelectorAll === "function") {
      try {
        candidate.querySelectorAll<HTMLImageElement>("img").forEach(applyImageSizing);
      } catch {
        // 忽略受限环境查询异常。
      }
    }
  }

  try {
    if (typeof document.querySelectorAll === "function") {
      const selector = MESSAGE_CONTAINER_SELECTORS.map((scope) => `${scope} img`).join(", ");
      document.querySelectorAll<HTMLImageElement>(selector).forEach(applyImageSizing);
    }
  } catch {
    // 忽略 mock 环境查询异常。
  }

  let observer: MutationObserver | null = null;
  const pendingNodes = new Set<Node>();
  let scheduledFrame: number | null = null;
  let scheduledMicrotask = false;

  function flushPending(): void {
    scheduledFrame = null;
    scheduledMicrotask = false;
    if (disposed || pendingNodes.size === 0) {
      pendingNodes.clear();
      return;
    }
    const batch = Array.from(pendingNodes);
    pendingNodes.clear();
    for (const node of batch) scanRoot(node);
  }

  function scheduleFlush(): void {
    if (disposed || scheduledFrame !== null || scheduledMicrotask) return;
    if (typeof requestAnimationFrame === "function") {
      scheduledFrame = requestAnimationFrame(flushPending);
    } else {
      scheduledMicrotask = true;
      queueMicrotask(flushPending);
    }
  }

  if (typeof MutationObserver === "function" && document.body) {
    try {
      observer = new MutationObserver((mutations) => {
        if (disposed) return;
        let queued = false;
        for (const mutation of mutations) {
          if (mutation.type !== "childList") continue;
          mutation.addedNodes.forEach((node) => {
            if (node.nodeType !== 1) return;
            const candidate = node as Partial<HTMLImageElement & ParentNode>;
            if (candidate.tagName !== "IMG" && !hasPossibleImageChild(candidate)) return;
            pendingNodes.add(node);
            queued = true;
          });
        }
        if (queued) scheduleFlush();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    } catch {
      observer = null;
    }
  }

  function restoreElementStyles(el: HTMLElement | undefined): void {
    if (!el) return;
    const entries = savedStyles.get(el);
    if (!entries) return;
    for (const [key, entry] of entries) {
      if (
        el.style.getPropertyValue(key) === entry.applied &&
        el.style.getPropertyPriority(key) === "important"
      ) {
        el.style.setProperty(key, entry.value, entry.priority);
      }
    }
    savedStyles.delete(el);
  }

  return () => {
    if (disposed) return;
    disposed = true;
    observer?.disconnect();
    observer = null;
    if (scheduledFrame !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(scheduledFrame);
    }
    scheduledFrame = null;
    scheduledMicrotask = false;
    pendingNodes.clear();

    for (const removeLoad of pendingLoadCleanup.values()) removeLoad();
    pendingLoadCleanup.clear();

    for (const ref of trackedWeakRefs) {
      restoreElementStyles(ref.deref());
    }
    trackedWeakRefs.clear();

    for (const el of trackedFallback) {
      restoreElementStyles(el);
    }
    trackedFallback.clear();

    if (styleEl && styleEl.parentNode) {
      styleEl.parentNode.removeChild(styleEl);
    }
  };
}
