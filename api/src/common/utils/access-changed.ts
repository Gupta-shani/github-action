import { EventEmitter } from 'node:events';

/** Told when administration changed who may do what, so what was remembered about an access decision can be dropped. */
export const accessChanged = new EventEmitter();
