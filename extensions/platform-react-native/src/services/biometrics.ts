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

import { requireOptionalNativeModule } from 'expo'
import {
    AuthenticationType,
    SecurityLevel,
    authenticateAsync,
    getEnrolledLevelAsync,
    hasHardwareAsync,
    isEnrolledAsync,
    supportedAuthenticationTypesAsync,
} from 'expo-local-authentication'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import type {
    BiometricArmResult,
    BiometricAvailability,
    BiometricCeremonyResult,
    BiometricEnrollmentBinding,
    BiometricSecurityLevel,
    BiometricsAuthenticatePrompt,
    BiometricsService,
    BiometricType,
    BiometricUnwrapFailureReason,
    BiometricUnwrapResult,
    BiometricUnwrapSession,
    DeviceOwnerCheckResult,
} from '@perawallet/wallet-extension-platform'

const LOG_SOURCE = 'RNBiometricsService'

/** `apps/mobile/native-modules/biometric-binding`. */
interface NativePeraBiometricBinding {
    checkBinding(): Promise<string>
    checkLegacyBinding(): Promise<string>
    clearBinding(): Promise<void>
    getAvailability(): Promise<string>
    armBinding(): Promise<Nullable<{ blob: string; tokenHash: string }>>
    beginUnwrap(prompt: { title: string; cancelLabel: string }): Promise<void>
    finishUnwrap(blob: string): Promise<Uint8Array>
    cancelUnwrap(): Promise<void>
}

const AVAILABILITIES: readonly BiometricAvailability[] = [
    'available',
    'none-enrolled',
    'denied',
    'unavailable',
    'unknown',
]

const asAvailability = (status: string): BiometricAvailability =>
    (AVAILABILITIES as readonly string[]).includes(status)
        ? (status as BiometricAvailability)
        : 'unknown'

const getBindingModule = (): Nullable<NativePeraBiometricBinding> =>
    requireOptionalNativeModule<NativePeraBiometricBinding>(
        'PeraBiometricBinding',
    )

const BINDING_STATUSES: readonly BiometricEnrollmentBinding[] = [
    'valid',
    'changed',
    'absent',
    'unavailable',
]

// 'changed' destroys the user's opt-in, so an unrecognized native string must
// never fall through to it.
const asBinding = (status: string): BiometricEnrollmentBinding =>
    (BINDING_STATUSES as readonly string[]).includes(status)
        ? (status as BiometricEnrollmentBinding)
        : 'unavailable'

const UNWRAP_FAILURE_REASONS = [
    'invalidated',
    'decrypt-failed',
    'no-binding',
    'user-cancel',
    'system-cancel',
    'lockout',
    'unavailable',
    'failed',
] as const satisfies readonly BiometricUnwrapFailureReason[]

// Only the native side can tell a destroyed key from a declined prompt, so it
// classifies and this only maps; an unrecognized code degrades rather than
// guessing.
const mapUnwrapFailureReason = (
    error: unknown,
): BiometricUnwrapFailureReason => {
    const code = (error as Nullable<{ code?: unknown }>)?.code
    return UNWRAP_FAILURE_REASONS.find(reason => reason === code) ?? 'unknown'
}

const logUnwrapFailure = (error: unknown): BiometricUnwrapFailureReason => {
    const reason = mapUnwrapFailureReason(error)
    logger.warn('Biometric unwrap did not succeed', {
        source: LOG_SOURCE,
        reason,
    })
    return reason
}

const SECURITY_LEVEL_BY_ENROLLED_LEVEL: Partial<
    Record<SecurityLevel, BiometricSecurityLevel>
> = {
    [SecurityLevel.BIOMETRIC_STRONG]: 'strong',
    // BIOMETRIC_WEAK shares its numeric value with the deprecated
    // `BIOMETRIC` member, so this also covers legacy reports.
    [SecurityLevel.BIOMETRIC_WEAK]: 'weak',
    [SecurityLevel.SECRET]: 'secret',
}

// Backed by `expo-local-authentication`, which on iOS uses
// LAPolicy.deviceOwnerAuthenticationWithBiometrics and on Android uses the
// AndroidX BiometricPrompt. We force biometric-only by disabling the device
// PIN/password fallback — Pera has its own PIN flow and the
// `BiometricsService` contract is "biometric or nothing." Only
// `confirmDeviceOwner` allows the passcode: it runs when the PIN can't be read.
export class RNBiometricsService implements BiometricsService {
    async confirmDeviceOwner(prompt: string): Promise<DeviceOwnerCheckResult> {
        try {
            const result = await authenticateAsync({
                promptMessage: prompt,
                disableDeviceFallback: false,
            })
            if (result.success) return 'confirmed'
            // Android's word for no screen lock is `not_enrolled`.
            if (
                result.error === 'passcode_not_set' ||
                result.error === 'not_enrolled'
            ) {
                return 'no-passcode'
            }
            return result.error.endsWith('_cancel') ? 'cancelled' : 'failed'
        } catch (error) {
            logger.warn('Device owner check threw', {
                source: LOG_SOURCE,
                error,
            })
            return 'failed'
        }
    }

    async getSupportedBiometricType(): Promise<BiometricType> {
        const hasHardware = await hasHardwareAsync()
        if (!hasHardware) return null

        const isEnrolled = await isEnrolledAsync()
        if (!isEnrolled) return null

        const types = await supportedAuthenticationTypesAsync()
        if (types.includes(AuthenticationType.FACIAL_RECOGNITION)) return 'face'
        if (types.includes(AuthenticationType.FINGERPRINT)) return 'fingerprint'
        if (types.includes(AuthenticationType.IRIS)) return 'biometrics'
        return null
    }

    async checkBiometricsAvailable(): Promise<boolean> {
        return (await this.getSupportedBiometricType()) !== null
    }

    async getSecurityLevel(): Promise<BiometricSecurityLevel> {
        try {
            const level = await getEnrolledLevelAsync()
            return SECURITY_LEVEL_BY_ENROLLED_LEVEL[level] ?? 'none'
        } catch (error) {
            // Older OS versions / unsupported hardware can throw rather than
            // reporting NONE. Treat as "can't confirm a strong biometric".
            logger.warn('getEnrolledLevelAsync threw', {
                source: LOG_SOURCE,
                error,
            })
            return 'none'
        }
    }

    async getAvailability(): Promise<BiometricAvailability> {
        const module = getBindingModule()
        // Without the native module there is no status code to read. 'unknown'
        // is the value that changes nothing, and `checkBiometricsAvailable`
        // still answers the yes/no question on its own.
        if (!module) return 'unknown'
        try {
            return asAvailability(await module.getAvailability())
        } catch (error) {
            logger.warn('getAvailability native call threw', {
                source: LOG_SOURCE,
                error,
            })
            return 'unknown'
        }
    }

    async checkEnrollmentBinding(): Promise<BiometricEnrollmentBinding> {
        const module = getBindingModule()
        // A build without the module (or the web bundle) can't report, and
        // 'unavailable' is the reading that changes nothing.
        if (!module) return 'unavailable'
        try {
            return asBinding(await module.checkBinding())
        } catch (error) {
            logger.warn('checkBinding native call threw', {
                source: LOG_SOURCE,
                error,
            })
            return 'unavailable'
        }
    }

    async checkLegacyEnrollmentBinding(): Promise<BiometricEnrollmentBinding> {
        const module = getBindingModule()
        if (!module) return 'unavailable'
        try {
            return asBinding(await module.checkLegacyBinding())
        } catch (error) {
            logger.warn('checkLegacyBinding native call threw', {
                source: LOG_SOURCE,
                error,
            })
            return 'unavailable'
        }
    }

    async clearEnrollmentBinding(): Promise<void> {
        const module = getBindingModule()
        if (!module) return
        try {
            await module.clearBinding()
        } catch (error) {
            logger.warn('clearBinding native call threw', {
                source: LOG_SOURCE,
                error,
            })
        }
    }

    async armBiometricBinding(): Promise<Nullable<BiometricArmResult>> {
        const module = getBindingModule()
        if (!module) return null
        try {
            return (await module.armBinding()) ?? null
        } catch (error) {
            logger.error('Arming the biometric binding failed', {
                source: LOG_SOURCE,
                error,
            })
            return null
        }
    }

    async unwrapBiometricToken(
        blob: string,
        prompt: BiometricsAuthenticatePrompt,
    ): Promise<BiometricUnwrapResult> {
        const session = this.beginBiometricUnwrap(prompt)
        const ceremony = await session.authenticated
        if (!ceremony.success) return ceremony
        return session.finish(blob)
    }

    beginBiometricUnwrap(
        prompt: BiometricsAuthenticatePrompt,
    ): BiometricUnwrapSession {
        const module = getBindingModule()
        // No module means no key, which is indistinguishable from a key that
        // was never created — and both are recoverable by re-opting in.
        if (!module) {
            const noBinding = { success: false, reason: 'no-binding' } as const
            return {
                authenticated: Promise.resolve(noBinding),
                finish: async () => noBinding,
                cancel: async () => undefined,
            }
        }

        const authenticated = module.beginUnwrap(prompt).then(
            (): BiometricCeremonyResult => ({ success: true }),
            (error: unknown): BiometricCeremonyResult => ({
                success: false,
                reason: logUnwrapFailure(error),
            }),
        )
        return {
            authenticated,
            finish: async blob => {
                try {
                    const token = await module.finishUnwrap(blob)
                    return { success: true, token }
                } catch (error) {
                    return { success: false, reason: logUnwrapFailure(error) }
                }
            },
            cancel: async () => {
                try {
                    await module.cancelUnwrap()
                } catch (error) {
                    logger.warn('cancelUnwrap native call threw', {
                        source: LOG_SOURCE,
                        error,
                    })
                }
            },
        }
    }
}
