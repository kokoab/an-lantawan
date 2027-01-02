/** Public, JSON-safe contract between the authenticated workspace and its API.
 * IDs are stable database keys. Day/time inputs are Manila-local, instants ISO UTC. */
export const projectViews = [
  'summary',
  'plan',
  'board',
  'calendar',
  'list',
  'files',
  'settings',
] as const;
export const views = [
  ...projectViews,
  'for-you',
  'inbox',
  'schedule',
  'projects',
  'people',
  'notifications',
  'search',
] as const;
export type View = (typeof views)[number];
export type ProjectView = (typeof projectViews)[number];
export type Stage = 'todo' | 'review' | 'ready' | 'published';
export const stageNames: Record<Stage, string> = {
  todo: 'To do',
  review: 'For review',
  ready: 'Ready to publish',
  published: 'Published',
};
export type Permission =
  | 'tickets'
  | 'workflow'
  | 'publish'
  | 'plan'
  | 'projects'
  | 'roles'
  | 'stories'
  | 'media'
  | 'website'
  | 'sumat'
  | 'sportsfest'
  | 'print';
export type Logo =
  | 'torch'
  | 'initials'
  | 'newspaper'
  | 'trophy'
  | 'camera'
  | 'file-pen-line'
  | 'bookmark';
export interface Person {
  id: number;
  name: string;
  avatarUrl?: string | null;
  roleId?: number;
  department?: string;
  position?: string;
}
export interface Role {
  id: number;
  name: string;
  permissions: Permission[];
  protected?: boolean;
}
export const defaultTicketTypes = ['News', 'Opinion', 'Features', 'Sports', 'Sci-Tech'];
export interface Project {
  fields?: import('./newsroom-fields').ProjectField[] | null;
  reminderTime?: string;
  defaultFolder?: boolean;
  defaultDocument?: boolean;
  id: number;
  name: string;
  prefix: string;
  year: string;
  logo: Logo;
  logoUrl?: string | null;
  archived: boolean;
  defaultTime: string;
  ticketTypes?: string[];
  memberIds: number[];
  reviewerIds: number[];
  columns: { stage: Stage; name: string }[];
}
export interface Assignment {
  personId: number;
  duty: string;
}
export interface TicketFile {
  personId?: number;
  at?: string;
  id: number;
  name: string;
  url: string;
  previewUrl?: string | null;
  kind: string;
}
export interface ProjectEvent {
  id: number;
  projectId: number;
  name: string;
  description: string;
  startDate: string | null;
  endDate: string | null;
  completed: boolean;
  driveFolderUrl: string | null;
  ticketCount: number;
  publishedCount: number;
}
export interface Ticket {
  eventId?: number | null;
  eventDate?: string | null;
  eventEnd?: string | null;
  output?: string;
  tags?: string[];
  values?: Record<string, import('./newsroom-fields').FieldValue>;
  boardRank?: number | null;
  requirementsRich?: string | null;
  hasRichRequirements?: boolean;
  revision?: number;
  id: number;
  projectId: number;
  key: string;
  title: string;
  type: string;
  requirements: string;
  caption?: string;
  publishedAt?: string | null;
  driveFolderUrl?: string | null;
  stage: Stage;
  backlog: boolean;
  postAt: string | null;
  coverageAt: string | null;
  location: string;
  assignees: Assignment[];
  reviewerIds: number[];
  version: number;
  checks: { personId: number; version: number; at: string }[];
  files: TicketFile[];
  channels: string[];
  facebookUrls: string[];
  websiteUrl: string | null;
  storyId?: number | null;
  updatedAt: string;
}
export interface Activity {
  richText?: string | null;
  imageIds?: number[];
  id: number;
  ticketId: number;
  personId: number;
  kind: string;
  text: string;
  at: string;
}
export interface Plan {
  createdTickets: Record<string, number>;
  id: number;
  projectId: number;
  month: string;
  title: string;
  document: Record<string, unknown>;
  version: number;
  updatedAt: string;
}
export interface Notification {
  kind?: string;
  id: number;
  ticketId: number | null;
  text: string;
  at: string;
  read: boolean;
}
export interface NotificationPreferences {
  push: boolean;
  assignments: boolean;
  reviews: boolean;
  mentions: boolean;
  reminders: boolean;
  reminderHours: number;
}
export interface WorkspaceData {
  projectEvents?: ProjectEvent[];
  sectionNames?: string[];
  incompleteProjectIds?: number[];
  preferences: NotificationPreferences;
  me: Person;
  permissions: Permission[];
  projects: Project[];
  people: Person[];
  roles: Role[];
  tickets: Ticket[];
  activity: Activity[];
  plans: Plan[];
  notifications: Notification[];
}
export interface TicketTarget {
  eventId?: number | null;
  eventDate?: string;
  id?: number;
  projectId?: number;
  stage?: Stage;
  backlog?: boolean;
  postAt?: string;
}
export interface WorkspaceProps {
  data: WorkspaceData;
  view: View;
  project: Project | undefined;
  navigate: (view: View, projectId?: number) => void;
  openTicket: (target: TicketTarget) => void;
  refresh: () => Promise<void>;
  mutate: (action: string, fields: Record<string, unknown>) => Promise<MutationResult>;
  /** Register pending work until a successful save or explicit discard. */
  setDirty: (dirty: boolean) => void;
}
export interface MutationResult {
  ok: true;
  id?: number;
  ids?: number[];
  createdTickets?: Record<string, number>;
  version?: number;
  url?: string;
}
