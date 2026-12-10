# /dev — Start Dev Servers

Start Dev Tools and SpecBench together. Dev Tools restarts its tmux session; a healthy SpecBench viewer, and any extension tool mounted at `tools/meadow-extension`, is reused rather than restarted. The application runtime starts on demand from Dev Tools. Each tool's header has a Tools menu for moving between them.

## Instructions

Run the dev script and report the result:

```bash
./tools/dev-and-specbench
```

Report the session name, URLs, and attach/kill commands from the output.
