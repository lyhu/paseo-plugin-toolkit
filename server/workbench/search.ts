import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import type { PaseoApi, PaseoAgentTimelineHandle } from "../platform/paseo/types";
import { TimelineWalkError, walkTimelineBackwards } from "../platform/paseo/timeline";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { backgroundPaseo } from "../platform/paseo/host-client";
import { paseoHome } from "../platform/storage/paths";
import { fileStatStamp, writePrivateJsonFile } from "../platform/storage/revisioned-json";
import {
  searchHitSchema,
  searchSessionSchema,
  readSearchStatus,
  indexWorkbenchSession,
  cancelWorkbenchIndex,
  clearWorkbenchIndex,
  searchWorkbenchHistory,
  type SearchSession,
  type SearchHit,
  type IndexStatus,
} from "../../shared/workbench/search";
const documentSchema = z.object({
  session: searchSessionSchema,
  hits: z.array(searchHitSchema),
  indexedAt: z.string(),
});
type Identity = Pick<SearchSession, "serverId" | "agentId" | "workspaceId">;
const key = (s: Pick<SearchSession, "serverId" | "agentId">) =>
  JSON.stringify([s.serverId, s.agentId]);
const normalize = (s: string) => s.normalize("NFKC").toLocaleLowerCase();
/** 搜索空闲这么久之后释放内存里的全文，只保留元数据；下次搜索再从分片按需加载。 */
const IDLE_UNLOAD_MS = 2 * 60_000;
/**
 * 一个会话分片的列式全文：不建倒排表（逐字符三元组的 Set 约占文本 10 倍内存），
 * 改为对归一化文本线性 `includes` 扫描。归一化结果与原文相同时不另存副本；
 * 重复的 epoch/indexedAt 字符串共用同一引用。
 */
interface Columns {
  texts: string[];
  normalized: Array<string | undefined>;
  seqs: Float64Array;
  epochs: string[];
  indexedAts: string[];
}
interface IndexedDocument {
  session: SearchSession;
  indexedAt: string;
  count: number;
  file: string;
  stamp: string;
  columns: Columns | null;
}
function toColumns(hits: SearchHit[]): Columns {
  const columns: Columns = {
    texts: [],
    normalized: [],
    seqs: new Float64Array(hits.length),
    epochs: [],
    indexedAts: [],
  };
  let epoch = "",
    indexedAt = "";
  hits.forEach((hit, i) => {
    const folded = normalize(hit.text);
    columns.texts.push(hit.text);
    columns.normalized.push(folded === hit.text ? undefined : folded);
    columns.seqs[i] = hit.seq;
    if (hit.epoch !== epoch) epoch = hit.epoch;
    if (hit.indexedAt !== indexedAt) indexedAt = hit.indexedAt;
    columns.epochs.push(epoch);
    columns.indexedAts.push(indexedAt);
  });
  return columns;
}
export function createHistoryIndex(home = paseoHome()) {
  const directory = join(home, "toolkit", "workbench", "search");
  const documents = new Map<string, IndexedDocument>();
  const errors = new Map<string, IndexStatus>();
  let loaded = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  function parseFile(file: string) {
    const doc = documentSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    if (
      filename(doc.session) !== file ||
      doc.hits.some(
        (hit) =>
          hit.serverId !== doc.session.serverId ||
          hit.agentId !== doc.session.agentId ||
          hit.workspaceId !== doc.session.workspaceId,
      )
    )
      throw new Error("索引与会话归属不符。");
    return doc;
  }
  function ensureLoaded() {
    if (loaded) return;
    loaded = true;
    if (!existsSync(directory)) return;
    for (const name of readdirSync(directory).filter((x) => /^[a-f0-9]{64}\.json$/.test(x))) {
      const file = join(directory, name);
      try {
        const doc = parseFile(file);
        documents.set(key(doc.session), {
          session: doc.session,
          indexedAt: doc.indexedAt,
          count: doc.hits.length,
          file,
          stamp: fileStatStamp(file),
          columns: toColumns(doc.hits),
        });
      } catch {
        errors.set(name, {
          serverId: "unknown",
          agentId: name,
          workspaceId: "unknown",
          title: "损坏的索引分片",
          status: "failed",
          count: 0,
          error: "索引损坏；原文件已保留，请清除并重新索引。",
        });
      }
    }
    scheduleUnload();
  }
  /** 全文只在搜索活跃期间常驻；空闲后释放，状态查询只依赖元数据。 */
  function scheduleUnload() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      for (const doc of documents.values()) doc.columns = null;
    }, IDLE_UNLOAD_MS);
    idleTimer.unref?.();
  }
  function invalidate(doc: IndexedDocument) {
    documents.delete(key(doc.session));
    errors.set(basename(doc.file), {
      ...doc.session,
      status: "failed",
      count: 0,
      error: "索引分片失效，请重新索引。",
    });
  }
  function columnsOf(doc: IndexedDocument): Columns | null {
    if (doc.columns) return doc.columns;
    try {
      const parsed = parseFile(doc.file);
      doc.stamp = fileStatStamp(doc.file);
      doc.columns = toColumns(parsed.hits);
      doc.count = parsed.hits.length;
      doc.indexedAt = parsed.indexedAt;
      doc.session = parsed.session;
      return doc.columns;
    } catch {
      invalidate(doc);
      return null;
    }
  }
  const filename = (session: Identity) =>
    join(directory, createHash("sha256").update(key(session)).digest("hex") + ".json");
  return {
    replace(session: SearchSession, entries: SearchHit[]) {
      ensureLoaded();
      const document = documentSchema.parse({
        session,
        hits: entries,
        indexedAt: new Date().toISOString(),
      });
      const file = filename(session);
      writePrivateJsonFile(file, document);
      errors.delete(basename(file));
      documents.set(key(session), {
        session: document.session,
        indexedAt: document.indexedAt,
        count: document.hits.length,
        file,
        stamp: fileStatStamp(file),
        columns: toColumns(document.hits),
      });
      scheduleUnload();
    },
    remove(session: Identity) {
      ensureLoaded();
      if (
        session.serverId === "unknown" &&
        session.workspaceId === "unknown" &&
        errors.get(session.agentId)?.serverId === "unknown" &&
        /^[a-f0-9]{64}\.json$/.test(session.agentId)
      ) {
        const file = join(directory, session.agentId);
        if (existsSync(file)) unlinkSync(file);
        errors.delete(session.agentId);
        return;
      }
      const file = filename(session);
      const original = documents.get(key(session))?.session ?? errors.get(basename(file));
      if (
        !original ||
        original.workspaceId !== session.workspaceId ||
        key(original) !== key(session)
      )
        return;
      if (existsSync(file)) unlinkSync(file);
      documents.delete(key(session));
      errors.delete(basename(file));
    },
    statuses(): IndexStatus[] {
      ensureLoaded();
      for (const doc of documents.values()) {
        if (doc.columns) continue;
        try {
          if (fileStatStamp(doc.file) !== doc.stamp && columnsOf(doc)) scheduleUnload();
        } catch {
          invalidate(doc);
        }
      }
      return [
        ...[...documents.values()].map((d) => ({
          ...d.session,
          status: "ready" as const,
          count: d.count,
          indexedAt: d.indexedAt,
        })),
        ...errors.values(),
      ];
    },
    search(query: string, serverId?: string, limit = 30) {
      ensureLoaded();
      const q = normalize(query);
      const matches: Array<{ doc: IndexedDocument; columns: Columns; i: number }> = [];
      for (const doc of documents.values()) {
        if (serverId && doc.session.serverId !== serverId) continue;
        const columns = columnsOf(doc);
        if (!columns) continue;
        const { texts, normalized } = columns;
        for (let i = 0; i < texts.length; i++)
          if ((normalized[i] ?? texts[i]!).includes(q)) matches.push({ doc, columns, i });
      }
      scheduleUnload();
      return matches
        .sort(
          (a, b) =>
            b.columns.indexedAts[b.i]!.localeCompare(a.columns.indexedAts[a.i]!) ||
            b.columns.seqs[b.i]! - a.columns.seqs[a.i]!,
        )
        .slice(0, limit)
        .map(
          ({ doc, columns, i }): SearchHit => ({
            ...doc.session,
            text: columns.texts[i]!,
            seq: columns.seqs[i]!,
            epoch: columns.epochs[i]!,
            indexedAt: columns.indexedAts[i]!,
          }),
        );
    },
    /** 释放全文与空闲定时器（插件卸载时调用）。 */
    dispose() {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = undefined;
      for (const doc of documents.values()) doc.columns = null;
    },
  };
}
export async function collectSessionHistory(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  session: SearchSession,
  signal: AbortSignal,
  onProgress: (count: number) => void = () => {},
): Promise<SearchHit[]> {
  const hits = new Map<number, SearchHit>();
  const indexedAt = new Date().toISOString();
  let characters = 0;
  try {
    await walkTimelineBackwards(timeline, { signal, limit: 100, freezeTail: false }, (page) => {
      for (const entry of page.entries) {
        const item = entry.item;
        if (item.type !== "user_message" && item.type !== "assistant_message") continue;
        const text = item.text.trim();
        if (text) {
          characters += text.length - (hits.get(entry.seqStart)?.text.length ?? 0);
          if (characters > 16_000_000)
            throw new Error("该会话超过单次一千六百万字符预算；尚未替换已有索引。");
          hits.set(entry.seqStart, {
            ...session,
            text,
            seq: entry.seqStart,
            epoch: page.epoch,
            indexedAt,
          });
        }
      }
      if (hits.size > 10000) throw new Error("该会话超过单次一万条文本预算；尚未替换已有索引。");
      onProgress(hits.size);
    });
  } catch (error) {
    if (error instanceof TimelineWalkError) {
      if (error.code === "canceled") throw new Error("索引已取消");
      if (error.code === "noProgress") throw new Error("历史分页没有前进。");
      if (error.code === "incomplete") throw new Error("历史已改变或存在缺页，请重新索引。");
      throw error.cause ?? error;
    }
    throw error;
  }
  return [...hits.values()];
}
export function createIndexJobs(
  index: ReturnType<typeof createHistoryIndex>,
  acquire: (serverId: string) => Promise<PaseoApi>,
) {
  const jobs = new Map<string, { state: IndexStatus; abort: AbortController }>();
  const queue: Array<{
    session: SearchSession;
    job: { state: IndexStatus; abort: AbortController };
  }> = [];
  const activeHosts = new Set<string>();
  let active = 0,
    disposed = false;
  function pump() {
    if (disposed) return;
    for (let i = 0; i < queue.length && active < 2; ) {
      const entry = queue[i]!;
      if (activeHosts.has(entry.session.serverId)) {
        i++;
        continue;
      }
      queue.splice(i, 1);
      if (entry.job.abort.signal.aborted) continue;
      active++;
      activeHosts.add(entry.session.serverId);
      void run(entry).finally(() => {
        active--;
        activeHosts.delete(entry.session.serverId);
        pump();
      });
    }
  }
  async function run({
    session,
    job,
  }: {
    session: SearchSession;
    job: { state: IndexStatus; abort: AbortController };
  }) {
    let api: PaseoApi | undefined;
    try {
      job.state.status = "indexing";
      api = await acquire(session.serverId);
      if (job.abort.signal.aborted) return;
      const agent = api.agents.ref(session.agentId);
      const snapshot = await agent.refresh();
      if (job.abort.signal.aborted) return;
      if (
        snapshot?.agent.id !== session.agentId ||
        snapshot.agent.workspaceId !== session.workspaceId
      )
        throw new Error("会话工作区归属已改变，请刷新后重试。");
      const result = await collectSessionHistory(
        agent.timeline,
        session,
        job.abort.signal,
        (count) => {
          job.state.count = count;
        },
      );
      if (job.abort.signal.aborted) return;
      index.replace(session, result);
      // 已完成任务以分片状态为准，避免旧成功记录遮住后续损坏。
      jobs.delete(key(session));
    } catch (error) {
      job.state.status = job.abort.signal.aborted ? "cancelled" : "failed";
      job.state.error = error instanceof Error ? error.message : String(error);
    } finally {
      try {
        await api?.dispose();
      } catch (error) {
        // 释放连接异常仅记录日志，不覆盖已完成的成功态或原始业务错误。
        console.warn(`[toolkit] 释放索引连接失败 (${session.serverId}):`, error);
      }
    }
  }
  return {
    start(session: SearchSession) {
      const old = jobs.get(key(session));
      if (old && (old.state.status === "queued" || old.state.status === "indexing"))
        return old.state;
      const job = {
        state: { ...session, status: "queued" as const, count: 0 } as IndexStatus,
        abort: new AbortController(),
      };
      jobs.set(key(session), job);
      queue.push({ session, job });
      pump();
      return job.state;
    },
    cancel(session: Identity) {
      const job = jobs.get(key(session));
      if (
        job &&
        job.state.workspaceId === session.workspaceId &&
        (job.state.status === "queued" || job.state.status === "indexing")
      ) {
        job.abort.abort();
        job.state.status = "cancelled";
      }
    },
    clear(session: Identity) {
      this.cancel(session);
      index.remove(session);
      if (jobs.get(key(session))?.state.workspaceId === session.workspaceId)
        jobs.delete(key(session));
    },
    statuses() {
      const result = new Map(index.statuses().map((s) => [key(s), s]));
      for (const [id, job] of jobs) result.set(id, job.state);
      return [...result.values()];
    },
    dispose() {
      disposed = true;
      for (const job of jobs.values()) job.abort.abort();
      queue.length = 0;
    },
  };
}
export function registerWorkbenchSearch(server: PluginServerContext) {
  const index = createHistoryIndex();
  let jobs: ReturnType<typeof createIndexJobs> | undefined;
  // 索引任务队列只创建一次并在后台运行，必须捕获长期客户端而非首个调用方的 context.paseo。
  const getJobs = (scoped: PaseoApi) => {
    if (jobs) return jobs;
    const paseo = backgroundPaseo(server, scoped);
    return (jobs = createIndexJobs(index, (id) => paseo.hosts.client(id)));
  };
  server.handle(readSearchStatus, (_, { paseo }) => getJobs(paseo).statuses());
  server.handle(indexWorkbenchSession, (input, { paseo }) => getJobs(paseo).start(input));
  server.handle(cancelWorkbenchIndex, (input, { paseo }) => {
    getJobs(paseo).cancel(input);
    return {};
  });
  server.handle(clearWorkbenchIndex, (input, { paseo }) => {
    getJobs(paseo).clear(input);
    return {};
  });
  server.handle(searchWorkbenchHistory, ({ query, serverId, limit }, { paseo }) => ({
    hits: index.search(query, serverId, limit),
    coverage: getJobs(paseo)
      .statuses()
      .filter((status) => !serverId || status.serverId === serverId),
  }));
  return Object.assign(
    () => {
      jobs?.dispose();
      jobs = undefined;
      index.dispose();
    },
    {
      removeSession(session: Identity) {
        if (jobs) jobs.clear(session);
        else index.remove(session);
      },
    },
  );
}
