/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

// lanekeep runs rules in QuickJS, where neither node:crypto nor TextEncoder
// exists, so the lock's hash is pure JS.

const K: readonly number[] = [
    0x42_8a_2f_98, 0x71_37_44_91, 0xb5_c0_fb_cf, 0xe9_b5_db_a5, 0x39_56_c2_5b,
    0x59_f1_11_f1, 0x92_3f_82_a4, 0xab_1c_5e_d5, 0xd8_07_aa_98, 0x12_83_5b_01,
    0x24_31_85_be, 0x55_0c_7d_c3, 0x72_be_5d_74, 0x80_de_b1_fe, 0x9b_dc_06_a7,
    0xc1_9b_f1_74, 0xe4_9b_69_c1, 0xef_be_47_86, 0x0f_c1_9d_c6, 0x24_0c_a1_cc,
    0x2d_e9_2c_6f, 0x4a_74_84_aa, 0x5c_b0_a9_dc, 0x76_f9_88_da, 0x98_3e_51_52,
    0xa8_31_c6_6d, 0xb0_03_27_c8, 0xbf_59_7f_c7, 0xc6_e0_0b_f3, 0xd5_a7_91_47,
    0x06_ca_63_51, 0x14_29_29_67, 0x27_b7_0a_85, 0x2e_1b_21_38, 0x4d_2c_6d_fc,
    0x53_38_0d_13, 0x65_0a_73_54, 0x76_6a_0a_bb, 0x81_c2_c9_2e, 0x92_72_2c_85,
    0xa2_bf_e8_a1, 0xa8_1a_66_4b, 0xc2_4b_8b_70, 0xc7_6c_51_a3, 0xd1_92_e8_19,
    0xd6_99_06_24, 0xf4_0e_35_85, 0x10_6a_a0_70, 0x19_a4_c1_16, 0x1e_37_6c_08,
    0x27_48_77_4c, 0x34_b0_bc_b5, 0x39_1c_0c_b3, 0x4e_d8_aa_4a, 0x5b_9c_ca_4f,
    0x68_2e_6f_f3, 0x74_8f_82_ee, 0x78_a5_63_6f, 0x84_c8_78_14, 0x8c_c7_02_08,
    0x90_be_ff_fa, 0xa4_50_6c_eb, 0xbe_f9_a3_f7, 0xc6_71_78_f2,
]

const REPLACEMENT = 0xff_fd

// A lone surrogate becomes U+FFFD, as Node's Buffer encodes it.
const utf8 = (text: string): number[] => {
    const bytes: number[] = []
    for (let i = 0; i < text.length; i++) {
        let code = text.codePointAt(i) ?? REPLACEMENT
        if (code > 0xff_ff) i++
        else if (code >= 0xd8_00 && code <= 0xdf_ff) code = REPLACEMENT
        if (code < 0x80) {
            bytes.push(code)
        } else if (code < 0x8_00) {
            bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
        } else if (code < 0x1_00_00) {
            bytes.push(
                0xe0 | (code >> 12),
                0x80 | ((code >> 6) & 0x3f),
                0x80 | (code & 0x3f),
            )
        } else {
            bytes.push(
                0xf0 | (code >> 18),
                0x80 | ((code >> 12) & 0x3f),
                0x80 | ((code >> 6) & 0x3f),
                0x80 | (code & 0x3f),
            )
        }
    }
    return bytes
}

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n))

const hex32 = (x: number): string => (x >>> 0).toString(16).padStart(8, '0')

/** Lowercase hex SHA-256 of `text` encoded as UTF-8. */
export const sha256Hex = (text: string): string => {
    const bytes = utf8(text)
    const bitLength = bytes.length * 8
    bytes.push(0x80)
    while (bytes.length % 64 !== 56) bytes.push(0)
    // The length is a 64-bit big-endian count; a JS number holds it exactly.
    const high = Math.floor(bitLength / 0x1_00_00_00_00)
    const low = bitLength >>> 0
    for (const word of [high, low]) {
        bytes.push(
            (word >>> 24) & 0xff,
            (word >>> 16) & 0xff,
            (word >>> 8) & 0xff,
            word & 0xff,
        )
    }

    const state = [
        0x6a_09_e6_67, 0xbb_67_ae_85, 0x3c_6e_f3_72, 0xa5_4f_f5_3a,
        0x51_0e_52_7f, 0x9b_05_68_8c, 0x1f_83_d9_ab, 0x5b_e0_cd_19,
    ]
    const w = new Array<number>(64).fill(0)
    for (let offset = 0; offset < bytes.length; offset += 64) {
        for (let t = 0; t < 16; t++) {
            const at = offset + t * 4
            w[t] =
                ((bytes[at] ?? 0) << 24) |
                ((bytes[at + 1] ?? 0) << 16) |
                ((bytes[at + 2] ?? 0) << 8) |
                (bytes[at + 3] ?? 0)
        }
        for (let t = 16; t < 64; t++) {
            const w15 = w[t - 15] ?? 0
            const w2 = w[t - 2] ?? 0
            const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)
            const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)
            w[t] = ((w[t - 16] ?? 0) + s0 + (w[t - 7] ?? 0) + s1) | 0
        }
        let a = state[0] ?? 0
        let b = state[1] ?? 0
        let c = state[2] ?? 0
        let d = state[3] ?? 0
        let e = state[4] ?? 0
        let f = state[5] ?? 0
        let g = state[6] ?? 0
        let h = state[7] ?? 0
        for (let t = 0; t < 64; t++) {
            const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
            const ch = (e & f) ^ (~e & g)
            const t1 = (h + s1 + ch + (K[t] ?? 0) + (w[t] ?? 0)) | 0
            const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
            const maj = (a & b) ^ (a & c) ^ (b & c)
            const t2 = (s0 + maj) | 0
            h = g
            g = f
            f = e
            e = (d + t1) | 0
            d = c
            c = b
            b = a
            a = (t1 + t2) | 0
        }
        const next = [a, b, c, d, e, f, g, h]
        for (let i = 0; i < 8; i++) {
            state[i] = ((state[i] ?? 0) + (next[i] ?? 0)) | 0
        }
    }
    return state.map(hex32).join('')
}
