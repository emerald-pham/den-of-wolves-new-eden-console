import { commandReceiptCaseTable } from './testing/commandReceiptCases';
import { createMemoryFirestore } from './testing/memoryFirestore';

commandReceiptCaseTable('in-memory transaction fake', async () => {
  const memory = createMemoryFirestore();
  return {
    sessionId: 's1',
    db: memory.db,
    run: (work) => memory.runTransaction(work),
    seed: async (path, fields) => memory.seed(path, fields),
    read: async (path) => memory.read(path),
    remove: async (path) => memory.remove(path),
    serverTimestamp: () => 'server-time',
  };
});
