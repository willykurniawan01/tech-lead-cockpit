/**
 * What changed in a TAD since a baseline (the version on Confluence), grouped by Detail Task so
 * each developer can see what changed in the task they work on. Pure and DOM-free except for
 * {@link parseScopeTasks} on HTML scope tables.
 */

import { lineDiff } from '../diff';
import { separateGluedHeadings } from '../markdown/glued-headings';
import { parseScopeTasks } from './task-links';
import { findSection } from './template';

export interface ChangeLine {
  type: 'add' | 'del';
  text: string;
}

/** Changes under one heading path, e.g. "Model" inside a task or "Development Analysis › Architecture". */
export interface ChangePart {
  name: string;
  added: number;
  removed: number;
  /** A few changed lines as readable text, for the report. */
  samples: ChangeLine[];
}

export type TaskChangeStatus = 'baru' | 'berubah' | 'dihapus';

export interface TaskChange {
  title: string;
  status: TaskChangeStatus;
  jiraKeys: string[];
  parts: ChangePart[];
}

export interface ChangeReport {
  tasks: TaskChange[];
  /** Changes outside Detail Task (architecture, database, conventions): they concern every developer. */
  general: ChangePart[];
}

export const MAX_SAMPLES = 4;
const MAX_SAMPLE_CHARS = 160;
/** Part name for lines right under a task's heading, before its first sub-heading. */
export const TASK_INTRO = 'Pembuka task';
export const SCOPE_PART = 'Development Scope';

interface Head {
  level: number;
  text: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const plainText = (s: string) =>
  s
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\\([^\w\s])/g, '$1')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

/**
 * The comparison key of a line: Confluence's Markdown and the draft differ in spacing, escapes and
 * table padding without the content changing, and that is not a change for a developer.
 */
function lineKey(line: string): string {
  const t = plainText(line).replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
  if (/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/.test(t)) return '|---|';
  return t.replace(/\s*\|\s*/g, '|');
}

/** A changed line as one readable line: table rows become "a · b · c", markup is dropped. */
export function readableLine(line: string): string {
  let t = plainText(line).replace(/\*\*|__|`/g, '').trim();
  if (t.startsWith('|')) {
    t = t
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean)
      .join(' · ');
  }
  t = t.replace(/^#{1,6}\s+/, '').replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '').replace(/\s+/g, ' ');
  return t.length > MAX_SAMPLE_CHARS ? `${t.slice(0, MAX_SAMPLE_CHARS - 1)}…` : t;
}

const headingOf = (line: string): Head | null => {
  const m = /^(#{1,6})\s+(.*)$/.exec(line);
  return m ? { level: m[1].length, text: readableLine(m[2]) } : null;
};

/** Tracks the open headings of one side of the diff (before or after), skipping code fences. */
class Outline {
  open: Head[] = [];
  private fence = false;
  /** Takes the next line of this side; returns its heading, if it is one. */
  see(line: string): Head | null {
    if (/^\s*(```|~~~)/.test(line)) {
      this.fence = !this.fence;
      return null;
    }
    const h = this.fence ? null : headingOf(line);
    if (h) this.open = [...this.open.filter((o) => o.level < h.level), h];
    return h;
  }
  /** Index of the Detail Task heading in the open headings, or -1. */
  detailIndex(): number {
    return this.open.findIndex((h) => findSection(h.text)?.id === 'detail-task');
  }
  inSection(id: string): boolean {
    return this.open.some((h) => findSection(h.text)?.id === id);
  }
}

/** Titles of the tasks in Detail Task (the headings right under it), in document order. */
export function detailTaskTitles(markdown: string): string[] {
  const outline = new Outline();
  const titles: string[] = [];
  for (const line of separateGluedHeadings(markdown).split('\n')) {
    const h = outline.see(line);
    const i = h ? outline.detailIndex() : -1;
    if (h && i >= 0 && outline.open.length === i + 2 && !titles.includes(h.text)) titles.push(h.text);
  }
  return titles;
}

function jiraByTask(markdown: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  try {
    for (const t of parseScopeTasks(markdown)) if (t.jiraKeys.length) out.set(norm(t.title), t.jiraKeys);
  } catch {
    /* a scope table we can't read only loses the Jira keys */
  }
  return out;
}

function addTo(parts: Map<string, ChangePart>, name: string, line: ChangeLine): void {
  let p = parts.get(name);
  if (!p) parts.set(name, (p = { name, added: 0, removed: 0, samples: [] }));
  if (line.type === 'add') p.added++;
  else p.removed++;
  if (p.samples.length < MAX_SAMPLES) {
    const text = readableLine(line.text);
    if (text) p.samples.push({ type: line.type, text });
  }
}

/** Compares the baseline TAD with the current one. Format-only differences are not changes. */
export function buildChangeReport(beforeMarkdown: string, afterMarkdown: string): ChangeReport {
  const before = separateGluedHeadings(beforeMarkdown).split('\n');
  const after = separateGluedHeadings(afterMarkdown).split('\n');
  const keys = lineDiff(before.map(lineKey), after.map(lineKey));

  const beforeTitles = detailTaskTitles(beforeMarkdown);
  const afterTitles = detailTaskTitles(afterMarkdown);
  const byKey = new Map<string, string>();
  for (const t of [...afterTitles, ...beforeTitles]) if (!byKey.has(norm(t))) byKey.set(norm(t), t);
  const jira = new Map([...jiraByTask(beforeMarkdown), ...jiraByTask(afterMarkdown)]);

  const taskParts = new Map<string, Map<string, ChangePart>>();
  const general = new Map<string, ChangePart>();
  const oldSide = new Outline();
  const newSide = new Outline();
  let i = 0;
  let j = 0;

  for (const k of keys) {
    if (k.type === 'same') {
      oldSide.see(before[i++]);
      newSide.see(after[j++]);
      continue;
    }
    const text = k.type === 'del' ? before[i++] : after[j++];
    const side = k.type === 'del' ? oldSide : newSide;
    const heading = side.see(text);
    if (!k.text.trim()) continue;
    const line: ChangeLine = { type: k.type, text };

    const d = side.detailIndex();
    const task = d >= 0 ? side.open[d + 1] : undefined;
    if (task) {
      const parts = taskParts.get(norm(task.text)) ?? new Map<string, ChangePart>();
      taskParts.set(norm(task.text), parts);
      if (!byKey.has(norm(task.text))) byKey.set(norm(task.text), task.text);
      // The task heading itself is the title change; it shows as the task being new or removed.
      if (heading && side.open.length === d + 2) continue;
      addTo(parts, side.open.slice(d + 2).map((h) => h.text).join(' › ') || TASK_INTRO, line);
      continue;
    }
    if (side.inSection('document-info')) continue; // metadata and Change History: not work for a developer
    if (side.inSection('development-scope')) {
      const row = norm(readableLine(text));
      const owner = [...byKey.keys()].find((t) => t && row.includes(t));
      if (owner) {
        const parts = taskParts.get(owner) ?? new Map<string, ChangePart>();
        taskParts.set(owner, parts);
        addTo(parts, SCOPE_PART, line);
        continue;
      }
    }
    addTo(general, side.open.map((h) => h.text).join(' › ') || '(awal dokumen)', line);
  }

  const beforeSet = new Set(beforeTitles.map(norm));
  const afterSet = new Set(afterTitles.map(norm));
  const order = [...afterTitles.map(norm), ...beforeTitles.map(norm).filter((t) => !afterSet.has(t))];
  const tasks: TaskChange[] = [];
  for (const key of order) {
    const isNew = !beforeSet.has(key);
    const removed = !afterSet.has(key);
    const parts = [...(taskParts.get(key)?.values() ?? [])];
    if (!isNew && !removed && !parts.length) continue;
    tasks.push({
      title: byKey.get(key) ?? key,
      status: isNew ? 'baru' : removed ? 'dihapus' : 'berubah',
      jiraKeys: jira.get(key) ?? [],
      parts,
    });
  }
  return { tasks, general: [...general.values()] };
}

const STATUS_LABEL: Record<TaskChangeStatus, string> = { baru: 'Task baru', berubah: 'Berubah', dihapus: 'Dihapus dari TAD' };

const counts = (p: Pick<ChangePart, 'added' | 'removed'>) => [p.added ? `+${p.added}` : '', p.removed ? `−${p.removed}` : ''].filter(Boolean).join(' / ');

function partLines(p: ChangePart, indent: string): string[] {
  const more = p.added + p.removed - p.samples.length;
  return [
    `${indent}- ${p.name} (${counts(p)} baris)`,
    ...p.samples.map((s) => `${indent}    ${s.type === 'add' ? '+' : '−'} ${s.text}`),
    ...(more > 0 && p.samples.length ? [`${indent}    … ${more} baris lain`] : []),
  ];
}

/** One task's changes as plain text, ready to paste into chat for its developer. */
export function taskChangeText(t: TaskChange): string {
  const head = `${t.title}${t.jiraKeys.length ? ` (${t.jiraKeys.join(', ')})` : ''} — ${STATUS_LABEL[t.status]}`;
  if (t.status === 'baru') return [head, '  Task baru: baca Detail Task lengkap di TAD.'].join('\n');
  if (t.status === 'dihapus') return [head, '  Task ini tidak ada lagi di TAD; hentikan pengerjaan dan konfirmasi ke Tech Lead.'].join('\n');
  return [head, ...t.parts.flatMap((p) => partLines(p, '  '))].join('\n');
}

export interface ChangeReportMeta {
  title: string;
  /** Confluence version the draft is compared with. */
  baseVersion?: number;
  pageUrl?: string;
  date?: string;
}

/** The whole report as plain text (reads fine in chat and as Markdown). */
export function changeReportText(r: ChangeReport, meta: ChangeReportMeta): string {
  const out = [
    `Perubahan TAD: ${meta.title}`,
    `Dibanding Confluence${meta.baseVersion ? ` v${meta.baseVersion}` : ''} → draft terbaru${meta.date ? ` (${meta.date})` : ''}`,
    ...(meta.pageUrl ? [meta.pageUrl] : []),
    '',
  ];
  if (!r.tasks.length && !r.general.length) return [...out, 'Tidak ada perubahan isi dibanding versi Confluence.'].join('\n');
  const group = (status: TaskChangeStatus, label: string) => {
    const ts = r.tasks.filter((t) => t.status === status);
    if (ts.length) out.push(`${label} (${ts.length})`, '', ...ts.flatMap((t) => [taskChangeText(t), '']));
  };
  group('berubah', 'TASK BERUBAH');
  group('baru', 'TASK BARU');
  group('dihapus', 'TASK DIHAPUS');
  if (r.general.length) out.push('BAGIAN UMUM (berlaku untuk semua developer)', '', ...r.general.flatMap((p) => partLines(p, '')), '');
  return out.join('\n').trimEnd();
}
