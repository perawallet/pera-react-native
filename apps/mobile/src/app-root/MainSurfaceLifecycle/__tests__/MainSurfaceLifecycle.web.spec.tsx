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

import { render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useDeviceProofLifecycle } from '@hooks/useDeviceProofLifecycle'
import { MainSurfaceLifecycle } from '../MainSurfaceLifecycle.web'

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useHiddenTokensInvalidation: vi.fn(),
}))
vi.mock('@modules/vault', () => ({ useAppLockFromVault: vi.fn() }))
vi.mock('@modules/cloud-backup', () => ({ useBackupSyncLifecycle: vi.fn() }))
vi.mock('@hooks/useDatabaseResetNotice', () => ({
    useDatabaseResetNotice: vi.fn(),
}))
vi.mock('@hooks/useDeviceProofLifecycle', () => ({
    useDeviceProofLifecycle: vi.fn(),
}))

// Nothing else fails when the extension stops mounting the proofs.
it('proves the keys of the wallet in the main window', () => {
    render(<MainSurfaceLifecycle />)

    expect(useDeviceProofLifecycle).toHaveBeenCalledWith({ isEnabled: true })
})
