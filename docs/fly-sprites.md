# What this project uses from Fly.io Sprites

**Tested** means it ran on the live Sprite. **Not tested** means the code is there and has not run against the real thing.

| Feature | Use | Status |
|---|---|---|
| Persistent disk | Database, keys, versions of the app | Tested |
| Service `http` | Runs `server/main.ts` and restarts it into a new version | Tested |
| `sprite-env services restart` | Called by the app after it swaps its own code | Tested |
| `sprite-env keep-awake` | Held for up to 45 minutes while a change is written and checked | Tested |
| Public URL | The app on the phone and on the computer | Tested |
| Claude Code on the image | Runs the coach and the engineer | Tested |
| Claude connector | Found with `sprite-env connectors find claude`; its gateway becomes the base URL of `claude -p` | **Not tested** |

## Connectors

A connector keeps the key in the Fly gateway and the Sprite calls the service through it. Trainboard asks for the Claude one on its own and needs no setting. The current live version still runs with a token saved in the app, which takes priority.

Hevy accepts a key in the `api-key` header. A Custom API connector for `api.hevyapp.com` would take that key off the Sprite too. It has not been built.

## The service

```json
{
  "argv": ["node", "--disable-warning=ExperimentalWarning", "server/main.ts"],
  "cwd": "/home/sprite/app",
  "env": { "TRAINBOARD_DATA": "/home/sprite/data", "TRAINBOARD_EVOLVE": "1" },
  "restart": "always"
}
```
