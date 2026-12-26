import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { skillInputSchema, type WorkbenchSkill } from "../../shared/workbench/ai";

const builtins = [
  {
    slug: "workbench-planning",
    name: "Workbench planning",
    description: "Turn a request into a reviewable creation plan.",
    content:
      "Read workbench context, clarify the target host and directory, then call prepare_creation. Only the user can confirm execution in Workbench. Never claim a resource exists before get_creation_result confirms completion.",
  },
  {
    slug: "workbench-memory",
    name: "Workbench memory",
    description: "Use personal context without silently rewriting it.",
    content:
      "Read personal memory through read_context when relevant. Suggest corrections to the user; do not overwrite personal memory without an explicit request.",
  },
  {
    slug: "workbench-review",
    name: "Workbench review",
    description: "Review the result of a Workbench creation request.",
    content:
      "Use get_creation_result to check the real operation status. Report partial completion and unknown outcomes accurately. Never retry an uncertain creation automatically.",
  },
];

/** 64KB 正文 + 前置元数据（名称、描述）的宽松上限；UTF-8 中文每字最多 3 字节。 */
const MAX_SKILL_FILE_BYTES = 64_000 * 3 + 8 * 1024;

function frontmatterText(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "string" ? parsed : value;
  } catch {
    return value;
  }
}

export function createSkillStore(root: string) {
  const enabledRoot = join(root, ".agents", "skills");
  const disabledRoot = join(root, ".toolkit", "disabled-skills");
  /** 按目录与文件的 lstat 签名缓存解析结果：工作台定时轮询时，内容未变时不再读正文。 */
  const parsed = new Map<string, { signature: string; skill: WorkbenchSkill | null }>();
  function safe(path: string) {
    let current = path;
    while (current !== dirname(root)) {
      try {
        if (lstatSync(current).isSymbolicLink()) throw new Error("技能目录不能是符号链接");
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
      }
      if (current === root) break;
      current = dirname(current);
    }
  }
  function signature(path: string) {
    const stat = lstatSync(path, { bigint: true });
    return `${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}:${stat.isSymbolicLink()}`;
  }
  function list(): WorkbenchSkill[] {
    const seen = new Set<string>();
    const result = [
      [enabledRoot, true],
      [disabledRoot, false],
    ].flatMap(([base, enabled]) => {
      safe(String(base));
      if (!existsSync(String(base))) return [];
      return readdirSync(String(base)).flatMap((slug) => {
        if (!skillInputSchema.shape.slug.safeParse(slug).success) return [];
        const directory = join(String(base), slug);
        const path = join(directory, "SKILL.md");
        let stamp: string;
        try {
          // 目录与文件本身都纳入签名：替换成符号链接会改变签名，从而重新校验。
          stamp = `${enabled}|${signature(directory)}|${signature(path)}`;
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
          throw error;
        }
        seen.add(path);
        const cached = parsed.get(path);
        if (cached && cached.signature === stamp) return cached.skill ? [{ ...cached.skill }] : [];
        safe(path);
        const skill = readSkill(path, slug, Boolean(enabled));
        parsed.set(path, { signature: stamp, skill });
        return skill ? [{ ...skill }] : [];
      });
    });
    for (const path of parsed.keys()) if (!seen.has(path)) parsed.delete(path);
    return result;
  }
  function readSkill(path: string, slug: string, enabled: boolean): WorkbenchSkill | null {
    // 正文上限 64KB；远超过上限的文件无论如何都会被拒绝，不必整个读入内存。
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_SKILL_FILE_BYTES) return null;
    const source = readFileSync(path, "utf8");
    const match = /^---\nname: (.+)\ndescription: (.+)\n---\n([\s\S]*)$/.exec(source);
    const result = skillInputSchema.safeParse({
      slug,
      name: match ? frontmatterText(match[1]) : slug,
      description: match ? frontmatterText(match[2]) : "本地技能",
      content: match ? match[3].trim() : source,
    });
    return result.success
      ? {
          ...result.data,
          enabled,
          builtin: builtins.some((item) => item.slug === slug),
          path,
          loadStatus: "new-session-required" as const,
        }
      : null;
  }
  function save(input: unknown, exclusive = false) {
    const skill = skillInputSchema.parse(input);
    const current = !exclusive ? list().find((item) => item.slug === skill.slug) : undefined;
    const path = current?.path ?? join(enabledRoot, skill.slug, "SKILL.md");
    safe(path);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(
      path,
      `---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.content}\n`,
      { flag: exclusive ? "wx" : "w", mode: 0o600 },
    );
  }
  return {
    list,
    save,
    initialize() {
      for (const skill of builtins) {
        const existing = [enabledRoot, disabledRoot].filter((base) => {
          const path = join(base, skill.slug, "SKILL.md");
          safe(path);
          return existsSync(path);
        });
        if (!existing.length) {
          try {
            save(skill, true);
            continue;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            existing.push(enabledRoot);
          }
        }
        for (const base of existing) {
          const path = join(base, skill.slug, "SKILL.md");
          safe(path);
          if (!readSkill(path, skill.slug, base === enabledRoot))
            throw new Error("已有技能无法加载，请检查格式和长度：" + path);
        }
      }
    },
    toggle(slug: string, enabled: boolean) {
      const skill = list().find((item) => item.slug === slug);
      if (!skill) throw new Error("找不到技能");
      if (skill.enabled === enabled) return;
      const destination = join(enabled ? enabledRoot : disabledRoot, slug);
      safe(destination);
      if (existsSync(destination)) throw new Error("目标技能目录已存在");
      mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
      renameSync(dirname(skill.path), destination);
    },
  };
}
