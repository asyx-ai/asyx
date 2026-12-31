# The asyx key helper

`asyx-keys` keeps an identity's key in the computer's own chip: a Mac's Secure Enclave, or the TPM 2.0 of a Windows computer. For an identity in the asyx folder (`~/.asyx`, or `ASYX_CONFIG_DIR`) it
does four things and nothing else:

1. it makes a P-256 key in the chip, and writes the key's locked reference to `enclave-key.ref` beside the identity's certificate, with
   mode 0600 (on Windows, with the access list of the person's own folder);
2. it signs a certificate request with that key;
3. it opens TLS with that key to an AWS IoT endpoint, and to no other host;
4. it signs a SHA-256 digest it is given with that key, with no prompt, in message form 2. An identity with no key in the chip is refused
   with the code `no_key`.

No command and no answer gives the bytes of a private key. The key never leaves the chip, and its reference works only on the computer that
made it. Libraries start the helper as a child program and talk to it in the message form of [FORM.md](FORM.md), which also names the
setting that keeps keys in files.

The helper is in asyx's macOS archive at `asyx-<version>/libexec/asyx-keys`, and in its two Windows archives at `asyx-<version>/libexec/asyx-keys.exe`. npm brings the same files in `@asyx/keys-darwin-arm64`, `@asyx/keys-win32-x64` and `@asyx/keys-win32-arm64`. Only the key modules of asyx, @asyx/agent and its Go module start it, for the Computer's key and agents' keys: `asyx setup` on a computer with such a chip makes the Computer's key in it, and `asyx agent create` an agent's. Apps' keys stay in files, and with `ASYX_KEYS=file` none of them starts it at all.

## Build

```sh
./build.sh <folder> <version>
```

It builds one program with two parts: one for a Mac with an Apple chip (arm64), and one for an Intel Mac with a T2 chip (x86_64). It
builds with these tools and refuses other versions:

| Tool | Version |
| --- | --- |
| Go | go1.27.5 |
| Xcode | 27.2 (27B52), with Swift 6.4.2 and the macOS 27.2 SDK |

```sh
./build-windows.sh <folder> <version>
```

It builds `asyx-keys-win32-x64.exe` and `asyx-keys-win32-arm64.exe`, on any system, with the same Go and nothing else. They run on Windows 10
and 11 and carry no publisher's signature.

The Mac's program runs on macOS 13 or later. The Intel part is built and checked to be there, but it has not been run on an Intel Mac.

## Check a program against its release

The signed release file of asyx, `asyx-<version>.json`, names the helper in its macOS archive: `helper.path`, `helper.sha256` (the
program as shipped), and `helper.sha256Unsigned` (the program with its signature removed).

**That a rebuild on another Mac gives the same hash is not promised yet:** so far two builds have been compared on one Mac only. To
compare for yourself:

```sh
git checkout <the commit in the release file>
clients/asyx-keys/build.sh /tmp/asyx-keys <version>
codesign --remove-signature /tmp/asyx-keys/asyx-keys
shasum -a 256 /tmp/asyx-keys/asyx-keys     # compare with helper.sha256Unsigned
```

On Windows, `helper.sha256` is the only hash: build with the same Go, commit and version, and compare it with
`Get-FileHash asyx-keys.exe`.

## Test

```sh
./test.sh          # the message form, the four operations and each refusal, with a chip of the tests' own
./test.sh chip     # also one real run with this Mac's Secure Enclave and a local TLS server, no AWS
./test.sh build    # also two builds of both parts, which give the same program once signatures are removed
```

On a Windows computer, `$env:ASYX_KEYS_CHIP_TEST = 1; go test -v ./...` runs the same tests with Windows' own paths and folder links, and one The folder link test needs a signed-in desktop window; over ssh Windows follows no link and the test is skipped. After a change to a file that is for Windows only, run the tests there again and write their record anew.
real run with its TPM.

The real run makes its key and reference file in a temporary folder, never in `~/.asyx`, and removes the reference file at the end.
Removing the reference destroys the key, because a key of this kind lives only in its reference.
