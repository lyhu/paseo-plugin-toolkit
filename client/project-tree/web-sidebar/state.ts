import type { Element } from "../../platform/web/dom-types";
import type { RenderProjectSidebarOptions } from "./types";

export interface RenderedWorkspace {
  context: string;
  key: string;
  elements: Element[];
  cleanups: Array<() => void>;
  binding?: WorkspaceBinding;
}

export interface WorkspaceBinding {
  expected: string;
  attach(source?: Element): void;
}

export interface SidebarRenderState {
  options: RenderProjectSidebarOptions;
  rows: Map<string, RenderedWorkspace>;
  refreshPending?: boolean;
  menuOwnerId?: string;
  scrollBody?: Element;
  styleElement?: Element;
  activeHoverCard?: (() => void) | null;
}

/** 单一容器级状态，统一管理原 5 个分散 WeakMap 的生命周期，确保 restore() 一次性释放。 */
export interface SidebarMountState {
  menuCleanup?: () => void;
  workspaceCleanups: Array<() => void>;
  workspaceBindings: WorkspaceBinding[];
  workspaceRowIndex?: ReadonlyMap<string, Element>;
  renderState?: SidebarRenderState;
}

const mountStates = new WeakMap<Element, SidebarMountState>();

export function getSidebarMountState(container: Element): SidebarMountState {
  let state = mountStates.get(container);
  if (!state) {
    state = {
      workspaceCleanups: [],
      workspaceBindings: [],
    };
    mountStates.set(container, state);
  }
  return state;
}

export function peekSidebarMountState(container: Element): SidebarMountState | undefined {
  return mountStates.get(container);
}

export function deleteSidebarMountState(container: Element): void {
  const state = mountStates.get(container);
  if (!state) return;
  for (const cleanup of state.workspaceCleanups) cleanup();
  state.workspaceCleanups = [];
  state.workspaceBindings = [];
  state.workspaceRowIndex = undefined;
  state.renderState = undefined;
  // 须在清空 state.menuCleanup 之前调用，否则 menu.ts 的身份守卫会提前跳过 DOM 移除。
  const menuCleanup = state.menuCleanup;
  menuCleanup?.();
  state.menuCleanup = undefined;
  mountStates.delete(container);
}
