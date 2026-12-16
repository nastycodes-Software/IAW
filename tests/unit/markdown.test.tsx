import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../../src/ui/markdown';

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

describe('Markdown lists', () => {
  it('nests indented items under their parent instead of flattening them', () => {
    const out = html('1. Project Setup:\n   - Create manifest\n   - Set up Vite\n2. Core Features:\n   - Command bar');
    expect(out).toBe(
      '<div class="iaw-prose"><ol><li>Project Setup:<ul><li>Create manifest</li><li>Set up Vite</li></ul></li><li>Core Features:<ul><li>Command bar</li></ul></li></ol></div>',
    );
  });

  it('keeps all items when the first one is indented deeper than the rest', () => {
    const out = html('  - a\n- b\n- c');
    expect(out).toContain('<li>a</li>');
    expect(out).toContain('<li>b</li><li>c</li>');
  });

  it('joins continuation lines and loose lists, and keeps the start number', () => {
    const out = html('3. first\n   still first\n\n4. second');
    expect(out).toBe('<div class="iaw-prose"><ol start="3"><li>first still first</li><li>second</li></ol></div>');
  });
});
