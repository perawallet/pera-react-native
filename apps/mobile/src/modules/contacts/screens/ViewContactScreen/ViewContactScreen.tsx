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

import { PWScreen, PWText, PWTouchableIcon, PWView } from '@components/core'
import { ContactAvatar } from '@components/ContactAvatar'
import { EmptyView } from '@components/EmptyView'
import { useLanguage } from '@hooks/useLanguage'
import { useNavigationHeader } from '@hooks/useNavigationHeader'
import { ContactAddressName } from '@modules/contacts/components/ContactAddressName'
import { ContactAddressRow } from '@modules/contacts/components/ContactAddressRow'
import { useViewContactScreen } from './useViewContactScreen'
import { useStyles } from './styles'

export const ViewContactScreen = () => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        selectedContact,
        addressRows,
        openQR,
        copyAddress,
        openExplorer,
        goToEdit,
        handleShare,
    } = useViewContactScreen()

    useNavigationHeader({
        enabled: true,
        right: selectedContact ? (
            <PWView style={styles.headerButtons}>
                <PWTouchableIcon
                    name='share'
                    variant='primary'
                    onPress={() => void handleShare()}
                    testID='view_contact_share_button'
                    accessibilityLabel={t('common.share.label')}
                />
                <PWTouchableIcon
                    name='edit-pen'
                    variant='primary'
                    onPress={goToEdit}
                    testID='view_contact_edit_button'
                    accessibilityLabel={t('address_actions.edit_contact')}
                />
            </PWView>
        ) : null,
    })

    if (!selectedContact) {
        return (
            <EmptyView
                title={t('contacts.view_contact.no_contact_title')}
                body={t('contacts.view_contact.no_contact_body')}
                icon='person'
            />
        )
    }

    return (
        <PWScreen testID='view_contact_screen'>
            <PWView style={styles.container}>
                <PWView style={styles.header}>
                    <ContactAvatar
                        contact={selectedContact}
                        size='xxl'
                    />
                    <PWText
                        variant='h3'
                        style={styles.name}
                    >
                        {selectedContact.name}
                    </PWText>
                </PWView>
                <PWView style={styles.divider} />
                <PWView style={styles.addressSection}>
                    <PWText
                        variant='h4'
                        style={styles.addressLabel}
                    >
                        {t('contacts.edit_contact.addresses_label')}
                    </PWText>
                    {addressRows.map(({ family, address, hasExplorer }) => (
                        <ContactAddressRow
                            key={family}
                            family={family}
                            address={address}
                            testID={`view_contact_address_row_${family}`}
                            right={
                                <PWView style={styles.rowActions}>
                                    <PWTouchableIcon
                                        name='copy'
                                        variant='secondary'
                                        onPress={() => copyAddress(address)}
                                        accessibilityLabel={t(
                                            'contacts.view_contact.copy',
                                        )}
                                        testID={`view_contact_copy_${family}`}
                                    />
                                    <PWTouchableIcon
                                        name='qr'
                                        variant='secondary'
                                        onPress={() => openQR(family)}
                                        accessibilityLabel={t(
                                            'contacts.view_contact.show_qr',
                                        )}
                                        testID={`view_contact_qr_${family}`}
                                    />
                                    {hasExplorer ? (
                                        <PWTouchableIcon
                                            name='arrow-up-right'
                                            variant='secondary'
                                            onPress={() =>
                                                void openExplorer(
                                                    family,
                                                    address,
                                                )
                                            }
                                            accessibilityLabel={t(
                                                'contacts.view_contact.view_in_explorer',
                                            )}
                                            testID={`view_contact_explorer_${family}`}
                                        />
                                    ) : null}
                                </PWView>
                            }
                        />
                    ))}
                </PWView>
                {addressRows.map(({ family, address, nameChainId }) =>
                    nameChainId ? (
                        <ContactAddressName
                            key={family}
                            address={address}
                            chainId={nameChainId}
                            testID={`view_contact_name_${family}`}
                        />
                    ) : null,
                )}
            </PWView>
        </PWScreen>
    )
}
