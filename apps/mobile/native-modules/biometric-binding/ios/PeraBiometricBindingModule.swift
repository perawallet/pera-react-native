/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

import CryptoKit
import ExpoModulesCore
import LocalAuthentication

/// The raw values are the contract RNBiometricsService maps; anything it does
/// not recognise degrades to 'unknown'. There is no `invalidated` here: iOS
/// removes a key whose biometric set changed rather than marking it unusable,
/// so that case reads as `noBinding`.
internal enum UnwrapError: String {
  case decryptFailed = "decrypt-failed"
  case noBinding = "no-binding"
  case userCancel = "user-cancel"
  case systemCancel = "system-cancel"
  case lockout
  case unavailable
  case failed

  init(from error: LAError) {
    switch error.code {
    // userFallback is the "Enter Passcode" button, which is the user declining;
    // appCancel is the OS interrupting with no user action. JS only needs
    // "declined" apart from "retry".
    case .userCancel, .userFallback: self = .userCancel
    case .systemCancel, .appCancel: self = .systemCancel
    case .biometryLockout: self = .lockout
    case .biometryNotEnrolled, .biometryNotAvailable: self = .unavailable
    default: self = .failed
    }
  }
}

/// Expo surfaces a thrown `Exception`'s `code` on the rejected promise, which is
/// the only channel the classification has to reach JavaScript.
internal final class UnwrapException: Exception, @unchecked Sendable {
  // `Exception` already declares `reason`, and a stored property cannot shadow it.
  private let failure: UnwrapError

  init(_ failure: UnwrapError) {
    self.failure = failure
    super.init()
  }

  override var code: String { failure.rawValue }
  override var reason: String { "Biometric unwrap failed" }
}

/// One unwrap at a time, split around the ceremony so the prompt does not wait
/// for the blob. Static rather than on the module so the `@Sendable` closures
/// the async functions need never capture the module itself. A cancel or a newer
/// `begin` bumps `generation`, which is how an evaluation that finishes late
/// learns it no longer owns the session.
private final class UnwrapSession: @unchecked Sendable {
  static let shared = UnwrapSession()

  private let lock = NSLock()
  private var generation = 0
  private var context: LAContext?
  private var isEvaluated = false

  /// Ends any session in progress and makes `context` the current one.
  func begin(_ context: LAContext) -> Int {
    lock.lock()
    defer { lock.unlock() }
    endLocked()
    self.context = context
    return generation
  }

  /// Marks the evaluation passed, or reports that it was cancelled meanwhile.
  func markEvaluated(_ session: Int) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard session == generation, context != nil else { return false }
    isEvaluated = true
    return true
  }

  func fail(_ session: Int) {
    lock.lock()
    defer { lock.unlock() }
    if session == generation { context = nil }
  }

  /// The evaluated context, handed over once; nil without a passed ceremony.
  /// Released rather than invalidated: the caller is about to use it.
  func take() -> LAContext? {
    lock.lock()
    defer { lock.unlock() }
    let evaluated = isEvaluated ? context : nil
    generation += 1
    context = nil
    isEvaluated = false
    return evaluated
  }

  func cancel() {
    lock.lock()
    defer { lock.unlock() }
    endLocked()
  }

  /// `invalidate()` dismisses an evaluation still on screen, which then fails
  /// with `appCancel`, and voids a credential it already holds.
  private func endLocked() {
    generation += 1
    context?.invalidate()
    context = nil
    isEvaluated = false
  }
}

/// The token the wallet needs is wrapped to a Secure Enclave key that only a
/// successful biometric evaluation can use and that the OS destroys when the
/// enrolled set changes.
///
/// `checkBinding` resolves 'valid' | 'absent' | 'unavailable', never 'changed':
/// a re-enrollment is indistinguishable from a restore or a device upgrade, and
/// all of them are recovered by opting in again.
public class PeraBiometricBindingModule: Module {
  private static let keyTag = "pera.biometric.unlock".data(using: .utf8)!
  private static let logTag = "PeraBiometricBinding"
  private static let legacyBindingService = "pera.biometricEnrollmentBinding"
  private static let legacyBindingAccount = "domain-state"

  public func definition() -> ModuleDefinition {
    Name("PeraBiometricBinding")

    // Ceremony-free on purpose: the public half does the wrapping, and the
    // legacy migration arms with no user present.
    AsyncFunction("armBinding") { () -> [String: String]? in
      // A stale key with the same tag makes SecKeyCreateRandomKey fail, so
      // delete first to stay idempotent.
      Self.deleteKeyPair()

      let privateKey: SecKey
      do {
        privateKey = try Self.createKeyPair()
      } catch {
        // A nil return reads the same in JS whatever the cause, so the reason
        // lives only here: no passcode set, no Secure Enclave, denied Face ID.
        NSLog(
          "[%@] creating the key pair failed: %@",
          Self.logTag,
          error.localizedDescription
        )
        return nil
      }

      guard let publicKey = SecKeyCopyPublicKey(privateKey) else {
        NSLog("[%@] the new key pair has no readable public half", Self.logTag)
        Self.deleteKeyPair()
        return nil
      }

      var token = Data(count: 32)
      let status = token.withUnsafeMutableBytes {
        SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!)
      }
      guard status == errSecSuccess else {
        NSLog("[%@] the token RNG failed: %d", Self.logTag, status)
        Self.deleteKeyPair()
        return nil
      }
      defer { token.resetBytes(in: 0..<token.count) }

      var error: Unmanaged<CFError>?
      guard
        let ciphertext = SecKeyCreateEncryptedData(
          publicKey,
          .eciesEncryptionCofactorVariableIVX963SHA256AESGCM,
          token as CFData,
          &error
        ) as Data?
      else {
        Self.logCFError(error, "wrapping the token failed")
        // The reconcile early-returns without a blob, so a key left behind is
        // never cleared.
        Self.deleteKeyPair()
        return nil
      }

      let digest = SHA256.hash(data: token)
      return [
        "blob": ciphertext.base64EncodedString(),
        "tokenHash": digest.map { String(format: "%02x", $0) }.joined(),
      ]
    }

    // The ceremony alone: the prompt goes up without waiting for the blob, and
    // a passed evaluation is held for `finishUnwrap`.
    AsyncFunction("beginUnwrap") { (prompt: [String: String]) async throws -> Void in
      // The copy is translated by the caller. An empty reason makes
      // `evaluatePolicy` raise an NSInvalidArgumentException, which is a crash
      // rather than a rejection.
      guard let reason = prompt["title"], !reason.isEmpty else {
        throw UnwrapException(.failed)
      }

      let context = LAContext()
      if let cancelLabel = prompt["cancelLabel"], !cancelLabel.isEmpty {
        context.localizedCancelTitle = cancelLabel
      }
      let session = UnwrapSession.shared.begin(context)
      do {
        _ = try await context.evaluatePolicy(
          .deviceOwnerAuthenticationWithBiometrics,
          localizedReason: reason
        )
      } catch let error as LAError {
        UnwrapSession.shared.fail(session)
        throw UnwrapException(UnwrapError(from: error))
      } catch {
        UnwrapSession.shared.fail(session)
        throw UnwrapException(.failed)
      }
      guard UnwrapSession.shared.markEvaluated(session) else {
        throw UnwrapException(.systemCancel)
      }
    }

    AsyncFunction("finishUnwrap") { (blob: String) throws -> Data in
      guard let context = UnwrapSession.shared.take() else {
        throw UnwrapException(.failed)
      }
      guard let ciphertext = Data(base64Encoded: blob) else {
        throw UnwrapException(.failed)
      }

      // The evaluated context reaches the Keychain, so the key is released
      // against the ceremony the user already passed. `withExtendedLifetime`
      // is load-bearing: `context` has no use after the lookup, an optimised
      // build releases it there, and `LAContext.deinit` invalidates the
      // evaluated credential. Debug hides this by construction.
      return try withExtendedLifetime(context) { () -> Data in
        // Named rather than `Self`, which would capture the module in a closure
        // the concurrent overload requires to be @Sendable.
        guard
          let privateKey = PeraBiometricBindingModule.loadKeyPair(context: context)
        else {
          throw UnwrapException(.noBinding)
        }

        var error: Unmanaged<CFError>?
        guard
          let token = SecKeyCreateDecryptedData(
            privateKey,
            .eciesEncryptionCofactorVariableIVX963SHA256AESGCM,
            ciphertext as CFData,
            &error
          ) as Data?
        else {
          PeraBiometricBindingModule.logCFError(
            error,
            "unwrapping the token failed"
          )
          // Not classified further: nothing here can tell a dead key from a
          // transient refusal, and JS only drops the opt-in once it repeats.
          throw UnwrapException(.decryptFailed)
        }
        return token
      }
    }

    // A prompt still up is dismissed, rejecting its `beginUnwrap` with
    // 'system-cancel'.
    AsyncFunction("cancelUnwrap") { () -> Void in
      UnwrapSession.shared.cancel()
    }

    AsyncFunction("checkBinding") { () -> String in
      // Runs on every mount of the lock screen, where a sheet would be a bug;
      // `interactionNotAllowed` makes the silence structural.
      let silent = LAContext()
      silent.interactionNotAllowed = true

      switch Self.copyKeyPair(context: silent).status {
      case errSecSuccess:
        return "valid"
      // Presence, not absence: the item is there and would need the UI this
      // call just refused.
      case errSecInteractionNotAllowed:
        return "valid"
      case errSecItemNotFound:
        return "absent"
      // Only 'absent' destroys the opt-in, so an unexpected status reports no
      // reading.
      default:
        return "unavailable"
      }
    }

    // The digest builds before the Secure Enclave key left behind. Read before
    // `clearBinding` deletes it, so an enrollment changed since then is not
    // adopted by the upgrade. Never prompts, never writes.
    AsyncFunction("checkLegacyBinding") { () -> String in
      guard let stored = Self.loadLegacyEnrollmentDigest() else { return "absent" }
      guard let current = Self.currentEnrollmentDigest() else { return "unavailable" }
      return current == stored ? "valid" : "changed"
    }

    AsyncFunction("clearBinding") { () -> Void in
      Self.deleteKeyPair()
    }

    // `LAContext` distinguishes what expo's `isEnrolledAsync` boolean cannot:
    // a lockout (temporary) from an empty enrollment or a revoked per-app Face
    // ID permission (both permanent until the user acts).
    AsyncFunction("getAvailability") { () -> String in
      let context = LAContext()
      var error: NSError?
      if context.canEvaluatePolicy(
        .deviceOwnerAuthenticationWithBiometrics,
        error: &error
      ) {
        return "available"
      }

      switch error?.code {
      case LAError.biometryNotEnrolled.rawValue:
        return "none-enrolled"
      case LAError.biometryLockout.rawValue:
        return "unavailable"
      // Also "no biometric hardware", but only the denied-permission case is
      // reachable for someone who had biometric unlock switched on.
      case LAError.biometryNotAvailable.rawValue:
        return "denied"
      default:
        return "unknown"
      }
    }
  }

  private static func accessControl() throws -> SecAccessControl {
    var error: Unmanaged<CFError>?
    // WhenPasscodeSetThisDeviceOnly: the key must not survive passcode removal,
    // leave the device or enter a backup.
    guard
      let control = SecAccessControlCreateWithFlags(
        nil,
        kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
        [.privateKeyUsage, .biometryCurrentSet],
        &error
      )
    else {
      throw error!.takeRetainedValue() as Error
    }
    return control
  }

  private static func createKeyPair() throws -> SecKey {
    let attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
      kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs as String: [
        kSecAttrIsPermanent as String: true,
        kSecAttrApplicationTag as String: keyTag,
        kSecAttrAccessControl as String: try accessControl(),
      ],
    ]
    var error: Unmanaged<CFError>?
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error)
    else {
      throw error!.takeRetainedValue() as Error
    }
    return key
  }

  /// Authentication is required at use, not at retrieval, which is what makes
  /// `checkBinding` silent and the public-key wrap ceremony-free.
  private static func loadKeyPair(context: LAContext? = nil) -> SecKey? {
    return copyKeyPair(context: context).key
  }

  /// The status matters to `checkBinding`, which has to tell "no key" apart from
  /// "could not take a reading".
  private static func copyKeyPair(
    context: LAContext? = nil
  ) -> (status: OSStatus, key: SecKey?) {
    var query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: keyTag,
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecReturnRef as String: true,
    ]
    if let context {
      query[kSecUseAuthenticationContext as String] = context
    }
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess else { return (status, nil) }
    // Swift rejects `as?` to a CF type, so the type id is the check.
    guard let item, CFGetTypeID(item) == SecKeyGetTypeID() else {
      return (status, nil)
    }
    return (status, (item as! SecKey))
  }

  private static func deleteKeyPair() {
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: keyTag,
    ]
    let status = SecItemDelete(query as CFDictionary)
    if status != errSecSuccess && status != errSecItemNotFound {
      NSLog("[%@] deleting the key pair failed: %d", logTag, status)
    }
    Self.deleteLegacyEnrollmentBindingItem()
  }

  /// The pre-OS-bound-key digest item. Keychain items survive app deletion, so
  /// an upgrading install never clears it on its own; absence is the normal case.
  private static func deleteLegacyEnrollmentBindingItem() {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: legacyBindingService,
    ]
    SecItemDelete(query as CFDictionary)
  }

  private static func loadLegacyEnrollmentDigest() -> Data? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: legacyBindingService,
      kSecAttrAccount as String: legacyBindingAccount,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess else {
      return nil
    }
    return item as? Data
  }

  /// Has to match what the old build stored: a SHA-256 of
  /// `evaluatedPolicyDomainState`, which is only populated once
  /// `canEvaluatePolicy` has run on that context. `domainState` would hash
  /// differently, so the deprecated property stays.
  private static func currentEnrollmentDigest() -> Data? {
    let context = LAContext()
    var error: NSError?
    guard
      context.canEvaluatePolicy(
        .deviceOwnerAuthenticationWithBiometrics,
        error: &error
      ),
      let state = context.evaluatedPolicyDomainState
    else {
      return nil
    }
    return Data(SHA256.hash(data: state))
  }

  /// Takes the `+1` reference the `Sec*` calls hand back; leaving it would leak
  /// the `CFError` and lose the only account of why a device failed.
  private static func logCFError(_ error: Unmanaged<CFError>?, _ what: String) {
    guard let cfError = error?.takeRetainedValue() else {
      NSLog("[%@] %@, with no reason reported", logTag, what)
      return
    }
    NSLog("[%@] %@: %@", logTag, what, (cfError as Error).localizedDescription)
  }
}
