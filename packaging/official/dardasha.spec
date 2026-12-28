# Source-only application for Fedora Rawhide's system Electron 44 runtime.
# This package does not bundle or download the Electron runtime.
# Fedora owns the Electron runtime and this application tracks one major
# version of it at a time. Both bounds belong in a single rich dependency:
# written as two Requires lines, each one is satisfied on its own, so any
# Electron at all satisfies the lower bound while anything else that provides
# electron is free to satisfy the upper one -- the pair never held the runtime
# inside the range it was written for. The same range is required at build
# time, which is the assertion: the range is not a note left in the metadata
# for someone to read, it has to resolve against the Electron Fedora actually
# has, and a Fedora that has moved its runtime on fails this build -- where
# its maintainers and ours both see it -- rather than shipping an application
# onto a runtime it was never run on.
%global electron_major 44
%global electron_next 45
%global electron_dep (electron >= %{electron_major} with electron < %{electron_next})
# Each review snapshot is published under a tag naming the package and the
# Electron major it was built and run against, so moving the range moves the
# tag with it.
%global review_tag packaging-review-%{name}-%{version}-fedora%{electron_major}
# The archive does not take the WhatsApp name or logo on a client WhatsApp did
# not make, so this package installs the project's Dardasha brand: its own
# name, application id and artwork (BRAND=dardasha, data/brands/dardasha).
# The upstream project, its source archive and its settings directories keep
# the upstream name.
%global upstream whatsapp-desktop
%global app_id io.github.abdallah_shehawey.dardasha
Name:           dardasha
Version:        1.10.35
Release:        1%{?dist}
Summary:        Independent desktop client for WhatsApp Web
# The Dardasha artwork is GPL-3.0-or-later and the AppStream metadata CC0-1.0.
# The upstream archive also carries other artwork that this package does not
# install.
License:        GPL-3.0-or-later AND CC0-1.0
URL:            https://github.com/abdallah-shehawey/whatsapp-desktop
Source0:        https://github.com/abdallah-shehawey/whatsapp-desktop/releases/download/%{review_tag}/%{upstream}-%{version}.tar.gz
BuildArch:      noarch

BuildRequires:  make
# The application needs no Node.js at run time -- Electron carries its own --
# but the test suite this package runs in %%check does. tools/test-x11.js
# stands up a fake X server on an abstract socket, which Node refuses with
# EINVAL before 18.20, so the version is named rather than left to whatever
# the buildroot happens to carry.
BuildRequires:  nodejs >= 20
BuildRequires:  python3
BuildRequires:  fontconfig
BuildRequires:  desktop-file-utils
BuildRequires:  appstream
BuildRequires:  util-linux-core
BuildRequires:  %{electron_dep}
Requires:       %{electron_dep}
Requires:       dbus
Requires:       %{_bindir}/gdbus
Requires:       fontconfig
Recommends:     google-noto-emoji-color-fonts

%description
Dardasha is an independent desktop client for WhatsApp Web, with system tray
integration, desktop notifications, themes, configurable fonts and privacy
controls. It requires an existing WhatsApp account and an Internet
connection. Dardasha is not affiliated with Meta or WhatsApp.

%prep
%autosetup -n %{upstream}-%{version}
# No compiled runtime, npm install, or network access is needed by this app.
test ! -d node_modules

%build
# The application is uncompiled JavaScript; Electron is a separate dependency.

%install
%{__make} install-system BRAND=dardasha DESTDIR=%{buildroot} PREFIX=%{_prefix} \
  SYSTEM_ELECTRON=%{_bindir}/electron
# These notices are installed below through %%license rather than duplicated
# inside the application data directory.
rm -f %{buildroot}%{_datadir}/%{name}/data/CC0-1.0.txt
rm -f %{buildroot}%{_datadir}/%{name}/data/icons/NOTICE
# Preserve icon aliases and application-relative paths without storing
# duplicate copies. Keep ownership/mode distinctions and ignore timestamps.
hardlink --ignore-time %{buildroot}%{_datadir}

%check
make test
python3 tools/test-system-package.py
desktop-file-validate %{buildroot}%{_datadir}/applications/%{app_id}.desktop
appstreamcli validate --no-net %{buildroot}%{_datadir}/metainfo/%{app_id}.metainfo.xml
# The installed copy is the Dardasha brand throughout.
grep -q '"id": "%{app_id}"' %{buildroot}%{_datadir}/%{name}/data/brand.json

%files
%license LICENSE data/brands/dardasha/icons/NOTICE data/CC0-1.0.txt
%doc data/brands/dardasha/README.md
%{_bindir}/%{name}
%{_datadir}/%{name}/
%{_datadir}/applications/%{app_id}.desktop
%{_datadir}/metainfo/%{app_id}.metainfo.xml
%{_datadir}/icons/hicolor/*/apps/*.png
%{_datadir}/icons/hicolor/*/status/*.png
%{_mandir}/man1/%{name}.1*

%changelog
* Mon Dec 28 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.35-1
- Take the mark for a reaction off the tray once its chat was read or answered
  on the phone, or the user is back at the window
- Mark a reaction on the tray alone, with no emoji in front of a chat's name
- Read nothing in the open chat while the desktop is locked

* Thu Dec 24 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.34-1
- Never open the desktop's shortcut dialog by itself: on Wayland the global
  shortcuts are turned on in Settings, and keys given before stay on
- Connect again within seconds of a wake or a change of network, where it
  could take minutes
- Keep a mark on the chat and on the tray for a reaction until it is seen
- Announce what WhatsApp itself would announce, by its own switches and
  mutes, with one banner for an album
- Put the passcode lock inside the window it covers, and lock with the
  desktop
- Blur what the privacy blur had been missing, calls included
- Give a window that was left maximised its own size and place back, and
  bring it back from the tray where it was
- Show nothing out of place while the window is maximised
- Open a link that starts the client, once WhatsApp is up to be asked for it
- Let Ctrl+F's search box have what is typed as soon as it is there
- Give pictures of one name that are saved together a name each
- Take a global key that is held down for one press, and leave no letter
  typing itself
- Start at login from an AppImage
- Put the banners, the right-click menu and the lock in Spanish
- Keep the icon of a contact, a photo or a file beside its Arabic words: in
  the chat list, in a reply, in a pinned message and on the cards in a chat

* Tue Dec 15 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.33-1
- Keep the reply box under a story clear of the Send arrow, which covered
  the first letters of an Arabic reply
- Send a voice recording with Enter when "Enter is send" is on, instead of
  deleting it

* Mon Dec 14 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.32-1
- Point the website links in About, the update notice and the AppStream
  data at the site's new address, whatsappdesktop.vercel.app

* Sun Dec 13 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.31-1
- Keep a chat opened on its unread messages still as it rises, and glide
  the jump to the latest message with no jump and no blank screen

* Sun Dec 13 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.30-1
- Animate picking chats for a list, keep the chat cards while picking, and
  open Choose list with its animation the first time

* Sun Dec 13 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.29-1
- Animate the chat list for every filter, including your own lists and the
  ones in the More lists menu

* Sun Dec 13 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.28-1
- Move new messages down smoothly when the unread marker appears over them
  after a while away

* Sun Dec 13 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.27-1
- Keep an account's unread count on the switcher while that account is open
- Fade a conversation out when it is closed
- Keep sent messages and replies in one smooth motion, the first after a
  while away included

* Sat Dec 12 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.26-1
- Smooth account changes and close the conversation when switching away
- Keep messages steady as replies and reactions appear or disappear
- Refresh About, Settings and Fonts after the desktop opening animation

* Sat Dec 12 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.25-1
- Keep a chat at its last message while it opens, and ease its rise

* Sat Dec 12 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.24-1
- Open a chat with its messages at once instead of after its history
- Let the Chats drawers and settings pages slide as WhatsApp slides them
- Raise the chat list in when a filter changes
- Glide down to the latest message, and slide the drawer out on close
- Ease in the connection page and the restart bar

* Sat Dec 12 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.23-1
- Choose the theme from a picker that draws each one in its own colours

* Sat Dec 12 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.22-1
- Let WhatsApp's other notifications through, such as its notification test
- Ask for the passcode before it is replaced or removed
- Take settings and passcode requests only from the client's own windows
- Grant WhatsApp persistent storage so the profile is never cleared

* Wed Dec 09 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.21-1
- Ask WhatsApp again when a chat's read never leaves, and log why

* Tue Dec 01 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.20-1
- Stay quiet for chats kept in the archive, as the phone does
- Keep the passcode field in Settings when a warning times out

* Tue Dec 01 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.19-1
- Count unread on the tray the way WhatsApp shows it
- Switch the sidebar to Channels when a channel link opens

* Tue Dec 01 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.18-1
- Fit every account to the window so none is cut off at the bottom

* Tue Dec 01 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.17-1
- Keep the navigation rail in place when switching accounts

* Tue Dec 01 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.16-1
- Preserve Plasma notification history when a pop-up expires

* Mon Nov 30 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.15-1
- Add multiple accounts with unread counts and account-aware notifications
- Show Calls across accounts and open channel links in the desktop client
- Fix tray Quit, the sandboxed passcode screen, and duplicate Plasma banners

* Mon Nov 30 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.14-1
- Open catalogue and product links, and show Starting chat while a chat link opens
- Hand a link to the running client without relaunching first
- Drop the accent ring from the open chat card

* Sun Nov 29 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.13-1
- Clear the chat card highlight when the conversation closes

* Sun Nov 29 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.12-1
- Remove the extra outline around the chat name in Chats as Cards

* Sun Nov 29 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.11-1
- Highlight the open chat and the hovered chat when Chats as Cards is enabled

* Sun Nov 29 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.10-1
- Spanish for the tray menu and the Settings, Fonts and About windows (Dany)

* Wed Nov 25 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.9-1
- Recover by itself when WhatsApp does not load at startup without a network
- Remember the window position and monitor on X11 (Dany)

* Wed Nov 18 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.8-1
- Wait longer for GNOME's XSettings at login, and log when the wait runs out

* Wed Nov 18 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.7-1
- Preserve the GNOME cursor theme when starting through XWayland

* Wed Nov 18 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.6-1
- Update to 1.10.6: the bundled runtime moves to Electron 44, frameless
  windows keep their own corners, and the desktop entry's StartupWMClass is
  the application id, so the window class no longer needs rewriting here

* Wed Nov 18 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.5-3
- Rename the package to dardasha and install the project's Dardasha brand:
  its own name, application id (io.github.abdallah_shehawey.dardasha) and
  original artwork, since the archive does not take the WhatsApp name or logo
  on an independent client
- Drop GPL-3.0-only from License: the artwork it covered is not installed

* Wed Nov 18 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.5-2
- Move to Fedora Rawhide's Electron 44 runtime, which replaced 43 there;
  the build and runtime dependency is now (electron >= 44 with electron < 45)
- Publish the review source under a tag naming the Electron major

* Sat Nov 14 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.5-1
- Bind the global keys through the desktop's GlobalShortcuts portal on
  Wayland, so they reach the client from any window, XWayland included

* Sat Nov 14 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.4-1
- Answer the window's own shortcuts -- quit, close, reload, zoom,
  settings, devtools -- with the Arabic keyboard layout active

* Sun Nov 01 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.3-1
- Take the reply bar over where WhatsApp now moves it, so opening and
  dismissing it no longer lay out the whole conversation on every frame

* Mon Oct 26 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.2-1
- Stop the desktop settings monitor when the client exits

* Mon Oct 26 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.1-1
- Update to 1.10.1

* Mon Oct 26 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.10.0-1
- Update to 1.10.0

* Mon Oct 26 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.21-1
- Update to 1.9.21

* Sun Oct 25 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.20-2
- Publish the review source under a version-specific review tag

* Sat Oct 24 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.20-1
- Update to 1.9.20

* Tue Oct 20 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.19-1
- Update to 1.9.19

* Sat Oct 17 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.18-1
- Update to 1.9.18

* Sat Oct 17 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.17-1
- Update to 1.9.17

* Sat Oct 17 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.16-1
- Update to 1.9.16

* Sat Oct 17 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.15-1
- Update to 1.9.15

* Sun Oct 11 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.14-1
- Update to 1.9.14

* Sat Oct 10 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.13-1
- Update to 1.9.13

* Sat Oct 10 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.12-2
- Use Fedora Rawhide's official Electron 43 runtime
- Match the desktop entry to the runtime's observed window class
- Consolidate duplicate icon and metadata files with hardlinks

* Fri Oct 09 2026 Abdallah Shehawey <shehawey9@gmail.com> - 1.9.12-1
- Initial source-only packaging proposal, pending the Electron runtime
