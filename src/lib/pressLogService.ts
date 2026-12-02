import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firestore';
import { parsePressLogEntry, type PressLogEntry } from './pressLogState';

const PRESS_LOG_LIMIT = 50;

/**
 * Read the server-authorized Press inbox; cached private entries are never
 * rendered. While the fleet is split (#649) the rules give the Press only the
 * entries whose audience ship is in its own part, so the query names those
 * ships and sorts here, which needs no composite index.
 */
export function subscribePressLog(
  sessionId: string,
  onEntries: (entries: readonly PressLogEntry[]) => void,
  onError: () => void = () => undefined,
  partShipIds?: readonly string[],
): Unsubscribe {
  let active = true;
  const entries = collection(db(), `sessions/${sessionId}/pressLog`);
  const unsubscribe = onSnapshot(
    partShipIds
      ? query(entries, where('audienceShipId', 'in', [...partShipIds]))
      : query(entries, orderBy('recordedAt', 'desc'), limit(PRESS_LOG_LIMIT)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!active) return;
      if (snapshot.metadata.fromCache) {
        onEntries([]);
        return;
      }
      const parsed = snapshot.docs.flatMap((entry) => {
        const value = parsePressLogEntry(entry.id, entry.data());
        return value ? [value] : [];
      });
      onEntries(partShipIds
        ? [...parsed].sort((left, right) => Date.parse(right.recordedAt) - Date.parse(left.recordedAt))
          .slice(0, PRESS_LOG_LIMIT)
        : parsed);
    },
    () => {
      if (active) onError();
    },
  );
  return () => {
    active = false;
    unsubscribe();
  };
}
