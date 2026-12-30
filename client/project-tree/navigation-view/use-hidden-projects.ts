import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogSnapshot } from "../../workbench/catalog";
import type { WorkbenchModel } from "../../workbench/types";
import { hiddenProjectRecords } from "../navigation";

/** 管理侧栏底部的「已隐藏的项目」展开、恢复与失效记录清除状态。 */
export function useHiddenProjects(snapshot: CatalogSnapshot, model: WorkbenchModel) {
  const [showHidden, setShowHidden] = useState(false);
  const [restoringProject, setRestoringProject] = useState(false);
  const [restoreError, setRestoreError] = useState(false);
  const restoringRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const hiddenRecords = useMemo(
    () => hiddenProjectRecords(snapshot, model.projects, model.preferences.hiddenProjects ?? []),
    [snapshot, model.projects, model.preferences.hiddenProjects],
  );
  const hiddenKeys = useMemo(() => new Set(hiddenRecords.values()), [hiddenRecords]);
  const hiddenProjects = useMemo(
    () => model.projects.filter((project) => !project.system && hiddenKeys.has(project.id)),
    [model.projects, hiddenKeys],
  );
  const staleHiddenKeys = useMemo(() => {
    const known = new Set(model.projects.map((project) => project.id));
    return [...hiddenKeys].filter((key) => !known.has(key));
  }, [model.projects, hiddenKeys]);
  const hiddenCount = hiddenProjects.length + staleHiddenKeys.length;

  const restoreProject = async (id: string) => {
    if (!model.editable || restoringRef.current) return;
    restoringRef.current = true;
    setRestoringProject(true);
    setRestoreError(false);
    try {
      await model.savePreferences({
        hiddenProjects: [...hiddenRecords.keys()].filter((key) => hiddenRecords.get(key) !== id),
      });
    } catch {
      if (aliveRef.current) setRestoreError(true);
    } finally {
      restoringRef.current = false;
      if (aliveRef.current) setRestoringProject(false);
    }
  };

  return {
    showHidden,
    setShowHidden,
    restoringProject,
    restoreError,
    hiddenKeys,
    hiddenProjects,
    staleHiddenKeys,
    hiddenCount,
    restoreProject,
  };
}
