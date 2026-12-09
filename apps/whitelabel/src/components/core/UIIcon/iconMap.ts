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

import type { FC } from 'react'
import type { SvgProps } from 'react-native-svg'
import ArrowDownLeftIcon from './icons/arrow-down-left.svg'
import ArrowLeftIcon from './icons/arrow-left.svg'
import ArrowUpRightIcon from './icons/arrow-up-right.svg'
import CheckIcon from './icons/check.svg'
import ChevronRightIcon from './icons/chevron-right.svg'
import CopyIcon from './icons/copy.svg'
import DeleteIcon from './icons/delete.svg'
import ExternalLinkIcon from './icons/external-link.svg'
import EyeIcon from './icons/eye.svg'
import FingerprintIcon from './icons/fingerprint.svg'
import InfoIcon from './icons/info.svg'
import LockIcon from './icons/lock.svg'
import ScanIcon from './icons/scan.svg'
import SettingsIcon from './icons/settings.svg'
import ShieldIcon from './icons/shield.svg'
import TrashIcon from './icons/trash.svg'
import AlertTriangleIcon from './icons/triangle-alert.svg'
import XIcon from './icons/x.svg'

export type IconName =
    | 'arrow-up-right'
    | 'arrow-down-left'
    | 'arrow-left'
    | 'settings'
    | 'copy'
    | 'check'
    | 'scan'
    | 'shield'
    | 'lock'
    | 'chevron-right'
    | 'alert-triangle'
    | 'x'
    | 'eye'
    | 'fingerprint'
    | 'trash'
    | 'info'
    | 'external-link'
    | 'delete'

export const ICON_MAP: Record<IconName, FC<SvgProps>> = {
    'arrow-up-right': ArrowUpRightIcon,
    'arrow-down-left': ArrowDownLeftIcon,
    'arrow-left': ArrowLeftIcon,
    settings: SettingsIcon,
    copy: CopyIcon,
    check: CheckIcon,
    scan: ScanIcon,
    shield: ShieldIcon,
    lock: LockIcon,
    'chevron-right': ChevronRightIcon,
    'alert-triangle': AlertTriangleIcon,
    x: XIcon,
    eye: EyeIcon,
    fingerprint: FingerprintIcon,
    trash: TrashIcon,
    info: InfoIcon,
    'external-link': ExternalLinkIcon,
    delete: DeleteIcon,
}
