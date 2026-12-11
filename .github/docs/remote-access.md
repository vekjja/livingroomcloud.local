# Remote access

Open the dashboard from anywhere by signing in at
[livingroom.cloud](https://livingroom.cloud). It is off until you turn it on.

## Set it up

**At home, on the dashboard:**

1. Open **Settings**, then **Security**, and find **Remote access**.
2. Turn on **Reach this device from outside your network**. The Pi connects
   out to `cloud.livingroom.cloud` and stays connected. Nothing is opened on
   your router.
3. Choose **Get a code**. The Pi shows a code like `ABCD-EFGH` and a QR code.
   It is good for ten minutes and works once.

**In any browser, on any network:**

4. Go to <https://livingroom.cloud> and sign in with Google, or scan the QR
   code with a phone.
5. Enter the code under **Add a device**.
6. Choose **Open**. It is the same dashboard, served by the Pi.

After that, signing in at livingroom.cloud and choosing **Open** is all it
takes.

## What to know

- **Only the linked account gets in, and the people you put on the couch.**
  Until a code is entered the Pi is connected but nobody can reach it. Once
  it is linked, **On the couch** under Remote access lets you add other
  people by the address of their Google account. They sign in at
  livingroom.cloud with that account and find your device under **Shared
  with you**. Each one is a **Viewer**, who can watch and listen, a
  **Downloader**, who can also find and download videos and ask for
  conversions, or an **Admin**, who can do what you can from outside; switch
  it beside their address. **Remove** ends their access at once.
- **One video or song can be shared with a link**, for people without an
  account. See [Sharing](sharing.md).
- **The name is the device's, and no other device has it.** livingroom.cloud
  lists the device by the name at the top of its **Settings**, and opens it at
  an address made from that name, such as
  `https://someonesnewcloud.device.livingroom.cloud`. Turning remote access
  on checks that no other device goes by the name; one that does means picking
  another first. Renaming takes remote access being off. See
  [the name of the device](dashboard.md#the-name-of-the-device).
- **Admins change it from anywhere.** The switch, **Unlink**, and the couch
  work at home and through livingroom.cloud, for an admin: you, or a guest
  you made an admin. From outside, turning remote access off or unlinking
  ends that visit, so the dashboard asks first; turning it back on takes
  being at home. The code that links the device is only given out at home,
  so claiming a device still takes being on its network.
- **The password still applies.** With one required under Security, the
  dashboard asks for it remotely too, and a guest gets the lesser of what
  the password and the couch allow.
- **The terminal needs a password of its own.** It opens from outside, for an
  admin, once one is set at home under **Settings › Security › Terminal**.
  Hidden files in **Files** take the same password. See
  [the terminal's password](passwords.md#the-terminals-password).
- **Videos that are not converted play there too.** The device repackages
  them as they are watched, the same as at home; see
  [Videos](videos.md#what-plays-where). Only a video whose picture no browser
  plays is offered for converting.
- **Films use your upload speed.** Everything watched remotely leaves your home
  connection first.
- **An update may be asked for.** If the dashboard says the device needs an
  update before it can be reached from outside, install it under Settings,
  About, at home. Updates do not come through the relay.
- **New releases arrive sooner.** With remote access on, a device hears about
  a release within a few minutes; see [Updates](updates.md).

The Pi keeps a key in `remote.json` in its data folder. That key is the
device: delete the file and it becomes a new one that has to be linked again.

## Working on it

The website and the relay live in
[vekjja/livingroom.cloud](https://github.com/vekjja/livingroom.cloud). The
device's side is [`server/internal/remote`](../../server/internal/remote): the
key, the connection to the relay, and the code and unlink requests. Its tests
run against a stand-in relay, so they need no network:

```sh
cd server && go test ./internal/remote/
```

To try the whole flow on one machine, run a relay and the site from a
livingroom.cloud checkout, and point this server at that relay:

```sh
LIVINGROOM_RELAY=http://relay.localhost:8090 pnpm dev
```

The other two commands, and the design, are in that repository's
[README](https://github.com/vekjja/livingroom.cloud#all-three-on-one-machine)
and [docs/remote-access.md](https://github.com/vekjja/livingroom.cloud/blob/main/docs/remote-access.md).
