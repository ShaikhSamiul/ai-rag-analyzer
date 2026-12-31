import { createContext } from 'react';

/** What the citations in an answer need to know about it: { messageId, sources, opened, onCite } */
export const AnswerContext = createContext(null);
