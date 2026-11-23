import { isSupportedShipPopulation, populationTrackForShip } from '@/data/shipPopulation';
import type { ActionSpec } from './commandClient';

export const MAX_SHUTTLE_EVACUATION_PER_CYCLE = 5_000;

export function validShuttleEvacuationAmounts(input: Readonly<{
  sourceShipId: string;
  destinationShipId: string;
  sourcePopulation: number;
  destinationPopulation: number;
  remaining: number;
}>): readonly number[] {
  const source = populationTrackForShip(input.sourceShipId);
  const destination = populationTrackForShip(input.destinationShipId);
  if (!source || !destination || !isSupportedShipPopulation(input.sourceShipId, input.sourcePopulation) ||
      !isSupportedShipPopulation(input.destinationShipId, input.destinationPopulation) ||
      !Number.isSafeInteger(input.remaining) || input.remaining < 1) return [];
  if (!source.steps.includes(input.sourcePopulation) || !destination.steps.includes(input.destinationPopulation)) {
    const limit = Math.min(input.sourcePopulation, destination.steps[0]! - input.destinationPopulation,
      input.remaining, MAX_SHUTTLE_EVACUATION_PER_CYCLE);
    const candidates = new Set([limit,
      ...source.steps.map(population => input.sourcePopulation - population),
      ...destination.steps.map(population => population - input.destinationPopulation)]);
    return [...candidates].filter(amount => amount > 0 && amount <= limit).sort((a, b) => a - b);
  }
  const destinationIncreases = new Set(destination.steps
    .filter((population) => population > input.destinationPopulation)
    .map((population) => population - input.destinationPopulation));
  return source.steps
    .filter((population) => population < input.sourcePopulation)
    .map((population) => input.sourcePopulation - population)
    .filter((amount) => amount <= input.remaining && amount <= MAX_SHUTTLE_EVACUATION_PER_CYCLE &&
      destinationIncreases.has(amount))
    .sort((left, right) => left - right);
}

export interface ShuttleEvacuationReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly shuttleId: string;
  readonly destinationShipId: string;
  readonly amount: number;
}

/** One holder survivor transfer from the shuttle's dock in the current cycle, sent through the command module. */
export function evacuateShuttleSurvivorsAction(
  shuttleId: string,
  destinationShipId: string,
  amount: number,
  expectedControlRevision: number,
  expectedCycle: number,
  expectedEvacuationRevision: number,
): ActionSpec<ShuttleEvacuationReply> {
  return {
    callable: 'evacuateShuttleSurvivorsCommand',
    payload: {
      shuttleId, destinationShipId, amount, expectedControlRevision, expectedCycle, expectedEvacuationRevision,
    },
    retryIdentity: JSON.stringify([
      shuttleId, destinationShipId, amount, expectedControlRevision, expectedCycle, expectedEvacuationRevision,
    ]),
    offline: 'fail-fast',
    parseReply: (data, request) => {
      if (typeof data !== 'object' || data === null) return undefined;
      const reply = data as ShuttleEvacuationReply;
      return (reply.status === 'committed' || reply.status === 'replayed') &&
        reply.sessionId === request.sessionId && reply.requestId === request.requestId &&
        reply.shuttleId === shuttleId && reply.destinationShipId === destinationShipId &&
        reply.amount === amount ? reply : undefined;
    },
  };
}
