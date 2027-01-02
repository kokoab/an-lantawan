<script lang="ts">
import { untrack } from 'svelte';
import type { Ticket, TicketTarget, WorkspaceProps } from '../../../core/newsroom';
import { request } from '../api';
import TicketDialog from '../TicketDialog.svelte';
import { failure } from './editorial';
import TicketDetail from './TicketDetail.svelte';
import TicketEditor from './TicketEditor.svelte';

const props: WorkspaceProps & { target: TicketTarget; close: () => void } = $props();
const id = $derived(props.target.id);
const recent = $derived(props.data.tickets.find((t) => t.id === id));
const needsDetail = $derived(!recent || (!!recent.hasRichRequirements && !recent.requirementsRich));
let loaded = $state.raw<{ id: number; ticket: Ticket | null }>();
let error = $state('');
let retry = $state(0);
const detail = $derived(loaded && loaded.id === id ? loaded.ticket : undefined);
const ticket = $derived.by(() => {
  if (!needsDetail) return recent;
  if (!recent) return detail;
  // Plain requirements are already available. Keep the same mounted dialog and
  // its draft even if a rich document was added by the latest save.
  if (detail === undefined) return recent;
  if (!detail) return null;
  // Opening a detail may race another editor's change. Never combine different revisions.
  const revision = recent.revision ?? 0;
  const fetched = detail.revision ?? 0;
  if (fetched > revision) return detail;
  if (fetched < revision) return recent;
  // The snapshot reflects current role and file access even if ticket text is unchanged.
  return { ...recent, requirementsRich: detail.requirementsRich };
});
$effect(() => {
  const requested = id;
  const snapshot = recent;
  // Also refresh tickets outside the bounded workspace page on subsequent mutations.
  const workspace = props.data;
  retry;
  error = '';
  if (!requested || !needsDetail) {
    loaded = undefined;
    return;
  }
  const cached = untrack(() => detail);
  if (cached && snapshot && cached.revision !== undefined && cached.revision === snapshot.revision)
    return;
  const controller = new AbortController();
  request<{ ok: true; ticket: Ticket | null }>(
    { signal: controller.signal },
    `/api/admin/newsroom/history?ticketId=${requested}&detail=1`,
  )
    .then((result) => {
      if (controller.signal.aborted || requested !== id || props.data !== workspace) return;
      if (
        result.ticket &&
        (result.ticket.id !== requested ||
          (result.ticket.revision ?? 0) < (snapshot?.revision ?? 0))
      )
        throw Error('The ticket changed while loading. Try again.');
      loaded = { id: requested, ticket: result.ticket };
    })
    .catch((reason) => {
      if (!controller.signal.aborted && requested === id && props.data === workspace)
        error = failure(reason);
    });
  return () => controller.abort();
});
</script>

{#key id}
  {#if !id&&props.data.permissions.includes('tickets')}
    <TicketEditor {...props}/>
  {:else if ticket}
    <TicketDetail {...props} {ticket} detailError={error} retryDetail={()=>retry++}/>
  {:else}
    <TicketDialog label="Ticket" onclose={props.close}>
      {#if error}<p class="nr-error" role="alert">{error}</p><button class="nr-button" onclick={()=>retry++}>Retry</button>
      {:else if detail===undefined&&id}<p role="status">Opening ticket…</p>
      {:else}<p>This ticket isn’t available.</p>{/if}
    </TicketDialog>
  {/if}
{/key}
