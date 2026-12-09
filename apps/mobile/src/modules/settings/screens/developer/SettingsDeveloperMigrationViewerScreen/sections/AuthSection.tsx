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

import { isRead, type Nullable } from '@perawallet/wallet-core-shared'
import {
    describeLegacySecretRead,
    type LegacyMigrationData,
} from '@perawallet/wallet-extension-platform'
import { MigrationDataSection } from '../components/MigrationDataSection'
import { LegacyVsRnRow } from '../components/LegacyVsRnRow'
import type { RNMigrationSnapshot } from '../useRNMigrationSnapshot'

type AuthSectionProps = {
    auth: LegacyMigrationData['auth']
    biometricEnabled: Nullable<boolean>
    rn: RNMigrationSnapshot
}

export const AuthSection = ({
    auth,
    biometricEnabled,
    rn,
}: AuthSectionProps) => {
    const legacyHasPin = isRead(auth.pin) && auth.pin.value.length > 0
    const rnPinDesc = rn.auth.hasPin
        ? `PinRecord v${rn.auth.pinRecordVersion ?? '?'} (${rn.auth.pinRecordBytes ?? '?'} B)`
        : '(absent)'
    const legacyPinDesc = describeLegacySecretRead(auth.pin)
    const legacyBio = biometricEnabled === true
    const rnBio = rn.auth.hasBiometric
    return (
        <MigrationDataSection title='Auth'>
            <LegacyVsRnRow
                label='pin'
                legacyValue={legacyPinDesc}
                rnValue={rnPinDesc}
                matches={legacyHasPin === rn.auth.hasPin}
            />
            <LegacyVsRnRow
                label='biometric enabled'
                legacyValue={legacyBio}
                rnValue={rnBio}
                matches={legacyBio === rnBio}
            />
        </MigrationDataSection>
    )
}
