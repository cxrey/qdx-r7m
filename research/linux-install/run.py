#!/usr/bin/env python3
"""Types the commands of the README into a terminal of a clean Ubuntu.

    sudo python3 run.py install <root>          the whole section "Install on Linux"
    sudo python3 run.py update <root> <commit>  the section "Update", on a copy of the app from that commit
    python3 run.py list                         only shows what would be typed

<root> is the folder with the clean system (REPORT.md says how to make one).
Everything comes from the README: the commands, their order, when to open a
new window, and what the reader should see. The program itself knows only what
a person does without being told: read the last line, wait, and look at the page.
It stops at the first command that fails or does not show what the README says.
"""
import json
import os
import pty
import re
import select
import signal
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
README = os.path.join(HERE, '..', '..', 'README.md')
USER, PASSWORD, UID = 'reader', 'a password', 1000


# ── What the README says ─────────────────────────────────────────

def section(title):
    """The lines below a heading, up to the next one of the same or a higher level."""
    with open(README, encoding='utf-8') as f:
        lines = f.read().split('\n')
    start = lines.index(title)
    level = title.index(' ')
    fenced, end = False, len(lines)
    for i in range(start + 1, len(lines)):
        if lines[i].lstrip().startswith('```'):
            fenced = not fenced
        heading = re.match(r'#+(?= )', lines[i])
        if heading and not fenced and len(heading[0]) <= level:
            end = i
            break
    return lines[start + 1:end]


def snippets(text):
    return re.findall(r'`([^`]+)`', text)


def steps(lines, system=None):
    """What to do, in the order of the text: ('window',), ('type', command, [what to see]) or ('stop',).

    In a section for all systems, `system` picks the commands: a paragraph that starts
    with "On <system>" announces those of that system; the others are for everybody.
    What a paragraph says that you should see belongs to the command below it when it
    announces one, and else to the command above it.
    """
    parts, i = [], 0  # ('text', ...) and ('code', language, lines)
    while i < len(lines):
        line = lines[i].strip()
        if line.startswith('```'):
            block = []
            i += 1
            while lines[i].strip() != '```':
                block.append(lines[i].strip())
                i += 1
            parts.append(('code', line[3:], [b for b in block if b]))
        elif line:
            parts.append(('text', re.sub(r'^\d+\. |^- ', '', line)))
        i += 1

    found = []
    for n, (kind, *part) in enumerate(parts):
        below = parts[n + 1] if n + 1 < len(parts) else None
        above = parts[n - 1] if n else None
        if kind == 'text':
            text = part[0]
            if re.search(r'^(?:Press the|A window opens)|open the terminal(?! and)|open a new one', text, re.I) and (system is None):
                if not found or found[-1][0] != 'window':
                    found.append(['window'])
            elif re.search(r'^(?:To stop|Stop) the app', text):
                found.append(['stop'])
            elif found and found[-1][0] == 'type' and not (below and below[0] == 'code' and below[1] != 'text'):
                found[-1][2] += see(text)
            continue
        language, block = part
        if language == 'text':  # the output, as an example
            found[-1][2] += [[b] for b in block if 'localhost' in b]
            continue
        said = above[1] if above and above[0] == 'text' else ''
        named = re.match(r'On (?:a )?(\w+)', said)
        if system and named and named[1] != system:
            continue
        if language != 'bash' or len(block) != 1:
            raise SystemExit(f'not one command for a terminal: {block}')
        if system and re.search(r'open the terminal', said):
            found.append(['window'])
        found.append(['type', block[0], see(said)])
    return found


def see(text):
    """What the reader should see, as lists of alternatives, from sentences like "You should see `a` or `b`"."""
    return [s for sentence in re.split(r'(?<=[.!?:]) (?=[A-Z])', text)
            if re.search(r'[Yy]ou should see|should (?:now |then )?(?:contain|end)|^\*\*`x86_64`', sentence)
            for s in [snippets(sentence)] if s]


# ── The terminal ─────────────────────────────────────────────────

ESCAPES = re.compile(r'\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[=>]|\r')


class Terminal:
    """A window of the terminal, with the shell of the reader, as on the desktop."""

    def __init__(self, root):
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.chroot(root)
            groups = [int(line.split(':')[2]) for line in open('/etc/group') if USER in line.strip().split(':')[3].split(',')]
            os.setgroups([UID, *groups])
            os.setgid(UID)
            os.setuid(UID)
            os.chdir(f'/home/{USER}')
            env = dict(HOME=f'/home/{USER}', USER=USER, LOGNAME=USER, SHELL='/bin/bash', TERM='xterm-256color', LANG='en_US.UTF-8')
            for line in open('/etc/environment'):  # what logging in sets for every program
                name, _, value = line.strip().partition('=')
                if name and not name.startswith('#'):
                    env[name] = value.strip('"')
            os.execve('/bin/bash', ['bash'], env)
        self.text = ''
        self.read_until(self.ready, 20)

    def read_until(self, done, seconds):
        """Reads until done(text so far), and says whether it came to that."""
        end = time.time() + seconds
        raw = ''
        while time.time() < end:
            if select.select([self.fd], [], [], 0.5)[0]:
                try:
                    raw += os.read(self.fd, 65536).decode('utf-8', 'replace')
                except OSError:
                    return False
                continue
            self.text += ESCAPES.sub('', raw)
            raw = ''
            if done(self.text):
                return True
        self.text += ESCAPES.sub('', raw)
        return done(self.text)

    @staticmethod
    def ready(text):
        """"Wait until a new line ending with $ appears"."""
        return re.search(rf'\n?{USER}@[^\n]*\$ $', text) is not None

    def type(self, command, seconds=900):
        """→ what the command wrote. "It asks for your password. Type it and press Enter."""
        self.text = ''
        os.write(self.fd, (command + '\r').encode())
        asked = 0
        while True:
            done = self.read_until(lambda t: self.ready(t[len(command):]) or re.search(r'assword[^\n]*: ?$', t) or 'press h + enter' in t, seconds)
            if re.search(r'assword[^\n]*: ?$', self.text):
                asked += 1
                if asked > 1:
                    raise SystemExit('the password was refused')
                self.text += '\n'
                os.write(self.fd, (PASSWORD + '\r').encode())
                continue
            if not done:
                raise SystemExit(f'{command}: no end after {seconds} seconds\n{self.text}')
            return self.text

    def stop(self):
        """Control + C, and the $ comes back."""
        self.text = ''
        os.write(self.fd, b'\x03')
        if not self.read_until(self.ready, 20):
            raise SystemExit(f'Control + C did not stop the app:\n{self.text}')

    def close(self):
        os.close(self.fd)
        try:
            os.kill(self.pid, signal.SIGHUP)
        except ProcessLookupError:
            pass
        os.waitpid(self.pid, 0)


# ── Doing it ─────────────────────────────────────────────────────

def shows(output, alternatives):
    """Whether one of them is in the output. Numbers may differ: "with other numbers"."""
    def pattern(text):
        return re.sub(r'\d+', r'\\d+', re.sub(r'\s+', r'\\s+', re.escape(text).replace(r'\ ', ' ')))
    return any(re.search(pattern(a), output) for a in alternatives)


def look_at_page():
    """A person opens http://localhost:5173 in the browser: a table of markets, and "Live"."""
    script = os.path.join(HERE, 'page.mjs')
    run = subprocess.run(['node', script, 'http://localhost:5173'], capture_output=True, text=True, timeout=120)
    print('      page:', (run.stdout + run.stderr).strip().replace('\n', '\n            '))
    if run.returncode:
        raise SystemExit('the page is not as the README says')


def follow(root, todo, terminal=None):
    for step in todo:
        if step[0] == 'window':
            if terminal:
                terminal.close()
            terminal = Terminal(root)
            print('  [a new terminal window]')
        elif step[0] == 'stop':
            if 'localhost' in terminal.text:
                terminal.stop()
                print('  [Control + C]')
        else:
            _, command, expected = step
            began = time.time()
            output = terminal.type(command)
            lines = [x for x in output[len(command):].strip().split('\n') if x.strip()]
            print(f'  $ {command}   ({time.time() - began:.0f} s)')
            for line in lines[-6:-1] if len(lines) > 6 else lines[:-1] or lines:
                print('      ' + line[:150])
            for alternatives in expected:
                if not shows(output.partition('\n')[2], alternatives):  # below the command itself
                    raise SystemExit(f'the README says that you see {" or ".join(alternatives)}\n{output}')
                print(f'      ✓ shows {" or ".join(alternatives)}')
            if 'localhost' in output:
                look_at_page()
            elif 'press h + enter' not in output:
                code = terminal.type('echo "code $?"')  # only a look: it changes nothing
                if 'code 0' not in code.replace('echo "code $?"', ''):
                    raise SystemExit(f'{command} failed:\n{output}')
    return terminal


def ask(terminal, command):
    """What a command answers, for this program and not for the reader."""
    return '\n'.join(terminal.type(f'{command} | cat').split('\n')[1:-1]).strip()


INSTALL = steps(section('## Install on Linux'))
UPDATE = steps(section('### Start'), 'Linux') + steps(section('### Update'), 'Linux')  # "Stop the app, as described above"

if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else 'list'
    if mode == 'list':
        print(json.dumps({'install': INSTALL, 'update': UPDATE}, indent=1, ensure_ascii=False))
    elif mode == 'install':
        print(open(os.path.join(sys.argv[2], 'etc/os-release')).read().split('\n')[0])
        follow(sys.argv[2], INSTALL).close()
        print('Every command of the README worked, and showed what the README says.')
    elif mode == 'update':
        root, old = sys.argv[2:4]
        window = Terminal(root)
        newest = ask(window, 'git ls-remote -q https://github.com/cxrey/qdx-r7m.git HEAD').split()[0]
        version = 'git -C ~/qdx-r7m log -1 --format="%H of %cs: %s"'
        for command in ('cd ~/qdx-r7m', f'git reset --hard {old}', 'npm ci'):  # as it was back then
            window.type(command)
        print('  before:', ask(window, version))
        window.close()
        window = follow(root, UPDATE)
        window.stop()
        now = ask(window, version)
        window.close()
        print('  after: ', now)
        if not now.startswith(newest):
            raise SystemExit(f'not the newest version, which is {newest}')
        print('The app is on the newest version, and it starts.')
