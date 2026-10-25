---
title: Sign-in with passkeys
description: How to add and revoke passkeys, how long a sign-in lasts and how to recover after losing a device.
order: 3
---

# Sign-in with passkeys

You sign in with a passkey. Every page and procedure except sign-in needs a session. To add a passkey, run this from `packages/web` on the server (in Docker: `docker exec -it ai-assistant pnpm run passkey:add`):

```sh
vp run passkey:add
```

It prints a setup link that works once, for {{auth.setupLinkLifetime}}. Open it on the device that should hold the passkey. Run it again for each further passkey; register at least two, so losing one device does not lock you out.

Passkeys belong to the domain in `ORIGIN`. Always open the app through that domain: passkeys do not work on a LAN IP address, and changing the domain means adding new passkeys.

A sign-in lasts {{auth.sessionLifetime}} and is renewed while you use the app. `vp run passkey:revoke` signs out every browser and cancels every setup link that was not used yet. After losing a device, run `vp run passkey:revoke --passkeys` instead: the lost device still holds a passkey otherwise. Then add new passkeys on your other devices with `passkey:add`. Shell access to the server is the recovery path.
