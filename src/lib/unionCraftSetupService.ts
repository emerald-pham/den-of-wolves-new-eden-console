import { ClientGuardError } from './clientGuardError';
import type { ActionSpec } from './commandClient';
import { useSessionStore } from '@/store/useSessionStore';
import type { UnionCraftStartingHostReply } from '../../functions/src/unionCraftSetupCallable';

export const UNION_CRAFT_STARTING_HOSTS = {
  wobbly: { roleId: 'joint-engineering-quellon-refinery', hosts: ['quellon', 'refinery-124'] },
  ally: { roleId: 'joint-engineering-shepherd-icebreaker', hosts: ['shepherd', 'icebreaker'] },
} as const;

/**
 * One Union craft starting-host choice, sent through the command module. It
 * refuses, before sending, a facilitator or setup that cannot choose now, and
 * accepts only a receipt for this request while the same GM instance is current.
 */
export function unionCraftStartingHostAction(
  craftId: 'wobbly' | 'ally', hostShipId: string,
): ActionSpec<UnionCraftStartingHostReply> {
  const { session, me, gmInstance } = useSessionStore.getState();
  if (!session || !me || me.role !== 'gm' || me.sessionId !== session.id || !gmInstance ||
      gmInstance.sessionId !== session.id || gmInstance.uid !== me.uid)
    throw new ClientGuardError('A current facilitator instance is required.');
  if (session.setupConfirmed !== true || session.configurationLocked === true || session.currentTurn !== 0 ||
      !['lobby', 'casting'].includes(session.phase)) throw new ClientGuardError('Confirm the current setup before choosing the Union starting host.');
  const choice = UNION_CRAFT_STARTING_HOSTS[craftId];
  if (!session.activeRoleIds?.includes(choice.roleId)) throw new ClientGuardError('The confirmed Union station is unavailable.');
  if (!(choice.hosts as readonly string[]).includes(hostShipId) || !session.activeVesselIds?.includes(hostShipId))
    throw new ClientGuardError('Choose one of the Union station’s paired active ships.');
  const revision = session.setupRevision;
  if (!Number.isSafeInteger(revision) || (revision as number) < 0 || !Number.isSafeInteger((revision as number) + 1))
    throw new ClientGuardError('The setup request is invalid.');
  const expectedSetupRevision = revision as number;
  return {
    callable: 'setUnionCraftStartingHost',
    payload: { instanceId: gmInstance.id, expectedSetupRevision, craftId, hostShipId },
    parseReply: (data, { sessionId, requestId }) => {
      const current = useSessionStore.getState();
      if (current.session?.id !== session.id || current.me?.uid !== me.uid || current.me.role !== 'gm' ||
          current.gmInstance?.id !== gmInstance.id || current.gmInstance.uid !== me.uid) return undefined;
      if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
      const reply = data as Record<string, unknown>;
      if (Object.keys(reply).length !== 6 || reply.status !== 'committed' || reply.sessionId !== sessionId ||
          reply.requestId !== requestId || reply.craftId !== craftId || reply.hostShipId !== hostShipId ||
          reply.setupRevision !== expectedSetupRevision + 1) return undefined;
      // Docking and ownership come from the live snapshot; a delayed receipt never patches either.
      return reply as unknown as UnionCraftStartingHostReply;
    },
  };
}
