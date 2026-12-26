# Security model

The app holds health data and the keys of training accounts, behind a public URL.

## Layers

1. **Login.** Every API route except the login needs a signed session. The password is stored as a hash, attempts run one at a time and each miss costs a second. The cookie is `HttpOnly`, `SameSite=Lax` and `Secure`, and writes also check the origin.
2. **The coach has no built-in tools.** `claude -p` runs with an empty tool list and only the MCP server of the app.
3. **Its SQL is read only.** One `SELECT`, on a read-only connection, up to 200 rows.
4. **Keys are in another file.** `vault.db` is not reachable from the SQL tool, and the MCP process never opens it. It drafts Hevy routines without ever holding the Hevy key.
5. **A tap before anything counts.** Records and Hevy routines wait on a card.
6. **A photo cannot change the app.** Text inside a photo comes from outside, so `evolve_app` is not offered in a message with a photo.
7. **Locked files.** The login, the evolution code, the checks, the Hevy writer, the tests and the config files are restored before the checks run, whatever the engineer did to them.
8. **Content Security Policy.** Scripts and connections only from the app itself.

## Known gaps

- **Code the coach writes runs as the same user as the app.** It passes the checks, but nothing stops a new block from reading `vault.db` or `athlete.md`. The brief forbids network calls and credentials; that is an instruction, not a barrier. Moving the keys to connectors would remove most of what there is to steal.
- **The engineer can read files outside the work folder.** The database files are denied to it, and the rest of the disk is not.
- **Messages go to Claude with health data in them.** That is how the coach works. Do not put in `athlete.md` what you would not send.
- **There is no rate limit on the chat** beyond one message at a time. Whoever has the password spends your Claude usage.
