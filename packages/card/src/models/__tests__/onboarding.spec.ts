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

import { describe, it, expect } from 'vitest'
import {
    PASSWORD_RULES,
    addressSchema,
    createPersonalDetailsSchema,
    dobToIsoDate,
    formatDobInput,
    formatSsnInput,
    ssnToApi,
    isoDateToDob,
    passwordSetSchema,
    personalDetailsSchema,
    additionalDetailsSchema,
    createAdditionalDetailsSchema,
    ESTIMATED_ANNUAL_INCOME_BANDS,
    isEstimatedAnnualIncome,
    createTaxIdSchema,
    toTaxIdInput,
} from '../onboarding'

const parse = (password: string, confirmPassword = password) =>
    passwordSetSchema.safeParse({ password, confirmPassword })

describe('passwordSetSchema', () => {
    it('accepts a password meeting every rule', () => {
        expect(parse('Passw0rd!Longer1').success).toBe(true)
    })

    it.each([
        ['too short', 'Pa0!'],
        ['no uppercase', 'passw0rd!'],
        ['no lowercase', 'PASSW0RD!'],
        ['no number', 'Password!'],
        ['no special character', 'Passw0rd'],
    ])('rejects a password with %s', (_label, password) => {
        expect(parse(password).success).toBe(false)
    })

    it('rejects when the confirmation does not match', () => {
        const result = parse('Passw0rd!Longer1', 'Passw0rd!Longer2')

        expect(result.success).toBe(false)
        if (!result.success) {
            expect(result.error.issues[0]?.path).toEqual(['confirmPassword'])
        }
    })
})

describe('PASSWORD_RULES', () => {
    it('every rule passes for a fully valid password', () => {
        expect(
            PASSWORD_RULES.every(rule => rule.test('Passw0rd!Longer1')),
        ).toBe(true)
    })

    it.each([
        ['length', 'Pa0!'],
        ['uppercase', 'passw0rd!'],
        ['lowercase', 'PASSW0RD!'],
        ['number', 'Password!'],
        ['special', 'Passw0rd'],
    ])('the %s rule fails its targeted password', (id, password) => {
        const rule = PASSWORD_RULES.find(candidate => candidate.id === id)

        expect(rule).toBeDefined()
        expect(rule?.test(password)).toBe(false)
    })

    it('stays in lockstep with passwordSetSchema', () => {
        // A password that satisfies every rule must parse, and one that fails a
        // rule must not — guarding the derived-schema parity.
        expect(parse('Passw0rd!Longer1').success).toBe(true)
        expect(parse('passw0rd!').success).toBe(false)
    })
})

describe('personalDetailsSchema', () => {
    const valid = {
        firstName: 'John',
        middleName: '',
        lastName: 'Morgan',
        dateOfBirth: '27/02/1986',
        countryOfNationality: 'GB',
        countryOfBirth: 'GB',
        additionalNationalities: [],
        portugalInvestmentScheme: false,
        employmentStatus: 'employed',
        employmentSector: 'informationTechnology',
        ssn: '',
        tin: 'AB123456C',
        tinCountry: 'GB',
    }

    it('accepts a complete, valid record', () => {
        expect(personalDetailsSchema.safeParse(valid).success).toBe(true)
    })

    it('takes the SSN in place of a TIN from a US resident', () => {
        const usSchema = createPersonalDetailsSchema({
            isUsResident: true,
            hasEmploymentStatuses: true,
            hasEmploymentSectors: true,
        })

        expect(
            usSchema.safeParse({
                ...valid,
                ssn: '123-45-6789',
                tin: '',
                tinCountry: '',
            }).success,
        ).toBe(true)
    })

    it('lets anyone outside the US leave the TIN out', () => {
        expect(
            personalDetailsSchema.safeParse({
                ...valid,
                tin: '   ',
                tinCountry: '',
            }).success,
        ).toBe(true)
    })

    it.each([
        ['no country', { tinCountry: '' }, 'tin-country-required'],
        ['a US country', { tinCountry: 'US' }, 'tin-country-unsupported'],
    ])(
        'asks for the issuing country once a TIN is entered: reports %s',
        (_label, override, message) => {
            const result = personalDetailsSchema.safeParse({
                ...valid,
                ...override,
            })

            expect(
                result.error?.issues.map(issue => [
                    issue.path[0],
                    issue.message,
                ]),
            ).toEqual([['tinCountry', message]])
        },
    )

    it('rejects a TIN over 20 characters', () => {
        expect(
            personalDetailsSchema.safeParse({ ...valid, tin: 'A'.repeat(21) })
                .success,
        ).toBe(false)
    })

    it('requires a masked SSN for US residents only', () => {
        const usSchema = createPersonalDetailsSchema({
            isUsResident: true,
            hasEmploymentStatuses: true,
            hasEmploymentSectors: true,
        })
        expect(usSchema.safeParse(valid).success).toBe(false)
        expect(
            usSchema.safeParse({ ...valid, ssn: '123-45-678' }).success,
        ).toBe(false)
        expect(
            usSchema.safeParse({ ...valid, ssn: '123-45-6789' }).success,
        ).toBe(true)
        expect(
            createPersonalDetailsSchema({
                isUsResident: false,
                hasEmploymentStatuses: true,
                hasEmploymentSectors: true,
            }).safeParse(valid).success,
        ).toBe(true)
    })

    it('accepts a middle name with accents, apostrophes and hyphens, and two more nationalities', () => {
        expect(
            personalDetailsSchema.safeParse({
                ...valid,
                middleName: "Zoë O’Neil-d'Arc",
                additionalNationalities: ['ES', 'PT'],
            }).success,
        ).toBe(true)
    })

    it('reports a repeated nationality on the additional nationalities', () => {
        const result = personalDetailsSchema.safeParse({
            ...valid,
            additionalNationalities: ['GB'],
        })

        expect(result.error?.issues[0]).toMatchObject({
            path: ['additionalNationalities'],
            message: 'nationality-duplicate',
        })
    })

    it('does not require employment where the environment lists no options', () => {
        const schema = createPersonalDetailsSchema({
            isUsResident: false,
            hasEmploymentStatuses: false,
            hasEmploymentSectors: false,
        })

        expect(
            schema.safeParse({
                ...valid,
                employmentStatus: '',
                employmentSector: '',
            }).success,
        ).toBe(true)
    })

    it('requires each employment field only where its list has options', () => {
        const schema = createPersonalDetailsSchema({
            isUsResident: false,
            hasEmploymentStatuses: true,
            hasEmploymentSectors: false,
        })

        const result = schema.safeParse({
            ...valid,
            employmentStatus: '',
            employmentSector: '',
        })

        expect(result.error?.issues.map(issue => issue.path[0])).toEqual([
            'employmentStatus',
        ])
    })

    it('accepts a real leap-day date', () => {
        expect(
            personalDetailsSchema.safeParse({
                ...valid,
                dateOfBirth: '29/02/2000',
            }).success,
        ).toBe(true)
    })

    it('accepts the 1900 lower-bound year', () => {
        expect(
            personalDetailsSchema.safeParse({
                ...valid,
                dateOfBirth: '01/01/1900',
            }).success,
        ).toBe(true)
    })

    it.each([
        ['empty first name', { firstName: '   ' }],
        ['empty last name', { lastName: '' }],
        ['malformed date', { dateOfBirth: '1986-02-27' }],
        ['impossible date', { dateOfBirth: '31/02/1990' }],
        ['leap day in a non-leap year', { dateOfBirth: '29/02/2001' }],
        ['future date', { dateOfBirth: '01/01/2999' }],
        ['pre-1900 year (typo guard)', { dateOfBirth: '01/01/0186' }],
        ['short nationality', { countryOfNationality: 'G' }],
        ['middle name over 50 characters', { middleName: 'A'.repeat(51) }],
        ['digits in the middle name', { middleName: 'J4mes' }],
        ['no employment status', { employmentStatus: '' }],
        ['no employment sector', { employmentSector: '' }],
        [
            'three additional nationalities',
            { additionalNationalities: ['ES', 'FR', 'DE'] },
        ],
        [
            'an additional nationality equal to the main one',
            { additionalNationalities: ['GB'] },
        ],
        [
            'the same additional nationality twice',
            { additionalNationalities: ['ES', 'ES'] },
        ],
    ])('rejects a record with %s', (_label, override) => {
        expect(
            personalDetailsSchema.safeParse({ ...valid, ...override }).success,
        ).toBe(false)
    })
})

describe('formatSsnInput', () => {
    it.each([
        ['1', '1'],
        ['123', '123'],
        ['1234', '123-4'],
        ['12345', '123-45'],
        ['123456789', '123-45-6789'],
        ['123-45-6789', '123-45-6789'],
        ['1234567890', '123-45-6789'],
        ['12a3', '123'],
    ])('masks %s as %s', (raw, expected) => {
        expect(formatSsnInput(raw)).toBe(expected)
    })
})

describe('ssnToApi', () => {
    it('strips the separators', () => {
        expect(ssnToApi('123-45-6789')).toBe('123456789')
    })
})

describe('formatDobInput', () => {
    it.each([
        ['1', '1'],
        ['01', '01'],
        ['27', '27'],
        ['0102', '01/02'],
        ['2702', '27/02'],
        ['01021986', '01/02/1986'],
        ['27021986', '27/02/1986'],
        ['27/02/1986', '27/02/1986'],
        ['27a02b1986extra', '27/02/1986'],
    ])('masks %s into %s', (raw, expected) => {
        expect(formatDobInput(raw)).toBe(expected)
    })
})

describe('dobToIsoDate', () => {
    it('converts DD/MM/YYYY to ISO YYYY-MM-DD', () => {
        expect(dobToIsoDate('27/02/1986')).toBe('1986-02-27')
    })
})

describe('isoDateToDob', () => {
    it('converts a full ISO datetime to DD/MM/YYYY using the date part only', () => {
        // String-only, so the day never shifts by timezone (the trailing
        // T00:00:00.000Z would slip to the previous day via `new Date().getDate()`
        // in negative-UTC zones).
        expect(isoDateToDob('1997-11-08T00:00:00.000Z')).toBe('08/11/1997')
    })

    it('converts a date-only ISO string', () => {
        expect(isoDateToDob('1986-02-27')).toBe('27/02/1986')
    })

    it('round-trips with dobToIsoDate', () => {
        expect(dobToIsoDate(isoDateToDob('1997-11-08T00:00:00.000Z'))).toBe(
            '1997-11-08',
        )
    })
})

describe('addressSchema', () => {
    const valid = {
        countryIso: 'GB',
        addressLine1: '3 Ryecroft Glen Road',
        city: 'Sheffield',
        zip: 'S17 3RA',
    }

    it('accepts a complete non-US address (no state needed)', () => {
        expect(addressSchema.safeParse(valid).success).toBe(true)
    })

    it('accepts an optional second address line', () => {
        expect(
            addressSchema.safeParse({ ...valid, addressLine2: 'Flat 2' })
                .success,
        ).toBe(true)
    })

    it.each([
        ['missing street', { addressLine1: '   ' }],
        ['missing city', { city: '' }],
        ['missing zip', { zip: '' }],
        ['bad country length', { countryIso: 'GBR' }],
    ])('rejects a record with %s', (_label, override) => {
        expect(addressSchema.safeParse({ ...valid, ...override }).success).toBe(
            false,
        )
    })

    it('requires a state for US residents', () => {
        const result = addressSchema.safeParse({
            ...valid,
            countryIso: 'US',
            zip: '90001',
        })

        expect(result.success).toBe(false)
        if (!result.success) {
            expect(result.error.issues[0]?.path).toEqual(['usState'])
        }
    })

    it('accepts a US address once a state is provided', () => {
        expect(
            addressSchema.safeParse({
                ...valid,
                countryIso: 'US',
                zip: '90001',
                usState: 'CA',
            }).success,
        ).toBe(true)
    })
})

describe('EstimatedAnnualIncome', () => {
    it('lists the four bands in display order', () => {
        expect(ESTIMATED_ANNUAL_INCOME_BANDS).toEqual([
            'less_than_20k',
            'between_20k_and_50k',
            'between_50k_and_100k',
            'more_than_100k',
        ])
    })

    it.each([
        ['between_20k_and_50k', true],
        ['30000', false],
        [null, false],
    ])('reads %s as a band: %s', (value, expected) => {
        expect(isEstimatedAnnualIncome(value)).toBe(expected)
    })
})

describe('additionalDetailsSchema', () => {
    const valid = {
        tin: '123456789',
        tinCountry: 'PT',
        occupation: 'it_or_technology_professional',
        occupationOther: '',
        sourceOfWealth: 'employment_salaried',
        sourceOfWealthOther: '',
        businessSector: 'information_and_communication',
        estimatedAnnualIncome: 'between_20k_and_50k',
        incomeCountries: ['PT'],
    }

    it('accepts a complete record', () => {
        expect(additionalDetailsSchema.safeParse(valid).success).toBe(true)
    })

    it('accepts the "other" occupation and source when the free text is given', () => {
        expect(
            additionalDetailsSchema.safeParse({
                ...valid,
                occupation: 'other_specify_occupation',
                occupationOther: 'Beekeeper',
                sourceOfWealth: 'other_specify_source_of_wealth',
                sourceOfWealthOther: 'Inheritance',
                incomeCountries: ['PT', 'ES', 'FR'],
            }).success,
        ).toBe(true)
    })

    it.each([
        ['an empty TIN', { tin: ' ' }, 'tin'],
        ['a TIN over 20 characters', { tin: '1'.repeat(21) }, 'tin'],
        ['a US TIN country', { tinCountry: 'US' }, 'tinCountry'],
        [
            'the other occupation without its text',
            { occupation: 'other_specify_occupation' },
            'occupationOther',
        ],
        [
            'the other source of wealth without its text',
            { sourceOfWealth: 'other_specify_source_of_wealth' },
            'sourceOfWealthOther',
        ],
        [
            'free text over 100 characters',
            { occupationOther: 'a'.repeat(101) },
            'occupationOther',
        ],
        ['no business sector', { businessSector: '' }, 'businessSector'],
        [
            'no income band',
            { estimatedAnnualIncome: '' },
            'estimatedAnnualIncome',
        ],
        [
            'an income that is not one of the bands',
            { estimatedAnnualIncome: '30000' },
            'estimatedAnnualIncome',
        ],
        ['no income country', { incomeCountries: [] }, 'incomeCountries'],
        [
            'four income countries',
            { incomeCountries: ['PT', 'ES', 'FR', 'DE'] },
            'incomeCountries',
        ],
        [
            'a repeated income country',
            { incomeCountries: ['PT', 'PT'] },
            'incomeCountries',
        ],
    ])('rejects %s', (_label, override, path) => {
        const result = additionalDetailsSchema.safeParse({
            ...valid,
            ...override,
        })

        expect(result.success).toBe(false)
        expect(result.error?.issues[0].path[0]).toBe(path)
    })

    it('does not require an option where the environment lists none', () => {
        const schema = createAdditionalDetailsSchema({
            hasOccupations: false,
            hasSourcesOfWealth: false,
            hasBusinessSectors: false,
        })

        expect(
            schema.safeParse({
                ...valid,
                occupation: '',
                sourceOfWealth: '',
                businessSector: '',
            }).success,
        ).toBe(true)
    })

    it('requires each option only where its list has options', () => {
        const schema = createAdditionalDetailsSchema({
            hasOccupations: true,
            hasSourcesOfWealth: false,
            hasBusinessSectors: true,
        })

        const result = schema.safeParse({
            ...valid,
            occupation: '',
            sourceOfWealth: '',
            businessSector: '',
        })

        expect(result.error?.issues.map(issue => issue.path[0])).toEqual([
            'occupation',
            'businessSector',
        ])
    })
})

describe('createTaxIdSchema', () => {
    const blank = { tin: '', tinCountry: '', ssn: '' }
    const issuePaths = (
        schema: ReturnType<typeof createTaxIdSchema>,
        values: typeof blank,
    ) => {
        const result = schema.safeParse(values)
        return result.success
            ? []
            : result.error.issues.map(issue => issue.path.join('.'))
    }

    it('asks a non-US resident for a TIN and a non-US issuing country', () => {
        const schema = createTaxIdSchema({ isUsResident: false })

        expect(issuePaths(schema, blank)).toEqual(['tin', 'tinCountry'])
        expect(
            schema.safeParse({ ...blank, tin: 'DE123', tinCountry: 'DE' })
                .success,
        ).toBe(true)
        expect(
            schema.safeParse({
                ...blank,
                tin: 'X'.repeat(21),
                tinCountry: 'DE',
            }).success,
        ).toBe(false)
        const usTin = schema.safeParse({ ...blank, tin: '1', tinCountry: 'US' })
        expect(usTin.success ? null : usTin.error.issues[0].message).toBe(
            'tin-country-unsupported',
        )
    })

    it('asks a US resident for a full SSN only', () => {
        const schema = createTaxIdSchema({ isUsResident: true })

        expect(issuePaths(schema, { ...blank, ssn: '123-45' })).toEqual(['ssn'])
        expect(schema.safeParse({ ...blank, ssn: '123-45-6789' }).success).toBe(
            true,
        )
    })
})

describe('toTaxIdInput', () => {
    const values = { tin: ' DE123 ', tinCountry: 'DE', ssn: '123-45-6789' }

    it('sends the trimmed TIN and its country for a non-US resident', () => {
        expect(toTaxIdInput(values, false)).toEqual({
            tin: 'DE123',
            tinCountry: 'DE',
        })
    })

    it('sends only the SSN digits for a US resident', () => {
        expect(toTaxIdInput(values, true)).toEqual({ ssn: '123456789' })
    })
})
