import { z } from 'zod';
import { normalizeEmail } from '../db/schema.js';

/** Shared by admin user management and self-registration (T17), so the two rules can't drift. */
export const emailField = z.string().trim().pipe(z.email('Enter a valid email address')).transform(normalizeEmail);
export const passwordField = z.string().min(8, 'Password must be at least 8 characters').max(200, 'Password is too long');
