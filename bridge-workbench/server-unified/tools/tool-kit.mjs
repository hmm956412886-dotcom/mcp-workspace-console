import fs from 'node:fs/promises';
import { blocked, gateAction } from '../security.mjs';

export async function fileExists(p) {
  if (!p) return false;
  try {
    return (await fs.stat(p)).isFile();
  } catch {
    return false;
  }
}

export async function runGatedTool({ tool, args, kind, getSettings, audit, signal, customApprove, execute }) {
  const started = Date.now();
  const settings = getSettings();
  const verdict = await gateAction({ tool, args, kind, settings, signal, customApprove });
  if (!verdict.allow) {
    audit.record({ tool, args, outcome: verdict.code, ok: false, reason: verdict.message, durationMs: Date.now() - started });
    return blocked(verdict.message, verdict.code);
  }
  try {
    const { content, summary, ok = true } = await execute(settings);
    audit.record({ tool, args, outcome: ok ? 'ok' : 'warn', ok, summary, durationMs: Date.now() - started });
    return { content };
  } catch (err) {
    const msg = err?.message || String(err);
    audit.record({ tool, args, outcome: 'error', ok: false, reason: msg, durationMs: Date.now() - started });
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg }) }] };
  }
}

export function buildImageContent(report, base64, mimeType = 'image/jpeg', extraBase64 = null, extraMime = 'image/jpeg') {
  const content = [{ type: 'text', text: JSON.stringify(report, null, 2) }];
  if (base64) content.push({ type: 'image', data: base64, mimeType });
  if (extraBase64) content.push({ type: 'image', data: extraBase64, mimeType: extraMime });
  return content;
}
