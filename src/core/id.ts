/** A record number from a URL or a form: a whole number from 1 to 999,999,999, or null. */
export const idParam = (value: string | null | undefined) =>
  value && /^\d{1,9}$/.test(value) && Number(value) > 0 ? Number(value) : null;
