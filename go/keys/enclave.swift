// The Swift part of the asyx key helper: makes a P-256 key in the Mac's Secure Enclave, gives its public half and signs with it.
// CryptoKit gives back dataRepresentation, a locked reference that only the chip that made it can use. Nothing here uses the keychain,
// so the program needs no entitlement and no signature from Apple. A failure starts with its kind: "busy:" when the chip does not answer
// now (before the first sign-in after a start, for example), "lost:" when this key does not work on this Mac, "nochip:" when there is none.
import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// A digest that Go has computed already (TLS and certificate requests hand over the SHA-256, not the message).
private struct GivenDigest: Digest {
  static var byteCount: Int { 32 }
  let bytes: [UInt8]
  func withUnsafeBytes<R>(_ body: (UnsafeRawBufferPointer) throws -> R) rethrows -> R { try bytes.withUnsafeBytes(body) }
  func makeIterator() -> Array<UInt8>.Iterator { bytes.makeIterator() }
  func hash(into hasher: inout Hasher) { hasher.combine(bytes) }
  static func == (a: GivenDigest, b: GivenDigest) -> Bool { a.bytes == b.bytes }
  var description: String { "SHA256 digest given by the caller" }
}

private struct Problem: Error, CustomStringConvertible {
  let text: String
  var description: String { text }
}

/// The kind of a failure: the chip is there but does not answer now, or the key is not one this chip can use.
private func kind(_ error: Error) -> String {
  let e = error as NSError
  if e.domain == NSOSStatusErrorDomain && e.code == Int(errSecInteractionNotAllowed) { return "busy" }
  if e.domain == LAErrorDomain && (e.code == LAError.notInteractive.rawValue || e.code == LAError.systemCancel.rawValue) { return "busy" }
  return "lost"
}

/// Writes data into out (capacity bytes) and gives its length; a failure gives its negative length, with "<kind>:<text>" in out.
private func give(_ out: UnsafeMutablePointer<UInt8>, _ capacity: Int32, _ work: () throws -> Data) -> Int32 {
  let fail = { (text: String) -> Int32 in
    let bytes = Array(text.utf8.prefix(Int(capacity)))
    for (i, b) in bytes.enumerated() { out[i] = b }
    return -Int32(max(bytes.count, 1))
  }
  guard SecureEnclave.isAvailable else { return fail("nochip:this Mac has no Secure Enclave") }
  do {
    let d = try work()
    guard d.count <= Int(capacity) else { return fail("lost:the answer is too long") }
    d.copyBytes(to: out, count: d.count)
    return Int32(d.count)
  } catch let p as Problem {
    return fail("lost:\(p.text)")
  } catch {
    return fail("\(kind(error)):\(String(describing: error))")
  }
}

private func key(_ blob: UnsafePointer<UInt8>, _ length: Int32) throws -> SecureEnclave.P256.Signing.PrivateKey {
  // Never a prompt: a key that would need one fails instead
  let context = LAContext()
  context.interactionNotAllowed = true
  return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: Data(bytes: blob, count: Int(length)), authenticationContext: context)
}

@_cdecl("ak_available")
public func akAvailable() -> Int32 { SecureEnclave.isAvailable ? 1 : 0 }

/// Every key made here is usable after the first sign-in since the Mac started, on this Mac only, and for signing, with no Touch ID
/// and no password.
@_cdecl("ak_make")
public func akMake(_ out: UnsafeMutablePointer<UInt8>, _ capacity: Int32) -> Int32 {
  give(out, capacity) {
    var problem: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, [.privateKeyUsage], &problem) else {
      throw problem!.takeRetainedValue() as Error
    }
    return try SecureEnclave.P256.Signing.PrivateKey(accessControl: access).dataRepresentation
  }
}

@_cdecl("ak_public")
public func akPublic(_ blob: UnsafePointer<UInt8>, _ length: Int32, _ out: UnsafeMutablePointer<UInt8>, _ capacity: Int32) -> Int32 {
  give(out, capacity) { try key(blob, length).publicKey.x963Representation }
}

@_cdecl("ak_sign")
public func akSign(_ blob: UnsafePointer<UInt8>, _ length: Int32, _ digest: UnsafePointer<UInt8>, _ out: UnsafeMutablePointer<UInt8>, _ capacity: Int32) -> Int32 {
  give(out, capacity) {
    try key(blob, length).signature(for: GivenDigest(bytes: Array(UnsafeBufferPointer(start: digest, count: 32)))).derRepresentation
  }
}
