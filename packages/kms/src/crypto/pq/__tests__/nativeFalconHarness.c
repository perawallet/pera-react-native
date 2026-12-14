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

/*
 * Host build of @joe-p/react-native-falcon's C core, making the same calls as
 * its cpp/HybridFalcon.hpp generateKey and signCompressed. Keygen is the slow
 * part, so it reruns only when the seed changes from the previous line.
 *
 * stdin, one case per line: <seed hex> <message hex, or "-" when empty>
 * stdout, one line per case: <public key hex> <private key hex> <signature hex>
 */

#include <stdio.h>
#include <string.h>

#include "deterministic.h"

#define MAX_SEED 1024
#define MAX_MESSAGE 65536

static int unhex(const char *hex, unsigned char *out, size_t max, size_t *len) {
    size_t n = strlen(hex);
    if (n % 2 != 0 || n / 2 > max) return -1;
    for (size_t i = 0; i < n / 2; i++) {
        if (sscanf(hex + 2 * i, "%2hhx", &out[i]) != 1) return -1;
    }
    *len = n / 2;
    return 0;
}

static void put_hex(const unsigned char *bytes, size_t len, char end) {
    for (size_t i = 0; i < len; i++) printf("%02x", bytes[i]);
    putchar(end);
}

int main(void) {
    static char seed_hex[2 * MAX_SEED + 2], message_hex[2 * MAX_MESSAGE + 2];
    static unsigned char seed[MAX_SEED], message[MAX_MESSAGE];
    static char last_seed_hex[2 * MAX_SEED + 2];
    static unsigned char privkey[FALCON_DET1024_PRIVKEY_SIZE];
    static unsigned char pubkey[FALCON_DET1024_PUBKEY_SIZE];
    static unsigned char sig[FALCON_DET1024_SIG_COMPRESSED_MAXSIZE];

    while (scanf("%2049s %131073s", seed_hex, message_hex) == 2) {
        size_t seed_len = 0, message_len = 0, sig_len = 0;
        if (unhex(seed_hex, seed, MAX_SEED, &seed_len) != 0 || seed_len == 0) return 2;
        if (strcmp(message_hex, "-") != 0
            && unhex(message_hex, message, MAX_MESSAGE, &message_len) != 0) return 2;

        if (strcmp(seed_hex, last_seed_hex) != 0) {
            shake256_context rng;
            shake256_init_prng_from_seed(&rng, seed, seed_len);
            if (falcon_det1024_keygen(&rng, privkey, pubkey) != 0) return 3;
            strcpy(last_seed_hex, seed_hex);
        }
        if (falcon_det1024_sign_compressed(sig, &sig_len, privkey, message, message_len) != 0) return 4;

        put_hex(pubkey, sizeof pubkey, ' ');
        put_hex(privkey, sizeof privkey, ' ');
        put_hex(sig, sig_len, '\n');
    }
    return 0;
}
