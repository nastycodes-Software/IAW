/**
 * Many uploaders never show a file input: a button creates one on the fly
 * and calls its click() or showPicker(), or calls showOpenFilePicker(). The
 * browser would open its file dialog, which IAW cannot answer. This function
 * runs in the page's own world (chrome.scripting, world: "MAIN") of a frame
 * before upload_file acts there. While IAW's content script offers the
 * task's attached files (for a few seconds around the upload's click), the
 * next file picker the page opens gets those files instead of a dialog, and
 * the content script is told. Without an offer, the originals run.
 *
 * Self-contained: it is serialized by chrome.scripting.
 */
export function installFilePicker(): void {
  const KEY = '__iawFilePicker';
  const w = window as unknown as Record<string, unknown>;
  if (w[KEY]) return;
  Object.defineProperty(window, KEY, { value: true, enumerable: false });

  interface Offered {
    name: string;
    type: string;
    data: string;
  }
  let offer: { files: Offered[]; until: number } | null = null;
  window.addEventListener('iaw-files-offer', (e) => {
    try {
      const d = JSON.parse(String((e as CustomEvent).detail)) as { files?: Offered[]; ms?: number };
      offer = d.files?.length ? { files: d.files, until: Date.now() + Math.min(15_000, Math.max(0, d.ms ?? 0)) } : null;
    } catch {
      offer = null;
    }
  });
  const take = (): File[] | null => {
    if (!offer || Date.now() > offer.until) return null;
    const files = offer.files.map((f) => {
      const bin = atob(f.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new File([bytes], f.name, { type: f.type });
    });
    offer = null;
    return files;
  };
  const report = (how: string, used: File[], offered: number) =>
    window.dispatchEvent(new CustomEvent('iaw-files-used', { detail: JSON.stringify({ how, names: used.map((f) => f.name), offered }) }));

  const fill = (input: HTMLInputElement): boolean => {
    if (input.type !== 'file' || input.disabled) return false;
    const files = take();
    if (!files) return false;
    const used = input.multiple ? files : files.slice(0, 1);
    const dt = new DataTransfer();
    for (const f of used) dt.items.add(f);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    report('input', used, files.length);
    return true;
  };
  const proto = HTMLInputElement.prototype;
  const click = proto.click;
  proto.click = function (this: HTMLInputElement) {
    if (fill(this)) return;
    click.call(this);
  };
  const showPicker = proto.showPicker as ((this: HTMLInputElement) => void) | undefined;
  if (typeof showPicker === 'function') {
    proto.showPicker = function (this: HTMLInputElement) {
      if (fill(this)) return;
      showPicker.call(this);
    };
  }
  type Picker = (options?: { multiple?: boolean }) => Promise<unknown[]>;
  const open = w.showOpenFilePicker as Picker | undefined;
  if (typeof open === 'function') {
    w.showOpenFilePicker = async function (options?: { multiple?: boolean }) {
      const files = take();
      if (!files) return open.call(window, options);
      const used = options?.multiple ? files : files.slice(0, 1);
      report('picker', used, files.length);
      return used.map((file) => ({
        kind: 'file',
        name: file.name,
        getFile: async () => file,
        isSameEntry: async () => false,
        queryPermission: async () => 'granted',
        requestPermission: async () => 'granted',
      }));
    };
  }
}
