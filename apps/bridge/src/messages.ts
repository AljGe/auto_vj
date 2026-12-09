/** Shared parsing for the JSON messages the control page sends over the bridge socket. */

/** Longest lead (either direction) a beat or cue may carry, in milliseconds. */
export const MAX_LEAD_MS = 2000;

export interface BridgeMessage {
  t: string;
  [key: string]: unknown;
}

/**
 * Parses one text frame into a message object. Throws when the text is not a
 * JSON object with a string `t`; callers decide whether that is fatal.
 */
export function parseBridgeMessage(text: string): BridgeMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('invalid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('not a message object');
  }
  const msg = parsed as Record<string, unknown>;
  if (typeof msg.t !== 'string') throw new Error('missing message type');
  return msg as BridgeMessage;
}
