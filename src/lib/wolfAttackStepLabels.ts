import type { WolfAttackMemberView } from '@/types/game';

/** Readable names for the Wolf attack steps, shared by the attack status and the facilitator console (ticket 617). */
export const WOLF_ATTACK_STEP_LABELS: Readonly<Record<WolfAttackMemberView['currentStep'], string>> = {
  targeting: 'Targeting',
  'long-range': 'Long Range',
  'medium-range': 'Medium Range',
  'short-range': 'Short Range',
  boarding: 'Boarding Action',
  resolved: 'Attack complete',
};
