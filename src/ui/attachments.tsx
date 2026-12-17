import { useCallback, useState } from 'react';
import { t } from '../shared/i18n';
import { MAX_ATTACHMENT_BYTES, type FileAttachment } from '../shared/tools';
import type { AttachedFile } from '../shared/session';
import { Badge } from './components';
import { IconPaperclip, IconX } from './icons';

export function formatBytes(n: number): string {
  if (n < 1024) return t('{n} B', { n });
  if (n < 1024 * 1024) return t('{n} KB', { n: Math.round(n / 1024) });
  return t('{n} MB', { n: Math.round((n / 1024 / 1024) * 10) / 10 });
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/** Files the user attaches to the next message of a task. */
export function useAttachments() {
  const [files, setFiles] = useState<FileAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Files still being read: a task sent now would go without them. */
  const [reading, setReading] = useState(0);

  const add = useCallback(
    async (picked: File[]) => {
      if (!picked.length) return;
      const total = [...files, ...picked].reduce((n, f) => n + f.size, 0);
      if (total > MAX_ATTACHMENT_BYTES) {
        setError(t('The attached files are too large (at most {mb} MB per task).', { mb: MAX_ATTACHMENT_BYTES / 1024 / 1024 }));
        return;
      }
      setReading((n) => n + 1);
      try {
        const read = await Promise.all(picked.map(async (f) => ({ name: f.name, type: f.type, size: f.size, data: await readBase64(f) })));
        setFiles((prev) => [...prev, ...read]);
        setError(null);
      } catch {
        setError(t('A file could not be read.'));
      } finally {
        setReading((n) => n - 1);
      }
    },
    [files],
  );

  return {
    files,
    error,
    reading: reading > 0,
    pick: () => void pickFiles().then(add),
    add: (picked: File[]) => void add(picked),
    remove: (index: number) => setFiles((prev) => prev.filter((_, i) => i !== index)),
    clear: () => {
      setFiles([]);
      setError(null);
    },
  };
}

/** Chips for attached files; with onRemove, each chip has a remove button. */
export function AttachmentChips({ files, onRemove }: { files: AttachedFile[]; onRemove?: (index: number) => void }) {
  if (!files.length) return null;
  return (
    <>
      {files.map((f, i) => (
        <Badge key={`${f.name}-${i}`} tone="accent" className="max-w-full normal-case tracking-normal" title={`${f.name} · ${formatBytes(f.size)}`}>
          <IconPaperclip size={10} />
          <span className="max-w-[200px] truncate">{f.name}</span>
          <span className="opacity-70">{formatBytes(f.size)}</span>
          {onRemove && (
            <button type="button" aria-label={t('Remove {file}', { file: f.name })} className="ml-0.5 opacity-70 hover:opacity-100" onClick={() => onRemove(i)}>
              <IconX size={10} />
            </button>
          )}
        </Badge>
      ))}
    </>
  );
}
