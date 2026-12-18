# Typed secrets are normalized to NFC

Status: Accepted
Decided: 2026-12-08
Last reviewed: 2026-12-17
Amends: the KDF input, which took the typed string as it came

## Context

The same visible passphrase is one string from one keyboard (precomposed, NFC) and another from a macOS or iOS keyboard or a paste (decomposed, NFD). The KDF received the raw string, so a passphrase set one way was refused the other way.

## Decision

- New and changed journal passphrases, archive passwords and the saved backup password (web and Android) derive from the NFC form. PINs, biometric and recovery secrets are not text a person types in two spellings and are left alone.
- Wraps and archives made before this were sealed from the typed string. Opening tries NFC first and, only when that is refused and differs from the typed text, the typed string. The second try costs one more Argon2id run (about 1 s at the journal profile on a phone).
- A real unlock (lock screen, boot) that opened only through the typed string rewraps the keystore under NFC once, unless another tab changed it or credentials are busy. The verify prompt inside a protection change never rewraps, because a rewrite would cancel the approval it sits in.
- A saved backup password stays as saved. Android derives from its NFC form, and `deriveKey` with `raw: true` reproduces the old key so folder sync still opens backups an older build sealed.

## Cost

Forward compatibility. An archive or keystore made by this build from a password that NFC changes will not open in an older build when typed in the other form. Passwords that are NFC-stable (ASCII, or already precomposed) are unaffected.
