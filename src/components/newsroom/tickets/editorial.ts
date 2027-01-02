import { optionalDateTime, toDateTimeInput } from '../../../core/forms';
import type {
  Assignment,
  Project,
  Ticket,
  TicketTarget,
  WorkspaceData,
} from '../../../core/newsroom';
import { assignmentFieldId, type FieldRow, projectFields } from '../../../core/newsroom-fields';
import { request } from '../api';

export function typeIcon(type: string) {
  switch (type) {
    case 'Coverage':
    case 'Photos':
      return 'camera';
    case 'Graphics':
      return 'image';
    case 'Guide':
      return 'book-open-text';
    case 'Roundup':
      return 'calendar-days';
    default:
      return 'file-text';
  }
}
export function local(iso?: string | null) {
  return iso ? toDateTimeInput(new Date(iso)) : '';
}
export function instant(value: string) {
  const parsed = optionalDateTime.safeParse(value);
  if (!parsed.success || (value && toDateTimeInput(parsed.data) !== value))
    throw Error('Use a valid date and time in Manila.');
  return parsed.data?.toISOString() ?? null;
}
export function defaults(project: Project, data: WorkspaceData) {
  return [
    ...new Set([
      ...project.reviewerIds,
      ...data.people.filter((p) => p.roleId === 3).map((p) => p.id),
    ]),
  ];
}
export function https(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && value.length <= 2048;
  } catch {
    return false;
  }
}
export function failure(reason: unknown) {
  return reason instanceof Error ? reason.message : 'Something went wrong. Try again.';
}
export async function drive(id: number, action: 'folder' | 'document' | 'upload', file?: File) {
  const body = new FormData();
  body.set('id', String(id));
  body.set('action', action);
  if (file) {
    if (file.size > 20 * 1024 * 1024)
      throw Error('For files over 20 MB, upload directly to Drive and add the link.');
    body.set('file', file);
  }
  return request<{ ok: true; url?: string }>({ method: 'POST', body }, '/api/admin/newsroom/drive');
}
export function assigneeIds(people: Assignment[]) {
  return [...new Set(people.map((a) => a.personId))];
}
export function editorValues(ticket: Ticket) {
  const {
    id,
    version,
    projectId,
    title,
    type,
    requirements,
    requirementsRich,
    postAt,
    coverageAt,
    location,
    stage,
    backlog,
    assignees,
    reviewerIds,
    storyId,
    caption,
  } = ticket;
  return {
    id,
    version,
    projectId,
    title,
    type,
    requirements,
    requirementsRich,
    postAt,
    coverageAt,
    location,
    stage,
    backlog,
    assignees: assignees.map((a) => ({ ...a })),
    ...planningValues(ticket),
    reviewerIds: [...reviewerIds],
    storyId,
    caption: caption ?? '',
  };
}

/** Ticket edits and publication linking must carry all planning data across revisions. */
export function planningValues(ticket?: Ticket) {
  return {
    eventDate: ticket?.eventDate ?? null,
    eventEnd: ticket?.eventEnd ?? null,
    output: ticket?.output ?? '',
    eventId: ticket?.eventId ?? null,
    values: { ...ticket?.values },
  };
}

export function newTicketRow(
  project: Project | undefined,
  start: TicketTarget,
  personId = 0,
): FieldRow {
  const fields = project && projectFields(project);
  const duty = fields?.find((field) => field.kind === 'people')?.id;
  return {
    title: '',
    type: '',
    ...planningValues(),
    eventId:
      project && (!start.projectId || project.id === start.projectId)
        ? (start.eventId ?? null)
        : null,
    eventDate: fields?.some((field) => field.id === 'date') ? (start.eventDate ?? null) : null,
    assignees: duty && personId > 0 ? [{ personId, duty }] : [],
  };
}

export function initialStage(target: TicketTarget, data: WorkspaceData) {
  if (target.backlog) return 'todo';
  if (
    target.stage === 'review' ||
    (target.stage === 'ready' && data.permissions.includes('workflow'))
  )
    return target.stage;
  return 'todo';
}

export function driveDefaults(project: Project) {
  const document = project.defaultDocument ?? false;
  return { folder: document || (project.defaultFolder ?? true), document };
}

export function extraAssignments(project: Project | undefined, assignees: Assignment[]) {
  const fields = projectFields(project ?? {});
  return assignees.filter(
    (a) =>
      !fields.some((f) => f.kind === 'people' && f.id === assignmentFieldId(project ?? {}, a.duty)),
  );
}
