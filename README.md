# Scriberman for Tinycast

The extension provides Quick start, Stop recording, Pause recording, Resume recording, Start with options, List sessions, Copy latest transcript, Copy latest AI result and Run AI prompt.

## Install from GitHub

In Tinycast, open Settings → Extensions → Install from GitHub and enter `ohshie/scriberman-tinycast`. Tinycast builds the extension locally with Node and a package manager. To update it, install it again from the same repository.

In Scriberman Settings, turn on **Tinycast extension**. If you change the port, set the same port in the extension's Tinycast preferences. Run a Scriberman command and approve the pairing request in Scriberman. After pairing, the extension can open Scriberman when macOS confirms it is closed.

## Build and verify

Requires Node 22 or newer and npm.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

The build uses `ray build -e dist -o dist`, then checks the install folder. To install a local build, choose Settings → Extensions → Add from folder in Tinycast and select `dist/`.

CI runs the type check, Node tests and production build on macOS with Node 22, then uploads `dist/` as an artifact.

## UI copy

Edit `src/copy.json` for extension copy. Commands import `strings` from `src/strings.ts`. Run `npm run sync-copy` after editing extension, command or preference labels. The build checks that `package.json` matches the catalog.

## Client core

`src/api/client.ts` owns the signed transport. It takes fetch, a clock in milliseconds, random bytes, a credential store and an optional port (default 47615). `request<T>` takes the HTTP method, exact `/v1/` request target, optional byte body, content type and upload file name. The caller encodes JSON once before passing its bytes. Success values are typed by the caller; this core validates JSON syntax, without route-specific schema validation.

`src/api/runtime.ts` supplies Tinycast's global fetch, `Date.now`, `crypto.randomBytes`, the port preference and LocalStorage credentials. The secret is hex-decoded before HMAC. Every signed response is verified over its raw bytes and status before its JSON is used.

With no stored credentials, the client pairs before sending a signed request. Removing the extension in Tinycast clears its stored pairing. To pair again, reinstall it and run any Scriberman command. A transport failure without an HTTP status after at least 55 seconds triggers one new attempt. During that attempt, `pairing_busy` gets up to three retries at one-second intervals. A second timeout throws `PairingExpiredError`.

Signed server failures and pairing refusals throw `ScribermanAPIError` with the original status, code and message. Missing or invalid signatures on signed requests throw `ResponseSignatureError`; `reportedError` contains untrusted server error text for reporting only. Use `errorMessage` from `src/error-message.ts` in commands to display Scriberman's message and recovery instructions after `unauthorized`. The client keeps credentials in place and never retries the signed request. `TransportError` carries the original cause, elapsed milliseconds, and HTTP status if one was received.

Tests use an independent fake server implementation and plain transport `Error` objects. They cover request and response signing, initial pairing, timeout and busy retry limits, credential replacement, and `unauthorized` reporting. Ticket 01's shared vector file and Scriberman Swift test were omitted at the maintainer's request on 2026-11-05.

## References

- [Raycast CLI](https://developers.raycast.com/information/developer-tools/cli)
- [Tinycast folder installation](https://tinycast.dev/docs/extensions/installing/)
- [Tinycast crypto shim at the spec's pinned commit](https://github.com/abue-ammar/tinycast/blob/d129c17/Scripts/raycast-runtime/src/node-shims.js)
- [Tinycast fetch shim at the spec's pinned commit](https://github.com/abue-ammar/tinycast/blob/d129c17/Scripts/raycast-runtime/src/polyfills.js)

## License

The extension and icon use the [PolyForm Noncommercial License 1.0.0](LICENSE).
