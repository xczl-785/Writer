import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

describe('App folder-drop wiring', () => {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const source = [
    readFileSync(join(currentDir, 'App.tsx'), 'utf-8'),
    readFileSync(join(currentDir, 'hooks', 'useAppDragDrop.ts'), 'utf-8'),
  ].join('\n');

  it('routes empty-state and editor drops through folder-only classification before workspace handling', () => {
    expect(source).toContain('getCurrentWindow().onDragDropEvent');
    expect(source).toContain('classifyDroppedPaths(');
    expect(source).toContain('FsService.getPathKind');
    expect(source).toContain(
      "setStatus('error', t('workspace.dragFoldersOnly'))",
    );
    expect(source).toContain(
      "setStatus('error', t('workspace.dropInEditorDisabled'))",
    );
    expect(source).toContain(
      'setIsEditorDropBlocked(hasWorkspace && !zone.sidebar && zone.main)',
    );
    expect(source).toContain('if (zone.sidebar) {');
    expect(source).toContain('void handleDroppedFolders(paths, true);');
    expect(source).toContain('isExternalDragOver={isSidebarDragOver}');
    expect(source).toContain('dragClassificationType={dragClassificationType}');
    expect(source).toContain('isDragOver={isEditorDragOver}');
    expect(source).toContain('DragDropHint');
    expect(source).toContain('<DragDropHint');
    expect(source).toContain('EditorDropBlockedOverlay');
    expect(source).toContain('<EditorDropBlockedOverlay');
    expect(source).not.toContain("t('workspace.dropBlockedTitle')");
    expect(source).not.toContain('WORKSPACE ONLY');
  });
});
