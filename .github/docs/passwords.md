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

The [terminal](dashboard.md#terminal) is for an admin. Without a password
that is everyone on the network, and the dashboard warns before it opens one.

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
