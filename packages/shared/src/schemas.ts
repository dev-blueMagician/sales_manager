/**
 * Input schemas shared by the browser and the server. The server always validates with these (NFR-7); the browser may
 * use them to check a form before sending it.
 */
import { z } from 'zod';
import { ROLES } from './permissions';

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'At least 3 characters')
  .max(32, 'At most 32 characters')
  .regex(/^[A-Za-z0-9._-]+$/, 'Letters, digits, dot, dash and underscore only');

export const passwordSchema = z
  .string()
  .min(8, 'At least 8 characters')
  .max(128, 'At most 128 characters');

export const displayNameSchema = z.string().trim().min(1, 'Required').max(60, 'At most 60 characters');

export const pinSchema = z.string().regex(/^\d{4,6}$/, '4 to 6 digits');

export const currencySchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Three letters, such as USD'),
  name: z.string().trim().min(1, 'Required').max(40),
  symbol: z.string().trim().min(1, 'Required').max(6),
  decimals: z.number().int().min(0).max(3),
});
export type CurrencyInput = z.infer<typeof currencySchema>;

function passwordIsNotUsername(value: { username: string; password: string }): boolean {
  return value.password.trim().toLowerCase() !== value.username.trim().toLowerCase();
}
const passwordNotUsernameIssue = { message: "The password can't be the username", path: ['password'] };

export const newAccountSchema = z
  .object({
    username: usernameSchema,
    displayName: displayNameSchema,
    password: passwordSchema,
  })
  .refine(passwordIsNotUsername, passwordNotUsernameIssue);

export const firstRunSchema = z.object({
  storeName: z.string().trim().min(1, 'Required').max(80),
  homeCurrency: currencySchema,
  admin: newAccountSchema,
});
export type FirstRunInput = z.infer<typeof firstRunSchema>;

export const activateSchema = z.object({
  key: z.string().trim().min(10, 'Paste the whole key').max(4000),
});

export const signInSchema = z.object({
  username: z.string().trim().min(1, 'Required').max(32),
  password: z.string().min(1, 'Required').max(128),
});

export const unlockSchema = z.object({
  password: z.string().min(1, 'Required').max(128),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Required').max(128),
  newPassword: passwordSchema,
});

export const setPinSchema = z.object({
  currentPassword: z.string().min(1, 'Required').max(128),
  pin: pinSchema,
});

export const createUserSchema = z
  .object({
    username: usernameSchema,
    displayName: displayNameSchema,
    role: z.enum(ROLES),
    password: passwordSchema,
  })
  .refine(passwordIsNotUsername, passwordNotUsernameIssue);

export const updateUserSchema = z
  .object({
    displayName: displayNameSchema.optional(),
    role: z.enum(ROLES).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

export const setUserPasswordSchema = z.object({
  password: passwordSchema,
});

export const deviceNameSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(40, 'At most 40 characters'),
});

export const vendorResetSchema = z.object({
  username: z.string().trim().min(1, 'Required').max(32),
  code: z.string().trim().min(10, 'Paste the whole reset code').max(400),
  newPassword: passwordSchema,
});

export const storeSettingsSchema = z.object({
  storeName: z.string().trim().min(1, 'Required').max(80),
  idleLockMinutes: z.number().int().min(1).max(60),
});
export type StoreSettings = z.infer<typeof storeSettingsSchema>;

export const auditQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  action: z.string().trim().max(60).optional(),
  userId: z.coerce.number().int().positive().optional(),
  text: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;
