declare const i18nKey: (key: string) => string

export const missingParam = {
    messageKey: i18nKey('account_info.account_number'),
}

export const brandNameIsADefault = {
    messageKey: i18nKey('bootstrap.keystore_error.body'),
}
