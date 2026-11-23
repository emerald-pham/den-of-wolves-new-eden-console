/**
 * The one source for the printed Scientist device construction prices. The
 * server quote, the writer's replay check and the client's reply checks all
 * read these tables, so a price change is one edit. This module has no imports
 * so the client can share it without pulling in server code; the server still
 * computes and charges every price.
 */

export type EndeavourScienceDeviceId = 'ecm-device' | 'wolf-agent-detector';

/**
 * Construction price by crossed boxes on the device's research track. `null`
 * marks a printed span where the device cannot yet be bought. These prices are
 * separate from the research-track advancement prices in `endeavourResearch.ts`.
 */
export const ENDEAVOUR_SCIENCE_DEVICE_BUILD_COSTS: Readonly<
  Record<EndeavourScienceDeviceId, readonly (number | null)[]>
> = Object.freeze({
  'ecm-device': Object.freeze([18, 13, 9, 7, 5]),
  'wolf-agent-detector': Object.freeze([null, null, 18, 12, 10]),
});

/** True when `cost` is one of the printed construction prices for this device. */
export function isEndeavourScienceDeviceBuildCost(deviceId: EndeavourScienceDeviceId, cost: unknown): cost is number {
  return typeof cost === 'number' && Number.isSafeInteger(cost) &&
    ENDEAVOUR_SCIENCE_DEVICE_BUILD_COSTS[deviceId].includes(cost);
}
