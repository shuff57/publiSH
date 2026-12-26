# DSN samples from our Stalwart (lab, 2026-12-12)

These are bounce notices (DSNs) from a lab Stalwart pinned to the same image digest as live (1.2.4). Each one went to the newsletter account `news@news.<client>` after a send through JMAP with a custom Message-ID. They're anonymised: `clayroom.example` is the client, `lefthanddev.example` is our server's default domain (MAILER-DAEMON), `lab.example` is the remote side, and the IPs are in 192.0.2.0/24. The anonymising broke the DKIM signatures.

| File | Action | Status | Diagnostic-Code | Meaning for publiSH |
|---|---|---|---|---|
| `5xx-small-failed.eml` | failed | 5.1.1 | `smtp;550 …` | Remote refusal of a 40 KB HTML newsletter. **Suppress (bounced).** |
| `5xx-large-failed.eml` | failed | 5.1.1 | `smtp;550 …` | The same with a 200 KB HTML newsletter: the returned part is the same size. |
| `expiry-held-failed.eml` | failed | 5.0.0 | none | Held by our hourly/daily cap until the queue expired. **Not a bounce: send again later.** |
| `expiry-conn-failed.eml` | failed | 5.0.0 | none | The remote was unreachable (connection refused) until expiry. **Not a bounce.** |
| `expiry-held-delayed.eml` | delayed | 4.0.0 | none | A delay notice (Stalwart sends one at the schedule's notify interval). **Ignore.** |
| `expiry-conn-delayed.eml` | delayed | 4.0.0 | none | The same, for the unreachable case. **Ignore.** |

How the parts look:
- **Structure:** `multipart/report` (report-type delivery-status), then `text/plain` (human text), `message/delivery-status`, and `message/rfc822`.
- **The `message/rfc822` part holds the original's HEADERS ONLY.** There's no body, whatever the newsletter's size: about 1.4–1.5 KB here, well under a 64 KB cap. It ends with the original's multipart boundary line.
- **That part is sent with `Content-Transfer-Encoding: quoted-printable`.** RFC 2046 doesn't allow that for message/rfc822, but Stalwart does it. So **QP-decode the part before reading its headers.** Lines are soft-wrapped at 76 characters with a trailing `=`, and a long `Message-ID:` line (a long client domain) can be split across lines.
- The custom Message-ID came back intact (after QP decoding) in all six, including the expiry and delay notices.
- No ARF complaint sample: the lab has no feedback-loop source, so none was built.
