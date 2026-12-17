import { describe, expect, it } from 'vitest';
import { classifyToolCall } from '../../src/agent/policy';
import { describeDialogs } from '../../src/content/dom/dialogs';

describe('native dialogs', () => {
  it('accepting a dialog raises the risk and classifies the dialog text', () => {
    const facts = { tag: 'button', role: 'button', name: 'OK', isSubmit: false, formHasPassword: false, formHasPayment: false, formIsSearch: false, inDialog: false };
    const plain = classifyToolCall({ tool: 'click', args: { ref: 'e1' }, preflight: { pageUrl: 'https://a.example/', target: 'button "OK"', facts } });
    expect(plain.categories).toEqual([]);
    const accepted = classifyToolCall({ tool: 'click', args: { ref: 'e1', accept_dialog: true }, preflight: { pageUrl: 'https://a.example/', target: 'button "OK"', facts, dialogText: 'Delete all 12 invoices?' } });
    expect(accepted.categories).toEqual(['delete']);
    expect(accepted.level).toBe('high');
    expect(accepted.reasons).toEqual(["Answers OK to the page's dialog", 'Target text mentions “Delete” (in the dialog)']);
    const unknownText = classifyToolCall({ tool: 'click', args: { ref: 'e1', accept_dialog: true }, preflight: { pageUrl: 'https://a.example/', facts } });
    expect(unknownText.level).toBe('medium');
  });

  it('tells the agent what each dialog said and how IAW answered', () => {
    const text = describeDialogs([
      { kind: 'alert', message: 'Saved.', answer: null, at: 0 },
      { kind: 'confirm', message: 'Sure?', answer: false, at: 0 },
      { kind: 'confirm', message: 'Sure?', answer: true, at: 0 },
      { kind: 'prompt', message: 'Name?', answer: null, at: 0 },
      { kind: 'prompt', message: 'Name?', answer: 'Q4', at: 0 },
    ]);
    expect(text.split('\n')).toEqual([
      'The page showed an alert: “Saved.” (dismissed by IAW).',
      'The page asked for confirmation: “Sure?” – IAW answered Cancel. If the task requires confirming it, repeat the action with accept_dialog: true.',
      'The page asked for confirmation: “Sure?” – IAW answered OK.',
      'The page asked for input: “Name?” – IAW answered Cancel. To answer, repeat the action with accept_dialog: true and dialog_text.',
      'The page asked for input: “Name?” – IAW entered "Q4".',
    ]);
  });
});
