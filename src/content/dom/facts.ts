import type { ElementFacts } from '../../shared/tools';
import { formOf } from './actions';
import { collapse, getAccessibleName, getRole, tagOf } from './semantics';

const PAYMENT_SEL =
  'input[autocomplete^="cc-"], input[name*="card" i], input[name*="cvc" i], input[name*="cvv" i], input[name*="iban" i], input[id*="cardnumber" i], iframe[src*="stripe"], iframe[src*="braintree"], iframe[src*="adyen"]';

function isSearchForm(form: HTMLFormElement): boolean {
  if (form.getAttribute('role') === 'search' || form.closest('[role="search"], search')) return true;
  if (form.querySelector('input[type="search"]')) return true;
  if (/search|suche/i.test(form.getAttribute('action') ?? '')) return true;
  const textInputs = [...form.querySelectorAll('input')].filter((i) => !['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(i.type));
  return textInputs.length === 1 && /^(q|query|search|s|keyword|keywords|term|k)$/i.test(textInputs[0]!.name);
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
