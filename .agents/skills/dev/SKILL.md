# /dev — Start Dev Servers

Start Dev Tools and the E2E report viewer together. Dev Tools restarts its tmux session; a healthy report viewer, and any extension tool mounted at `tools/meadow-extension`, is reused rather than restarted. The application runtime starts on demand from Dev Tools. Each tool's header has a Tools menu for moving between them.

## Instructions

Run the dev script and report the result:

```bash
./tools/dev-and-packet
```

Report the session name, URLs, and attach/kill commands from the output.
