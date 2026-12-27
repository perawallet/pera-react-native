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

import { useCallback, useState, type ReactElement } from 'react'
import { useWindowDimensions } from 'react-native'
import { useTheme } from '@rneui/themed'
import {
    PWIcon,
    PWImage,
    PWLoadingIndicator,
    PWText,
    PWTouchableIcon,
    PWTouchableOpacity,
    PWView,
} from '@components/core'
import { VideoPlayer } from '@components/VideoPlayer'
import { AudioPlayer } from '@components/AudioPlayer'
import { useLanguage } from '@hooks/useLanguage'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useStyles } from './styles'
import { resolveMediaImageUri, type MediaItem } from './resolveMediaImageUri'

export type UseMediaCarouselProps = {
    media: MediaItem[]
    fallbackImageUrl?: string
    onModelPress?: () => void
    onFullScreenPress?: (index: number) => void
}

export type UseMediaCarouselResult = {
    pages: MediaItem[]
    hasMultiple: boolean
    activeIndex: number
    handlePageSelected: (position: number) => void
    renderMediaItem: (params: {
        item?: MediaItem
        index: number
    }) => ReactElement
}

const carouselPagesOf = (
    visualMedia: MediaItem[],
    modelItem: Optional<MediaItem>,
): MediaItem[] => {
    if (visualMedia.length > 0) return visualMedia
    return modelItem ? [modelItem] : []
}

export const useMediaCarousel = ({
    media,
    fallbackImageUrl,
    onModelPress,
    onFullScreenPress,
}: UseMediaCarouselProps): UseMediaCarouselResult => {
    const dimensions = useWindowDimensions()
    const { theme } = useTheme()
    const styles = useStyles(dimensions)
    const { t } = useLanguage()
    const [activeIndex, setActiveIndex] = useState(0)
    // Keyed by uri rather than a boolean so a CDN failure on one page doesn't
    // blank out the other pages of the carousel.
    const [failedUris, setFailedUris] = useState<ReadonlySet<string>>(
        () => new Set(),
    )

    const handleImageError = useCallback((uri: string) => {
        setFailedUris(prev => new Set(prev).add(uri))
    }, [])

    // VideoPlayer defaults to the full window without explicit width/height.
    // lanekeep-ignore-next-line pera/no-numeric-sizes reason: window width minus xl padding on each side
    const mediaSize = dimensions.width - 2 * theme.spacing.xl

    // A model isn't its own page: its 3D badge rides on the visual media, and
    // its poster only becomes the page when there's no visual media at all.
    const visualMedia = media.filter(
        m => m.type === 'image' || m.type === 'video' || m.type === 'audio',
    )
    const modelItem = media.find(m => m.type === 'model')
    // No model file means nothing to open as 3D.
    const hasModel = modelItem?.downloadUrl !== undefined
    const pages = carouselPagesOf(visualMedia, modelItem)
    const pageCount = pages.length
    const hasMultiple = pageCount > 1

    const handlePageSelected = useCallback((position: number) => {
        setActiveIndex(position)
    }, [])

    const renderMediaItem = useCallback(
        ({ item, index }: { item?: MediaItem; index: number }) => {
            const downloadUri = item?.downloadUrl
            const isModelItem = item?.type === 'model'
            const imageUri = resolveMediaImageUri(item, fallbackImageUrl)
            const renderMedia = () => {
                if (item?.type === 'video' && downloadUri) {
                    return (
                        <VideoPlayer
                            uri={downloadUri}
                            width={mediaSize}
                            height={mediaSize}
                            style={styles.videoPlayer}
                            autoPlay={index === activeIndex}
                        />
                    )
                }
                if (item?.type === 'audio' && downloadUri) {
                    return (
                        <AudioPlayer
                            uri={downloadUri}
                            posterUri={item?.previewUrl ?? fallbackImageUrl}
                            width={mediaSize}
                            height={mediaSize}
                            style={styles.videoPlayer}
                        />
                    )
                }
                if (imageUri && !failedUris.has(imageUri)) {
                    return (
                        <PWImage
                            source={{ uri: imageUri }}
                            style={styles.image}
                            resizeMode='contain'
                            PlaceholderContent={<PWLoadingIndicator />}
                            onError={() => handleImageError(imageUri)}
                        />
                    )
                }
                return (
                    <PWView style={styles.placeholder}>
                        <PWIcon
                            name='image-off'
                            variant='secondary'
                            size='xl'
                        />
                    </PWView>
                )
            }
            return (
                <PWView
                    style={styles.carouselItem}
                    key={`media-${index}`}
                >
                    {renderMedia()}
                    {hasMultiple && (
                        <PWView
                            style={styles.counter}
                            testID='media-carousel-counter'
                        >
                            <PWText
                                variant='footnoteMedium'
                                style={styles.counterText}
                            >
                                {index + 1} / {pageCount}
                            </PWText>
                        </PWView>
                    )}
                    {hasModel && index >= 0 && (
                        <PWTouchableOpacity
                            style={styles.modelBadge}
                            onPress={onModelPress}
                            disabled={!onModelPress}
                            testID='model-3d-badge'
                        >
                            <PWIcon
                                name='cube-3d'
                                variant='white'
                                size='sm'
                            />
                            <PWText style={styles.modelBadgeText}>
                                {t('asset_details.collectible.model_3d_mode')}
                            </PWText>
                        </PWTouchableOpacity>
                    )}
                    {onFullScreenPress && index >= 0 && !isModelItem && (
                        <PWTouchableIcon
                            containerStyle={styles.fullScreenButton}
                            onPress={() => onFullScreenPress(index)}
                            name='full-view'
                            size='lg'
                            variant='white'
                            accessibilityLabel={t('common.full_screen.label')}
                            testID='media_carousel_full_screen_button'
                        />
                    )}
                </PWView>
            )
        },
        [
            styles,
            hasModel,
            hasMultiple,
            pageCount,
            onModelPress,
            onFullScreenPress,
            fallbackImageUrl,
            activeIndex,
            mediaSize,
            t,
            failedUris,
            handleImageError,
        ],
    )

    return {
        pages,
        hasMultiple,
        activeIndex,
        handlePageSelected,
        renderMediaItem,
    }
}
