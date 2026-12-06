export const probeEvents = [1, 2] as const;

export interface ProbeEvent {
  mode: 'mock';
  resumedAfter: number;
}
