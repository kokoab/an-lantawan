import type { Permission, Person, Project } from './newsroom';

/** Same destinations for the interactive workspace and server-rendered admin forms. */
type Destination = [permission: Permission, label: string, icon: string, href: string];
export const publishing: Destination[] = [
  ['stories', 'Stories', 'file-text', '/admin/stories'],
  ['media', 'Media library', 'image', '/admin/media'],
  ['website', 'Website', 'globe', '/admin/home'],
  ['sumat', 'Sumat', 'message-square', '/admin/sumat'],
  ['sportsfest', 'Sportsfest', 'trophy', '/admin/sportsfest'],
  ['print', 'Print issues', 'book-open-text', '/admin/print'],
];
export const administration: Destination[] = [
  ['website', 'Overview', 'layout-dashboard', '/admin/overview'],
  ['website', 'Site text', 'settings', '/admin/settings'],
  ['website', 'Menus', 'menu', '/admin/menus'],
  ['website', 'Sections', 'folders', '/admin/sections'],
  ['website', 'Redirects', 'move-right', '/admin/redirects'],
  ['website', 'Staff', 'users-round', '/admin/staff'],
  ['roles', 'Editor accounts', 'shield-check', '/admin/editors'],
  ['roles', 'Activity', 'history', '/admin/activity'],
];

export type NavigationProject = Pick<
  Project,
  'id' | 'name' | 'year' | 'prefix' | 'logo' | 'logoUrl' | 'archived'
>;
export interface NavigationData {
  me: Person;
  permissions: Permission[];
  projects: NavigationProject[];
  unread: number;
  shared: boolean;
  byline?: string;
}
export const railKey = 'newsroom:collapsed';
