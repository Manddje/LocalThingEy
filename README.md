# localthings-homey

Samsung appliances on Homey over the local network, with no cloud account.
A Homey counterpart to [LocalThings](https://github.com/mbillow/localthings)
for Home Assistant.

**Status: the protocol layer works; the Homey app itself is not built yet.**

## What is here

`lib/protocol/` talks to an appliance the way the SmartThings app does on the
local network: OCF, which is CoAP over DTLS 1.2 with CBOR bodies.

| File | What it does |
|---|---|
| `dtls.ts` | DTLS 1.2 client for the one ciphersuite the appliances speak, with a client certificate and optional `max_fragment_length`. Node.js has no DTLS, so this is written on `node:crypto`. |
| `channel.ts` | Runs that client on a UDP socket: handshake, retransmission, source port. |
| `coap.ts` | CoAP encoding, decoding and block-wise reassembly. |
| `session.ts` | Requests, pacing, observe (push) and block-wise reads on one session. |
| `credentials.ts` | Reads the public UUID from Samsung's cloud once and mints the client certificate. |
| `ocf.ts` | Read, write and observe resources as plain objects. |

It has no native modules and one runtime dependency (`cbor-x`).

Not ported yet: pre-shared-key appliances, Block1 uploads (bodies over 1024
bytes), and the older HTTPS interface on TCP 8888.

## Try it against an appliance

Needs Node.js 18 or later on a computer in the same network as the appliance.

```bash
npm install
```

```bash
npm run probe -- 192.168.1.50
```

It prints the appliance's type (`/oic/d`), model (`/oic/p`) and resource list
(`/oic/res`). The first run contacts Samsung once, without an account, and
keeps a client certificate in `.probe/`.

- `--mfl` offers `max_fragment_length`. Use it when the handshake times out
  and the appliance drops off Wi-Fi for a few seconds.
- `--port 49154` skips the port search.
- `--dump` writes everything the appliance reports to `.probe/dump-<ip>.json`, with personal and network details removed.
- `--read /power/vs/0` reads one more resource.
- `--observe /power/vs/0` prints changes as the appliance pushes them.

An appliance accepts one local connection at a time, so stop anything else
that holds one, such as LocalThings in Home Assistant.

## Tests

```bash
npm test
```

The DTLS tests run a handshake against `openssl s_server`, so OpenSSL has to
be installed. No test needs an appliance.

See [NOTICE.md](NOTICE.md) for the projects this is ported from.
