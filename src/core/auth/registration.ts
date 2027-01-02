import { z } from 'zod';

export const registrationProfile = z.object({
  email: z.email().max(254).toLowerCase(),
  name: z.string().trim().min(1).max(200),
});

const id = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.int().positive());
const detail = z.string().trim().max(80);
export const reviewForm = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('reject'), id }),
  z.strictObject({
    intent: z.literal('approve'),
    id,
    name: detail.min(1),
    department: detail,
    position: detail,
    // Super admin grants require a separate confirmation in People.
    roleId: id.refine((value) => value !== 1),
  }),
]);
export type Review = z.infer<typeof reviewForm>;
