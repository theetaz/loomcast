import { sql } from "drizzle-orm";
import { check, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt, timestamptz, uuidPrimaryKey } from "./columns";
import { userRole } from "./enums";

/**
 * Accounts are created by the admin CLI, an owner-only MCP tool or an owner's invitation; there is
 * no sign-up. Emails are stored in lowercase, which the check constraint enforces, so the unique
 * index is effectively case-insensitive. `passwordHash` is null until an invited user sets a
 * password through their link. `clockTimeZones` are the extra IANA zones whose clocks the user
 * keeps in the top bar, in their order, at most `CLOCK_TIME_ZONES_MAX` (5).
 */
export const users = pgTable(
  "users",
  {
    id: uuidPrimaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash"),
    role: userRole("role").notNull(),
    disabledAt: timestamptz("disabled_at"),
    lastLoginAt: timestamptz("last_login_at"),
    clockTimeZones: text("clock_time_zones").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_email_uq").on(t.email),
    check("users_email_lowercase_ck", sql`${t.email} = lower(${t.email})`),
    check("users_clock_time_zones_max_ck", sql`cardinality(${t.clockTimeZones}) <= 5`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
