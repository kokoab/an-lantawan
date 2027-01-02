import { request } from '../api';

export type Connections = {
  ok: true;
  facebook: boolean;
  drive: boolean;
  pageId?: string;
  demo: boolean;
};

export function loadConnections() {
  return request<Connections>(undefined, '/api/admin/newsroom/connections');
}
