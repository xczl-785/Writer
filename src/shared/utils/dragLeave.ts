/**
 * Returns true when a `dragleave` event actually exits the drop zone container
 * (either moving to an element outside `currentTarget` or leaving the window
 * entirely with `relatedTarget === null`).
 */
export function isLeavingDropZone(
  currentTarget: Node,
  relatedTarget: EventTarget | null,
): boolean {
  if (!relatedTarget) {
    return true;
  }
  return !currentTarget.contains(relatedTarget as Node);
}
