import type { ElementFacts } from '../../shared/tools';
import { enterSubmitsForm, formOf } from './actions';
import { collapse, describeElement, getAccessibleName, getRole, tagOf } from './semantics';

const PAYMENT_SEL =
  'input[autocomplete^="cc-"], input[name*="card" i], input[name*="cvc" i], input[name*="cvv" i], input[name*="iban" i], input[id*="cardnumber" i], iframe[src*="stripe"], iframe[src*="braintree"], iframe[src*="adyen"]';

function isSearchForm(form: HTMLFormElement): boolean {
  if (form.getAttribute('role') === 'search' || form.closest('[role="search"], search')) return true;
  if (form.querySelector('input[type="search"]')) return true;
  if (/search|suche/i.test(form.getAttribute('action') ?? '')) return true;
  const textInputs = [...form.querySelectorAll('input')].filter((i) => !['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(i.type));
  return textInputs.length === 1 && /^(q|query|search|s|keyword|keywords|term|k)$/i.test(textInputs[0]!.name);
}

const NOT_FILLABLE = new Set(['hidden', 'submit', 'button', 'reset', 'image']);

/**
 * Why "type and submit" should not press Enter in this field yet: small models
 * ask for it on every field, which sent half-filled forms. Holds while the form
 * has other empty fields, or fields after this one. Search forms and forms
 * without a submit button are never held.
 */
export function openFieldsBeforeSubmit(el: Element): { fields: string[]; submitter: string } | null {
  const form = formOf(el);
  if (!form || !enterSubmitsForm(el) || isSearchForm(form)) return null;
  const controls = [...form.elements];
  const submitter = controls.find((c) => (c instanceof HTMLButtonElement || c instanceof HTMLInputElement) && c.type === 'submit' && c.getClientRects().length > 0);
  if (!submitter) return null;
  const open = controls.filter((c) => {
    if (c === el || !(c instanceof HTMLInputElement || c instanceof HTMLSelectElement || c instanceof HTMLTextAreaElement)) return false;
    if (NOT_FILLABLE.has(c.type) || c.matches(':disabled') || c.getClientRects().length === 0) return false;
    if (!(c instanceof HTMLSelectElement) && c.readOnly) return false;
    const follows = (el.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    return follows || c.value === '';
  });
  return open.length ? { fields: open.map((c) => describeElement(c)), submitter: describeElement(submitter) } : null;
}

export function elementFacts(el: Element): ElementFacts {
  const tag = tagOf(el);
  const form = formOf(el);
  const input = el as HTMLInputElement;
  const type = tag === 'input' ? (input.type || 'text').toLowerCase() : undefined;
  const isSubmit =
    !!form &&
    ((tag === 'button' && ((el as HTMLButtonElement).type || 'submit') === 'submit') || (tag === 'input' && (type === 'submit' || type === 'image')));
  return {
    tag,
    role: getRole(el),
    name: getAccessibleName(el, 120),
    inputType: type,
    autocomplete: el.getAttribute('autocomplete') ?? undefined,
    isSubmit,
    formAction: form?.getAttribute('action') ?? undefined,
    formText: form ? collapse((form as HTMLElement).innerText, 400) : undefined,
    formHasPassword: !!form?.querySelector('input[type="password"]'),
    formHasPayment: !!form?.querySelector(PAYMENT_SEL),
    formIsSearch: form ? isSearchForm(form) : false,
    href: el.closest('a[href]')?.getAttribute('href') ?? undefined,
    inDialog: !!el.closest('dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]'),
  };
}
