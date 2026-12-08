import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { DATA_DIR } from './paths.ts';

/**
 * Figma through the user's Chrome, for TAD generator runs on Claude CLI: `--chrome` hands the run
 * the Claude in Chrome extension, which opens the Figma link in the browser where the user is
 * already signed in. No Figma API or MCP quota is used. It is the fallback when Figwright isn't
 * connected; screenshots cost more tokens than Figwright's structured reads.
 *
 * The browser is the user's own, signed in to other sites too, and a generator run also reads
 * PRDs and partner docs it can't vouch for. So only the tools below are allowed, and a
 * PreToolUse hook ({@link chromeGuardDecision}) keeps navigation on figma.com and every action
 * read-only; anything else (forms, uploads, typing, other sites) is blocked. The hook can't see
 * a tab's current URL, so a click that leads off Figma inside the tab isn't caught by it.
 */

/** Chrome tools a generator run may call. browser_batch is left out: the guard sees one action per call. */
export const FIGMA_CHROME_TOOLS = ['tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'navigate', 'computer', 'read_page', 'find', 'get_page_text', 'javascript_tool'].map(
  (t) => `mcp__claude-in-chrome__${t}`,
);

export interface GuardResult {
  allow: boolean;
  reason?: string;
}

/**
 * Whether a Chrome tool call stays on Figma and read-only. Self-contained (no imports, no outer
 * names): its source is written into the hook script as is.
 */
export function chromeGuardDecision(toolName: string, input: Record<string, unknown>): GuardResult {
  const deny = (reason: string): GuardResult => ({ allow: false, reason: `Diblokir Cockpit: ${reason}` });
  const tool = String(toolName).replace(/^mcp__claude-in-chrome__/, '');
  if (tool === 'navigate') {
    const url = String(input.url ?? '').trim();
    if (url === 'back' || url === 'forward') return { allow: true };
    let host = '';
    try {
      const u = new URL(/^[a-z][\w+.-]*:/i.test(url) ? url : `https://${url}`);
      host = u.protocol === 'https:' ? u.hostname.toLowerCase() : '';
    } catch {
      host = '';
    }
    if (host === 'figma.com' || host.endsWith('.figma.com')) return { allow: true };
    return deny('hanya halaman https://www.figma.com yang boleh dibuka saat membaca desain.');
  }
  if (tool === 'computer') {
    const action = String(input.action ?? '');
    const read = ['screenshot', 'zoom', 'scroll', 'scroll_to', 'wait', 'hover', 'left_click'];
    if (read.includes(action)) return { allow: true };
    if (action === 'key') {
      // Zoom to fit / selection / 100%, and leaving a selection. Arrows or Delete could move or
      // remove a node in a file the user can edit.
      const keys = String(input.text ?? '').trim().toLowerCase().split(/\s+/);
      const ok = ['shift+1', 'shift+2', 'shift+0', 'escape'];
      if (keys.length && keys.every((k) => ok.includes(k))) return { allow: true };
      return deny('hanya tombol shift+1, shift+2, shift+0, dan Escape yang boleh dipakai di Figma.');
    }
    return deny(`aksi "${action}" bisa mengubah desain; saat membaca Figma hanya klik, scroll, zoom, dan screenshot yang boleh.`);
  }
  if (tool === 'javascript_tool') {
    const code = String(input.text ?? '');
    // Reading the page only: no requests out, no storage or cookies, no leaving the page.
    const banned = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|eval|Function|open|postMessage)\s*\(|\bimport\s*\(|document\.cookie|localStorage|sessionStorage|indexedDB|location\s*[.=[]|\.(src|href|action)\s*=|new\s+(Image|Worker|SharedWorker)\b|\bfigma\.(create|commit|delete|set|import|save|close)/;
    if (banned.test(code)) return deny('script hanya boleh membaca isi halaman (tanpa request jaringan, storage, cookie, atau pindah halaman).');
    return { allow: true };
  }
  if (['tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'read_page', 'find', 'get_page_text'].includes(tool)) return { allow: true };
  return deny(`tool ${tool} tidak diizinkan saat membaca Figma.`);
}

/**
 * The hook: reads Claude's PreToolUse JSON on stdin. A call that passes is approved (stdout
 * permissionDecision allow); exit 2 blocks the call and tells Claude why.
 */
export function chromeGuardScript(): string {
  return [
    '// Written by Tech Lead Cockpit: keeps a TAD generator run on figma.com and read-only in Chrome.',
    `const chromeGuardDecision = ${chromeGuardDecision.toString()};`,
    "let raw = '';",
    "process.stdin.on('data', (c) => (raw += c)).on('end', () => {",
    '  let ev = {};',
    '  try { ev = JSON.parse(raw); } catch {}',
    "  const r = chromeGuardDecision(String(ev.tool_name ?? ''), ev.tool_input && typeof ev.tool_input === 'object' ? ev.tool_input : {});",
    // Approve what passed: a headless run can't answer Claude in Chrome's own permission prompt.
    "  if (r.allow) { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Cockpit: baca Figma (hanya baca)' } })); process.exit(0); }",
    "  process.stderr.write(r.reason || 'Diblokir Cockpit.');",
    '  process.exit(2);',
    '});',
    '',
  ].join('\n');
}

/** Writes the hook script (fresh each run, so it always matches this build) and returns its path. */
export async function writeChromeGuard(dataDir = DATA_DIR): Promise<string> {
  const file = join(dataDir, 'hooks', 'figma-chrome-guard.mjs');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, chromeGuardScript(), 'utf-8');
  return file;
}

/**
 * `--settings` JSON for the run: the guard on every Chrome tool, run by the Node running Cockpit.
 * Claude in Chrome asks before each page action, which a headless run can't answer (allowedTools
 * doesn't cover it), so the guard is also what approves a call: it is the only gate.
 */
export function chromeGuardSettings(scriptPath: string, node = process.execPath): string {
  return JSON.stringify({
    hooks: { PreToolUse: [{ matcher: 'mcp__claude-in-chrome__.*', hooks: [{ type: 'command', command: `"${node}" "${scriptPath}"`, timeout: 10 }] }] },
  });
}

export interface ChromeStatus {
  /** The Claude in Chrome native host is registered (the extension was connected to Claude Code once). */
  extensionInstalled: boolean;
  chromeRunning: boolean;
}

const NATIVE_HOST = join(homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts/com.anthropic.claude_code_browser_extension.json');

export async function chromeStatus(deps: { exists?: (p: string) => boolean; chromeRunning?: () => Promise<boolean> } = {}): Promise<ChromeStatus> {
  const exists = deps.exists ?? existsSync;
  const running =
    deps.chromeRunning ??
    (() =>
      promisify(execFile)('pgrep', ['-x', 'Google Chrome'])
        .then(() => true)
        .catch(() => false));
  return { extensionInstalled: exists(NATIVE_HOST), chromeRunning: await running() };
}
