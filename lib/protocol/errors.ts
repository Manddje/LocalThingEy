/** A datagram that is not a well-formed CoAP message. */
export class MalformedMessageError extends Error {
  constructor(message = 'malformed CoAP message') {
    super(message);
    this.name = 'MalformedMessageError';
  }
}

/** A block-wise transfer broke its contract (RFC 7959). */
export class BlockwiseError extends Error {
  constructor(message = 'block-wise transfer failed') {
    super(message);
    this.name = 'BlockwiseError';
  }
}

/** The DTLS session failed and cannot continue. */
export class DtlsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DtlsError';
  }
}

/** The DTLS handshake did not complete in time. */
export class HandshakeTimeoutError extends DtlsError {
  constructor(message = 'DTLS handshake timed out') {
    super(message);
    this.name = 'HandshakeTimeoutError';
  }
}

/** The session is closed, or closed while a request was waiting. */
export class SessionClosedError extends Error {
  constructor(message = 'session is closed') {
    super(message);
    this.name = 'SessionClosedError';
  }
}

/** The appliance did not answer a request in time. */
export class SessionTimeoutError extends Error {
  constructor(message = 'request timed out') {
    super(message);
    this.name = 'SessionTimeoutError';
  }
}

/**
 * A first block drew no answer while a DTLS fragment length was in force:
 * the shape of a representation the appliance cannot send at all.
 */
export class FragmentLimitTimeoutError extends SessionTimeoutError {
  constructor(readonly limit: number) {
    super(`no answer under the negotiated fragment length of ${limit}`);
    this.name = 'FragmentLimitTimeoutError';
  }
}

/** The appliance answered a request with a CoAP reset. */
export class SessionResetError extends Error {
  constructor(message = 'request was reset by the appliance') {
    super(message);
    this.name = 'SessionResetError';
  }
}
