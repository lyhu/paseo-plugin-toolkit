import { Platform } from "react-native";
import { copyText } from "@getpaseo/plugin/client/ui";
import type { Element } from "../platform/web/dom-types";
import type { CatalogPullRequest } from "../workbench/catalog";
import { shortAge } from "../ui/sidebar/relative-time";
import { tr } from "../platform/i18n";

// 插件不依赖 DOM 类型库，这里只声明本模块用到的最小 Web 接口。
interface CardDocument {
  body: Element;
  createElement(tag: string): Element;
  createElementNS(namespace: string, tag: string): Element;
}
interface CardWindow {
  innerWidth: number;
  innerHeight: number;
  getComputedStyle(element: Element): { fontFamily?: string };
  requestAnimationFrame?(callback: () => void): number;
}
declare const document: CardDocument | undefined;
declare const window: CardWindow | undefined;

/** 悬停卡片展示的工作区摘要；没有值的字段整行不显示。 */
export interface WorkspaceSummary {
  name: string;
  /** 同名工作区的区分提示，例如 `api/main`。 */
  hint?: string;
  project: string;
  host: string;
  online: boolean;
  /** 标题右侧的会话状态胶囊（空闲时不显示）。 */
  status?: { label: string; color: string };
  branch?: string | null;
  aheadBehind?: { ahead: number; behind: number } | null;
  diffStat?: { additions: number; deletions: number } | null;
  isDirty?: boolean | null;
  worktreeSlug?: string;
  paseoWorktree?: boolean;
  path: string;
  pullRequest?: CatalogPullRequest | null;
  sessions: { total: number; running: number };
  createdAt?: string;
  lastActiveAt?: string;
}

export interface CardColors {
  surface: string;
  border: string;
  foreground: string;
  muted: string;
  success: string;
  warning: string;
  danger: string;
}

/** 值的组成片段：普通文本、等宽文本或带语义色的文本。 */
export interface CardPart {
  text: string;
  mono?: boolean;
  tone?: "muted" | "success" | "warning" | "danger";
  /** 悬停提示（完整值）。 */
  title?: string;
}
export interface CardRow {
  label: string;
  parts: CardPart[];
  /** 过长时保留末尾（路径）。 */
  keepEnd?: boolean;
  /** 值前显示复制按钮，点按复制该文本。 */
  copy?: { text: string; label: string };
  /** 允许换行并限制最多行数（如错误信息），默认单行。 */
  lines?: number;
}

/** 卡片渲染内容：标题行、副标题与若干信息段。 */
export interface CardContent {
  title: string;
  hint?: string;
  status?: { label: string; color: string };
  subtitle?: string;
  sections: CardRow[][];
}

/** 「3h 前」/「刚刚」。 */
export function agoText(value: string | undefined, now = Date.now()): string | undefined {
  const age = shortAge(value, now);
  if (!age) return undefined;
  return age === "now" ? tr("刚刚") : tr("{0} 前", { "0": age });
}

/** 创建时间：同年省略年份，例如 `12-20 14:32`。 */
export function formatCreated(value: string | undefined, now = Date.now()): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const prefix = date.getFullYear() === new Date(now).getFullYear() ? "" : `${date.getFullYear()}-`;
  return `${prefix}${day} ${time}`;
}

function prState(pr: CatalogPullRequest): string {
  if (pr.isMerged) return tr("已合并");
  if (pr.isDraft) return tr("草稿");
  const state = pr.state.toLowerCase();
  if (state === "open") return tr("打开中");
  if (state === "closed") return tr("已关闭");
  return pr.state;
}

/** 把摘要整理为卡片的两段信息行（Git 段、元信息段），便于独立测试。 */
export function summarySections(summary: WorkspaceSummary, now = Date.now()): CardRow[][] {
  const git: CardRow[] = [];
  if (summary.branch) {
    const parts: CardPart[] = [{ text: summary.branch, mono: true }];
    const ab = summary.aheadBehind;
    if (ab && (ab.ahead > 0 || ab.behind > 0))
      parts.push({ text: `↑${ab.ahead} ↓${ab.behind}`, tone: "muted" });
    const diff = summary.diffStat;
    if (diff && (diff.additions > 0 || diff.deletions > 0)) {
      parts.push({ text: `+${diff.additions}`, tone: "success" });
      parts.push({ text: `−${diff.deletions}`, tone: "danger" });
    } else if (summary.isDirty) {
      parts.push({ text: tr("有未提交改动"), tone: "muted" });
    }
    git.push({ label: tr("分支"), parts });
  }
  const pr = summary.pullRequest;
  if (pr) {
    const checks =
      pr.checksStatus === "success"
        ? { text: "✓ " + tr("检查通过"), tone: "success" as const }
        : pr.checksStatus === "failure"
          ? { text: "✕ " + tr("检查失败"), tone: "danger" as const }
          : pr.checksStatus === "pending"
            ? { text: tr("检查中"), tone: "muted" as const }
            : undefined;
    git.push({
      label: "PR",
      parts: [
        { text: `${pr.number ? `#${pr.number} ` : ""}${pr.title}` },
        { text: "· " + prState(pr), tone: "muted" },
        ...(checks ? [checks] : []),
      ],
    });
  }
  const kind = summary.paseoWorktree
    ? tr("Paseo 工作树")
    : summary.worktreeSlug
      ? tr("工作树")
      : summary.paseoWorktree === false
        ? tr("项目主目录")
        : undefined;
  if (kind) git.push({ label: tr("类型"), parts: [{ text: kind }] });
  if (summary.path)
    git.push({
      label: tr("路径"),
      parts: [{ text: summary.path, mono: true }],
      keepEnd: true,
      copy: { text: summary.path, label: tr("复制路径") },
    });

  const meta: CardRow[] = [];
  const { total, running } = summary.sessions;
  meta.push({
    label: tr("会话"),
    parts: [
      {
        text:
          total === 0
            ? tr("暂无会话")
            : running > 0
              ? tr("{0} 个 · {1} 个运行中", { "0": total, "1": running })
              : tr("{0} 个", { "0": total }),
      },
    ],
  });
  const created = formatCreated(summary.createdAt, now);
  if (created) {
    const ago = agoText(summary.createdAt, now);
    meta.push({ label: tr("创建"), parts: [{ text: ago ? `${created} · ${ago}` : created }] });
  }
  const last = agoText(summary.lastActiveAt, now);
  if (last) meta.push({ label: tr("最后交互"), parts: [{ text: last }] });
  return [git, meta].filter((section) => section.length > 0);
}

/** 工作区卡片内容。 */
export function workspaceContent(summary: WorkspaceSummary, now = Date.now()): CardContent {
  return {
    title: summary.name,
    hint: summary.hint,
    status: summary.status,
    subtitle: [summary.project, summary.host, ...(summary.online ? [] : [tr("离线")])].join(" · "),
    sections: summarySections(summary, now),
  };
}

/** 会话悬停卡片展示的摘要。 */
export interface SessionSummary {
  id: string;
  title: string;
  status?: { label: string; color: string };
  provider?: string;
  model?: string;
  thinking?: string;
  mode?: string;
  pendingPermissions?: number;
  lastError?: string;
  backgroundCount?: number;
  context?: { used: number; max: number };
  createdAt?: string;
  lastUserMessageAt?: string;
  lastActiveAt?: string;
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** 会话卡片内容：状态明细段（仅在有值时出现）与时间 / ID 段。 */
export function sessionContent(summary: SessionSummary, now = Date.now()): CardContent {
  const state: CardRow[] = [];
  if (summary.pendingPermissions)
    state.push({
      label: tr("待确认"),
      parts: [{ text: tr("{0} 个权限请求", { "0": summary.pendingPermissions }), tone: "warning" }],
    });
  if (summary.lastError)
    state.push({
      label: tr("错误"),
      parts: [{ text: summary.lastError, tone: "danger", title: summary.lastError }],
      lines: 2,
    });
  if (summary.backgroundCount)
    state.push({
      label: tr("后台任务"),
      parts: [{ text: tr("{0} 个", { "0": summary.backgroundCount }) }],
    });
  if (summary.context) {
    const { used, max } = summary.context;
    const percent = Math.min(100, Math.round((used / max) * 100));
    state.push({
      label: tr("上下文"),
      parts: [
        {
          text: tr("已用 {0}%", { "0": percent }),
          tone: percent >= 90 ? "danger" : percent >= 75 ? "warning" : undefined,
          title: tr("{0} / {1} tokens", { "0": used.toLocaleString(), "1": max.toLocaleString() }),
        },
      ],
    });
  }
  const meta: CardRow[] = [];
  const created = formatCreated(summary.createdAt, now);
  if (created) {
    const ago = agoText(summary.createdAt, now);
    meta.push({ label: tr("创建"), parts: [{ text: ago ? `${created} · ${ago}` : created }] });
  }
  const input = agoText(summary.lastUserMessageAt, now);
  if (input) meta.push({ label: tr("最后输入"), parts: [{ text: input }] });
  const updated = agoText(summary.lastActiveAt, now);
  if (updated) meta.push({ label: tr("最后更新"), parts: [{ text: updated }] });
  meta.push({
    label: "ID",
    parts: [{ text: summary.id.slice(0, 8), mono: true, title: summary.id }],
    copy: { text: summary.id, label: tr("复制 agentId") },
  });
  const subtitle = [
    summary.provider && capitalize(summary.provider),
    summary.model,
    summary.thinking && tr("思考 {0}", { "0": summary.thinking }),
    summary.mode,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    title: summary.title,
    status: summary.status,
    subtitle: subtitle || undefined,
    sections: [state, meta].filter((section) => section.length > 0),
  };
}

const WIDTH = 280;
const GAP = 8;
/** 卡片与悬停行右缘的间距。 */
const OFFSET = 6;
const SVG_NS = "http://www.w3.org/2000/svg";
/** Lucide copy / check 图标路径。 */
const COPY_ICON = [
  ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }],
] as const;
const CHECK_ICON = [["path", { d: "M20 6 9 17l-5-5" }]] as const;
const SHOW_DELAY = 400;
const HIDE_DELAY = 100;
/** 卡片刚隐藏后的这段时间内移到相邻行时立即显示，便于连续浏览。 */
const WARM_WINDOW = 300;
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/**
 * 项目树悬停摘要卡片（工作区、会话共用，仅 Web / 桌面端）。侧栏容器会裁剪溢出内容，且插件拿不到
 * react-dom portal，因此直接在 document.body 上挂一个固定定位的轻量浮层，紧贴悬停行右缘。
 */
export function createHoverCard(options?: {
  /** 设置页「悬停摘要卡片」开关；返回 false 时不再弹出卡片。 */
  isEnabled?: () => boolean;
}) {
  const supported =
    Platform.OS === "web" && typeof document !== "undefined" && typeof window !== "undefined";
  const getters = new Map<string, () => CardContent | null>();
  let colors: CardColors | null = null;
  let card: Element | null = null;
  let current: { key: string; anchor: Element } | null = null;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let hiddenAt = 0;

  const clearTimers = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    showTimer = hideTimer = undefined;
  };

  const el = (tag: string, parent: Element, style: Record<string, string>, text?: string) => {
    const child = document!.createElement(tag);
    Object.assign(child.style, style);
    if (text !== undefined) child.textContent = text;
    parent.appendChild(child);
    return child;
  };

  const toneColor = (tone: CardPart["tone"]) => {
    const map: Record<string, string> = {
      success: colors!.success,
      warning: colors!.warning,
      danger: colors!.danger,
      muted: colors!.muted,
    };
    return (tone && map[tone]) || colors!.foreground;
  };

  /** 小尺寸图标（Lucide 线性风格）。 */
  const drawIcon = (
    parent: Element,
    shapes: readonly (readonly [string, Readonly<Record<string, string>>])[],
  ) => {
    while (parent.firstElementChild) parent.firstElementChild.remove();
    const svg = document!.createElementNS(SVG_NS, "svg");
    for (const [name, value] of Object.entries({
      width: "12",
      height: "12",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    }))
      svg.setAttribute(name, value);
    for (const [tag, attrs] of shapes) {
      const shape = document!.createElementNS(SVG_NS, tag);
      for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value);
      svg.appendChild(shape);
    }
    parent.appendChild(svg);
  };

  const copyTimers = new Set<ReturnType<typeof setTimeout>>();
  /** 值前的复制按钮：点按后短暂变为对勾。 */
  const copyButton = (parent: Element, copy: NonNullable<CardRow["copy"]>) => {
    const button = el("button", parent, {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: "0",
      alignSelf: "center",
      width: "18px",
      height: "18px",
      padding: "0",
      border: "0",
      borderRadius: "4px",
      background: "transparent",
      color: colors!.muted,
      cursor: "pointer",
      transition: "color 120ms ease-out, background-color 120ms ease-out",
    });
    button.setAttribute("type", "button");
    button.setAttribute("aria-label", copy.label);
    button.setAttribute("title", copy.label);
    drawIcon(button, COPY_ICON);
    button.addEventListener("pointerenter", () => {
      button.style.color = colors!.foreground;
      button.style.background = colors!.border;
    });
    button.addEventListener("pointerleave", () => {
      button.style.color = colors!.muted;
      button.style.background = "transparent";
    });
    button.addEventListener("click", () => {
      void Promise.resolve(copyText(copy.text)).then(
        () => {
          drawIcon(button, CHECK_ICON);
          button.style.color = colors!.success;
          button.setAttribute("title", tr("已复制"));
          const timer = setTimeout(() => {
            copyTimers.delete(timer);
            drawIcon(button, COPY_ICON);
            button.style.color = colors!.muted;
            button.setAttribute("title", copy.label);
          }, 1200);
          copyTimers.add(timer);
        },
        () => undefined,
      );
    });
  };

  const render = (content: CardContent) => {
    if (!card || !colors) return;
    copyTimers.forEach(clearTimeout);
    copyTimers.clear();
    while (card.firstElementChild) card.firstElementChild.remove();
    const header = el("div", card, { display: "flex", alignItems: "center", gap: "8px" });
    const title = el("div", header, {
      flex: "1",
      minWidth: "0",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      fontSize: "13px",
      fontWeight: "600",
      color: colors.foreground,
    });
    title.textContent = content.title;
    title.setAttribute("title", content.title);
    if (content.hint)
      el("span", title, { fontWeight: "400", color: colors.muted }, " " + content.hint);
    const status = content.status;
    if (status) {
      const chip = el("div", header, {
        display: "flex",
        alignItems: "center",
        gap: "5px",
        flexShrink: "0",
        padding: "1px 8px",
        borderRadius: "999px",
        fontSize: "11px",
        lineHeight: "18px",
        color: status.color,
        background: status.color + "1f",
      });
      el("span", chip, {
        width: "6px",
        height: "6px",
        borderRadius: "6px",
        background: status.color,
      });
      el("span", chip, {}, status.label);
    }
    if (content.subtitle)
      el(
        "div",
        card,
        {
          marginTop: "2px",
          fontSize: "12px",
          color: colors.muted,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        },
        content.subtitle,
      );
    for (const section of content.sections) {
      el("div", card, { height: "1px", margin: "10px 0", background: colors.border });
      const list = el("div", card, { display: "flex", flexDirection: "column", gap: "5px" });
      for (const row of section) {
        const line = el("div", list, {
          display: "flex",
          alignItems: "baseline",
          gap: "8px",
          fontSize: "12px",
          lineHeight: "18px",
        });
        el("div", line, { width: "56px", flexShrink: "0", color: colors.muted }, row.label);
        const value = el("div", line, {
          flex: "1",
          minWidth: "0",
          display: "flex",
          alignItems: "baseline",
          flexWrap: "wrap",
          columnGap: "6px",
          justifyContent: "flex-end",
          textAlign: "right",
        });
        if (row.copy) copyButton(value, row.copy);
        row.parts.forEach((part, index) => {
          const clamp = Boolean(row.lines && row.lines > 1);
          const span = el("span", value, {
            color: toneColor(part.tone),
            fontVariantNumeric: "tabular-nums",
            whiteSpace: clamp ? "normal" : "nowrap",
            // 放不下时附加信息（领先 / 落后、行数）整体换到下一行，首段（如分支名）尽量完整显示。
            ...(index === 0
              ? { overflow: "hidden", textOverflow: "ellipsis", minWidth: "0", maxWidth: "100%" }
              : {}),
            ...(clamp
              ? {
                  display: "-webkit-box",
                  WebkitBoxOrient: "vertical",
                  WebkitLineClamp: String(row.lines),
                  textAlign: "left",
                  wordBreak: "break-word",
                }
              : {}),
            ...(index > 0 ? { flexShrink: "0" } : {}),
            ...(part.mono ? { fontFamily: MONO, fontSize: "11.5px" } : {}),
            // 路径过长时在开头省略，保留末尾的目录名。
            ...(row.keepEnd ? { direction: "rtl" } : {}),
          });
          span.textContent = row.keepEnd ? `\u200e${part.text}\u200e` : part.text;
          if (part.title || part.mono || row.keepEnd)
            span.setAttribute("title", part.title ?? part.text);
        });
      }
    }
  };

  const place = () => {
    if (!card || !current) return;
    const rect = current.anchor.getBoundingClientRect();
    const vw = window!.innerWidth;
    const vh = window!.innerHeight;
    // 紧贴悬停行右缘；右侧放不下时（侧栏在右边）改为紧贴左缘。
    let left = rect.right + OFFSET;
    if (left + WIDTH > vw - GAP) left = Math.max(GAP, rect.left - WIDTH - OFFSET);
    const height = card.getBoundingClientRect().height;
    const top = Math.max(GAP, Math.min(rect.top - 4, vh - height - GAP));
    Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
  };

  const show = () => {
    if (!supported || !current || !colors) return;
    if (options?.isEnabled?.() === false) return hide();
    const content = getters.get(current.key)?.();
    if (!content) return hide();
    const fresh = !card;
    if (!card) {
      card = document!.createElement("div");
      card.setAttribute("role", "tooltip");
      card.setAttribute("data-testid", "toolkit-hover-card");
      card.addEventListener("pointerenter", () => clearTimeout(hideTimer));
      card.addEventListener("pointerleave", () => leave());
      document!.body.appendChild(card);
    }
    Object.assign(card.style, {
      position: "fixed",
      zIndex: "10000",
      width: `${WIDTH}px`,
      boxSizing: "border-box",
      padding: "12px 14px",
      borderRadius: "10px",
      background: colors.surface,
      border: `1px solid ${colors.border}`,
      boxShadow: "0 10px 28px rgba(0,0,0,0.28), 0 2px 6px rgba(0,0,0,0.18)",
      color: colors.foreground,
      fontFamily: window!.getComputedStyle(current.anchor).fontFamily || "inherit",
      userSelect: "text",
      pointerEvents: "auto",
      transition: "opacity 120ms ease-out, transform 120ms ease-out",
    });
    render(content);
    place();
    if (fresh) {
      Object.assign(card.style, { opacity: "0", transform: "translateX(-2px)" });
      const reveal = () => {
        if (card) Object.assign(card.style, { opacity: "1", transform: "translateX(0)" });
      };
      if (window!.requestAnimationFrame) window!.requestAnimationFrame(reveal);
      else reveal();
    }
  };

  function hide() {
    clearTimers();
    if (card) {
      card.remove();
      card = null;
      hiddenAt = Date.now();
    }
    current = null;
  }

  function leave() {
    clearTimeout(showTimer);
    if (!card) {
      current = null;
      return;
    }
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, HIDE_DELAY);
  }

  return {
    /** 每次渲染更新主题色。 */
    setColors(next: CardColors) {
      colors = next;
    },
    /** 登记某一行的摘要读取函数（每次渲染覆盖为最新数据）。 */
    register(key: string, getter: () => CardContent | null) {
      getters.set(key, getter);
    },
    /** 指针进入工作区行：首次延迟显示；卡片已显示或刚隐藏时立即切换。 */
    enter(key: string, anchor: unknown) {
      if (!supported || !anchor) return;
      if (options?.isEnabled?.() === false) {
        hide();
        return;
      }
      clearTimers();
      current = { key, anchor: anchor as Element };
      if (card || Date.now() - hiddenAt < WARM_WINDOW) show();
      else showTimer = setTimeout(show, SHOW_DELAY);
    },
    leave,
    hide,
    /** 数据变化后刷新正在显示的卡片。 */
    refresh() {
      if (card && current) show();
    },
    get visibleKey() {
      return card ? (current?.key ?? null) : null;
    },
  };
}

export type HoverCard = ReturnType<typeof createHoverCard>;
