/**
 * Entry point of Baby-Log's Cloud Functions (2nd gen). Firebase deploys and
 * emulates exactly what this module exports.
 */
// First: the global options must be set before any function is defined.
import './setup';

export { onBabyUpdated } from './notifications/on-baby-updated';
