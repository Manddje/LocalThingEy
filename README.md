# localthings-homey

Samsung appliances on Homey over the local network, with no cloud account.
A Homey counterpart to [LocalThings](https://github.com/mbillow/localthings)
for Home Assistant.

**Status: the Homey app pairs by IP address and has drivers for washing
machines, dryers, dishwashers, refrigerators, air conditioners, air
purifiers, TVs and soundbars. Reading has been tried on one real washing
machine; the app has not run on a Homey yet.**

## Install on a Homey Pro

Needs Node.js 18 or later and the [Homey CLI](https://apps.developer.homey.app/the-basics/getting-started/homey-cli)
on a computer in the same network as the Homey.

```bash
npm install
```

```bash
homey app install
```

Then add a device, choose LocalThings, Washing machine, and enter the
appliance's IP address. Give the appliance a fixed address in your router,
since the app finds it by that address. The first pairing contacts Samsung
once, without an account, to make the client certificate.

## What each driver does

| Driver | Shows | Controls |
|---|---|---|
| Washer | state, step, time remaining, progress, program, temperature, spin speed, rinses, child lock, remote control, power, energy, water | start, pause, stop |
| Dryer | state, step, time remaining, progress, program, dry level, wrinkle prevention, child lock, remote control, power, energy | start, pause, stop |
| Dishwasher | state, step, time remaining, progress, program, child lock, remote control, power, energy, water | start, pause, stop |
| Refrigerator | fridge and freezer temperature and setpoint, doors, rapid cooling and freezing, power, energy | setpoints, rapid cooling and freezing |
| Air conditioner | on/off, mode, setpoint, temperature, humidity, fan speed, power, energy | on/off, mode, setpoint, fan speed |
| Air purifier | on/off, fan mode, PM1, PM2.5, PM10, filter life, power, energy | on/off, fan mode |
| TV | on/off, volume, mute, input, sound mode, picture mode | all of these; on by Wake-on-LAN |
| Soundbar | on/off, volume, mute, playing, input, sound mode | all of these, plus next and previous track |

Each device shows only what its appliance reports: after the first full read,
capabilities it does not report are removed. Pickers offer only the modes and
fan levels the appliance has.

Washers, dryers and dishwashers share Flow cards: a program started or
finished, a program is running, child lock, and start, pause and stop.
Starting and pausing need Smart Control switched on at the appliance;
stopping does not. The refrigerator, air conditioner and air purifier have
Flow cards for their own controls and for a fridge door opening.

TVs and soundbars have Flow cards to switch input and sound mode (and picture
mode on a TV), with the choices the device itself lists, and a condition on
the input.

Not yet: oven, range, cooktop, microwave, dehumidifier, robot vacuum;
appliances with several units behind one address (multi-split air
conditioners, ovens with two cavities); discrete-setpoint fridges; swing and
the many per-model extras LocalThings exposes.

## Pre-shared keys (TVs, soundbars, some appliances)

Most appliances accept the app's own certificate. TVs, soundbars and some
other appliances accept only a pre-shared key (PSK) that the SmartThings app
created when it added them. The pairing screen notices this (the appliance
says so in an unauthenticated resource, `/oic/sec/doxm`) and asks for the key,
with the identity filled in where the appliance reports its owner UUID.

The key is not shown anywhere in the SmartThings app. LocalThings documents
the ways owners have read it so far (an iPhone backup, a patched Android app,
rooted Android) in its
[credential guide](https://github.com/mbillow/localthings/blob/main/docs/credential-acquisition.md).
The identity is a UUID; the key is 32 or 64 hexadecimal characters. The key is
stored on Homey for that one device.

A TV that is off has no local connection at all. The app turns it on with
Wake-on-LAN, using the MAC addresses the TV reported while it was on, or one
you enter in the device settings. Over Wi-Fi this needs the TV setting
*Power On with Mobile*.

## Older appliances (HTTPS on TCP 8888)

Some older appliances, including ones with a Wi-Fi dongle,
do not speak OCF. They have an HTTPS interface on TCP 8888 instead, which the
app supports for washers, dryers, dishwashers, fridges, air conditioners and
air purifiers. It translates what that interface reports into the same
resources, so these appliances get the same capabilities and Flow cards.

The pairing screen notices such an appliance and asks for a device token,
which the appliance hands out once:

1. Press *Request token*. For 90 seconds Homey asks the appliance for a token.
2. Meanwhile, switch on Remote Control (or Smart Control) at the appliance.
   If it is on already, switch it off and on again.

The appliance then sends the token to Homey on TCP 8889. If that does not
arrive, get the token from a computer in the same network and paste it into
the pairing screen:

```bash
npm run legacy -- 192.168.1.50 --token
```

`--listen <ip>` sets the address the appliance sends the token to, if the
script picks the wrong one. Allow incoming connections on port 8889 if the
firewall asks. With a token, `LT_DEVICE_TOKEN=<token> npm run legacy --
192.168.1.50` reads the appliance.

These appliances do not push changes, so they are read every 30 seconds.
While Remote Control is off they refuse every request, and the device shows
that. If an appliance stops accepting its token, remove it and add it again.

Not ported from LocalThings for this interface: ovens and cooktops, setting a
course or wash settings (only start, pause and stop), and the energy usage
log.

## What is here

`app.ts`, `drivers/` and `lib/homey/` are the Homey app; `lib/appliance/` finds
an appliance and keeps the connection up; `lib/devices/` turns what an
appliance reports into Homey capabilities.

`lib/protocol/` talks to an appliance the way the SmartThings app does on the
local network: OCF, which is CoAP over DTLS 1.2 with CBOR bodies.

| File | What it does |
|---|---|
| `dtls.ts` | DTLS 1.2 client for the two ciphersuites the appliances speak: ECDHE-ECDSA with a client certificate, and ECDHE-PSK with a pre-shared key. Optional `max_fragment_length`. Node.js has no DTLS, so this is written on `node:crypto`. |
| `channel.ts` | Runs that client on a UDP socket: handshake, retransmission, source port. |
| `coap.ts` | CoAP encoding, decoding and block-wise reassembly. |
| `session.ts` | Requests, pacing, observe (push) and block-wise reads on one session. |
| `credentials.ts` | Reads the public UUID from Samsung's cloud once and mints the client certificate. |
| `ocf.ts` | Read, write and observe resources as plain objects. |
| `plaintext.ts` | Unauthenticated CoAP reads: which credential an appliance takes, and the ports it advertises. |

It has no native modules and one runtime dependency (`cbor-x`).

`lib/legacy/` talks to the older HTTPS interface on TCP 8888: a lenient
HTTP client on TLS 1.0 (`https.ts`), the device token (`token.ts`), the
translation to OCF resources (`translate.ts`) and the client that ties them
together (`client.ts`).

Not ported yet: Block1 uploads (bodies over 1024 bytes).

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
- `--psk-identity <uuid>` connects with a pre-shared key instead; put the key
  in the `LT_PSK_KEY` environment variable rather than on the command line.

It also prints what the appliance says about its credential (`sct`: 1 means
a pre-shared key, 8 a certificate) and the ports it advertises.

An appliance accepts one local connection at a time, so stop anything else
that holds one, such as LocalThings in Home Assistant.

## Tests

```bash
npm test
```

The DTLS tests run a handshake against `openssl s_server`, so OpenSSL has to
be installed. No test needs an appliance.

See [NOTICE.md](NOTICE.md) for the projects this is ported from.
