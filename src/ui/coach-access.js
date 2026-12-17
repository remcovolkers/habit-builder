// Toegang tot de habit-coach UI in V1 (docs/HABIT-COACH.md):
// zichtbaar voor beheerders (`app_is_admin`), in ontwikkelaarsmodus (`?dev=1`) en in de lokale testomgeving (`localhost`).
// De server (`supabase/functions/habit-coach`) dwingt de echte beheerderscontrole altijd zelf af.
import { config } from '../config.js';
import { admin } from './admin.js';
import { isDev } from './dev.js';

export const canUseCoach = () => admin.status === 'yes' || isDev() || config.environment === 'development';
