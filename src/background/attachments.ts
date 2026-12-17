import { t } from '../shared/i18n';
import { MAX_ATTACHMENT_BYTES, type FileAttachment } from '../shared/tools';

/** Validates attachments from a client and gives each a name that is unique in the task. */
export function acceptAttachments(existing: Map<string, FileAttachment>, incoming: unknown): { added: FileAttachment[]; error?: string } {
  if (!Array.isArray(incoming) || incoming.length === 0) return { added: [] };
  const valid: FileAttachment[] = [];
  for (const f of incoming as Partial<FileAttachment>[]) {
    if (typeof f?.data !== 'string' || typeof f.name !== 'string') continue;
    const name = f.name.replace(/[\\/\u0000-\u001f]/g, '_').trim().slice(0, 200) || 'file';
    const size = Math.floor((f.data.length * 3) / 4) - (f.data.endsWith('==') ? 2 : f.data.endsWith('=') ? 1 : 0);
    valid.push({ name, type: typeof f.type === 'string' ? f.type.slice(0, 100) : '', size, data: f.data });
  }
  const total = [...existing.values(), ...valid].reduce((n, f) => n + f.size, 0);
  if (total > MAX_ATTACHMENT_BYTES) return { added: [], error: t('The attached files are too large (at most {mb} MB per task).', { mb: MAX_ATTACHMENT_BYTES / 1024 / 1024 }) };
  for (const f of valid) {
    let name = f.name;
    for (let i = 2; existing.has(name); i++) name = f.name.replace(/(\.[^.]*)?$/, (ext) => ` (${i})${ext}`);
    f.name = name;
    existing.set(name, f);
  }
  return { added: valid };
}
