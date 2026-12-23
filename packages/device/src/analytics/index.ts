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

export { logEvent, createBaseLogger, type LogEventFn } from './log'
export { track } from './track'
export { usdBucket } from './buckets'
export { failureReasonOf, type FailureReason } from './failure-reason'
export {
    clearEntryPoint,
    setEntryPoint,
    takeEntryPoint,
    type EntryFlow,
} from './entry-point'
export {
    hasLateResult,
    keepLateResult,
    setLateResultsAllowed,
    takeLateResult,
    useLateResultsStore,
    watchConsent,
    type LateResult,
} from './late-results'
export { SCREEN_NAMES } from './screens'
export { EVENTS } from './catalog'
export type {
    AnalyticsEvent,
    AssetKind,
    EntryPoint,
    EventProperties,
    EventValue,
    ValueBucket,
} from './catalog'
