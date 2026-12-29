# Protocol

The s2xfer app (port 28280) and the nx2upload helper, nx2d (port 28290), use the same framing.
Integers are big-endian. A connection carries one command at a time.

    request:  "S2X1"  cmd u8  flags u8  pathLen u16  a1 u64  a2 u64  path
    response: status u32 (0, or an errno)  payloadLen u32  v1 u64  v2 u64  payload

On an error the payload is a message. Paths start at the SD root with `/`.

| Cmd | Name | Request | Response |
|---|---|---|---|
| 1 | HELLO | | v1 protocol, v2 free bytes, payload server name |
| 2 | STAT | | v1 size, v2 type (0 missing, 1 file, 2 folder) |
| 3 | LIST | flag 1: recursive | entries: type u8, size u64, length u16, name |
| 4 | MKDIR | | creates parents too |
| 5 | PUT | a1 total size, a2 resume offset | a first response, then the client sends total − offset bytes, then a second one: v1 bytes received, v2 their CRC-32 |
| 6 | GET | a1 offset, a2 length (helper only, 0 = to the end) | v1 end, v2 offset, then v1 − v2 raw bytes. payloadLen is 0 |
| 7 | DEL | flag 1: recursive | v1 entries deleted |
| 8 | HASH | | v1 CRC-32 of the file, v2 size |
| 9 | RENAME | path is `from NUL to` | |
| 10 | QUIT | | |

PUT writes to `<path>.s2xpart` and renames it at the end. An interrupted PUT leaves that file
for a resume.

## Helper only

| Cmd | Name | |
|---|---|---|
| 32 | AUTH_BEGIN | payload: a random 64-digit challenge, good for one attempt |
| 33 | AUTH_PROVE | path: hex HMAC-SHA256(token, `"nx2d-auth-1:" + challenge`) |
| 34 | SYSINFO | JSON: version, uptimeMs, freeBytes, totalBytes, runningApp, sshPort, sshKey (empty while SSH is off), awake (true: AWAKE is known), lanes (the most connections one file can use), fast (SW2Transfer's server: off, starting, on, waiting, failed) and fastPort, both from 0.1.3 on |
| 35 | LOG | text |
| 36 | COPY | path is `from NUL to`; the target must not exist |
| 37 | PLUGINS | text, one line per running plugin: `running name` or `closing name` |
| 38 | PLUGIN | path: the plugin's name, flags: 1 start, 2 stop, 3 restart, 4 force stop, 5 force restart. Answers when HEN has finished: v1 result, v2 stage and outcome. The helper itself accepts only 3, and answers at once. |
| 39 | CREATED | v1: when the file was put on the card, v2: when it was last changed. Unix seconds, 0 = unknown, as v2 always is before 0.1.3 |
| 40 | AWAKE | resets the console's sleep timer once, stores nothing. v1: the system's result code |
| 41 | LANE | a1 transfer id, a2 lane from 0. This connection then carries that lane's data, see below |
| 42 | TITLE | flags: 1 begin (path label, a1 storage 4 or 5, a2 bytes), 2 content (path ID, a1 size; answers v1 = 1, takes the data, answers again), 3 ticket (a1, a2 sizes, then both), 4 commit (path ID of the content list), 5 abort, 6 list (JSON), 7 remove (a1 title). An install ends with its connection |
| 43 | SAVE | flags: 1 list (JSON), 2 backup (path archive, a1 save ID), 3 restore (same), 4 name and icon of a game (a1 title), 5 delete (a1 save ID), 6 replace with a save from the card (path its folder, a1 save ID), 7 list the saves on the card (JSON). Archives lie in /switch/nx2upload/data/saves, format in saves.h |

Before AUTH_PROVE succeeds, only HELLO, QUIT and the AUTH commands work. The token is 64 hex
digits in `/switch/nx2upload/data/token`. The app creates it when it installs the helper.

The login keeps other devices on the network out. It does not encrypt anything: file contents
are readable on the network, and so is the token while it is installed over s2xfer or FTP.
The ftpd plugin has no login, so while it runs, anyone on the network can read the whole SD
card, the token included.

Discovery: a UDP packet `NX2?` to port 28290 (`S2X?` to 28280 for s2xfer) is answered with
`NX2! proto=1 port=28290 ver=0.1.0 auth=token`.

## One file over several connections (helper 0.0.4)

PUT and GET with flags = n, from 2 to 4, spread the file over n more connections, each signed in as
usual. The first response has a random transfer id in v2. The file is cut into pieces of 256 KiB,
counted from the offset. Piece k travels raw on lane k mod n, in order. Each connection sends LANE
first, within 20 seconds, and waits for the response. The connection that sent PUT or GET carries no
data: at the end it gets v1 = bytes and v2 = their CRC-32, or the error.

The helper writes the pieces to the card in file order, so a partial file has no holes and can be
continued as before. When one lane is lost, the transfer stops and all lanes are closed.

## GAME (46)

Empty path. Flags 1: the games on the HOME Menu as a JSON list (sizes in bytes by place, times in seconds since 1970,
0 when unknown). Flags 2: deletes the game whose title ID is the first number, with its updates and DLC. sysinfo has
`games: 1` when the helper knows it, from 0.0.17 on.

ROOM (from 0.1.3 on): makes the file exactly as long as the first number says, new or not, and keeps what is in it up to
there. It waits up to 5 seconds for other connections that still write to the file, else error 16.

## Faster transfers

The helper makes `/switch/nx2upload/data/fast` when it starts, unless `fast.off` is there. While it exists, SW2Transfer's server runs inside the helper: HTTP on port 6967 and FTP on 6700, with
the text of that file as the password (8 to 64 letters and digits). A large upload goes there: ROOM gives the file with the
`.s2xpart` name its full size, 2 MB pieces arrive over eight connections, and the helper renames and checks it as usual. A
stopped upload is cut back with ROOM to the part without gaps, so either way continues it.

## Over the USB cable

nx2uploader Companion carries connections over a USB cable to the helper on the same console. The helper sees usual
connections from 127.0.0.1, with the usual login. The app opens a local port that stands for the helper's.

Device 057e:3000, one interface of class ff/ff/ff with a bulk endpoint each way, there while Companion is open. Each
USB transfer is one frame, at most 256 KiB - 1:

| Bytes | |
|---|---|
| 0-3 | `N2U1` |
| 4 | type |
| 5 | connection, 0 to 7 |
| 6 | padding, 0 or 1 bytes at the end. No frame is a multiple of 512 bytes, so a short packet always ends it |
| 7 | 0 |
| 8-11 | value, big-endian |
| 12-15 | payload size, big-endian, at most 261632 |

| Type | From | |
|---|---|---|
| 1 HELLO | both | The app sends a random value. Companion ends all connections and answers with the same value and JSON: `v`, `app` (its version), `build` (its commit), `token` (the helper's, or "") |
| 2 OPEN | app | A new connection |
| 3 OPENED | Companion | value 0, or an error number |
| 4 DATA | both | |
| 5 CREDIT | both | value bytes were passed on, so as many more may come. Each direction of a connection starts with 1 MiB |
| 6 CLOSE | both | Companion's is always the last frame of a connection. Then the number is free again |
| 7 AGAIN | Companion | The two sides disagree: send HELLO again |
