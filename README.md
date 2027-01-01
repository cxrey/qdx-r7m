# Market Scanner

An app that runs on your own computer, shows live market prices, and works out a bet size from a probability that you enter.

[![The Scanner tab: a table of markets with Yes and No prices, volume, days left, category, spread, fee and wallet counts. Filters for volume, price, days left and category are on the left.](docs/images/scanner.png)](docs/images/scanner.png)

*The Scanner tab with live data. The marked positions are made up. Click a picture to see it larger.*

The prices come from a website where people trade on questions such as "Will it rain in Paris on Friday?". This guide calls it **the market website**. Its name is part of the title at the top of the app. Each question is called a **market**. A market has two sides, usually Yes and No. A share of the side that turns out right pays $1. A share of the other side pays nothing. So a Yes price of 45¢ means, roughly, that the market gives Yes a 45% chance.

## What it does

The app has three tabs at the top of the window.

### Scanner

A table of the markets on the market website.

- Search for words, or paste a link from the market website to open that event or market. Links to sports and esports games work too. If a link finds nothing because its end was cut off, the app shows the loaded events whose links begin the same way.
- Filter by volume (how much money has been traded), price, days left, and category.
- Sort by volume, days left, price, or fee.
- Click a row to open its panel. It shows the price chart, the order book (the offers to buy and sell right now), recent trades, the trading costs, and the rules that decide the outcome.
- Click **+** on a row to write down a position (shares that you hold).

At the start, the app loads the markets of events with at least $15,000 of total volume. The search covers all open markets.

**How the search works.** Type words from a market's question or from the title of its event, in any order. Capitals, accents, and most punctuation make no difference. Matches among the loaded markets appear at once. The line above the table says how many markets were searched.

With your first search, the app also downloads the list of all other open markets. That is about 100,000 markets together with the loaded ones. It takes 10 to 20 seconds, about 140 requests, and about 55 MB of data. Later searches use the same list. After 2 minutes, a new search asks only for events that started since then. After 30 minutes, or after you click **Refresh**, it downloads the list again. So a market that was just added to an older event can be missing for up to 30 minutes. The line above the table says from what time the list is.

**Filters and the search.** The filters also apply to what you search for. At the start, the volume filter hides markets with less than $15,000 of volume. If filters hide matches, the line above the table says how many, and **Show them** shows them.

**The top of a slider means no limit.** At the top, the volume filter says `$50.0M+` and the days-left filter says `365+`. Larger volumes and later dates are included.

### What the prices mean

In each market, people offer to buy shares at one price and to sell them at another. The app's price is the middle of the best offer to buy and the best offer to sell. That is a fair price only when both exist and are close together. If the best offers are 2¢ and 95¢, nobody trades near 48.5¢.

So the app shows a price only when the two are no more than 10¢ apart. Otherwise it shows what is known:

| You see | What it means |
| --- | --- |
| `12.5¢` | A **reliable price**: the middle of two offers that are no more than 10¢ apart. |
| `2¢ last trade 14:05` | The offers are more than 10¢ apart. This is what the last trade was made at, and when, if that is known. |
| `2¢ to 44.5¢` | The offers are more than 10¢ apart, and no trade is known. The price can be anywhere between them. |
| `below 25¢` | People only offer to sell, and 25¢ is the lowest offer. Nobody offers to buy. |
| `above 78¢` | People only offer to buy, and 78¢ is the highest offer. Nobody offers to sell. |
| `no price` | Nobody offers anything, and no trade is known. |

Hold the mouse on a price to see the reason in one sentence, the offers, and the last trade. If the price was reliable earlier while the app was open, you also see that price and its time, such as "was 12¢ at 14:05".

The app calculates only with reliable prices:

- **Price filters** keep a market only if every price it can have is inside your limits. With a limit of 10¢, `0¢ to 5¢` stays and `2¢ to 95¢` goes. If only a part of its range is inside, the line above the table counts it, and a button shows it.
- **Sorting by price** puts markets without a reliable price last.
- **The Portfolio** shows the range in place of a value for such a holding. The totals and the profit leave it out and say how many they left out. For the exposure limit, its shares count at the lowest offer to sell, or at $1 if nobody sells.
- **The bet sizer** suggests nothing while there is no reliable price, and an estimate that you save then is not compared with one.
- **The price chart** comes from the website's own history. That contains the middle of any two offers, however far apart, and does not say which points these are. The panel says so beside the chart.

### Bet sizer

The bet sizer is in each market's panel. It is called **Position Sizer (Kelly)**.

You enter your own probability. The app compares it with what a share costs, including the fee, and suggests an amount. It uses the Kelly formula, a known rule for choosing a bet size from a probability and a price. Unless you change it, the app suggests a quarter of the formula's amount. The full amount is risky when an estimate is even a little wrong. You can change this under **Settings**, together with your bankroll (the money you set aside for betting).

The app has no probability of its own. The bet size is only as good as the number you enter.

The order book in the panel renews itself every 20 seconds, and the suggested bet with it. You do not have to do anything. The app also gets a new one when you come back to the tab, when your connection comes back, and when the price moves outside the book. While the tab is hidden, it gets none.

Beside **Market Depth** you see how old the book is, and **↻** gets a new one at once. If that fails, the book stays, "last reload failed" appears beside its age, and the app tries again. From a book that is more than 60 seconds old, the app suggests no bet. The same holds when the price is outside the book for more than 2 seconds: a new book normally arrives before that.

### Portfolio

- See your positions with their current value and their profit or loss.
- Add positions by hand with **+** in the Scanner. Or enter the public address of a wallet that is used on the market website, to load its positions.
- Keep a **Decision Journal**: a list of the bets you decided on, with the probability you had in mind and how each one ended.

### My Estimates

- The app saves every probability you enter in the bet sizer, together with the market's price at that moment.
- When a market is settled, the app compares your estimate and that price with what happened. If the market had no reliable price when you entered your last estimate, the estimate is not scored.
- Estimates from before the app checked prices are not changed. They are marked **price not checked**, and the page says how many there are.
- The page shows whether you or the market was more accurate. It says "Not enough data" until the difference is unlikely to be luck. That can take hundreds or thousands of markets.

[![The My Estimates tab: a "Not enough data" result, five empty score boxes, and three made-up estimates that wait for an outcome. The Export and Import buttons are at the bottom.](docs/images/my-estimates.png)](docs/images/my-estimates.png)

*The My Estimates tab. The estimates are made up.*

### Messages

The app tells you about **your markets**: those that you hold, estimated, or recorded in your journal. It also tells you when something changes in what you are looking at. It says nothing about other markets.

- **A strip at the bottom of the page** appears when a market that you hold or have in your journal is settled. It says who won and what your shares are worth. It also appears when the website changes the rules of such a market, when its proposed result is disputed for the first time, and when its result is changed later. The strip makes the table shorter and covers nothing. It closes after 20 seconds in which you could see it. The time stops while the mouse is on it.
- **History**, at the top right, lists these messages. It also has the results of markets that you only estimated, and tells you when one of your markets closes without a result, gets another scheduled end or another question, or is no longer on the website. The number on the button is how many you have not read. It keeps the newest 200 messages for up to 90 days. Click a message to open its market.
- **A line in an open market's panel** says when the market is settled or closed, when a result has been proposed, when its rules have changed, or when it no longer passes your filters. The old and the new rules are both shown. The panel stays open until you close it.
- **A line in the bet sizer** says what the suggested bet was when it is gone, or when it changed because of another tab. It adds when your settings or your holdings changed. When the bet is gone because your estimate is no longer above the cost of a share, it gives that cost now and before. For any other reason, read what the sizer says in place of the bet, which you can see while it is closed too. It also offers an estimate that you entered in another tab.
- **A line above the table** says when a market leaves a list of 50 or fewer without you changing anything. **Show why** gives the reason for each one, such as "Yes price is 51¢, your limit is 20¢".

If markets were settled while the app was closed, you get one message about all of them when you start it. The app looks for results at the start, every 5 minutes, and when your computer wakes up. The top of the **History** list says when it last did.

The app looks again at a settled market once a day for 30 days. If the website changes the result, your estimate is scored with the new one. My Estimates shows both results and their dates.

The app also tells you when you cannot rely on what you see: when prices are not live, when the market list is old or incomplete, and when something could not be saved. This is shown beside the thing it concerns, and goes away when it is over.

A change that is undone within 10 seconds is not reported. If the app does not know why something happened, it says so.

### Export and import

At the bottom of **My Estimates**, **Export** saves all your data to one file. **Import** reads such a file and adds what is missing. The History list is not part of the file. Use them for backups and to move to another computer.

## What it does not do

- **It does not place bets.** It only reads data from the market website. To trade, you go to that website yourself.
- **It does not predict outcomes.** It does not tell you which bets are good.
- **It is not affiliated with the market website.** The company behind that website did not make it, check it, or approve it.

| Does it need… | Answer |
|---|---|
| an account? | No. |
| an API key (a password that programs use)? | No. |
| a private key (the secret that controls a crypto wallet)? | No. The app never asks for one. **Never type a private key or a recovery phrase into it.** |
| a wallet address? | No. You can enter a public address on the Portfolio tab, but you don't have to. |

## Install

Choose your computer. Each guide is complete by itself. No experience is needed.

- **[Install on a Mac](#install-on-a-mac-with-apple-silicon)**
- **[Install on a Windows PC](#install-on-a-windows-pc)**
- **[Install on Linux](#install-on-linux)**

## Install on a Mac with Apple Silicon

You need about 30 minutes, an internet connection, and macOS 13.5 or newer. You do these steps once.

### Mac step 1: Open Terminal

**Terminal** is an app in which you type commands instead of clicking buttons. It is already on your Mac.

1. Hold **Command (⌘)** and press the **space bar**. A search field opens.
2. Type `Terminal` and press **Return**.

A window opens. Its last line ends with `%`. That means Terminal is ready for a command.

For each command in this guide:

1. Point at the grey box and click the copy button on its right side.
2. Click the Terminal window and press **Command (⌘) + V** to paste.
3. Press **Return**.
4. Wait until a new line ending with `%` appears before you go on.

### Mac step 2: Check that your Mac has Apple Silicon

**Apple Silicon** means that Apple made the main processor: M1, M2, or newer. Run this command:

```bash
uname -m
```

You should see `arm64`. That is Apple Silicon.

If you see `x86_64`, you have an older Mac with an Intel processor. The same steps should work. They were tested once on an Intel Mac, in December 2026, but they are not tested again when the app changes.

### Mac step 3: Install Git

**Git** is a program that downloads the app and later fetches its updates. Your Mac may already have it. Run:

```bash
git --version
```

- **If you see a version**, such as `git version 2.50.1`, Git is installed. Go to step 4.
- **If a window opens** and offers to install the "command line developer tools", click **Install** and accept the terms. These tools come from Apple and include Git. The download can take 10 minutes or more. When it has finished, run `git --version` again. Now you should see a version.

More information: [Installing Git, from the official Git book](https://git-scm.com/book/en/v2/Getting-Started-Installing-Git).

### Mac step 4: Install Node.js

**Node.js** is the program that runs the app on your computer. It includes **npm**, which downloads the parts that the app is built from.

1. Open the official download page: [nodejs.org/en/download](https://nodejs.org/en/download).
2. At the top, check that the version has the label **LTS**. LTS means "long-term support": it is the version meant for most people. In December 2026 it is version 26.
3. Skip the box with commands. You don't need it.
4. Below the box, find the line "Or get a prebuilt Node.js® for". Choose **macOS** and **ARM64**. (On an Intel Mac, choose **x64**.)
5. Click **macOS Installer (.pkg)**.
6. Open the downloaded file from your **Downloads** folder. Follow the installer and keep every setting as it is. It asks for the password of your Mac.
7. Quit Terminal with **Command (⌘) + Q** and open it again. A window that was already open does not find the new program.

Check the version:

```bash
node -v
```

You should see `v26` followed by more numbers. A higher number is fine too.

Check npm:

```bash
npm -v
```

You should see a number, such as `11.21.3`.

Check that Node.js is the Apple Silicon version:

```bash
node -p process.arch
```

You should see `arm64`. (On an Intel Mac you see `x64`.) If your Mac has Apple Silicon and you see `x64`, read [Wrong processor type](#errors-about-a-native-binding-or-the-wrong-processor-type) before you go on.

### Mac step 5: Go to the place where the app's folder will be

This guide puts the app in your **home folder**. That is the folder with your user name, which also contains Documents and Downloads. Do not use Desktop or Documents, because iCloud may try to copy the app's thousands of small files.

```bash
cd ~
```

`cd` means "change directory", which is another word for folder. The `~` sign stands for your home folder. You see no message. That is normal.

### Mac step 6: Download the app

```bash
git clone https://github.com/cxrey/qdx-r7m.git
```

You should see `Cloning into 'qdx-r7m'...`, then some lines that count to 100%. You do not need a GitHub account. The command makes a new folder with the name `qdx-r7m`.

Go into that folder:

```bash
cd qdx-r7m
```

The last line in Terminal should now contain `qdx-r7m`.

### Mac step 7: Install the parts that the app needs

```bash
npm ci
```

This takes from a few seconds to a few minutes. You should see a line like `added 281 packages`.

You will also see warnings about "deprecated" packages, "vulnerabilities" and "install-scripts". You can go on. Do not run the commands that these warnings suggest, such as `npm audit fix`. They change the app's files, and later updates can fail.

### Mac step 8: Start the app

```bash
npm run dev
```

You should see this, with other numbers in the first line:

```text
  VITE v8.4.6  ready in 260 ms

  ➜  Local:   http://localhost:5173/
```

There may also be a line with `DeprecationWarning`. You can ignore it.

Another line says `use --host to expose`. Do not do that. With `--host`, other devices on your network can open the app.

Check that the address ends with **5173**. If it ends with 5174, read [Port 5173 is in use](#port-5173-is-in-use) first.

No new line with `%` appears this time. The app runs for as long as this window is open. **Leave the window open.**

Now open your web browser and go to this address:

**<http://localhost:5173>**

`localhost` means "this computer". After about 10 seconds you should see a table of markets, and the word **Live** in green at the top. The app is installed.

Next, read [First steps](#first-steps).

### Mac: start the app again tomorrow

You do not install anything again. After you close Terminal or restart your Mac, do these four things.

1. Open Terminal: press **Command (⌘) + space bar**, type `Terminal`, and press **Return**.
2. Go to the app's folder. The last line should then contain `qdx-r7m`:

   ```bash
   cd ~/qdx-r7m
   ```

3. Start the app. You should see `http://localhost:5173/`:

   ```bash
   npm run dev
   ```

4. Open **<http://localhost:5173>** in the **same browser** as before. Your saved data is in that browser.

To stop the app, click the Terminal window and press **Control + C**.

## Install on a Windows PC

You need about 30 minutes, an internet connection, and Windows 11. Windows 10 should work too, but it was not tested. You do these steps once.

### Windows step 1: Open Command Prompt

**Command Prompt** is an app in which you type commands instead of clicking buttons. It is already on your PC.

1. Press the **Windows key**.
2. Type `cmd` and press **Enter**.

A black window opens. Its last line looks like `C:\Users\yourname>`. That means Command Prompt is ready for a command.

Use Command Prompt and not PowerShell, a similar app. PowerShell can block npm, which you need below. If the last line starts with `PS`, you are in PowerShell. Close it and repeat this step.

For each command in this guide:

1. Point at the grey box and click the copy button on its right side.
2. Click the Command Prompt window and press **Ctrl + V** to paste.
3. Press **Enter**.
4. Wait until a new line ending with `>` appears before you go on.

### Windows step 2: Check your processor type

```bat
echo %PROCESSOR_ARCHITECTURE%
```

- **`AMD64`** is the usual answer, for Intel processors too. Choose **x64** when a download page asks.
- **`ARM64`** means that your PC has an ARM processor. Choose **ARM64** when a download page asks. The app was tested once on such a PC, in December 2026.

### Windows step 3: Install Git

**Git** is a program that downloads the app and later fetches its updates.

1. Open the official download page: [git-scm.com/install/windows](https://git-scm.com/install/windows).
2. On an x64 PC, click **Click here to download**. On an ARM64 PC, click **Git for Windows/ARM64 Setup** instead.
3. Open the downloaded file from your **Downloads** folder. If Windows asks whether the app may make changes, click **Yes**.
4. The installer asks many questions. Keep every setting as it is. Click **Next** until you can click **Install**, and then **Finish**.
5. Close Command Prompt and open it again. A window that was already open does not find the new program.

Check it:

```bat
git --version
```

You should see something like `git version 2.56.1.windows.2`.

### Windows step 4: Install Node.js

**Node.js** is the program that runs the app on your computer. It includes **npm**, which downloads the parts that the app is built from.

1. Open the official download page: [nodejs.org/en/download](https://nodejs.org/en/download).
2. At the top, check that the version has the label **LTS**. LTS means "long-term support": it is the version meant for most people. In December 2026 it is version 26.
3. Skip the box with commands. You don't need it.
4. Below the box, find the line "Or get a prebuilt Node.js® for". Choose **Windows** and the processor type from step 2, usually **x64**.
5. Click **Windows Installer (.msi)**.
6. Open the downloaded file from your **Downloads** folder. Keep every setting as it is. Leave the box "Automatically install the necessary tools" empty. If Windows asks whether the app may make changes, click **Yes**.
7. Close Command Prompt and open it again.

Check the version:

```bat
node -v
```

You should see `v26` followed by more numbers. A higher number is fine too.

Check npm:

```bat
npm -v
```

You should see a number, such as `11.21.3`.

### Windows step 5: Go to the place where the app's folder will be

This guide puts the app in your **user folder**, `C:\Users\yourname`. Do not use Desktop or Documents, because OneDrive may try to copy the app's thousands of small files.

```bat
cd /d "%USERPROFILE%"
```

`cd` means "change directory", which is another word for folder. Windows replaces `%USERPROFILE%` with your user folder. The last line should now show `C:\Users\` and your user name.

### Windows step 6: Download the app

```bat
git clone https://github.com/cxrey/qdx-r7m.git
```

You should see `Cloning into 'qdx-r7m'...`, then some lines that count to 100%. You do not need a GitHub account. The command makes a new folder with the name `qdx-r7m`.

Go into that folder:

```bat
cd qdx-r7m
```

The last line should now end with `qdx-r7m>`.

### Windows step 7: Install the parts that the app needs

```bat
npm ci
```

This can take a few minutes. You should see a line like `added 281 packages`.

You will also see warnings about "deprecated" packages, "vulnerabilities" and "install-scripts". You can go on. Do not run the commands that these warnings suggest, such as `npm audit fix`. They change the app's files, and later updates can fail.

### Windows step 8: Start the app

```bat
npm run dev
```

You should see this, with other numbers in the first line:

```text
  VITE v8.4.6  ready in 278 ms

  ➜  Local:   http://localhost:5173/
```

There may also be a line with `DeprecationWarning`. You can ignore it.

Another line says `use --host to expose`. Do not do that. With `--host`, other devices on your network can open the app.

Check that the address ends with **5173**. If it ends with 5174, read [Port 5173 is in use](#port-5173-is-in-use) first.

No new line with `>` appears this time. The app runs for as long as this window is open. **Leave the window open.**

Now open your web browser and go to this address:

**<http://localhost:5173>**

`localhost` means "this computer". After about 10 seconds you should see a table of markets, and the word **Live** in green at the top. The app is installed.

Next, read [First steps](#first-steps).

### Windows: start the app again tomorrow

You do not install anything again. After you close Command Prompt or restart your PC, do these four things.

1. Open Command Prompt: press the **Windows key**, type `cmd`, and press **Enter**.
2. Go to the app's folder. The last line should then end with `qdx-r7m>`:

   ```bat
   cd /d "%USERPROFILE%\qdx-r7m"
   ```

3. Start the app. You should see `http://localhost:5173/`:

   ```bat
   npm run dev
   ```

4. Open **<http://localhost:5173>** in the **same browser** as before. Your saved data is in that browser.

To stop the app, click the Command Prompt window and press **Ctrl + C**. If it asks `Terminate batch job (Y/N)?`, type `Y` and press **Enter**.

## Install on Linux

You need about 30 minutes, an internet connection, and **Ubuntu 26.04**, the current long-term version of Ubuntu. Only Ubuntu was tested. For others, see [Other versions of Linux](#other-versions-of-linux). You do these steps once.

### Linux step 1: Open the terminal

The **terminal** is an app in which you type commands instead of clicking buttons. It is already on your computer.

1. Press the **Super key**. It is the key with the Windows logo, or **Command (⌘)** on an Apple keyboard. A search field opens.
2. Type `terminal` and press **Enter**.

A window opens. Its last line looks like `yourname@yourcomputer:~$`. The `$` at the end means that the terminal is ready for a command.

For each command in this guide:

1. Point at the grey box and click the copy button on its right side.
2. Click the terminal window and press **Ctrl + Shift + V** to paste. **Ctrl + V** alone does not work in the terminal.
3. Press **Enter**.
4. Wait until a new line ending with `$` appears before you go on.

### Linux step 2: Check your processor type

```bash
uname -m
```

- **`x86_64`** is the usual answer, for Intel and AMD processors.
- **`aarch64`** means that your computer has an ARM processor. The same steps should work, but they were not tested.

If you see anything else, such as `i686` or `armv7l`, your system is made for 32 bits. The current versions of Node.js, which you need below, do not support it, so the app will not run.

### Linux step 3: Install Git

**Git** is a program that downloads the app and later fetches its updates. Ubuntu can install it. First, let Ubuntu look up which programs it has:

```bash
sudo apt update
```

`sudo` means that the command may change your system. It asks for your password: the one with which you log in to your computer. Type it and press **Enter**. **While you type, you see only stars (`*`), or nothing at all.** That is normal.

You should see some lines that start with `Get:` or `Hit:`. If the last line says that packages can be upgraded, you can ignore it.

Now install Git. If it asks for the password again, type it again.

```bash
sudo apt install -y git
```

You should see a few lines about unpacking and setting up `git`. If you see `git is already the newest version`, you already had it.

Check it:

```bash
git --version
```

You should see a version, such as `git version 2.53.0`.

### Linux step 4: Install Node.js

**Node.js** is the program that runs the app on your computer. It includes **npm**, which downloads the parts that the app is built from.

Do not install Node.js with `apt` or from the App Center. Ubuntu's own version can be too old for the app: in Ubuntu 24.04 it is. This guide uses **nvm**, a small program that installs Node.js in your home folder and can update it later. The [download page of Node.js](https://nodejs.org/en/download) recommends it for Linux too.

1. Install nvm:

   ```bash
   wget -qO- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
   ```

   You should see several lines, and near the end `Close and reopen your terminal to start using nvm`.

2. Close the terminal window and open a new one, as in step 1. A window that was already open does not find the new program.

3. Install Node.js. The word LTS means "long-term support": it is the version meant for most people. In December 2026 it is version 26.

   ```bash
   nvm install --lts
   ```

   You should see a line like `Now using node v26.15.1`.

Check the version:

```bash
node -v
```

You should see `v26` followed by more numbers. A higher number is fine too.

Check npm:

```bash
npm -v
```

You should see a number, such as `11.21.3`.

### Linux step 5: Go to the place where the app's folder will be

This guide puts the app in your **home folder**. That is the folder with your user name, which also contains Documents and Downloads.

```bash
cd ~
```

`cd` means "change directory", which is another word for folder. The `~` sign stands for your home folder. You see no message. That is normal.

### Linux step 6: Download the app

```bash
git clone https://github.com/cxrey/qdx-r7m.git
```

You should see `Cloning into 'qdx-r7m'...`, then some lines that count to 100%. You do not need a GitHub account. The command makes a new folder with the name `qdx-r7m`.

Go into that folder:

```bash
cd qdx-r7m
```

The last line in the terminal should now contain `qdx-r7m`.

### Linux step 7: Install the parts that the app needs

```bash
npm ci
```

This takes from a few seconds to a few minutes. You should see a line like `added 281 packages`.

You will also see warnings about "deprecated" packages, "vulnerabilities" and "install-scripts". You can go on. Do not run the commands that these warnings suggest, such as `npm audit fix`. They change the app's files, and later updates can fail.

### Linux step 8: Start the app

```bash
npm run dev
```

You should see this, with other numbers in the first line:

```text
  VITE v8.4.6  ready in 260 ms

  ➜  Local:   http://localhost:5173/
```

There may also be a line with `DeprecationWarning`. You can ignore it.

Another line says `use --host to expose`. Do not do that. With `--host`, other devices on your network can open the app.

Check that the address ends with **5173**. If it ends with 5174, read [Port 5173 is in use](#port-5173-is-in-use) first.

No new line with `$` appears this time. The app runs for as long as this window is open. **Leave the window open.**

Now open your web browser, such as Firefox, and go to this address:

**<http://localhost:5173>**

`localhost` means "this computer". After about 10 seconds you should see a table of markets, and the word **Live** in green at the top. The app is installed.

Next, read [First steps](#first-steps).

### Linux: start the app again tomorrow

You do not install anything again. After you close the terminal or restart your computer, do these four things.

1. Open the terminal: press the **Super key**, type `terminal`, and press **Enter**.
2. Go to the app's folder. The last line should then contain `qdx-r7m`:

   ```bash
   cd ~/qdx-r7m
   ```

3. Start the app. You should see `http://localhost:5173/`:

   ```bash
   npm run dev
   ```

4. Open **<http://localhost:5173>** in the **same browser** as before. Your saved data is in that browser.

To stop the app, click the terminal window and press **Ctrl + C**.

### Other versions of Linux

Only Ubuntu was tested: version 26.04 with an Intel or AMD processor. This list follows from what Node.js 26 and the parts of the app say that they support.

| System | Does it work? |
|---|---|
| Other Ubuntu versions from 20.04, Debian from 10, Linux Mint from 20 | It should, with the same steps. The terminal can look different. On Debian, `wget` or `sudo` can be missing. |
| Fedora from 29, Red Hat Enterprise Linux from 8, openSUSE Leap from 15.3, Arch Linux | It should. But `apt` does not exist there: install Git with the system's own command, such as `sudo dnf install git` on Fedora. The other steps are the same. |
| A computer with a 64-bit ARM processor (`aarch64`), such as a Raspberry Pi 4 or 5 with a 64-bit system | It should. Node.js and all parts of the app exist for it. |
| Alpine Linux, which uses the C library musl | It may not. Node.js 26 supports it from Alpine 3.22, and is ready to download only for `x86_64`. The parts of the app exist for it. |
| Linux inside Windows (WSL) | It may not. Node.js does not support it, but says that it should work. Use the [guide for Windows](#install-on-a-windows-pc) instead. |
| Older systems, with a glibc before 2.28 or a Linux kernel before 4.18 | No. Node.js 26 does not support them. |
| 32-bit systems | No. Node.js 26 is not available for them, and most parts of the app are not either. |

## First steps

This walkthrough takes you from the opened app to a bet size. Nothing here places a bet or costs money.

1. **Wait for the table.** The top of the page shows the number of markets loaded and the word **Live**.
2. **Find a market.** Type a word in the search field at the top, such as `Fed` or `Bitcoin`. If the line above the table says that your filters hide matches, click **Show them** to see them too.
3. **Open it.** Click an empty part of the row, for example its volume. The market's name is a link that opens the market website instead.
4. **Read the rules.** In the panel, look for **Description & Resolution**. It says exactly what counts as Yes.
5. **Open the bet sizer.** In the same panel, find **Position Sizer (Kelly)** and click it. It says "No Suggested Bet" and "Enter your own estimate to get a bet size." That is correct. The app does not know the answer and does not guess.
6. **Set your bankroll.** Click **Settings** in the sizer. The app starts with $1,000. Enter your own amount and click **Save**.
7. **Enter your own estimate.** Decide how likely you think Yes is. Drag the slider to that number. The app saves it one second after you stop.
8. **Choose a side.** Click **Buy Yes** or **Buy No**. With **Buy No**, the slider shows the chance of No.
9. **Read the result.** If your estimate is higher than what a share costs, scroll down in the sizer to **Suggested Position Size**. If it is not, the sizer says "No Suggested Bet". You can try the other side.

<a href="docs/images/bet-sizer.png"><img src="docs/images/bet-sizer.png" width="428" alt="The bet sizer with a made-up estimate of 55% for Yes, while the market says 44.5%. A share costs 45.25 cents with the fee. The highlighted table row shows a bet size of $45."></a>

*An example with a made-up estimate. The market's price is 44.5%, and a share costs 45.25¢ with the fee. The estimate is 55% and the bankroll is $1,000. The app suggests $45. It assumes that 55% is right. If the true chance is lower than the cost, a bet like this loses money on average.*

**Record in Decision Journal**, below the suggested size, adds the bet to your journal on the Portfolio tab. It does not place the bet.

## Everyday use

### Start

On a Mac, open Terminal and go to the app's folder. The last line should then contain `qdx-r7m`.

```bash
cd ~/qdx-r7m
```

On Windows, open Command Prompt and go to the app's folder. The last line should then end with `qdx-r7m>`.

```bat
cd /d "%USERPROFILE%\qdx-r7m"
```

On Linux, open the terminal and go to the app's folder. The last line should then contain `qdx-r7m`.

```bash
cd ~/qdx-r7m
```

Then, on all three, start the app. You should see `http://localhost:5173/`.

```bash
npm run dev
```

Open <http://localhost:5173> in the browser that you always use for the app.

### Stop

Click the window in which the app runs and press **Control + C**. On Windows, answer `Y` if it asks `Terminate batch job (Y/N)?`. You can type commands again when a new line ending with `%` (Mac), `>` (Windows), or `$` (Linux) appears.

Closing the window also stops the app. Your saved data stays in the browser.

### Update

Updates come only when you fetch them.

These steps are the same on a Mac, Windows, and Linux.

1. Stop the app, as described above. You are still in the app's folder. If the app was not running, open a window and go to the folder, as described under [Start](#start).
2. Fetch the new version. You should see a list of files that ends with a line like `12 files changed`, or `Already up to date.`

   ```bash
   git pull
   ```

3. Install the parts that the new version needs. You should see `added` and a number of packages. If you also see `EBADENGINE`, your Node.js has become too old: see [The wrong Node.js version](#the-wrong-nodejs-version).

   ```bash
   npm ci
   ```

4. Start the app. You should see `http://localhost:5173/`.

   ```bash
   npm run dev
   ```

5. Reload the page in your browser.

Always use `npm ci` and not `npm install`. `npm install` can change the file `package-lock.json`, and then the next `git pull` can fail.

### Back up

Do this once a week.

1. Open **My Estimates** and scroll to **Your saved data**, at the bottom.
2. Click **Export**. Your browser downloads a `.json` file with today's date in its name.
3. Copy the file to a second place, such as a USB stick or a cloud drive.

The app shows a yellow reminder when something that you entered has been in no export for 7 days. If you entered a wallet address, the file contains it. Keep that in mind before you share the file.

### Uninstall

1. If you want to keep your data, export it first.
2. Stop the app.
3. Delete the folder `qdx-r7m`. On a Mac, it is in your home folder: in Finder, click **Go** and then **Home**. On Windows, open File Explorer and go to `C:\Users\` and then to the folder with your user name. On Linux, open **Files**. It starts in your home folder.
4. Delete the saved data. In your browser's settings, search for "site data", find `localhost`, and delete it. **This cannot be undone.** It also deletes the data of any other program that you use at a `localhost` address.
5. Git and Node.js can stay. They do nothing by themselves. On Windows, you can remove them under **Settings → Apps → Installed apps** if no other program needs them. On Linux, these two commands remove them. The first one deletes Node.js and nvm. The second one asks for your password.

   ```bash
   rm -rf ~/.nvm
   ```

   ```bash
   sudo apt remove -y git
   ```

## Your data and privacy

### Where your data is

Your estimates, journal, positions, settings, wallet address, and the History list are saved in your browser, on your computer. There is no account and no copy anywhere else.

**The data belongs to one browser at one exact address.** Chrome does not see what you saved in Safari. The addresses in this table look alike, but each one has its own separate data:

| Address | When you see it |
|---|---|
| `localhost:5173` | Normal use. **Always use this one.** |
| `localhost:5174` | Another program used port 5173 when the app started. A port is a numbered door through which programs on a computer are reached. |
| `localhost:4173` | You started the app with `npm run preview`, a command for developers. |
| `127.0.0.1:5173` | Another way to write "this computer". On many computers it does not open at all. |

If your data seems to be gone, you are probably at another address or in another browser. See [My saved data is missing](#my-saved-data-is-missing).

### How your data can be lost

- **Clearing browser data deletes everything that you saved in the app.** This includes "Clear history and website data" and cleaning tools.
- A private or incognito window forgets everything when you close it.
- Safari can delete a site's data after 7 days of Safari use in which you did not open that site.
- A browser can delete data when the disk is almost full.

So [export your data once a week](#back-up).

### Move your data to another computer or browser

1. In the old browser, open **My Estimates** and click **Export**.
2. Copy the file to the other computer. Skip this if you only change browsers.
3. In the new browser, open the app at <http://localhost:5173>, open **My Estimates**, and click **Import**.
4. Choose the file. The app tells you what it added.

Import only adds what is missing. It never deletes, replaces, or doubles anything. If the new browser already has settings of its own, it keeps those.

### What leaves your computer

| What | Where it goes |
|---|---|
| Requests for markets, prices, order books, price charts, trades, holders, and a public list of top traders. They show which markets you look at. | The market website |
| The ID of the market that you have open, and of those that left a short list, to learn whether they have closed | The market website |
| Links, IDs, and single numbers of 4 to 8 digits that you enter in the search field, to look up the market that they name | The market website |
| With your first search for words: requests for the list of all open markets. **The words that you type are not sent.** The search runs on your computer. The requests are the same for every search, but they show that you are searching. | The market website |
| The IDs of markets that you hold, estimated, or have in your journal, to get their prices and outcomes | The market website |
| Your wallet address, only if you enter one | The market website |
| Your IP address, as with every website that you visit | The market website, GitHub, and npm |
| Requests to download the app and its updates (`git clone`, `git pull`) | GitHub |
| Requests to download the parts of the app, and the list of these parts for a security check (`npm ci`) | npm |

These stay on your computer: your probabilities, bet sizes, bankroll, journal, and the positions that you add by hand (except the IDs above).

The app contains no analytics and no advertising.

### Keep the app on your own computer

**Do not start the app with `--host`.** Started as this guide describes, the app can be reached only from your own computer. With `--host`, every device on the same network can reach it, for example in a café or an office. The app has no password. The server that runs it is made for development and is not built to be safe on a network.

### Why the app must be started

The page in your browser does not ask the market website for its data directly. It asks the small server that `npm run dev` starts on your computer, and that server asks the market website. Only the live prices come straight from there. This has two results:

- Opening the file `index.html` with a double-click shows a blank page.
- Uploading the app to simple web hosting does not work. The page opens, but no markets load.

## Troubleshooting

Look for the message or the problem that you see. Commands go into Terminal (Mac), Command Prompt (Windows), or the terminal (Linux).

### "command not found" or "is not recognized"

You see one of these, with `git`, `node`, or `npm`:

- Mac: `zsh: command not found: npm`
- Windows: `'npm' is not recognized as an internal or external command, operable program or batch file.`
- Linux: `Command 'npm' not found, but can be installed with:` and a command with `apt`, or `npm: command not found`. The same can happen with `nvm` and `wget`.

**Cause:** The program is not installed, or the window was open before you installed it.

**Fix:** Close the window, open a new one, and try again. If the message stays, install the program again. `git` belongs to Git. `node` and `npm` belong to Node.js. The steps are in the guide for your computer: [Mac](#install-on-a-mac-with-apple-silicon), [Windows](#install-on-a-windows-pc), or [Linux](#install-on-linux).

On Linux, do not install Node.js with the `apt` command that the message suggests. That version can be too old. Follow [Linux step 4](#linux-step-4-install-nodejs) instead. If `wget` is missing, install it and then repeat that step:

```bash
sudo apt install -y wget
```

### The wrong Node.js version

You see `npm warn EBADENGINE Unsupported engine` during `npm ci`. Then `npm run dev` stops with an error, such as `does not provide an export named 'styleText'` or `Cannot find native binding`.

**Cause:** Your Node.js is too old. The app needs version 22.12 or a newer 22, or version 24 or newer. Check yours:

```bash
node -v
```

**Fix on a Mac or Windows:** Install the current LTS version from [nodejs.org/en/download](https://nodejs.org/en/download).

**Fix on Linux:** Install the current LTS version. You should see `Now using node` and a version. If it says that `nvm` was not found, do all of [Linux step 4](#linux-step-4-install-nodejs).

```bash
nvm install --lts
```

Make new windows use it too. You should see `default -> lts/*`.

```bash
nvm alias default 'lts/*'
```

Then, on all three, open a new window, go to the app's folder, and install the parts again. You should see `added` and a number of packages.

```bash
npm ci
```

### PowerShell: "running scripts is disabled on this system"

You see `npm.ps1 cannot be loaded because running scripts is disabled on this system`.

**Cause:** You are in PowerShell. Windows blocks scripts there, and npm is one.

**Fix:** Close PowerShell. Press the **Windows key**, type `cmd`, press **Enter**, and run the command there. You do not have to change any security setting.

### Errors about a missing file or folder

You see one of these:

- `The npm ci command can only install with an existing package-lock.json`
- `Could not read package.json`
- `fatal: not a git repository`

**Cause:** The window is not in the app's folder.

**Fix:** Go to the folder first. On a Mac:

```bash
cd ~/qdx-r7m
```

On Windows:

```bat
cd /d "%USERPROFILE%\qdx-r7m"
```

On Linux:

```bash
cd ~/qdx-r7m
```

The last line should now contain `qdx-r7m`. Then run your command again.

### "destination path 'qdx-r7m' already exists"

**Cause:** You already downloaded the app.

**Fix:** Do not download it again. Go to the folder as shown above, and continue with `npm ci`.

### The app is already running

You see `Found another Vite dev process for this project at http://localhost:5173/`.

**Cause:** You already started the app, in another window.

**Fix:** You do not have to start it again. Open <http://localhost:5173>. If you cannot find the other window and want to stop the app, restart your computer.

Do not use `--bypass-lock`, which the message suggests. It starts the app a second time at another address, and your saved data does not appear there.

### Port 5173 is in use

You see `Port 5173 is in use, trying another one...`, and the address ends with 5174.

**Cause:** Another program uses the same port. It can also be a second copy of the app in another folder.

**Fix:**

1. Press **Control + C** in this window.
2. Close the other program. If you do not know which one it is, restart your computer.
3. Start the app again. The address should end with 5173.

   ```bash
   npm run dev
   ```

Do not use the app at 5174. What you save there does not appear at 5173.

### My saved data is missing

**Cause:** Almost always, you are at another address, in another browser, or in a private window. The data is still in the old place.

**Fix:** Look at the address in your browser. If it is not `localhost:5173`, stop the app, start it again, and open <http://localhost:5173>. If the app then starts at 5174, follow [Port 5173 is in use](#port-5173-is-in-use). If the address was right, try the other browsers on your computer.

If you saved data at `localhost:5174`, you can move it to 5173:

1. Stop the app. Start it at the old address. You should see `http://localhost:5174/`.

   ```bash
   npm run dev -- --port 5174
   ```

2. Open <http://localhost:5174> in the same browser as then. Open **My Estimates** and click **Export**.
3. Stop the app and start it the normal way. You should see `http://localhost:5173/`.

   ```bash
   npm run dev
   ```

4. Open <http://localhost:5173>. Open **My Estimates**, click **Import**, and choose the file.

If you cleared your browser data, the app cannot bring it back. Import your last export file.

### The browser cannot reach the page

You see "This site can't be reached", "Unable to connect", or "Safari Can't Connect to the Server".

**Cause:** The app is not running, or the address is wrong.

**Fix:** Start the app and leave its window open. Type `http://localhost:5173` in full, with `http` and not `https`.

### The page is blank

**Cause 1:** You opened the file `index.html`. The address then starts with `file:`. This cannot work.

**Fix:** Start the app with `npm run dev` and open <http://localhost:5173>.

**Cause 2:** The address is right, but the browser is old, or the app was updated while it was running.

**Fix:** Update your browser. Stop the app and install its parts again. You should see `added` and a number of packages.

```bash
npm ci
```

Then start the app with `npm run dev` and reload the page.

### No markets load

The top says `0 markets loaded`, or you see `Error: Failed to fetch markets after multiple attempts`.

**Cause:** Your computer cannot reach the market website. Some offices, schools, countries, and VPNs block it. The website can also be down.

**Fix:** Leave the app running and open <http://localhost:5173/gamma-api/status>. The app then asks the market website whether it works. You should see `OK`.

- **If you see `OK`**, go back to <http://localhost:5173> and click **Refresh**. If that does not help, restart the app.
- **If you see an error or nothing**, the problem is your connection or the market website. Try another network, such as a home network or a phone hotspot, or try again later.

If the message says that requests are being limited, wait a minute and click **Refresh**.

### "This app's own server does not answer"

**Cause:** The window in which you typed `npm run dev` was closed, or the program in it has stopped. Only live prices still arrive.

**Fix:** Start the app again as described under [Start](#start). The message goes away by itself. You do not have to reload the page.

### The website "asked for fewer requests"

**Cause:** The app, or another program on your network, has asked the market website for too much in a short time.

**Fix:** Wait. The message says when the app goes on. **Try now** can be clicked when that time is over.

### The top of the page does not say "Live"

| You see | What it means | What to do |
|---|---|---|
| **Connecting…** | The live connection is being made. | Wait a few seconds. |
| **Updating prices…** | Your computer was asleep, or you come back to the page. The prices on screen are still the old ones. | Wait a few seconds. |
| **No live prices since 14:05. Trying again.** | The live connection has broken off. | Wait. The app tries again by itself. |
| **No live prices since 14:05. Prices on screen are checked every 30 seconds.** | The app could not make the live connection again. | Reload the page. If it returns, your network, a VPN, or a browser extension may block the connection. |
| **This computer is offline. Prices are from 14:05.** | Your computer has no network. | Check your internet connection. |
| **Auto is off. Prices are from 14:05.** | Automatic updates are turned off. | Click **Auto off** to turn them on. |

Beside "Last refresh", the top also says when the market list is more than 20 minutes old, or when only a part of it could be loaded.

### Something was "not saved"

The message says why.

- **"The browser's storage is full."** Export your data, so that you have a copy. If your disk is almost full, free some space on it.
- **"The browser does not let this app store data."** Your browser blocks it, or you are in a private window. Allow `localhost` to store data in your browser's settings, or use a normal window.
- **"Reason unknown. This may be a bug in the app."** The details are in the browser's console.

What could not be saved is lost when you close the app.

### Something "could not be read"

Your settings, your journal, or your positions are in the browser, but the app cannot read them. It does not delete or change them. [Export](#back-up) puts the unreadable text in the file too, so that nothing is lost.

### Windows: "EPERM: operation not permitted"

You see `npm error code EPERM` during `npm ci`.

**Cause:** The app is still running, so Windows does not let npm replace its files. The app's folder is now incomplete, but your saved data is safe in the browser.

**Fix:** Stop the app in every Command Prompt window with **Ctrl + C**. Then run this again. You should see `added` and a number of packages.

```bat
npm ci
```

If the message comes back, restart your PC and try once more.

### Linux: "Could not get lock"

You see `Could not get lock /var/lib/dpkg/lock-frontend`, or `Waiting for cache lock`, when you use `apt`.

**Cause:** Ubuntu is installing its own updates at this moment. This is common in the first minutes after you turn on the computer.

**Fix:** Wait a few minutes. If you can type again, repeat the command. Do not delete the lock file, as some advice on the internet suggests.

### Linux: "Authentication failed" or "I'm sorry"

You see `Authentication failed, try again`, `I'm sorry`, or `is not in the sudoers file`.

**Cause:** The password was wrong, or your account may not install programs. The password is that of your own account. While you type it, you see only stars, or nothing at all.

**Fix:** Type the password again. If your account may not install programs, ask the person who manages the computer to run the two commands with `sudo apt` in [Linux step 3](#linux-step-3-install-git). Everything else works without that right.

### Errors about a native binding or the wrong processor type

You see `Cannot find native binding`, `Cannot find module '@rolldown/binding-…'`, or a similar message.

**Cause:** Some parts of the app are made for one type of processor. Yours are for another type. This happens if you copied the folder from another computer, if your Node.js is too old, or if a Mac with Apple Silicon has the Intel version of Node.js.

**Fix:** Check the version of Node.js. It must be 22.12 or a newer 22, or 24 or newer.

```bash
node -v
```

Check the processor type. A Mac with Apple Silicon must show `arm64`. Most Windows PCs and most computers with Linux show `x64`.

```bash
node -p process.arch
```

If one of them is wrong, install the LTS version and open a new window. On a Mac or Windows, get it from [nodejs.org/en/download](https://nodejs.org/en/download). On Linux, run `nvm install --lts`. If a Mac with Apple Silicon still shows `x64`, Terminal may be running in Intel mode. Quit Terminal. In Finder, open **Applications → Utilities**, click Terminal once, and choose **File → Get Info**. Turn off **Open using Rosetta** if you see it.

Then install the parts again, in the app's folder. You should see `added` and a number of packages.

```bash
npm ci
```

The error message may tell you to delete `package-lock.json`. Don't. `npm ci` needs that file, and it replaces the other parts by itself.

### "git pull" refuses because of local changes

You see `error: Your local changes to the following files would be overwritten by merge`, then a list of files.

**Cause:** A file in the app's folder was changed on your computer. Often it is `package-lock.json`, changed by `npm install`. Git stops so that it does not overwrite the change.

**Fix:** Put your changes aside. This command does not delete them. Git keeps them in a separate store. You should see `Saved working directory`.

```bash
git stash
```

Now update. You should see a list of changed files.

```bash
git pull
```

Then run `npm ci` and `npm run dev`, as always.

If you changed files on purpose and want your changes back, stop the app and run the next command. If the update changed the same lines, Git reports a "conflict", and you have to edit the file by hand before the app runs again.

```bash
git stash pop
```

If the message says `untracked working tree files would be overwritten`, move the listed files to another folder and run `git pull` again.

Be careful with other advice from the internet. Commands such as `git reset --hard`, `git checkout .`, `git restore`, and `git clean` delete your changes for good.

## For developers

### Technology

- React 19, plain JavaScript, no TypeScript
- Vite 8 for the development server and the build
- Tailwind CSS 4, Recharts, react-window, Zod
- Vitest with jsdom and Testing Library, and ESLint

There is no backend, no database, and no environment variable to set.

**Node.js:** `^20.19.0 || ^22.12.0 || >=24.0.0`. Every package in `package-lock.json` that is installed on a Mac, Windows, or Linux accepts these versions. Node.js 20 no longer gets security updates, so use 22 or newer.

### Folders

```text
src/
  App.jsx          the page: header, tabs, search
  components/      tables, charts, bet sizer, portfolio, estimates page
  hooks/           loading, refreshing, and saved state
  contexts/        the portfolio, shared between tabs
  utils/           small helpers: search, filters, days left, market links
  *.js             the logic: requests, prices, fees, bet size, backup
  __tests__/       tests
  __benchmarks__/  speed measurements
research/          studies and checks with their code and results
docs/images/       pictures for this README
public/            icons
.github/workflows/ automatic checks
vite.config.js     the build settings and the proxies to the market website
```

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app at `localhost:5173` and reloads it when a file changes. |
| `npm run build` | Writes an optimized version to `dist/`. |
| `npm run preview` | Serves `dist/` at `localhost:4173`. Run `npm run build` first. |
| `npm run lint` | Checks the code with ESLint. |
| `npm test` | Runs all tests once. |
| `npm run test:watch` | Runs the tests again whenever a file changes. |
| `npm run bench` | Measures speed and writes a file to `src/__benchmarks__/results/`. |
| `npm run bench:compare -- <file>` | Compares a benchmark file with `baseline.json` in the same folder. The repository has no baseline. Copy one of your own runs to that name first. |

> [!WARNING]
> `npm run preview` uses port 4173. The browser treats that as another site, so it has **different saved data** from `npm run dev`. Estimates that you enter there do not appear at `localhost:5173`.

`npm run dev` uses the development build of React. What that build writes to the browser's **Performance** panel is turned off (`src/reactLog.js`), because with a list of this size it can use up the computer's memory. To profile, open `http://localhost:5173/?profile`. Close that tab when you are done.

`dist/` needs a server that forwards `/gamma-api`, `/clob-api`, and `/data-api` to the market website, as `vite.config.js` does. A plain static host answers these requests with a page or an error, and no markets load.

### How prices and data move through the app

```text
Browser page  <-->  localStorage (saved data)
     |  ^
     |  +--- live prices (WebSocket) --- market website
     v
Vite server on localhost
     |  /gamma-api, /clob-api, /data-api
     v
APIs of the market website
```

1. **Markets.** At the start, `src/api.js` reads all open events with at least $15,000 of volume from the Gamma API, in several volume bands at once. Web workers turn them into rows (`src/processMarket.js`).
2. **Search.** `src/utils/marketSearch.js` compares the typed words with question and event title. The first search downloads the list of all open events, whatever their volume: `src/OpenMarketList.js` decides when, and `src/openMarkets.js` does it in a web worker. The list is kept in memory and is not saved. If the website answers "too many requests" (HTTP 429), the download stops at once. It goes on where it was when the waiting time is over and you search again or click **Continue**.
3. **Live prices.** `src/WebSocketPriceStream.js` connects the browser directly to the live price feed of the market website. It follows the 5,000 markets with the most volume, the markets on screen, and the markets that you hold.
4. **Refresh.** `src/RefreshManager.js` looks for new markets every minute and reads the whole list again every 10 minutes. If the live connection keeps failing, it asks for prices every 30 seconds.
5. **Market panel.** Order books come from the CLOB API. `src/hooks/useOrderBook.js` decides when that of the open market is downloaded: every 20 seconds, and at once when the user returns to the tab, when the connection comes back, or when the live price leaves the book. It downloads nothing while the tab is hidden or the website asks for fewer requests. `src/orderBooks.js` downloads each book only once at a time, never asks for that of a closed market, and asks again for one that does not exist only after the next refresh. Price history, trades, holders, and wallet positions come from the Data API (`src/dataApi.js`).
6. **What counts as a price.** `src/utils/quotePrice.js` decides from the best offers whether a market has a reliable price, and what is shown when it has none. `src/priceMemory.js` remembers the last reliable one until the app is closed.
7. **Bet size.** `src/KellyEngine.js` takes the user's estimate. It gets the cost from the order book plus the fee (`src/executionCost.js`, `src/feeCalculator.js`), and then applies the limits from Settings. It suggests no bet if a price, a fee, or the order book is missing or out of date.
8. **Messages.** `src/resultWatch.js` finds out when one of the user's markets is settled, from the live feed, the wallet's list, or a request every 5 minutes, and reports it once. `src/marketFacts.js` asks at the same times what else the website says about these markets, compares it with what was saved last time, and asks for 30 days whether a result has changed. `src/messages.js` holds a message back for 10 seconds, combines those that come together, and keeps the history. With several tabs open, only one shows a message. `src/ListWatch.js` follows the markets that leave a short list.
9. **How current the data is.** `src/priceStatus.js` decides what the top says about the prices, and `src/utils/dataStatus.js` what is said about the market list, about waiting times, and about old prices.
10. **Saved data.** Everything that the user enters goes to `localStorage`. `src/keptSettings.js` keeps a setting that could not be stored until the app is closed. `src/backup.js` exports and imports the data.

All requests only read data. No code signs or sends an order.

### Tests and checks

- [TESTING.md](TESTING.md) explains the tests.
- [INVARIANTS.md](INVARIANTS.md) lists the conditions that the code relies on, and what is known to be broken. [INVARIANTS-HISTORY.md](INVARIANTS-HISTORY.md) is history: what was found, fixed, and removed.
- On each pull request, [`tests.yml`](.github/workflows/tests.yml) runs the lint check and the tests on Linux. It fails on any lint warning.
- [`report.yml`](.github/workflows/report.yml) fails when a pull request changes tests or checks and its description does not say so under the heading "Changes to tests and checks".
- When a pull request changes `package.json`, `package-lock.json`, `vite.config.js`, `index.html`, this README, or the check itself, and once a week, [`install.yml`](.github/workflows/install.yml) runs `npm ci`, `npm run build`, and `npm run dev` on a Mac with Apple Silicon, on Windows in Command Prompt, and on Ubuntu, with Node.js 22 and the current LTS version.
- [`research/linux-install`](research/linux-install/REPORT.md) takes the commands for Linux out of this README and types them into a terminal of a newly installed Ubuntu, one after the other.

### Research

- [Do the app's default estimates beat the market's own prices?](research/default-estimate-vs-market/REPORT.md) An earlier version of the app adjusted the market's price to make its own estimate. The study tested this on 34,828 prices from April to December 2026. **There is not enough data to tell.** The adjusted estimates were as accurate as the market's prices, as far as the test can see. Their error was slightly worse, by 0.3 per 10,000, with a 95% interval from 1.9 worse to 1.3 better. The report concludes that nothing in it supports treating the default estimate as an edge. The app no longer uses it.
- [Is every open market found by the search?](research/search-coverage/REPORT.md) The study typed a search for each of 500 open markets, picked at random, into the running app. All 500 were found: 19 at once, and 481 after a click on **Show them**, because the filters hid them.
- [Does the app show prices that nobody could trade near?](research/price-check/REPORT.md) A separate program read every price in the running app for 1,000 open markets picked at random, and compared it with the website's own offers and trades. Before the change, the app showed a wrong price for more than 600 of them. Afterwards it showed none, and none for 1,000 others that were looked at only once the change was finished.
- [Does a refresh use up the memory of the browser tab?](research/refresh-memory/REPORT.md) It did when the app was started with `npm run dev`. In the worst case the tab grew from 1.4 to 7.1 GB in 8 refreshes. Now it stays below 2.3 GB, like the production build.
- [The interval on the My Estimates tab](research/my-estimates-interval/REPORT.md) tests the method behind the "Not enough data" message. The method allows a wrong verdict at most 5% of the time, no matter how often you look. In simulations it was wrong at most 3.0% of the time.

## Disclaimer

This app is for information only. It is not financial advice. You can lose all the money that you bet. Prices and fees in the app can be late or wrong, so check them on the market website before you trade. A suggested bet size is a calculation from your own estimate. It says nothing about whether that estimate is right. The app comes without any warranty. Prediction markets are restricted or illegal in some places. You are responsible for knowing the rules where you live.

This project is not affiliated with, endorsed by, or connected to the market website or the company behind it.

Copyright (c) 2026. All rights reserved. No permission is given to copy, modify, or distribute this code.
