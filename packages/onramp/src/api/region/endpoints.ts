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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { getHttpStatus, queryClient } from '@perawallet/wallet-core-shared'

import type { RampRegion } from '../../models'
import { rampRegionResponseSchema, type RampRegionApiResponse } from './schema'
import { transformRampRegion } from './transformers'

/**
 * The region endpoint answers 403 where Pera offers no ramp. The request
 * carries no input of ours, so a 403 here is never a bad request we sent.
 */
export const isRampRegionRefusal = (error: unknown): boolean =>
    getHttpStatus(error) === 403

export const getRampRegion = async (scope: ChainScope): Promise<RampRegion> => {
    const response = await queryClient<RampRegionApiResponse>({
        backend: 'pera',
        scope,
        method: 'GET',
        url: '/v1/ramp/regions/',
        isExpectedFailure: isRampRegionRefusal,
    })

    const parsed = rampRegionResponseSchema.parse(response.data)
    return transformRampRegion(parsed)
}
