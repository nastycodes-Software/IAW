import { describe, expect, it } from 'vitest';
import { comparePageStates } from '../../src/background/frames';

describe('page around an iframe', () => {
  const base = { url: 'https://shop.example/checkout', title: 'Checkout', textLength: 500, dialogs: [], status: ['Total: 100 €'] };
  it('reports navigation, title, new dialogs, status messages and text changes', () => {
    expect(comparePageStates(base, { ...base, status: ['Total: 90 €'], textLength: 560, dialogs: ['dialog "Done": Thanks'] })).toEqual([
      'New dialog appeared – dialog "Done": Thanks',
      'Status message: “Total: 90 €”',
      'Text added: about 60 characters.',
    ]);
    expect(comparePageStates(base, { ...base, url: 'https://shop.example/done', title: 'Done' })).toEqual(['Navigated: https://shop.example/checkout → https://shop.example/done', 'Title is now: Done']);
  });
  it('ignores small text changes', () => {
    expect(comparePageStates(base, { ...base, textLength: 510 })).toEqual([]);
  });
});
