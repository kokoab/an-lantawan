import type { Activity, Permission, Ticket, TicketFile } from '../../core/newsroom';

/** Use the signed-in editor ID. Public bylines and project membership aren't file grants. */
export function canAccessDrive(
  ticket: Pick<Ticket, 'assignees' | 'reviewerIds'>,
  editorId: number,
  permissions: Permission[],
) {
  return (
    permissions.includes('tickets') ||
    permissions.includes('publish') ||
    ticket.reviewerIds.includes(editorId) ||
    ticket.assignees.some((a) => a.personId === editorId)
  );
}

export function canEditTicketFiles(
  ticket: Pick<Ticket, 'assignees' | 'reviewerIds' | 'stage'>,
  editorId: number,
  permissions: Permission[],
) {
  return ticket.stage !== 'published' && canAccessDrive(ticket, editorId, permissions);
}

export function isDriveFile(file: TicketFile) {
  if (file.kind.startsWith('drive-') || file.previewUrl) return true;
  const host = URL.parse(file.url)?.hostname;
  return host === 'drive.google.com' || host === 'docs.google.com';
}

export function visibleTicket(
  ticket: Ticket,
  editor: { id: number; permissions: Permission[] },
): Ticket {
  if (canAccessDrive(ticket, editor.id, editor.permissions)) return ticket;
  return {
    ...ticket,
    driveFolderUrl: null,
    files: ticket.files.filter((file) => !isDriveFile(file)),
  };
}

export function fileActivity(event: Activity, allowed: boolean): Activity {
  // Existing file events store the filename in free text, with no attachment ID.
  return event.kind === 'file' && !allowed
    ? { ...event, text: 'updated the ticket files.' }
    : event;
}
