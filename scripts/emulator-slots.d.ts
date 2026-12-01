export interface EmulatorSlotPorts {
  readonly auth: number;
  readonly functions: number;
  readonly firestore: number;
  readonly firestoreWebsocket: number;
  readonly hosting: number;
  readonly ui: number;
  readonly hub: number;
  readonly logging: number;
  readonly eventarc: number;
  readonly tasks: number;
}

export type EmulatorEnvironment = Readonly<Record<string, string>>;

export const EMULATOR_SLOT_COUNT: number;
export const UNUSABLE_EMULATOR_SLOTS: Readonly<Record<number, string>>;

export function emulatorPortsForSlot(slot: number): EmulatorSlotPorts;
export function emulatorEnvironmentForSlot(slot: number): EmulatorEnvironment;
export function vitePortForSlot(slot: number): number;
export function emulatorSlotForConfig(config: Record<string, unknown>): number | undefined;
export function firebaseConfigForSlot(
  baseConfig: Record<string, unknown>,
  slot: number,
): Record<string, unknown>;
