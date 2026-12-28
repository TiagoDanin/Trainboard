# Security model

The app holds health data and the keys of training accounts, behind a public URL.

## Layers

1. **Login.** Every API route except the login needs a signed session. The password is stored as a hash, attempts run one at a time and each miss costs a second. The cookie is `HttpOnly`, `SameSite=Lax` and `Secure`, and writes also check the origin.
2. **The coach only has its eight tools.** The model never gets a shell, files or the network, only the functions in `server/tools.ts`.
3. **Its SQL is read only.** One `SELECT`, on a read-only connection, up to 200 rows.
4. **Keys are in another file.** `vault.db` is not reachable from the SQL tool, and no tool returns what is in it. The coach drafts Hevy routines and the server sends them. The AWS key is not on the Sprite at all.
5. **A tap before anything counts.** Records and Hevy routines wait on a card.
6. **A photo cannot change the app.** Text inside a photo comes from outside, so `evolve_app` is not offered in a message with a photo.
7. **The engineer stays in its folder.** Its tools refuse any path outside the copy of the source. It never sees the data.
8. **Locked files.** The login, the model access, the connector framework, the evolution code, the checks, the Hevy writer, the tests and the config files are restored before the checks run, whatever the engineer did to them.
9. **Content Security Policy.** Scripts and connections only from the app itself.

## Known gaps

- **Code the coach writes runs as the same user as the app.** It passes the checks, but nothing stops a new block from reading `vault.db` or `athlete.md`. The brief forbids credentials, and network calls anywhere but in a connector, to the official API of its service; that is an instruction, not a barrier. Read the file of a new connector before you type a key into it. Moving the keys to connectors would remove most of what there is to steal.
- **Messages go to Amazon Bedrock with health data in them.** That is how the coach works. Do not put in `athlete.md` what you would not send.
- **There is no rate limit on the chat** beyond one message at a time. Whoever has the password spends from your AWS account.
