import { createContext, useContext } from 'react';
import { defaultCommandClient, type CommandClient } from './commandClient';

/** The command client panels send through. Tests provide one built on the in-memory transport. */
export const CommandClientContext = createContext<CommandClient>(defaultCommandClient);
export const useCommandClient = (): CommandClient => useContext(CommandClientContext);
