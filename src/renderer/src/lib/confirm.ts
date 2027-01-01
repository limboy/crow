/** Asks before deleting records, in the same words wherever it's done from. */
export function confirmDeleteRecords(count = 1): Promise<boolean> {
  const title = count === 1 ? 'Delete this record?' : `Delete ${count} records?`
  return window.api.showConfirmDialog({
    title,
    message: title,
    detail: `You can get ${count === 1 ? 'it' : 'them'} back with Undo until the document is closed.`,
    confirmLabel: 'Delete',
    cancelLabel: 'Cancel',
    destructive: true
  })
}
