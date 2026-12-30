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

import type { RecordedAuthorities, StagedAuthorities } from '../models'

/** The authority maps a payload persisted before v8. */
export type AuthorityMaps = {
    authorities?: RecordedAuthorities
    unscopedAuthorities?: Record<string, string>
}

/**
 * Moves both maps into one field. Their home is the database, which isn't open
 * while the store migrates, so boot moves them there (`moveStagedAuthorities`).
 */
export const stageAuthorities = <T extends AuthorityMaps>(
    state: T,
): Omit<T, keyof AuthorityMaps> & { stagedAuthorities?: StagedAuthorities } => {
    const { authorities, unscopedAuthorities, ...rest } = state
    const scoped = authorities ?? {}
    const unscoped = unscopedAuthorities ?? {}
    const isEmpty =
        Object.values(scoped).every(
            entries => !entries || Object.keys(entries).length === 0,
        ) && Object.keys(unscoped).length === 0
    return isEmpty ? rest : { ...rest, stagedAuthorities: { scoped, unscoped } }
}
