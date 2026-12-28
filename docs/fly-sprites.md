# What this project uses from Fly.io Sprites

**Tested** means it ran on the live Sprite. **Not tested** means the code is there and has not run against the real thing.

| Feature | Use | Status |
|---|---|---|
| Persistent disk | Database, keys, versions of the app | Tested |
| Service `http` | Runs `server/main.ts` and restarts it into a new version | Tested |
| `sprite-env services restart` | Called by the app after it swaps its own code | Tested |
| `sprite-env keep-awake` | Held for up to 45 minutes while a change is written and checked | Tested |
| Public URL | The app on the phone and on the computer | Tested |
| Amazon Bedrock connector | Found with `sprite-env connectors find bedrock`; the coach and the engineer call the models through it | Tested from a copy of the app on the Sprite, with the fictional athlete |

## Connectors

A connector keeps the key in the Fly gateway and the Sprite calls the service through it. Trainboard finds the Bedrock one on its own and sends the native request of the Converse API, with no key:

```
POST <gateway_base_url of the connector>/model/zai.glm-4.7-flash/converse-stream
```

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
