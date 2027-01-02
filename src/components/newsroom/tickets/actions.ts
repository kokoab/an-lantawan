import type { Ticket, WorkspaceProps } from '../../../core/newsroom';

export type TicketActions = Pick<WorkspaceProps, 'data' | 'mutate' | 'refresh'> & {
  ticket: Ticket;
  busy: boolean;
  mark: (field: string, value: boolean) => void;
  run: (operation: () => Promise<unknown>, success?: string) => Promise<boolean>;
};
