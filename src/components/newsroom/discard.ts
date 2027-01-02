import { mount, unmount } from 'svelte';
import Confirmation from './Confirmation.svelte';

export interface Prompt {
  title?: string;
  message?: string;
  confirm?: string;
  cancel?: string;
  destructive?: boolean;
}

let pending = false;

/** A second Escape or navigation cannot accept a prompt that's already open. */
export async function confirmDiscard(options: Prompt = {}): Promise<boolean> {
  if (pending) return false;
  pending = true;
  const trigger = document.activeElement;
  try {
    return await new Promise<boolean>((resolve) => {
      const dialog = mount(Confirmation, {
        target: document.body,
        props: {
          ...options,
          finish: (accepted: boolean) => {
            void unmount(dialog);
            if (trigger instanceof HTMLElement && trigger.isConnected)
              trigger.focus({ preventScroll: true });
            resolve(accepted);
          },
        },
      });
    });
  } finally {
    pending = false;
  }
}
