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

// Own file so the E2E-only handler's pair can be read without importing the handler.
export const CONTACT_ADDRESS =
    'CBLWUBRWCWNKZ2Y2Q5HFKN7XISNBVAN47422MZOKH5OGCZ3H5JYLTDPLOA'
// Ground offline from CONTACT_ADDRESS: the same first 16 and last 5 characters,
// a valid checksum, and a key nobody holds.
export const LOOK_ALIKE_ADDRESS =
    'CBLWUBRWCWNKZ2Y2KJYB7PHG5JNQ7AAMJD6CK5Y3XLQ2AO7ZYMGLIDPLOA'
export const LOOK_ALIKE_TRANSACTION_ID =
    'E2ELOOKALIKE00000000000000000000000000000000000000001'
