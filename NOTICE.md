# Notices

This is an independent, unofficial project. It is not affiliated with,
authorised, endorsed or sponsored by Samsung Electronics Co., Ltd. "Samsung"
and "SmartThings" are trademarks of Samsung Electronics Co., Ltd., used here
only to identify the hardware and protocols this software works with.

The protocol layer in `lib/protocol/` is a TypeScript port of parts of two
MIT-licensed projects, whose notices are reproduced below as that licence
requires. The appliance mappings in `lib/devices/`, the course names in
`lib/devices/courses.ts` and the resource dumps in `test/fixtures/localthings/`
and `test/fixtures/legacy/` come from LocalThings.

## SmartThings-Local

<https://github.com/QuiteYellow/SmartThings-Local>, the source of the DTLS
engine (certificate and pre-shared-key suites), the CoAP codec, the session
rules, the plaintext discovery reads and the multicast discovery requests.

Copyright (c) 2026 Jack Nagy

## LocalThings

<https://github.com/mbillow/localthings>, the source of the credential
minting, the source-port scheme, the credential hint from doxm, Wake-on-LAN
for TVs, the HTTPS interface on TCP 8888 (its translation, the device token
and the client in `lib/legacy/`), the field meanings and write channels per
appliance type, the course names and the test dumps.

Copyright (c) 2026 Marc Billow

## MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
