import { defaultTicketTypes, type Project, type WorkspaceData } from '../../core/newsroom';

/** Keep a previously saved type editable even after a section was retired. */
export function getTicketTypes(
  project: Pick<Project, 'ticketTypes'> | undefined,
  data: Pick<WorkspaceData, 'sectionNames'>,
  currentType?: string,
): string[] {
  const types = project?.ticketTypes?.length ? project.ticketTypes : data.sectionNames;
  const choices = types?.length ? types : defaultTicketTypes;
  return currentType && !choices.includes(currentType) ? [...choices, currentType] : choices;
}
