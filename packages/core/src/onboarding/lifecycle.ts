/** Onboarding stages, as computed by the public.business_onboarding view. */
export const ONBOARDING_STAGES = [
  'created',
  'invitation_pending',
  'invitation_expired',
  'invitation_accepted',
  'account_activated',
  'configuration_completed',
  'ready',
  'suspended',
  'closed',
] as const;
export type OnboardingStage = (typeof ONBOARDING_STAGES)[number];

const LABELS: Record<OnboardingStage, string> = {
  created: 'Business created',
  invitation_pending: 'Owner invited, invitation pending',
  invitation_expired: 'Invitation expired or revoked',
  invitation_accepted: 'Invitation accepted',
  account_activated: 'Account activated',
  configuration_completed: 'Configuration completed',
  ready: 'Ready for operation',
  suspended: 'Suspended',
  closed: 'Closed',
};

export function isOnboardingStage(value: unknown): value is OnboardingStage {
  return typeof value === 'string' && (ONBOARDING_STAGES as readonly string[]).includes(value);
}

export function onboardingStageLabel(stage: unknown): string {
  return isOnboardingStage(stage) ? LABELS[stage] : 'Unknown';
}

/** The ordered happy path shown as a checklist. */
export const ONBOARDING_PATH: readonly OnboardingStage[] = [
  'created',
  'invitation_pending',
  'invitation_accepted',
  'account_activated',
  'configuration_completed',
  'ready',
];

/** Has the business reached (or passed) `target` on the happy path? */
export function stageReached(current: OnboardingStage, target: OnboardingStage): boolean {
  const effective = current === 'invitation_expired' ? 'created' : current;
  const i = ONBOARDING_PATH.indexOf(effective);
  const j = ONBOARDING_PATH.indexOf(target);
  if (i < 0 || j < 0) return false;
  return i >= j;
}
