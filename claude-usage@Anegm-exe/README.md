# Claude Usage

A Cinnamon desklet that shows your Claude Code usage limits: the 5-hour “Session” and 7-day “Weekly” windows, how much of each is used and when it resets. It supports several accounts, and it never reads your credentials or uses the network.

Unofficial. Not affiliated with, endorsed by or sponsored by Anthropic. Claude is a trademark of Anthropic.

## Requirements

- Linux Mint 21 or newer with Cinnamon
- `python3`
- Claude Code, signed in with a Claude Pro, Max or Ultra subscription

Team, Enterprise and API-key-only use are not supported, and gateway spend limits are not shown.

## Setup

Claude Code runs a small bundled script, `bridge.py`, as its status line, and the script saves the numbers for the desklet. You add it to Claude Code’s settings once. The desklet never edits that file.

1. Add the desklet to your desktop and click **Copy setup**.
2. Open `~/.claude/settings.json`, in the hidden `.claude` folder in your home folder. Create the file if it does not exist.
3. Paste:
   - **The file is new or empty:** paste what you copied as it is.
   - **The file already has settings:** leave out the outer `{` and `}`, put the `"statusLine": { … }` part inside the existing braces and add a comma between it and its neighbor.
   - **The file already has a `statusLine`:** do not add a second one. See [Keeping your current status line](#keeping-your-current-status-line).

The result looks like this, with your own home folder:

```json
{
  "model": "your existing setting",
  "statusLine": {
    "type": "command",
    "command": "python3 '/home/you/.local/share/cinnamon/desklets/claude-usage@Anegm-exe/bridge.py' --account personal"
  }
}
```

4. Use Claude Code as usual. The numbers appear after its first reply in a session.

### If nothing appears

- Accept Claude Code’s trust prompt for the folder you are working in. It does not run a status line before that.
- A project with its own `statusLine` setting replaces yours in that project.
- `"disableAllHooks": true` in your settings also turns the status line off.

## Accounts

Each account has a name, set after `--account`. With two or more, click a pill to switch, and drag or use the mouse wheel to scroll the row. The desklet opens on the most recently active account.

### Add an account

Claude Code holds one login per settings folder, so give the new account its own:

```bash
CLAUDE_CONFIG_DIR="$HOME/.claude-work" claude
```

1. Sign in there.
2. Right-click the desklet, choose **Configure** and click **Copy setup** at the bottom of **Accounts**.
3. Paste into `~/.claude-work/settings.json`, as in [Setup](#setup).

The button picks an unused name, such as `account2`. You can change it to something like `work` before the first run. Start a name with a letter or number, and use only letters, numbers, `.`, `_` and `-`.

The name does not follow your login: if you sign in to a different account in the same folder, its numbers appear under the same name. Separate folders have not been tested with the desklet yet.

### Remove an account

First remove its `statusLine` entry, or the account comes back the next time Claude Code runs. Then click **Delete** beside it in **Configure** and confirm. Do the same for an old name after renaming an account. If you only delete its file by hand, it leaves the list too, but a changed icon is remembered in case it comes back. **Delete** forgets the icon.

## Optional

These go in the `statusLine` entry.

### Keeping your current status line

Use the bridge command as your `command`, and add `--then` followed by your old command:

```json
"command": "python3 '/home/you/.local/share/cinnamon/desklets/claude-usage@Anegm-exe/bridge.py' --account personal --then '/home/you/.claude/statusline.sh'"
```

The bridge saves the usage data, passes the same input to your command and shows its output.

The `--then` command runs without a shell and has 5 seconds to finish. Write your home folder in full instead of `~` or `$HOME`. If your old command uses pipes, `&&` or nested quotes, save it as a script, make the script executable and point `--then` at it.

### Other options

- `--quiet` leaves the status line blank. Without it, it shows a summary such as `5h 45% | 7d 28%`. It has no effect with `--then`.
- `--debug` logs which usage windows arrived on each run.
- `"refreshInterval": 60`, next to `"command"`, also runs the bridge every 60 seconds, so an open but idle Claude Code does not show as quiet. It also renews the “Updated” times, even when the numbers have not changed.

## Settings

Right-click the desklet and choose **Configure**.

### Appearance

| Setting | Default | What it does |
|---|---|---|
| Text and icon color | White | Colors the text and account icons. Pick a dark color for a light wallpaper |
| Width | 200 px | 200 to 800 px |
| Text size | 100% | 80 to 150%. Above 100%, the minimum width grows too |
| Use a custom font | Off | Shows the font choice |
| Font | Sans | Only the font family is used |

### Updates

| Setting | Default | What it does |
|---|---|---|
| Show as quiet after | 10 minutes | How long without an update before data is dimmed |

### Accounts

Each account has an icon menu and a **Delete** button. **Copy setup** copies the entry for [another account](#add-an-account).

To add your own icon, put an SVG in the desklet’s `icons/accounts/` folder and add it to the `account-manager` options in `settings-schema.json`. Use single-color white artwork, because account icons are tinted with the color you choose. A desklet update can overwrite these changes.

## What you will see

The icon beside the account name shows whether it is active, idle (quiet) or has a problem.

| Display | Meaning |
|---|---|
| Not connected | No account has sent data yet |
| Connected, no usage limits yet | The bridge works, but no limits have arrived. Normal before the first reply. If it stays, check your plan |
| Usage bars | Working normally. A window appears once its data has arrived |
| Everything dimmed | No update within the “quiet after” time |
| One bar dimmed | That window has reset, or it stopped arriving while the other still updates |
| Has reset | The window’s reset time has passed, so it shows 0% |
| Receiving unreadable input | The latest data from Claude Code could not be read. Older numbers stay, dimmed. Check `bridge.log` |
| Unsupported data format | The saved file does not match this version of the desklet. Reinstall the latest version |

The numbers only update while Claude Code is running. The usage limits have also been reported missing in some Claude Code versions.

## How it works

- Claude Code passes JSON to `bridge.py`. The bridge saves only the two usage windows, the account name and the times it received them.
- It uses no network, credentials or tokens. With `--then`, your own command receives the full JSON.
- It writes one file per account to `~/.local/state/claude-usage@Anegm-exe/`, replacing it in one step so the desklet never reads a half-written file.
- Account names are sanitized before they are used as file names.
- Problems are written to `bridge.log` in that folder and do not interrupt Claude Code. A mistyped option is the exception: the bridge exits with an error and the status line stays blank.
- The desklet only reads those files. **Delete** in **Configure** removes an account’s file after you confirm. Nothing here edits Claude Code’s settings.

## Uninstall

**First remove the `statusLine` entry from every Claude Code settings file you added it to.** Otherwise Claude Code keeps trying to run a script that no longer exists. If you used `--then`, put your old command back.

Then remove the desklet. You can also delete `~/.local/state/claude-usage@Anegm-exe/`.
