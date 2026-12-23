# node-opencode

OpenCode server starter.

## Configure

Copy `.env.example` to `.env` and set the server port and a strong password:

```env
SERVER_PORT=20149
OPENCODE_SERVER_PASSWORD=replace-with-a-strong-password
```

The `.env` file is ignored by Git. `SERVER_PORT` must be between 1 and 65535,
and `OPENCODE_SERVER_PASSWORD` is required. Existing environment variables take
precedence over values in `.env`.

## Run

```sh
npm install
npm start
```
