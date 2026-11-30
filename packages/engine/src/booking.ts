export const bookingStates = ['Requested', 'Pending', 'Confirmed', 'Rescheduled', 'Assigned', 'Completed', 'Cancelled'] as const;
export type BookingState = (typeof bookingStates)[number];

/** Allowed transitions. Completed and Cancelled are terminal. */
export const transitions: Record<BookingState, BookingState[]> = {
  Requested: ['Pending', 'Confirmed', 'Cancelled'],
  Pending: ['Confirmed', 'Rescheduled', 'Cancelled'],
  Confirmed: ['Assigned', 'Rescheduled', 'Cancelled'],
  Rescheduled: ['Confirmed', 'Cancelled'],
  Assigned: ['Completed', 'Rescheduled', 'Cancelled'],
  Completed: [],
  Cancelled: [],
};

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: BookingState,
    readonly to: BookingState,
  ) {
    super(`booking cannot move from ${from} to ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function canTransition(from: BookingState, to: BookingState): boolean {
  return transitions[from].includes(to);
}

export function assertTransition(from: BookingState, to: BookingState): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

/** Status changes that send the customer a notification (WF-11). */
export const notifyOn: Partial<Record<BookingState, string>> = {
  Confirmed: 'appointment_confirmation',
  Rescheduled: 'reschedule_notice',
  Cancelled: 'cancellation_notice',
};
