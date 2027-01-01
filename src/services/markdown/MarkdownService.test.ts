import { describe, it, expect } from 'vitest';
import { MarkdownService, markdownManager } from './MarkdownService';

describe('MarkdownService Roundtrip', () => {
  const cases = [
    {
      name: 'headings',
      input: '# H1\n\n## H2\n\n### H3',
      mustContain: ['# H1', '## H2', '### H3'],
    },
    {
      name: 'bold and italic',
      input: 'This is **bold** and this is *italic*.',
      mustContain: ['**bold**', '*italic*'],
    },
    {
      name: 'fenced code',
      input: '```ts\nconst x = 1;\n```',
      mustContain: ['```ts', 'const x = 1;', '```'],
    },
    {
      name: 'nested lists',
      input: '- item 1\n    - subitem a\n1. first\n2. second',
      mustContain: ['- item 1', '- subitem a', '1. first', '2. second'],
    },
    {
      name: 'blockquote',
      input: '> This is a blockquote.',
      mustContain: ['> This is a blockquote.'],
    },
    {
      name: 'images',
      input: '![alt text](https://example.com/image.png)',
      mustContain: ['![alt text](https://example.com/image.png)'],
    },
    {
      name: 'tables (gfm)',
      input:
        '| Name | Age | City |\n| --- | ---: | --- |\n| Alice | 30 | Paris |\n| Bob | 25 | Berlin |',
      mustContain: ['| Name', '| -', '| Alice', '| Bob'],
    },
    {
      name: 'task list (gfm)',
      input: '- [ ] todo item\n- [x] done item',
      mustContain: ['- [ ] todo item', '- [x] done item'],
    },
    {
      name: 'highlight (gfm)',
      input: 'This is ==highlighted== text.',
      mustContain: ['==highlighted=='],
    },
  ];

  it.each(cases)(
    'should maintain semantic fidelity for $name',
    async ({ input, mustContain }) => {
      const doc = await MarkdownService.parse(input);
      const output = await MarkdownService.serialize(doc);

      mustContain.forEach((token) => {
        expect(output).toContain(token);
      });
    },
  );

  it('should handle double roundtrip', async () => {
    const input =
      '# Title\n\n**Bold** and *Italic* text.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconsole.log("hello");\n```';
    const doc1 = await MarkdownService.parse(input);
    const output1 = await MarkdownService.serialize(doc1);

    const doc2 = await MarkdownService.parse(output1);
    const output2 = await MarkdownService.serialize(doc2);

    expect(output1).toBe(output2);
  });
});

describe('MarkdownService shared manager', () => {
  it('exposes a shared markdownManager', async () => {
    expect(markdownManager).toBeDefined();

    const doc = await MarkdownService.parse('# Title');
    const output = await MarkdownService.serialize(doc);

    expect(output).toContain('# Title');
  });
});

describe('MarkdownService empty list item &nbsp; regression', () => {
  it('serializes and re-parses empty bullet list items without leaking &nbsp;', async () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '111' }] },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: '1111' }],
                },
              ],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph' }],
            },
          ],
        },
      ],
    };

    const md = await MarkdownService.serialize(doc);
    expect(md).not.toContain('&nbsp;');

    const reparsed = (await MarkdownService.parse(md)) as {
      content: Array<{
        type: string;
        content?: Array<{
          type: string;
          content?: Array<{ type: string; content?: unknown[] }>;
        }>;
      }>;
    };
    const bulletList = reparsed.content.find((n) => n.type === 'bulletList');
    expect(bulletList?.content).toHaveLength(2);
    expect(bulletList?.content?.[1]?.content?.[0]?.content ?? []).toEqual([]);
  });

  it('serializes and re-parses empty ordered and task list items without leaking &nbsp;', async () => {
    const orderedDoc = {
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'first' }],
                },
              ],
            },
            { type: 'listItem', content: [{ type: 'paragraph' }] },
          ],
        },
      ],
    };
    const orderedMd = await MarkdownService.serialize(orderedDoc);
    expect(orderedMd).not.toContain('&nbsp;');
    const reparsedOrdered = await MarkdownService.parse(orderedMd);
    expect(JSON.stringify(reparsedOrdered)).not.toContain('&nbsp;');

    const taskDoc = {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'todo' }],
                },
              ],
            },
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [{ type: 'paragraph' }],
            },
          ],
        },
      ],
    };
    const taskMd = await MarkdownService.serialize(taskDoc);
    expect(taskMd).not.toContain('&nbsp;');
    const reparsedTask = await MarkdownService.parse(taskMd);
    expect(JSON.stringify(reparsedTask)).not.toContain('&nbsp;');
  });

  it('normalizes legacy files containing &nbsp; in list items back to empty paragraphs', async () => {
    const legacyMd =
      '111\n\n- 1111\n- &nbsp;\n\n1. aaa\n2. &nbsp;\n\n- [ ] todo\n- [ ] &nbsp;';
    const parsed = await MarkdownService.parse(legacyMd);
    expect(JSON.stringify(parsed)).not.toContain('&nbsp;');
  });
});
