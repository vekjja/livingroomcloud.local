# Passwords

**Settings › Security › Require password** asks for a password before anyone
can use the dashboard. There are three, and each has to be different from
the others:

- The **admin password** lets a person do everything.
- The **viewer password**, which is optional, lets a person watch and listen.
  Settings, files, the library, downloads, conversions, updates, and
  switching the Pi off are hidden from them, and the Pi turns those requests
  away.
- The **downloader password**, which is optional, lets a person do what a
  viewer does and also search for videos, download them, see what is
  downloading, and ask for a video or a season to be converted. Pausing,
  stopping, deleting and reordering downloads stay with an admin, and so
  does everything else.

The [terminal](dashboard.md#terminal) is off until an admin switches it on
under **Settings › Security**, and then it is for an admin. Without a password
that is everyone on the network, and the dashboard warns before it opens one.
It can have [a password of its own](#the-terminals-password).

Every request then needs the token a sign-in returns, which lasts a day and
stops working when its password changes.

- The passwords stay on the Pi. The dashboard is only told whether each is
  set, and saving other settings leaves them alone.
- Five wrong passwords from one device lock that device out for 30 seconds.
  Each further miss doubles the wait, up to 15 minutes.
- The server speaks HTTP, not HTTPS. A password keeps other people on your
  network out of the dashboard. It does not hide the password from someone who
  can read the network's traffic.

Through [remote access](remote-access.md) the password still applies, and a
guest gets the lesser of what the password and the couch allow.

## The terminal's password

**Settings › Security › Terminal** sets a password for the terminal alone, of
at least eight characters. It is apart from the three above, and works with or
without **Require password**.

- The terminal asks for it each time it is opened. A page that is loaded
  again, or a connection that drops, is let back in for 15 minutes. Closing
  the window locks it.
- With one, the terminal also opens through
  [remote access](remote-access.md), for an admin. Without one it stays at
  home.
- It also guards hidden files. Through remote access they show once it is
  given, and not at all while there is none. At home nothing is asked for.
- It is only set, changed, or removed on the device's own network. While
  remote access is on, changing or removing it also takes the one there is
  now. Somebody who gets into your account at livingroom.cloud cannot choose
  one and walk in.
- **Forgotten it?** At home, turn remote access off. The password can then be
  replaced or removed without it, by an admin, and remote access turned back
  on.
- Setting, changing, or removing it closes the terminals it no longer allows
  within half a minute.
- Five wrong ones lock that device out, as at the sign-in. Everybody outside
  counts as one, whatever address they come from.
- The Pi keeps a hash of it, not the password.
