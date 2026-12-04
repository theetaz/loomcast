import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { UserRoleSchema } from "../enums";
import { TimeZoneSchema } from "../pipeline/format-rules";

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

/** Emails are compared and stored in lowercase. */
export const EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** A new password. Login accepts any non-empty password, so the minimum applies only here. */
export const NewPasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);

export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

/** The most extra time zones a user can keep clocks for in the top bar. */
export const CLOCK_TIME_ZONES_MAX = 5;

/**
 * The extra time zones whose clocks the user keeps in the top bar, in their order: IANA names,
 * at most `CLOCK_TIME_ZONES_MAX`, each once. The browser's own zone and the open workspace's zone
 * show without being listed here.
 */
export const ClockTimeZonesSchema = z
  .array(TimeZoneSchema)
  .max(CLOCK_TIME_ZONES_MAX, `Add at most ${CLOCK_TIME_ZONES_MAX} time zones`)
  .refine((zones) => new Set(zones.map((zone) => zone.toLowerCase())).size === zones.length, {
    message: "Each time zone can be added once",
  });

/** The signed-in user, returned by login and `GET /api/auth/me`. */
export const MeSchema = z.object({
  id: IdSchema,
  email: z.email(),
  name: z.string(),
  role: UserRoleSchema,
  createdAt: TimestampSchema,
  lastLoginAt: TimestampSchema.nullable(),
  /**
   * Read loosely, unlike `ClockTimeZonesSchema` on save: a zone the server accepted may be one
   * this browser does not know (an older time zone database), and that must not break sign-in.
   * The app shows such a zone as unavailable.
   */
  clockTimeZones: z.array(z.string().max(64)).max(CLOCK_TIME_ZONES_MAX),
});
export type Me = z.infer<typeof MeSchema>;

/** `PUT /api/auth/me/clocks`: replaces the user's clock time zones, in the order given. */
export const UpdateClocksRequestSchema = z.object({ timeZones: ClockTimeZonesSchema });
export type UpdateClocksRequest = z.infer<typeof UpdateClocksRequestSchema>;

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: NewPasswordSchema,
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;
