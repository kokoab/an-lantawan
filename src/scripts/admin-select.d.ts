/** Plain tsc needs a fallback for the server form adapter. Svelte resolves the component directly. */
declare module '*/newsroom/Select.svelte' {
  const Select: import('svelte').Component<{
    label: string;
    hideLabel: boolean;
    searchable: boolean;
    disabled: boolean;
    value: string;
    options: Array<{
      value: string;
      label: string;
      disabled: boolean;
      person?: { name: string; avatarUrl?: string };
      description?: string;
    }>;
    onchange: (value: string) => void;
  }>;
  export default Select;
}

declare module '*/newsroom/DatePicker.svelte' {
  const DatePicker: import('svelte').Component<{
    label: string;
    hideLabel: boolean;
    disabled: boolean;
    required: boolean;
    min: string;
    value: string;
    onchange: (value: string) => void;
  }>;
  export default DatePicker;
}
