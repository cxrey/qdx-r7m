"""TEMPORARY. Turns the commands of one README section into a script, in order."""
import re, sys
osname, section, out = sys.argv[1:4]
md = open('README.md', encoding='utf-8').read()
body = re.search(r'^## ' + re.escape(section) + r'\n(.*?)(?=^## |\Z)', md, re.S | re.M).group(1)
blocks = [(m[1], [l.strip() for l in m[2].strip().splitlines()]) for m in re.finditer(r'^ *```(\w+)\n(.*?)^ *```', body, re.S | re.M)]
cmds = []
for lang, lines in blocks:
    if lang == 'text': continue
    assert len(lines) == 1, lines
    cmds.append(lines[0])
starts = [i for i, c in enumerate(cmds) if c == 'npm run dev']
first, again = cmds[:starts[0]], cmds[starts[0] + 1:starts[1]]
for name, part in (('install', first), ('again', again)):
    if osname == 'mac':
        text = 'set -e\n' + ''.join(f"echo; echo '% {c}'; {c}; echo \"[folder now: $PWD]\"\n" for c in part)
        text += f"(npm run dev > /tmp/{name}.log 2>&1 &)\nsleep 10; echo '% npm run dev'; cat /tmp/{name}.log\ncurl -sf http://localhost:5173/ | grep '<title>'\n"
        open(f'{out}/{name}.zsh', 'w').write(text)
    else:
        text = '@echo off\n' + ''.join(f"echo.\necho ^> {c.replace('%', '%%')}\ncall {c}\nif errorlevel 1 exit /b 1\necho [folder now: %CD%]\n" for c in part)
        text += f'start "app" /min cmd /c "npm run dev > %TEMP%\\{name}.log 2>&1"\nping -n 15 127.0.0.1 > nul\necho ^> npm run dev\ntype %TEMP%\\{name}.log\ncurl -sf http://localhost:5173/ | findstr "<title>"\n'
        open(f'{out}/{name}.cmd', 'w', newline='\r\n').write(text)
print(cmds)
