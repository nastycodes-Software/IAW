/** Lightweight accessibility semantics (role, name, state) for arbitrary DOM. */

export const IAW_ROOT_ATTR = 'data-iaw-root';

const INPUT_ROLES: Record<string, string> = {
  button: 'button',
  submit: 'button',
  reset: 'button',
  image: 'button',
  checkbox: 'checkbox',
  radio: 'radio',
  range: 'slider',
  number: 'spinbutton',
  search: 'searchbox',
  email: 'textbox',
  tel: 'textbox',
  url: 'textbox',
  text: 'textbox',
  password: 'textbox',
  date: 'textbox',
  'datetime-local': 'textbox',
  month: 'textbox',
  week: 'textbox',
  time: 'textbox',
  color: 'button',
  file: 'button',
};

const TAG_ROLES: Record<string, string> = {
  button: 'button',
  select: 'combobox',
  textarea: 'textbox',
  img: 'img',
  nav: 'navigation',
  main: 'main',
  aside: 'complementary',
  form: 'form',
  dialog: 'dialog',
  table: 'table',
  ul: 'list',
  ol: 'list',
  li: 'listitem',
  summary: 'button',
  option: 'option',
  progress: 'progressbar',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  header: 'banner',
  footer: 'contentinfo',
  iframe: 'iframe',
  video: 'video',
  audio: 'audio',
  canvas: 'canvas',
  label: 'label',
};

export const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'checkbox',
  'radio',
  'switch',
  'combobox',
  'listbox',
  'option',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'slider',
  'spinbutton',
  'treeitem',
]);

/** Roles whose accessible name may come from their text content (WAI-ARIA "name from content"). */
const NAME_FROM_CONTENT = new Set([
  'button', 'link', 'heading', 'cell', 'columnheader', 'rowheader', 'option', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
  'checkbox', 'radio', 'switch', 'treeitem', 'tooltip', 'listitem', 'label', 'generic', 'summary', 'term',
]);

export const LANDMARK_ROLES = new Set(['navigation', 'main', 'complementary', 'form', 'dialog', 'alertdialog', 'banner', 'contentinfo', 'search', 'region']);

export function tagOf(el: Element): string {
  return el.tagName.toLowerCase();
}

export function getRole(el: Element): string {
  const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0];
  if (explicit && explicit !== 'presentation' && explicit !== 'none') return explicit;
  const tag = tagOf(el);
  if (tag === 'a' || tag === 'area') return el.hasAttribute('href') ? 'link' : 'generic';
  if (tag === 'input') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    if (type === 'hidden') return 'none';
    if ((type === 'text' || type === 'search' || type === 'email' || type === 'url' || type === 'tel') && el.hasAttribute('list')) return 'combobox';
    return INPUT_ROLES[type] ?? 'textbox';
  }
  if (tag === 'select') return (el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1 ? 'listbox' : 'combobox';
  if (tag === 'section' && (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby'))) return 'region';
  if (el instanceof HTMLElement && el.isContentEditable && (!el.parentElement || !el.parentElement.isContentEditable)) return 'textbox';
  return TAG_ROLES[tag] ?? 'generic';
}

export function collapse(text: string | null | undefined, max = 120): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function textOf(el: Element, max: number): string {
  // innerText respects visibility; fall back to textContent for detached/hidden nodes.
  const raw = el instanceof HTMLElement ? el.innerText || el.textContent : el.textContent;
  return collapse(raw, max);
}

function idrefText(el: Element, attr: string): string {
  const ids = el.getAttribute(attr)?.split(/\s+/).filter(Boolean) ?? [];
  const root = el.getRootNode() as Document | ShadowRoot;
  return ids
    .map((id) => root.getElementById?.(id) ?? el.ownerDocument.getElementById(id))
    .filter((n): n is HTMLElement => !!n)
    .map((n) => textOf(n, 200))
    .join(' ');
}

/** Approximate accessible name computation (aria-labelledby → aria-label → native label → content/attributes). */
export function getAccessibleName(el: Element, max = 120): string {
  const labelledBy = idrefText(el, 'aria-labelledby');
  if (labelledBy) return collapse(labelledBy, max);
  const aria = el.getAttribute('aria-label');
  if (aria?.trim()) return collapse(aria, max);
  const tag = tagOf(el);
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    const input = el as HTMLInputElement;
    const type = (input.type || '').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset') return collapse(input.value || (type === 'submit' ? 'Submit' : ''), max);
    if (type === 'image') return collapse(input.alt || input.value || 'Submit', max);
    const labels = input.labels ? [...input.labels].map((l) => textOf(l, 200)).filter(Boolean) : [];
    if (labels.length) return collapse(labels.join(' '), max);
    const wrapping = el.closest('label');
    if (wrapping) return collapse(textOf(wrapping, 200), max);
    return collapse(el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '', max);
  }
  if (tag === 'img' || (tag === 'input' && (el as HTMLInputElement).type === 'image')) return collapse(el.getAttribute('alt') || el.getAttribute('title') || '', max);
  if (tag === 'svg') return collapse(el.querySelector('title')?.textContent || el.getAttribute('title') || '', max);
  // Containers (forms, landmarks, lists, dialogs…) are not named by their content.
  if (!NAME_FROM_CONTENT.has(getRole(el)) && !(getRole(el) === 'generic' && isInteractive(el))) {
    return collapse(el.getAttribute('title') || '', max);
  }
  const fromContent = textOf(el, max);
  if (fromContent) return fromContent;
  const img = el.querySelector('img[alt], svg title, [aria-label]');
  if (img) return collapse(img.getAttribute('alt') || img.getAttribute('aria-label') || img.textContent, max);
  return collapse(el.getAttribute('title') || el.getAttribute('data-tooltip') || '', max);
}

export function isRendered(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
  const anyEl = el as Element & { checkVisibility?: (o?: Record<string, boolean>) => boolean };
  if (typeof anyEl.checkVisibility === 'function') {
    if (!anyEl.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })) return false;
  } else {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    // display:contents elements have no box but their children may be visible.
    return getComputedStyle(el).display === 'contents';
  }
  return true;
}

export function isDisabled(el: Element): boolean {
  return (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true' || !!el.closest('fieldset[disabled]');
}

export function isEditable(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === 'textarea') return !(el as HTMLTextAreaElement).readOnly;
  if (tag === 'input') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'hidden', 'range', 'color'].includes(type) && !(el as HTMLInputElement).readOnly;
  }
  return el instanceof HTMLElement && el.isContentEditable;
}

export function isInteractive(el: Element, role = getRole(el)): boolean {
  if (INTERACTIVE_ROLES.has(role)) return true;
  const tag = tagOf(el);
  if (tag === 'input' || tag === 'select' || tag === 'textarea' || tag === 'button' || tag === 'summary') return true;
  if (tag === 'a' && el.hasAttribute('href')) return true;
  if (el instanceof HTMLElement && el.isContentEditable && !el.parentElement?.isContentEditable) return true;
  const tabindex = el.getAttribute('tabindex');
  if (tabindex !== null && Number(tabindex) >= 0 && role !== 'generic' && role !== 'dialog' && role !== 'region') return true;
  if (el.hasAttribute('onclick')) return true;
  return false;
}

/** Cheap check for custom clickable widgets (div/span with pointer cursor). */
export function looksClickable(el: Element): boolean {
  const tag = tagOf(el);
  if (!['div', 'span', 'li', 'img', 'svg', 'i', 'label', 'td', 'p'].includes(tag)) return false;
  const style = getComputedStyle(el);
  if (style.cursor !== 'pointer') return false;
  const parent = el.parentElement;
  return !parent || getComputedStyle(parent).cursor !== 'pointer';
}

export interface ElementState {
  value?: string;
  checked?: boolean | 'mixed';
  selected?: boolean;
  expanded?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  focused?: boolean;
}

export function getState(el: Element, redactValues = false): ElementState {
  const s: ElementState = {};
  const tag = tagOf(el);
  if (tag === 'input' || tag === 'textarea') {
    const input = el as HTMLInputElement;
    const type = (input.type || '').toLowerCase();
    if (type === 'checkbox' || type === 'radio') s.checked = input.indeterminate ? 'mixed' : input.checked;
    else if (type === 'password') s.value = input.value ? `[hidden, ${input.value.length} chars]` : '';
    else if (!['submit', 'button', 'reset', 'image', 'file'].includes(type)) s.value = redactValues && input.value ? '[redacted]' : input.value;
    if (input.required) s.required = true;
  } else if (tag === 'select') {
    const sel = el as HTMLSelectElement;
    s.value = [...sel.selectedOptions].map((o) => collapse(o.label || o.text, 60)).join(', ');
  } else if (el instanceof HTMLElement && el.isContentEditable) {
    s.value = redactValues ? '[redacted]' : collapse(el.innerText, 200);
  }
  const ariaChecked = el.getAttribute('aria-checked');
  if (ariaChecked) s.checked = ariaChecked === 'mixed' ? 'mixed' : ariaChecked === 'true';
  const sel = el.getAttribute('aria-selected');
  if (sel) s.selected = sel === 'true';
  const exp = el.getAttribute('aria-expanded');
  if (exp) s.expanded = exp === 'true';
  if (tag === 'details') s.expanded = (el as HTMLDetailsElement).open;
  const pressed = el.getAttribute('aria-pressed');
  if (pressed) s.pressed = pressed === 'true';
  if (isDisabled(el)) s.disabled = true;
  if (el.getAttribute('aria-invalid') === 'true' || (el as HTMLInputElement).validity?.valid === false) s.invalid = true;
  if (deepActiveElement() === el) s.focused = true;
  return s;
}

export function formatState(s: ElementState): string {
  const parts: string[] = [];
  if (s.value !== undefined) parts.push(`value=${JSON.stringify(collapse(s.value, 120))}`);
  if (s.checked !== undefined) parts.push(s.checked === 'mixed' ? 'mixed' : s.checked ? 'checked' : 'unchecked');
  if (s.selected) parts.push('selected');
  if (s.expanded !== undefined) parts.push(s.expanded ? 'expanded' : 'collapsed');
  if (s.pressed) parts.push('pressed');
  if (s.disabled) parts.push('disabled');
  if (s.required) parts.push('required');
  if (s.invalid) parts.push('invalid');
  if (s.focused) parts.push('focused');
  return parts.join(' ');
}

export function describeElement(el: Element): string {
  const role = getRole(el);
  const name = getAccessibleName(el, 80);
  const label = role === 'generic' ? tagOf(el) : role;
  return name ? `${label} "${name}"` : label;
}

export function deepActiveElement(doc: Document = document): Element | null {
  let a: Element | null = doc.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
}

export function deepElementFromPoint(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

/** Composed-tree containment (crosses shadow boundaries). */
export function composedContains(ancestor: Element, node: Element | null): boolean {
  let n: Node | null = node;
  while (n) {
    if (n === ancestor) return true;
    n = n.parentNode ?? (n instanceof ShadowRoot ? n.host : null);
  }
  return false;
}

export function isOwnUi(el: Element): boolean {
  return !!el.closest(`[${IAW_ROOT_ATTR}]`);
}
