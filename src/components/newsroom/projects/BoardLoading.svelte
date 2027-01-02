<script lang="ts">
import Icon from '../Icon.svelte';
import { defaultColumns, stageIcons } from './display';
import './board.css';
</script>
<div class="loading" role="status" aria-busy="true">
  <span class="visually-hidden">Loading board</span>
  <div class="nr-row" aria-hidden="true">
    {#each [['users','All assignees'],['calendar-days','Date'],['circle-dashed','Status'],['sliders-horizontal','Filter'],['users','Group by assignee']] as [icon,label]}
      <span class="nr-button"><Icon name={icon}/>{label}</span>
    {/each}
    <span class="nr-muted"><Icon name="clock-3"/> Manila time</span>
  </div>
  <div class="phone" aria-hidden="true"><strong>{defaultColumns[0].name}</strong><Icon name="chevron-down" size={16}/></div>
  <div class="nr-board" aria-hidden="true">
    {#each defaultColumns as column,index}
      <div class="nr-lane" class:current={index===0} data-stage={column.stage}>
        <header><Icon name={stageIcons[column.stage]} size={17}/><strong>{column.name}</strong><span></span><Icon name="ellipsis"/></header>
        {#each Array(index===0||index===3?3:2) as _,i}
          <div class="nr-board-card">
            {#if !index&&!i}<div class="cover"></div>{/if}
            <div class="lines"><div><i></i><i></i></div><b></b>{#if i===1 && (index===1||index===2)}<i></i>{/if}<i></i><div><i></i><i></i></div></div>
          </div>
        {/each}
      </div>
    {/each}
  </div>
</div>
<style>
  .phone{display:none}
  .loading{width:100%;min-width:0}
  .nr-row{margin-bottom:16px;overflow:hidden;flex-wrap:nowrap;white-space:nowrap}
  .nr-muted{margin-left:auto;font-size:13px}
  .nr-lane header span,.cover,i,b {display:block;border-radius:4px;background:var(--nr-placeholder);animation:pulse 1.5s ease-in-out infinite alternate}
  @keyframes pulse{to{opacity:.52}}
  .cover{height:88px;border-radius:0}
  .lines {padding:14px 13px;display:grid;align-items:center;gap:12px;min-height:138px}
  .lines div{display:flex;justify-content:space-between;align-items:center}
  i{width:55%;height:12px}b{width:80%;height:14px}
  .lines div i{width:27%}
  .lines div:last-child i:first-child{width:45%}
  .lines div:last-child i:last-child{width:26px;height:26px;border-radius:50%}
  @media(max-width:767px){.phone{display:flex;align-items:center;font-size:20px;gap:8px;min-height:44px;margin:-4px 0 12px}.nr-row>:nth-child(n+3){display:none}.cover{height:58px}}
</style>
