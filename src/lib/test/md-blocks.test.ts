// Page-builder block engine — the ROUND-TRIP suite. The sacred invariant:
// reassemble(splitBlocks(x)) === x, byte-identical, for every real-world
// markdown shape the fleet's repos contain (frontmatter, tables, nested lists,
// code fences, CRLF, setext headings, raw HTML, missing trailing newline…).
import { describe, it, expect } from 'vitest';
import {
  splitBlocks,
  reassemble,
  blockLabel,
  renderBlockHtml,
  renderPreviewHtml,
  frontmatterPrefixLength,
  escapeHtml,
  type MdBlock,
} from '../md-blocks';

const roundTrip = (content: string) => reassemble(splitBlocks(content));

// A realistic vbc-style page: frontmatter + headings + prose + a pricing table.
const VBC_STYLE = `---
title: 'Tarifs & Réservation'
status: published
description: 'Nos formules de domiciliation à Agadir.'
---

# Tarifs

Choisissez la formule qui correspond à votre activité.

| Formule | 6 mois | 12 mois |
| ------- | ------ | ------- |
| Domiciliation **simple** | 390 MAD | 690 MAD |
| Domiciliation + courrier | 590 MAD | 990 MAD |

## Ce qui est inclus

- Adresse commerciale
- Réception du courrier
  - Notification par email
  - Scan sur demande
- Attestation de domiciliation

> Note: tous les prix sont hors taxes.

Contactez-nous pour un devis personnalisé.
`;

describe('round-trip integrity (byte-identical)', () => {
  const fixtures: Record<string, string> = {
    'vbc-style page with frontmatter + table + nested list': VBC_STYLE,
    'empty file': '',
    'frontmatter only': '---\ntitle: X\n---\n',
    'frontmatter, no trailing newline in body': '---\ntitle: X\n---\n\n# Hi\n\nText with no final newline',
    'no frontmatter at all': '# Title\n\nBody paragraph.\n',
    'frontmatter with --- inside a quoted value': "---\ntitle: 'a --- b'\n---\n\nBody\n",
    'unclosed frontmatter (no closing ---)': '---\ntitle: X\n\n# Not frontmatter\n',
    'CRLF line endings': '---\r\ntitle: X\r\n---\r\n\r\n# Head\r\n\r\n| a | b |\r\n| - | - |\r\n| 1 | 2 |\r\n',
    'code fence with blank lines + fake heading inside':
      'Intro\n\n```js\nconst a = 1;\n\n# not a heading\n| not | a table |\n```\n\nAfter\n',
    'unclosed code fence at EOF': 'Text\n\n```\nraw stuff\nmore raw',
    'tilde fence': '~~~\nstuff\n~~~\n',
    'nested fence (4 backticks around 3)': '````md\n```\ninner\n```\n````\n',
    'setext headings': 'Title line\n=========\n\nSub title\n---------\n\nBody.\n',
    'hr variants': 'a\n\n---\n\n***\n\n_ _ _\n\nb\n',
    'raw HTML block': '<div class="x">\n  <p>hi</p>\n</div>\n\nAfter.\n',
    'table without trailing pipes': '| a | b\n| - | -\n| 1 | 2\n',
    'list with ordered + unordered + continuation':
      '1. one\n2. two\n   continued line\n- bullet\n* star\n+ plus\n',
    'multiple blank lines between blocks': '# A\n\n\n\nPara\n\n\n# B\n',
    'blank lines with trailing spaces': '# A\n   \n\t\nPara\n',
    'leading blank lines before first block': '\n\n# A\n',
    'file of only blank lines': '\n\n  \n',
    'heading with trailing hashes': '## Section ##\n',
    'paragraph interrupted by heading (no blank line)': 'text line\n# heading\nmore text\n',
    'paragraph then list with no blank line': 'intro:\n- a\n- b\n',
    'unicode + emoji': '---\ntitle: Café ☕\n---\n\n# Héllo wörld 🎉\n\nAçaí & crème brûlée.\n',
    'windows file no final newline': '# A\r\n\r\nText',
  };

  for (const [name, content] of Object.entries(fixtures)) {
    it(name, () => {
      expect(roundTrip(content)).toBe(content);
    });
  }

  it('random reassembly stress: joining split output always equals input', () => {
    // Permutations of building bricks glued in odd ways.
    const bricks = ['# H\n', '\n', 'para\n', '| a |\n| - |\n', '```\nx\n```\n', '- li\n', '<b>x</b>\n', '---\n'];
    for (let a = 0; a < bricks.length; a++) {
      for (let b = 0; b < bricks.length; b++) {
        const content = bricks[a] + bricks[b] + bricks[(a + b) % bricks.length];
        expect(roundTrip(content)).toBe(content);
      }
    }
  });
});

describe('block classification', () => {
  it('classifies the vbc-style page into the expected kinds', () => {
    const { prefix, blocks } = splitBlocks(VBC_STYLE);
    expect(prefix.startsWith('---\n')).toBe(true);
    expect(prefix.endsWith('---\n\n')).toBe(true);
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading', // # Tarifs
      'paragraph',
      'table',
      'heading', // ## Ce qui est inclus
      'list',
      'paragraph', // > blockquote edits as paragraph text
      'paragraph',
    ]);
  });

  it('locks code fences, raw HTML, and hr (raw-text editing only)', () => {
    const { blocks } = splitBlocks('```\nx\n```\n\n<div>x</div>\n\n---\n\npara\n');
    expect(blocks.map((b) => [b.kind, b.locked])).toEqual([
      ['code', true],
      ['html', true],
      ['hr', true],
      ['paragraph', false],
    ]);
  });

  it('keeps blank lines inside a fence as part of the code block', () => {
    const { blocks } = splitBlocks('```\na\n\nb\n```\n');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe('code');
    expect(blocks[0].text).toBe('```\na\n\nb\n```');
  });

  it('frontmatterPrefixLength covers the whole --- block, or 0 when absent', () => {
    expect(frontmatterPrefixLength('---\na: 1\n---\nbody')).toBe('---\na: 1\n---\n'.length);
    expect(frontmatterPrefixLength('# no fm\n')).toBe(0);
    expect(frontmatterPrefixLength('---\nunclosed')).toBe(0);
  });
});

describe('editing operations stay structurally sound', () => {
  it('editing one block changes only that block’s bytes', () => {
    const split = splitBlocks(VBC_STYLE);
    const idx = split.blocks.findIndex((b) => b.kind === 'heading');
    split.blocks[idx] = { ...split.blocks[idx], text: '# Nos tarifs' };
    const out = reassemble(split);
    expect(out).toContain('# Nos tarifs\n');
    expect(out).not.toContain('# Tarifs\n');
    // Everything else is untouched.
    expect(out).toContain('| Domiciliation **simple** | 390 MAD | 690 MAD |');
    expect(out.startsWith(split.prefix)).toBe(true);
  });

  it('reordering blocks preserves every block’s own bytes', () => {
    const split = splitBlocks('# A\n\npara one\n\n# B\n\npara two\n');
    const [a, p1, b, p2] = split.blocks;
    const out = reassemble({ prefix: split.prefix, blocks: [b, p2, a, p1] });
    // Each block carries ITS OWN trailing separator with it when moved.
    expect(out).toBe('# B\n\npara two\n# A\n\npara one\n\n');
  });

  it('deleting a block removes exactly its text + separator', () => {
    const split = splitBlocks('# A\n\ngone\n\n# B\n');
    const blocks = split.blocks.filter((b) => b.text !== 'gone');
    expect(reassemble({ ...split, blocks })).toBe('# A\n\n# B\n');
  });
});

describe('blockLabel', () => {
  const mk = (kind: MdBlock['kind'], text: string): MdBlock => ({ kind, text, sep: '\n', locked: false });
  it('labels each kind usefully', () => {
    expect(blockLabel(mk('heading', '## Ce qui est inclus'))).toBe('Ce qui est inclus');
    expect(blockLabel(mk('code', '```js\nx\n```'))).toBe('Code (js)');
    expect(blockLabel(mk('table', '| Formule | 6 mois | 12 mois |'))).toBe('Table: Formule · 6 mois · 12 mois');
    expect(blockLabel(mk('list', '- Adresse commerciale'))).toBe('List: Adresse commerciale');
    expect(blockLabel(mk('paragraph', 'Short text'))).toBe('Short text');
    expect(blockLabel(mk('hr', '---'))).toBe('Divider');
  });
});

describe('sanitized preview rendering', () => {
  it('escapes script tags everywhere — raw HTML is never injected', () => {
    const { blocks } = splitBlocks('<script>alert(1)</script>\n\npara with <img src=x onerror=alert(1)>\n');
    const html = renderPreviewHtml(blocks);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
  });

  it('renders a GFM table with header + body rows', () => {
    const { blocks } = splitBlocks('| a | b |\n| - | - |\n| **1** | 2 |\n');
    const html = renderBlockHtml(blocks[0]);
    expect(html).toContain('<th>a</th>');
    expect(html).toContain('<td><strong>1</strong></td>');
  });

  it('renders headings, lists, code, hr', () => {
    const { blocks } = splitBlocks('## Hey\n\n- one\n- two\n\n```\ncode & <stuff>\n```\n\n---\n');
    const html = renderPreviewHtml(blocks);
    expect(html).toContain('<h2>Hey</h2>');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<pre><code>code &amp; &lt;stuff&gt;</code></pre>');
    expect(html).toContain('<hr/>');
  });

  it('only safe link targets become anchors; javascript: is stripped', () => {
    const { blocks } = splitBlocks('[ok](https://x.com) [rel](/page) [bad](javascript:alert(1))\n');
    const html = renderBlockHtml(blocks[0]);
    expect(html).toContain('href="https://x.com"');
    expect(html).toContain('href="/page"');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('bad'); // label survives as plain text
  });

  it('images become an honest placeholder, never a remote load', () => {
    const { blocks } = splitBlocks('![logo](https://cdn.example.com/x.png)\n');
    const html = renderBlockHtml(blocks[0]);
    expect(html).not.toContain('<img');
    expect(html).toContain('[image: logo]');
  });

  it('setext headings render as headings', () => {
    const { blocks } = splitBlocks('Big Title\n=========\n');
    expect(renderBlockHtml(blocks[0])).toBe('<h1>Big Title</h1>');
  });

  it('escapeHtml covers the dangerous four', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
});
