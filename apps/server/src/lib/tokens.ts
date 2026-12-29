import { createHash, randomBytes } from 'node:crypto';

/** 192 random bits. The database only stores the hash. */
export const createToken = () => randomBytes(24).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
