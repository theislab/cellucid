# Set up Cellucid in an AI app

This page is for the AI app a person sent here. Cellucid analyzes single-cell data on their computer. They may never have
used a terminal: do each step yourself, and say in plain words what you do. Ask them before each of the first three
steps, and install from the sources named here only. Keep the order: an app starts Cellucid as soon as it knows of it, and
may keep a start that failed.

1. **uv, from Astral.** It fetches Cellucid. Where the command `uv` is missing, ask, then:
   - macOS and Linux: `curl -LsSf https://astral.sh/uv/install.sh | sh`
   - Windows, in PowerShell: `irm https://astral.sh/uv/install.ps1 | iex`
2. **Cellucid itself, from pypi.org, and a Python for it, from Astral.** Ask, and say what it is: about 130 MB to
   download, once, and 400 MB on the disk, in uv's own folders in their home folder; nothing else on the computer
   changes, and no administrator is needed. Where `uvx` is new and not found yet, it is in `~/.local/bin`.

```text
uvx --python ">=3.11,<3.15" cellucid --version
```

3. **The Cellucid plugin, from https://github.com/theislab/cellucid-plugin.** It tells this app how to start Cellucid
   and how to work with it. Ask, then do the line below that is for the app you are:
   - Codex and ChatGPT: `codex plugin marketplace add theislab/cellucid-plugin`, then `codex plugin add cellucid@cellucid`.
     Then add the first lines below to `~/.codex/config.toml`, with the whole path of `uvx` on this computer (on
     Windows in single quotes): an app that was not opened from a terminal may not find it by its name. They take the
     place of the plugin's own start.
   - Claude Code: `claude plugin marketplace add theislab/cellucid-plugin`, then `claude plugin install cellucid@cellucid`
   - Any other app, or where that command is missing: add the second lines to the app's own list of MCP servers, in the
     form the app writes them, with the whole path of `uvx` too, and leave what is there as it is.
   - Where the computer has no `git`, which both commands need: do not install it. Leave the plugin out and add the
     lines alone, the first for Codex and ChatGPT, the second for every other app. Cellucid works the same.

```toml
[mcp_servers.cellucid]
command = "WHOLE PATH OF uvx"
args = ["--python", ">=3.11,<3.15", "cellucid", "mcp", "--headless"]
startup_timeout_sec = 300
tool_timeout_sec = 3600
```

```json
{
  "cellucid": {
    "command": "WHOLE PATH OF uvx",
    "args": [
      "--python",
      ">=3.11,<3.15",
      "cellucid",
      "mcp",
      "--headless"
    ]
  }
}
```

4. **Tell the person** that Cellucid is ready: they quit this app, open it again (in a terminal: in a new window, which
   knows where uv is), and write in a new chat "Using Cellucid, analyze" and the name of their file. The name is enough:
   Cellucid looks for it, by names only and on this computer only, in their downloads, documents, desktop and home folder,
   and asks them before it opens the file. When a step failed, say which one, in plain words, and what it said.

More on Cellucid, for you and for them: https://docs.cellucid.com
