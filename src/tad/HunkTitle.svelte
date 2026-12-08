<script lang="ts">
  import { hunkPath, type DiffHunk } from '../lib/diff';

  /** A change block's place in the TAD: the headings above it on a muted line, its own heading below. */
  let { hunk }: { hunk: Pick<DiffHunk, 'section' | 'trail'> } = $props();
</script>

<span class="hunk-title" title={hunkPath(hunk)}>
  {#if hunk.trail.length}
    <span class="trail">{hunk.trail.join(' › ')}</span>
  {/if}
  <span class="leaf">{hunk.section}</span>
</span>

<style>
  .hunk-title {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .trail,
  .leaf {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .trail {
    font-size: 11.5px;
    font-weight: 500;
    color: var(--text-2);
  }
  .leaf {
    font-weight: 600;
  }
</style>
