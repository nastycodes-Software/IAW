import { describe, expect, it } from 'vitest';
import { frameOfRef, labelFrameMatches, originOf, parseTabKey, refPrefixFor, spliceFrames, tabOfRef, targetFrame, targetTab } from '../../src/background/frames';

describe('frame-aware refs', () => {
  it('routes refs to the frame that owns them', () => {
    expect(frameOfRef('e12')).toBe(0);
    expect(frameOfRef('f7.e3')).toBe(7);
    expect(frameOfRef(' f42.e1 ')).toBe(42);
    expect(frameOfRef('f7e3')).toBe(0);
    expect(frameOfRef('f7.x3')).toBe(0);
    expect(frameOfRef(undefined)).toBe(0);
    expect(targetFrame({ ref: 'f9.e1' })).toBe(9);
    expect(targetFrame({ scope: 'f9.e1' })).toBe(9);
    expect(targetFrame({})).toBe(0);
  });

  it('gives each frame its own ref prefix', () => {
    expect(refPrefixFor(0)).toBe('e');
    expect(refPrefixFor(15)).toBe('f15.e');
    expect(refPrefixFor(0, 1)).toBe('e');
    expect(refPrefixFor(0, 3)).toBe('t3.e');
    expect(refPrefixFor(15, 2)).toBe('t2.f15.e');
  });

  it('routes refs to the task tab that owns them', () => {
    expect(tabOfRef('e4')).toBe(1);
    expect(tabOfRef('f7.e3')).toBe(1);
    expect(tabOfRef('t2.e4')).toBe(2);
    expect(tabOfRef('t3.f7.e3')).toBe(3);
    expect(frameOfRef('t3.f7.e3')).toBe(7);
    expect(frameOfRef('t3.e1')).toBe(0);
    expect(tabOfRef('t2e4')).toBeUndefined();
    expect(tabOfRef(undefined)).toBeUndefined();
    expect(targetTab({ ref: 't4.e1' })).toBe(4);
    expect(targetTab({ scope: 't4.f2.e1' })).toBe(4);
    expect(targetTab({ scope: 't1' })).toBe(1);
    expect(targetTab({ scope: 'main' })).toBeUndefined();
    expect(targetTab({})).toBeUndefined();
  });

  it('parses tab handles', () => {
    expect(parseTabKey('t2')).toBe(2);
    expect(parseTabKey(' T12 ')).toBe(12);
    expect(parseTabKey('3')).toBe(3);
    expect(parseTabKey(4)).toBe(4);
    expect(parseTabKey('t0')).toBeUndefined();
    expect(parseTabKey('tab two')).toBeUndefined();
    expect(parseTabKey(undefined)).toBeUndefined();
  });

  it('splices child outlines below their iframe lines, deepest index first', () => {
    const parent = ['URL: x', '', 'heading 1 "Checkout"', '[e2] iframe "A":', '[e3] button "Pay"', '  [e4] iframe "B":'].join('\n');
    const out = spliceFrames(
      parent,
      [
        { token: 'a', line: 3, depth: 0 },
        { token: 'b', line: 5, depth: 1 },
        { token: 'c', line: 99, depth: 0 },
      ],
      new Map([
        ['a', '(frame content from a.example)\n[f5.e1] textbox "Code"'],
        ['b', '[f6.e1] link "Help"'],
        ['c', 'ignored'],
      ]),
    );
    expect(out.split('\n')).toEqual([
      'URL: x',
      '',
      'heading 1 "Checkout"',
      '[e2] iframe "A":',
      '  (frame content from a.example)',
      '  [f5.e1] textbox "Code"',
      '[e3] button "Pay"',
      '  [e4] iframe "B":',
      '    [f6.e1] link "Help"',
    ]);
  });

  it('labels find matches from a frame and drops non-match lines', () => {
    expect(labelFrameMatches('[f5.e1] button "Apply"\n[f5.e2] link "Terms"', 'Promo')).toEqual(['[f5.e1] button "Apply" (in iframe "Promo")', '[f5.e2] link "Terms" (in iframe "Promo")']);
    expect(labelFrameMatches('No elements matching "x". Try a different wording, get_page, or scroll.', '')).toEqual([]);
    expect(labelFrameMatches('[f5.e1] button "Go"', '')).toEqual(['[f5.e1] button "Go" (in an iframe)']);
  });

  it('describes frame origins for approvals', () => {
    expect(originOf('https://js.stripe.com/v3/frame.html')).toBe('js.stripe.com');
    expect(originOf('about:srcdoc')).toBe('about:srcdoc');
    expect(originOf('data:text/html,x')).toBe('data:');
    expect(originOf(undefined)).toBe('unknown origin');
  });
});
