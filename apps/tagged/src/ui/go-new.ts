import { createContext } from 'react';

/** Goes to the new interface. Set only around the old one, by `startUi`. */
export const GoNew = createContext<(() => Promise<void>) | undefined>(undefined);
