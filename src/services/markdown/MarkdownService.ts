import type {
  JSONContent,
  MarkdownParseHelpers,
  MarkdownRendererHelpers,
  MarkdownToken,
  RenderContext,
} from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import Highlight from '@tiptap/extension-highlight';
import { ListItem, TaskItem, TaskList } from '@tiptap/extension-list';
import Image from '@tiptap/extension-image';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';

export type EditorJSON = Record<string, unknown>;

const EMPTY_PARAGRAPH_PLACEHOLDER = '&nbsp;';
const NBSP_CHAR = '\u00A0';

function isEmptyParagraphNode(node: JSONContent | undefined): boolean {
  if (!node || node.type !== 'paragraph') return false;
  return !Array.isArray(node.content) || node.content.length === 0;
}

function isPlaceholderParagraphNode(node: JSONContent | undefined): boolean {
  if (!node || node.type !== 'paragraph') return false;
  const content = node.content;
  if (!Array.isArray(content) || content.length !== 1) return false;
  const only = content[0];
  return (
    only?.type === 'text' &&
    (only.text === EMPTY_PARAGRAPH_PLACEHOLDER || only.text === NBSP_CHAR)
  );
}

function normalizeParsedListItem(
  parsed: JSONContent | JSONContent[],
): JSONContent | JSONContent[] {
  if (Array.isArray(parsed)) {
    return parsed.map((item) => normalizeParsedListItem(item) as JSONContent);
  }
  if (!parsed || !Array.isArray(parsed.content)) {
    return parsed;
  }
  return {
    ...parsed,
    content: parsed.content.map((child) =>
      isPlaceholderParagraphNode(child) ? { ...child, content: [] } : child,
    ),
  };
}

function stripLeadingEmptyPlaceholder(
  node: JSONContent,
  rendered: string,
): string {
  const firstChild = Array.isArray(node.content) ? node.content[0] : undefined;
  if (!isEmptyParagraphNode(firstChild)) {
    return rendered;
  }
  return rendered.replace(
    /^(\s*(?:[-+*]|\d+\.)\s+(?:\[[ xX]\]\s+)?)&nbsp;(?=\r?\n|$)/,
    '$1',
  );
}

const baseListItemParse = ListItem.config.parseMarkdown;
const baseListItemRender = ListItem.config.renderMarkdown;
const baseTaskItemParse = TaskItem.config.parseMarkdown;
const baseTaskItemRender = TaskItem.config.renderMarkdown;

const MarkdownListItem = ListItem.extend({
  parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
    const parsed = baseListItemParse
      ? baseListItemParse.call(this, token, helpers)
      : [];
    return normalizeParsedListItem(parsed);
  },
  renderMarkdown(
    node: JSONContent,
    helpers: MarkdownRendererHelpers,
    ctx: RenderContext,
  ) {
    const rendered = baseListItemRender
      ? baseListItemRender.call(this, node, helpers, ctx)
      : '';
    return stripLeadingEmptyPlaceholder(node, rendered);
  },
});

const MarkdownTaskItem = TaskItem.extend({
  parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
    const parsed = baseTaskItemParse
      ? baseTaskItemParse.call(this, token, helpers)
      : [];
    return normalizeParsedListItem(parsed);
  },
  renderMarkdown(
    node: JSONContent,
    helpers: MarkdownRendererHelpers,
    ctx: RenderContext,
  ) {
    const rendered = baseTaskItemRender
      ? baseTaskItemRender.call(this, node, helpers, ctx)
      : '';
    return stripLeadingEmptyPlaceholder(node, rendered);
  },
});

/**
 * Schema-contributing extensions consumed by the Markdown manager.
 *
 * Every mark type and node type produced by `markdownManager.parse`
 * is ultimately resolved against the editor's ProseMirror schema via
 * `schema.nodeFromJSON(...)`. If an extension listed here has no
 * counterpart in the editor's extension list, parsed JSON will
 * contain types unknown to the editor schema and every paste / file
 * load that hits them will throw. Capability `markdown-clipboard`
 * CR-018 locks this invariant; see
 * `src/domains/editor/__tests__/schemaConsistency.test.ts`.
 */
export const markdownExtensions = [
  StarterKit.configure({ listItem: false }),
  MarkdownListItem,
  Highlight,
  TaskList,
  MarkdownTaskItem.configure({ nested: true }),
  Image,
  Table.configure({
    resizable: true,
  }),
  TableRow,
  TableHeader,
  TableCell,
];

export const markdownManager = new MarkdownManager({
  extensions: markdownExtensions,
  markedOptions: {
    gfm: true,
  },
});

export const MarkdownService = {
  async parse(md: string): Promise<EditorJSON> {
    return markdownManager.parse(md);
  },

  async serialize(doc: EditorJSON): Promise<string> {
    return markdownManager.serialize(doc);
  },
};
