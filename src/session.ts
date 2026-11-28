// 会话状态:标签页登记、激活页管理、持久化与恢复
import type { BrowserContext, Page } from "playwright-core";
import { mkdir, writeFile, rename } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { uid, withTimeout, log } from "./util.js";

export interface TabRecord {
  id: string;
  url: string;
  title: string;
}

export interface SessionState {
  version: 1;
  tabs: TabRecord[];
  activeId: string | null;
  updatedAt: string;
}

/**
 * 页面登记表。所有页面(含弹窗)都有 uuid,id 持久化以便跨重启恢复。
 * 注册表/快照 ref 均通过 pageId 关联页面。
 */
export class SessionTracker {
  private pages = new Map<string, Page>();
  private meta = new Map<string, { url: string; title: string }>();
  private activeId: string | null = null;
  private saveFile: string;
  private saveTimer: NodeJS.Timeout | null = null;
  private saving = false;
  /** 写盘期间又有变更:等本次写完再补一次,避免并发写同一个 .tmp */
  private pending = false;
  private dirty = false;

  constructor(stateDir: string) {
    this.saveFile = path.join(stateDir, "session.json");
  }

  adopt(page: Page, opts?: { activate?: boolean }): string {
    // 弹窗/新标签可能触发多次 adopt,先查重
    for (const [id, p] of this.pages) {
      if (p === page) return id;
    }
    const id = uid();
    this.pages.set(id, page);
    this.meta.set(id, { url: page.url(), title: "" });
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) {
        const m = this.meta.get(id);
        if (m) {
          const prev = m.url;
          m.url = page.url();
          // 首次从空白页导航到真实地址时立刻落盘:否则崩溃后 session.json 里留下的
          // 还是 about:blank,恢复时会被当作空标签过滤掉 —— 新开的标签就是这样丢的。
          this.markDirty(prev === "about:blank" && m.url !== "about:blank");
        }
      }
    });
    page.once("close", () => {
      this.remove(id);
    });
    if (opts?.activate || this.activeId === null || !this.pages.has(this.activeId)) {
      this.activeId = id;
    }
    this.markDirty(true);
    return id;
  }

  remove(id: string): void {
    this.pages.delete(id);
    this.meta.delete(id);
    if (this.activeId === id) {
      const first = this.pages.keys().next();
      this.activeId = first.done ? null : first.value;
    }
    this.markDirty(true);
  }

  get(id: string): Page | undefined {
    const p = this.pages.get(id);
    return p && !p.isClosed() ? p : undefined;
  }

  getActive(): Page | undefined {
    if (this.activeId) {
      const p = this.get(this.activeId);
      if (p) return p;
      this.activeId = null; // 已死,自动换到第一个活页
    }
    const first = this.pages.keys().next();
    if (first.done) return undefined;
    this.activeId = first.value;
    return this.pages.get(first.value);
  }

  setActive(id: string): boolean {
    if (!this.get(id)) return false;
    this.activeId = id;
    this.markDirty();
    return true;
  }

  listTabs(): Array<TabRecord & { active: boolean; pageId: string }> {
    const out: Array<TabRecord & { active: boolean; pageId: string }> = [];
    for (const [id, p] of this.pages) {
      if (p.isClosed()) continue;
      const m = this.meta.get(id);
      out.push({
        id,
        url: p.url(),
        title: m?.title ?? "",
        active: id === this.activeId,
        pageId: id,
      });
    }
    return out;
  }

  /**
   * 标记有变更待落盘。
   * immediate=true 立刻写:标签新增/关闭属于结构变化,崩溃时最不能丢;
   * 其余(主要是导航 URL 变化)走 600ms 合流,避免连续跳转时反复写盘。
   */
  markDirty(immediate = false): void {
    this.dirty = true;
    if (immediate) {
      // force=true:跳过等标题(新开标签的 title 常常还没就绪,会白等 1.5s),
      // 结构变化要的是「URL 立刻落盘」,标题缺了下一次 flush 再补。
      void this.flush(true);
      return;
    }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => void this.flush(), 600);
  }

  /**
   * 原子写 session.json(tmp + rename),标题尽力而为。
   * force=true:忽略 dirty 标记并跳过等标题(退出前用,保证一定落盘且不拖慢退出)。
   * 单飞:同一时刻只允许一次写盘,期间来的变更置 pending、写完补一次;
   * 否则两个 flush 会同时写同一个 .tmp 再 rename,先完成的那个会因文件被挪走而失败。
   */
  async flush(force = false): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.saving) {
      this.pending = true;
      return;
    }
    if (!force && !this.dirty) return;
    this.dirty = false;
    this.saving = true;
    try {
      const tabs: TabRecord[] = [];
      for (const [id, p] of this.pages) {
        if (p.isClosed()) continue;
        const m = this.meta.get(id);
        let title = m?.title ?? "";
        if (!title && !force) {
          try {
            title = await withTimeout(p.title(), 1500, "取标题");
          } catch {
            title = "";
          }
        }
        tabs.push({ id, url: p.url(), title });
      }
      const state: SessionState = {
        version: 1,
        tabs,
        activeId: this.activeId,
        updatedAt: new Date().toISOString(),
      };
      await mkdir(path.dirname(this.saveFile), { recursive: true });
      const tmp = this.saveFile + ".tmp";
      await writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
      await rename(tmp, this.saveFile);
    } catch (e) {
      void log("warn", "session save failed", e);
    } finally {
      this.saving = false;
      // 写盘期间攒下的变更:补一次,否则得等下一个 600ms 周期
      if (this.pending) {
        this.pending = false;
        void this.flush(true);
      }
    }
  }

  /** 读出持久化的会话(用于重启恢复) */
  readPersisted(): SessionState | null {
    try {
      if (!existsSync(this.saveFile)) return null;
      const raw = readFileSync(this.saveFile, "utf8");
      const st = JSON.parse(raw) as SessionState;
      if (st.version !== 1 || !Array.isArray(st.tabs)) return null;
      return st;
    } catch (e) {
      void log("warn", "session read failed", e);
      return null;
    }
  }
}
