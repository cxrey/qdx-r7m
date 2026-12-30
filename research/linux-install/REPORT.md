# Do the README's steps for Linux work on a newly installed Ubuntu?

A guide for beginners is wrong as soon as one step needs something that it does not say. So the commands were not copied
by hand. [run.py](run.py) takes them out of the README, in their order, and types them into a terminal of a clean Ubuntu,
as a person would.

## Results

December 30, 2026, both from the beginning, after the last correction to the README:

| | Result |
|---|---|
| **Install**: all 13 commands of "Install on Linux", then "start the app again tomorrow" in a new window | **Each command worked and showed what the README says.** Git 2.53.0 and Node.js 26.15.1 were installed. The app started, and its page had a table of markets and **Live** after 5 seconds, both times |
| **Update** of a copy from December 28 (commit `ecee326`, with older packages) | **It ended on the newest version** (`43f0c8b`) **and started**, with a table of markets and **Live** after 4 seconds |

## What the clean Ubuntu was

The default installation of **Ubuntu 26.04.1 LTS** for a desktop computer with an Intel or AMD processor: the two images
`minimal.squashfs` and `minimal.en.squashfs` from the official installer (SHA-256 of the installer:
`601e30fbf5d97759367c632e2c33630665039b7e2158fd068403da3ccf1bda1f`). It has neither Git nor Node.js nor curl. Added were only an
ordinary user with a password, as the installer does, and the network settings of the machine: its name servers, its
proxy and its certificates.

## How it was done

- [run.py](run.py) reads the commands, the places where the reader opens a new window or presses Control + C, and what the
  reader should see. `python3 run.py list` shows them. It adds no command.
- Each command is typed into an interactive shell of the ordinary user, in a terminal. The program waits for the `$` and
  types the password when it is asked for one, as the guide says.
- It stops when a command fails, or does not show what the README says. Numbers may differ.
- When the app runs, [page.mjs](page.mjs) opens the address in a real browser and looks for a table of markets and the word
  **Live**.
- For the update, the copy of the app is first put back to an older version, with the parts of that time. Afterwards it
  has to be on the newest version, and start.

## What had to be corrected

| Found while trying | In the README now |
|---|---|
| Ubuntu 26.04 shows stars while the password is typed. The draft said that nothing appears | Both are described |
| When `nvm` is missing, Ubuntu does not say `command not found`, but suggests other programs | The text says that it was not found |
| An installed Node.js that is too old stayed in use in new windows if somebody had once chosen it as the default | A second command makes new windows use the new one |
| The messages for a wrong password and for an account without the right to install programs are not those of older versions of Ubuntu | The new messages are listed |
| `git pull` ends with a line like `12 files changed`. The README said only "a list of changed files" | The line is mentioned, for all systems |

Removing Git and Node.js, and the messages when they are missing, were tried in the same system.

## What this does not show

- The system ran inside another one, with that one's kernel (Linux 6.18) and without a desktop. So these were not tried:
  opening the terminal from the desktop, pasting with Ctrl + Shift + V, and Firefox. The page was opened in Chromium.
- Computers with an ARM processor and other versions of Linux were not tested.

## Run it again

It needs Linux, Python 3, Node.js, Playwright with Chromium, and the right to use `chroot`. Unpack the two images on top of
each other into a folder, add the user `reader` with the number 1000, the password `a password` and the group `sudo`, and
make `/proc`, `/dev` and `/dev/pts` available in it. Then:

```bash
sudo python3 research/linux-install/run.py install <folder>
```

```bash
sudo python3 research/linux-install/run.py update <folder> <older commit>
```
