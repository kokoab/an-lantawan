import type { Component } from 'svelte';
import type { Prompt } from './discard';

/** Plain tsc does not run the Svelte compiler for imports in .ts files. */
declare const Confirmation: Component<Prompt & { finish: (accepted: boolean) => void }>;
export default Confirmation;
