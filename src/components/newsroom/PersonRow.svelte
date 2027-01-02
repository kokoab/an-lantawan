<script lang="ts">
import type { Person } from '../../core/newsroom';
import Avatar from './Avatar.svelte';
import Icon from './Icon.svelte';

let {
  person,
  role,
  disabled = false,
  onremove,
}: {
  person?: Pick<Person, 'name' | 'avatarUrl' | 'position'>;
  role: string;
  disabled?: boolean;
  onremove: () => void;
} = $props();
</script>

<div class="person">
  {#if person}<Avatar {person} size={25}/>{:else}<Icon name="users"/>{/if}
  <span>{person?.name ?? 'Former member'}</span>
  {#if person?.position}<small>{person.position}</small>{/if}
  <button type="button" class="nr-icon-button" aria-label={'Remove '+role+' '+(person?.name??'former member')} title={'Remove '+role} {disabled} onclick={onremove}><Icon name="x" size={15}/></button>
</div>
<style>
  .person{display:flex;align-items:center;gap:8px;min-height:34px;font-weight:500;padding-inline:4px;font-size:14px}
  .person span{flex:1;overflow-wrap:anywhere}
  .person small{font-size:13px;color:var(--nr-muted);font-weight:400;overflow-wrap:anywhere;max-width:40%}
  .person button{min-height:32px;width:32px}
</style>
