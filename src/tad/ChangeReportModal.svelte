<script lang="ts" module>
  /** The Confluence version to compare with. Without it the modal reads the draft's linked page. */
  export interface ReportBaseline {
    markdown: string;
    version?: number;
    url?: string;
  }
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import { toasts } from '../components/toast.svelte';
  import { connector } from '../lib/confluence/client';
  import { storageToMarkdown } from '../lib/confluence/storage-to-markdown';
  import { buildChangeReport, changeReportText, taskChangeText, type ChangePart, type TaskChange, type TaskChangeStatus } from '../lib/tad/change-report';
  import type { Draft } from './drafts.svelte';
  import { downloadText, fileSlug } from './export';

  let { draft, open = $bindable(false), baseline }: { draft: Draft; open: boolean; baseline?: ReportBaseline } = $props();

  let loaded = $state<ReportBaseline | null>(null);
  let loading = $state(false);
  let error = $state('');

  const base = $derived(baseline ?? loaded);
  const title = $derived(/^#\s+(.+)$/m.exec(draft.markdown)?.[1].trim() ?? 'TAD');
  const report = $derived(base ? buildChangeReport(base.markdown, draft.markdown) : null);
  const meta = $derived({ title, baseVersion: base?.version, pageUrl: base?.url ?? draft.confluence.url, date: new Date().toISOString().slice(0, 10) });
  const count = (s: TaskChangeStatus) => report?.tasks.filter((t) => t.status === s).length ?? 0;

  const STATUS: Record<TaskChangeStatus, { label: string; chip: string }> = {
    berubah: { label: 'Berubah', chip: 'chip-warn' },
    baru: { label: 'Task baru', chip: 'chip-ok' },
    dihapus: { label: 'Dihapus', chip: 'chip-err' },
  };

  $effect(() => {
    if (!open) return;
    untrack(() => {
      if (!baseline) void load();
    });
  });

  async function load() {
    const id = draft.confluence.pageId;
    loaded = null;
    error = '';
    if (!id) {
      error = 'Draft ini belum terhubung ke halaman Confluence, jadi belum ada versi pembanding. Publish dulu, atau import TAD dari Confluence.';
      return;
    }
    loading = true;
    try {
      const page = await connector.page({ id });
      loaded = { markdown: storageToMarkdown(page.storage ?? '', page.title).markdown, version: page.version, url: page.url };
    } catch (e) {
      error = `Gagal membaca halaman Confluence: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      loading = false;
    }
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toasts.show(`${what} tersalin. Tempel ke chat developer.`, 'ok');
    } catch {
      toasts.show('Tidak bisa menyalin ke clipboard.', 'err');
    }
  }

  const sign = (t: 'add' | 'del') => (t === 'add' ? '+' : '−');
  const more = (p: ChangePart) => p.added + p.removed - p.samples.length;
</script>

{#snippet part(p: ChangePart)}
  <li>
    <div class="part-head">
      <span class="part-name">{p.name}</span>
      {#if p.added}<span class="add">+{p.added}</span>{/if}
      {#if p.removed}<span class="del">−{p.removed}</span>{/if}
    </div>
    {#if p.samples.length}
      <div class="samples mono">
        {#each p.samples as s, i (i)}
          <div class={s.type}><span class="sign">{sign(s.type)}</span>{s.text}</div>
        {/each}
        {#if more(p) > 0}<div class="more">… {more(p)} baris lain</div>{/if}
      </div>
    {/if}
  </li>
{/snippet}

{#snippet task(t: TaskChange)}
  <section class="card">
    <header>
      <span class="chip {STATUS[t.status].chip}">{STATUS[t.status].label}</span>
      <span class="task-title" title={t.title}>{t.title}</span>
      {#each t.jiraKeys as k (k)}<span class="chip">{k}</span>{/each}
      <button class="btn btn-ghost btn-sm" type="button" title="Salin perubahan task ini saja" onclick={() => copy(taskChangeText(t), 'Perubahan task')}>
        <Icon name="copy" size={13} /> Salin
      </button>
    </header>
    {#if t.status === 'baru'}
      <p class="note">Task baru: developer perlu membaca Detail Task lengkap di TAD.</p>
    {:else if t.status === 'dihapus'}
      <p class="note">Task ini tidak ada lagi di TAD.</p>
    {:else}
      <ul>{#each t.parts as p (p.name)}{@render part(p)}{/each}</ul>
    {/if}
  </section>
{/snippet}

<Modal bind:open title="Laporan perubahan untuk developer" subtitle="Perubahan draft dibanding versi di Confluence, dikelompokkan per task. Salin per task untuk developer yang mengerjakannya." width={920} height={720}>
  {#if loading}
    <p class="muted">Membaca halaman Confluence…</p>
  {:else if error}
    <p class="alert"><Icon name="alert" size={14} /> {error}</p>
  {:else if report}
    <div class="summary">
      <span>Dibanding <strong>Confluence{base?.version ? ` v${base.version}` : ''}</strong> → draft terbaru</span>
      <span class="spacer"></span>
      <span class="chip chip-warn">{count('berubah')} berubah</span>
      <span class="chip chip-ok">{count('baru')} baru</span>
      <span class="chip chip-err">{count('dihapus')} dihapus</span>
      <span class="chip">{report.general.length} bagian umum</span>
    </div>

    {#if !report.tasks.length && !report.general.length}
      <p class="muted">Tidak ada perubahan isi dibanding versi Confluence. Perbedaan format saja (spasi, escape, lebar tabel) tidak dihitung.</p>
    {:else}
      <div class="list">
        {#each report.tasks.filter((t) => t.status === 'berubah') as t (t.title)}{@render task(t)}{/each}
        {#each report.tasks.filter((t) => t.status === 'baru') as t (t.title)}{@render task(t)}{/each}
        {#each report.tasks.filter((t) => t.status === 'dihapus') as t (t.title)}{@render task(t)}{/each}
        {#if report.general.length}
          <section class="card">
            <header>
              <span class="chip chip-accent">Umum</span>
              <span class="task-title">Di luar Detail Task: berlaku untuk semua developer</span>
            </header>
            <ul>{#each report.general as p (p.name)}{@render part(p)}{/each}</ul>
          </section>
        {/if}
      </div>
    {/if}
  {/if}

  {#snippet footer()}
    <span class="muted small" style="flex:1">Perbedaan format saja tidak dihitung. Hanya beberapa baris contoh per bagian yang ditampilkan.</span>
    <button class="btn" type="button" onclick={() => (open = false)}>Tutup</button>
    <button class="btn" type="button" disabled={!report} onclick={() => report && downloadText(`${fileSlug(title)}-perubahan.md`, changeReportText(report, meta), 'text/markdown')}>
      <Icon name="download" /> Unduh
    </button>
    <button class="btn btn-primary" type="button" disabled={!report} onclick={() => report && copy(changeReportText(report, meta), 'Laporan')}>
      <Icon name="copy" /> Salin semua
    </button>
  {/snippet}
</Modal>

<style>
  .summary {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
    font-size: 13px;
  }
  .spacer {
    flex: 1;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .card header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .task-title {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .part-head {
    display: flex;
    gap: 8px;
    font-size: 13px;
  }
  .part-name {
    font-weight: 500;
  }
  .add {
    color: var(--ok);
    font-weight: 600;
  }
  .del {
    color: var(--err);
    font-weight: 600;
  }
  .samples {
    margin-top: 4px;
    font-size: 12px;
    line-height: 1.5;
  }
  .samples > div {
    padding: 0 8px;
    overflow-wrap: anywhere;
  }
  .samples .add {
    background: var(--ok-soft);
    font-weight: 400;
    color: var(--text);
  }
  .samples .del {
    background: var(--err-soft);
    font-weight: 400;
    color: var(--text);
  }
  .sign {
    display: inline-block;
    width: 14px;
    color: var(--text-2);
  }
  .more {
    color: var(--text-2);
  }
  .note {
    margin: 0;
    padding: 8px 12px;
    font-size: 13px;
    color: var(--text-2);
  }
  .alert {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--warn-soft);
    color: var(--warn);
    font-size: 12.5px;
  }
  .small {
    font-size: 12px;
  }
</style>
