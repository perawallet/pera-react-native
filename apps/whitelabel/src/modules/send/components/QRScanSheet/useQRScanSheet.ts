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

import { useCallback, useEffect, useRef, useState } from 'react'
import {
    useCameraDevice,
    useCameraPermission,
    type CameraDevice,
} from 'react-native-vision-camera'
import { isAppLocked, useSecurityStore } from '@perawallet/wallet-core-security'
import { logger, type Optional } from '@perawallet/wallet-core-shared'
import type { ScannedBarcode } from './types'

export type UseQRScanSheetResult = {
    /** Off under the lock cover: the sheet stays open behind it. */
    isCameraActive: boolean
    device: Optional<CameraDevice>
    hasPermission: boolean
    isPermissionDenied: boolean
    onBarcodeScanned: (barcodes: ScannedBarcode[]) => void
    onError: (error: Error) => void
}

export const useQRScanSheet = ({
    isOpen,
    onScanned,
}: {
    isOpen: boolean
    onScanned: (payload: string) => void
}): UseQRScanSheetResult => {
    const device = useCameraDevice('back')
    const { hasPermission, requestPermission } = useCameraPermission()
    const [isPermissionDenied, setIsPermissionDenied] = useState(false)
    const isAppLockActive = useSecurityStore(state => state.isAppLockActive)

    // The scanner calls back from the native frame loop and can fire several
    // times in one tick, faster than closing the sheet stops the camera: one
    // code must be handed over once.
    const handlingRef = useRef(false)
    useEffect(() => {
        if (isOpen) handlingRef.current = false
    }, [isOpen])

    useEffect(() => {
        if (hasPermission) {
            // Permission may have been granted in Settings meanwhile.
            setIsPermissionDenied(false)
            return
        }
        if (!isOpen) return
        let isActive = true
        void requestPermission().then(isGranted => {
            if (isActive) setIsPermissionDenied(!isGranted)
        })
        return () => {
            isActive = false
        }
    }, [isOpen, hasPermission, requestPermission])

    const onBarcodeScanned = useCallback(
        (barcodes: ScannedBarcode[]) => {
            // Read at call time: a frame already queued can land after the lock.
            if (handlingRef.current || isAppLocked()) return
            const payload = barcodes.at(0)?.rawValue
            if (!payload) return
            handlingRef.current = true
            onScanned(payload)
        },
        [onScanned],
    )

    const onError = useCallback((error: Error) => {
        // Camera permission and hardware failures are the device's, not ours.
        logger.warn('QRScanSheet: camera or scanner failed', { error })
    }, [])

    return {
        isCameraActive: isOpen && !isAppLockActive,
        device,
        hasPermission,
        isPermissionDenied,
        onBarcodeScanned,
        onError,
    }
}
