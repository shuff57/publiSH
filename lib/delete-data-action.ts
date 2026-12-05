// Client-side steps of the admin "Delete this person's data" button
// (app/(admin)/admin/privacy-requests/DeleteDataButton.tsx), kept free of React so they can be tested.
export const DELETE_DATA_CONFIRM_BASE =
  'Delete this person’s data now? This cannot be undone (order records are kept). Their email address is erased from the request log too, so you cannot reply afterwards: send your reply to the address below FIRST, then press OK.';
export const deleteDataConfirm = (email: string) => `${DELETE_DATA_CONFIRM_BASE}\n\nReply to: ${email}`;

export type DeleteDataOutcome = { status: 'cancelled' } | { status: 'done' } | { status: 'error'; message: string };

export async function requestDataDeletion(
  id: number,
  email: string,
  deps: { confirm: (msg: string) => boolean; fetch: typeof fetch } = {
    confirm: (m) => window.confirm(m),
    fetch: (...a) => fetch(...a),
  }
): Promise<DeleteDataOutcome> {
  if (!deps.confirm(deleteDataConfirm(email))) return { status: 'cancelled' };
  try {
    const res = await deps.fetch(`/api/admin/privacy-requests/${id}/delete-data`, { method: 'POST' });
    const json = (await res.json()) as { success: boolean; error?: string };
    return json.success ? { status: 'done' } : { status: 'error', message: json.error ?? 'Failed' };
  } catch {
    return { status: 'error', message: 'Network error' };
  }
}
