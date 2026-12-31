# The asyx key helper's message form, version 1

`asyx-keys` is started by a library as a child program. The library writes messages to its standard input and reads answers from its
standard output. Each message and each answer is one line of JSON ending in a newline. Each line is at most 64 KiB. What the helper
writes on its standard error is for people, and a library need not read it.

This is message form 1. A change to this form after it is published is a new number, form 2, and never an edit of form 1. A helper
answers every form it lists in `forms` in its answer to `hello`.

## Messages

Every message has `"form":1`, an `op`, and may have an `id`. The answer repeats the `id`, so a library can match answers to messages.
The helper answers messages in the order they come.

| op | fields | the answer when it works |
| --- | --- | --- |
| `hello` | none | `forms` (the forms it speaks, `[1]`), `version`, `keys`: `"enclave"`, or `"file"` when it will make no key in the chip (the files setting is on, or the computer has no chip for keys) |
| `make` | `identity` | `public_key` (PEM), `key_storage`: `"enclave"` |
| `csr` | `identity`, `name` | `csr`: a PEM certificate request for the identity's key, with `name` as its common name |
| `connect` | `identity`, `host`, `port` (443, the default, or 8883) | `connected` (the host), `tls` (the TLS version) |

Example:

```
→ {"form":1,"id":1,"op":"make","identity":"certs/my-thing"}
← {"form":1,"id":1,"ok":true,"key_storage":"enclave","public_key":"-----BEGIN PUBLIC KEY-----\n…"}
```

- `identity` is the identity's folder, a clean relative path inside the asyx folder: `ASYX_CONFIG_DIR` when it is set, otherwise
  `~/.asyx`. The helper refuses a path that leads out of the asyx folder, including through a link.
  Its parts are divided by `/` on every system, Windows too, where the helper makes its own path of them after it has checked them. A
  backslash, a drive letter and a name that Windows would read as another one are refused.
- `make` makes a P-256 key in the computer's chip: a Mac's Secure Enclave, or a Windows computer's TPM 2.0 (see "On Windows"). It writes the key's locked reference to `enclave-key.ref` in the identity's
  folder, beside the certificate, with mode 0600 (on Windows, with the access list of the person's own folder). The reference works only on the chip that made it. The helper never writes
  `private.pem.key`, which is where a key kept in a file lives. `make` refuses when the identity has a reference already: removing the
  reference file destroys the key.
- `connect` opens TLS to an AWS IoT endpoint, a host of the form `<name>.iot.<region>.amazonaws.com`, and to no other host. It uses the
  identity's `device.pem.crt`, its key in the chip, and `AmazonRootCA1.pem` as the only root it trusts. On port 443 it asks for the ALPN
  protocol `x-amzn-mqtt-ca`. After the answer line `{"form":1,"ok":true,...}`, the rest of the standard input goes to AWS IoT as it is,
  and what AWS IoT sends comes out on the standard output. Each helper process opens one connection. To end it, close the helper's
  standard input or stop the helper.
- No message gives the bytes of a private key, and no answer holds one.

## Refusals

A refusal is `{"form":1,"id":…,"ok":false,"code":"…","say":"…"}`. `say` is one sentence for the person at the computer. `code` is for
the library. The first three codes are the answers to a key that does not work:

| code | say |
| --- | --- |
| `try_again` | The Mac's chip does not answer now: try again. |
| `run_setup` | This key does not work on this Mac: run asyx setup. |
| `install_again` | This asyx key helper is too old for message form <form>: install asyx again. |
| `no_chip` | This Mac has no Secure Enclave, so its keys are kept in files. |
| `keys_in_files` | Keys are kept in files on this computer, so no key is made in the chip. |
| `not_aws_iot` | The asyx key helper connects only to AWS IoT. |
| `not_in_asyx` | The asyx key helper works only for an identity in the asyx folder. |
| `key_there` | This identity has a key in the chip already. |
| `no_certificate` | This identity has no certificate to connect with. |
| `unreachable` | AWS IoT cannot be reached now: try again. |
| `bad_message` | The asyx key helper did not understand the message. |

One refusal of `connect` can have one field more, `certificate`. It comes with the code `unreachable` when the server's certificate was
refused for its dates, judged by this computer's clock:

| certificate | meaning |
| --- | --- |
| `ended` | the certificate's last day is over |
| `not_begun` | the certificate's first day has not come |

A wrong clock makes a good certificate look so. Nothing else of the certificate is given, and any other failure has no such field. This
field came after form 1 and form 2 were published and is no new form: `code` and `say` stay as they were, and a library ignores a field
it does not know. An older helper never gives it.

Three sentences name the Mac. On Windows they are, with the same codes:

| code | say on Windows |
| --- | --- |
| `try_again` | This computer's chip does not answer now: try again. |
| `run_setup` | This key does not work on this computer: run asyx setup. |
| `no_chip` | This computer has no chip that Windows can keep keys in, so its keys are kept in files. |

The helper answers a message in a form newer than it speaks with `install_again` (it is too old). It answers a message with no form, or
a form below 1, with `bad_message`.

## What the library does

- When the helper is missing, or does not start, or ends before it answers `hello`, the library answers with the code `install_again`
  and the sentence: The asyx key helper is missing or does not start: install asyx again.
- When the helper's `hello` does not list the form the library speaks, the library answers with `install_again` and the helper's
  sentence for that form.
- The library shows `say` as it is, and acts on `code`.

## Keys kept in files

The helper makes no key in the chip while either of these is set. Then `make` is refused with `keys_in_files`, and `hello` answers
`"keys":"file"`.

- the environment variable `ASYX_KEYS_IN_FILES` set to anything but empty or `0`
- `"keys": "files"` in `~/.asyx-runtime/settings.json`, the settings file of asyx (a file that cannot be read as JSON counts as not set)

Tests, rehearsal and trial copies, and the trial of an asyx archive before it is signed set `ASYX_KEYS_IN_FILES=1`.

On Windows the settings file of an asyx that the install script put there counts too: `%LOCALAPPDATA%\asyx-runtime\settings.json`.

## On Windows

The helper is `asyx-keys.exe`. The message form is the same, and so are its values: `"enclave"` means the computer's chip.

- The key is made in the TPM 2.0 through Windows' own key service, the Microsoft Platform Crypto Provider. It needs no Administrator
  rights and shows no window. The key gets no name in Windows and nothing of it is kept there: `enclave-key.ref` holds the SHA-256 of the locked form that
  only this TPM opens, and then that form. A damaged file is refused with `run_setup`.
- The reference is bound to the TPM, not to the person's Windows account. Another account that can read the file can ask the TPM to sign with
  it, so the file belongs in the person's own profile, whose access list lets in that person, SYSTEM and the Administrators.
- A cleared TPM, a reset Windows, a firmware change of the chip or another computer make the reference useless. The answer is `run_setup`.

## Message form 2

Form 2 is form 1 with one more operation, `sign`, and one more refusal, `no_key`. Everything above holds in form 2 too, with `"form":2`
in the message and in its answer. A message in form 1 is answered as before, and `sign` in form 1 is refused with `bad_message`.

`hello` in form 2 answers with `forms` `[1,2]`. `hello` in form 1 answers with `[1]`, so a library that wants form 2 says `hello` in form 2:
a helper that speaks only form 1 refuses it with `install_again`. This helper refuses form 3 and above in the same way. That refusal, and
the refusal of a line it cannot read or of a message with no form, comes in form 1.

| op | fields | the answer when it works |
| --- | --- | --- |
| `sign` | `identity`, `digest` | `signature` |

Example:

```
→ {"form":2,"id":1,"op":"sign","identity":"certs/my-thing","digest":"47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="}
← {"form":2,"id":1,"ok":true,"signature":"MEUCIQ…"}
```

- `digest` is a SHA-256 digest: 32 bytes, in standard base64. The helper signs the digest as it is and does not hash it again. A digest of
  another length, or one that is not base64, is refused with `bad_message`.
- `signature` is an ECDSA signature by the identity's key in the chip, in DER (X9.62), in standard base64. The identity's public key checks
  it.
- `sign` shows no prompt, as every other operation.

| code | say |
| --- | --- |
| `no_key` | This identity has no key in the chip. |

`no_key` is the answer of `sign` for an identity whose folder has no `enclave-key.ref`. When the folder itself is not there, the answer is
`not_in_asyx`.
