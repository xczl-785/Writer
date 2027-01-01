import { describe, expect, it } from 'vitest';
import { isLeavingDropZone } from './dragLeave';

describe('isLeavingDropZone', () => {
  it('returns false when moving between child elements inside the same container', () => {
    const container = document.createElement('div');
    const child = document.createElement('div');
    container.appendChild(child);

    expect(isLeavingDropZone(container, child)).toBe(false);
  });

  it('returns true when moving to a sibling container outside the drop zone', () => {
    const parent = document.createElement('div');
    const editorZone = document.createElement('div');
    const sidebarZone = document.createElement('div');
    parent.append(editorZone, sidebarZone);

    expect(isLeavingDropZone(editorZone, sidebarZone)).toBe(true);
  });

  it('returns true when leaving the window entirely (relatedTarget is null)', () => {
    const container = document.createElement('div');

    expect(isLeavingDropZone(container, null)).toBe(true);
  });
});
