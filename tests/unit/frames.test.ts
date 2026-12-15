import { describe, expect, it } from 'vitest';
import { frameOfRef, labelFrameMatches, originOf, refPrefixFor, spliceFrames, targetFrame } from '../../src/background/frames';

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
